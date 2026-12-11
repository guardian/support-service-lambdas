import {
	DynamoDBClient,
	GetItemCommand,
	UpdateItemCommand,
} from '@aws-sdk/client-dynamodb';
import { getSSMParam } from '@modules/aws/ssm';
import { logger } from '@modules/logger/logger';
import { stageFromEnvironment } from '@modules/stage';
import { GoogleChatClient } from '../lib/googleChatClient';

interface Test {
	channel: string;
	test_name: string;
	total_spend: number;
}

interface Payload {
	tests: Test[];
}

const dynamoClient = new DynamoDBClient({});
const slotSpendTableName = `slot-spend-${stageFromEnvironment()}`;
const channelTestsTableName = `support-admin-console-channel-tests-${stageFromEnvironment()}`;

const ChannelMapping: Record<string, string> = {
	ACQUISITIONS_INLINE: 'Inline1',
};

const updateSlotSpendTable = async (test: Test) => {
	const slotSpendUpdateCommand = new UpdateItemCommand({
		TableName: slotSpendTableName,
		Key: {
			channel: { S: ChannelMapping[test.channel] ?? test.channel },
			testName: { S: test.test_name },
		},
		UpdateExpression: 'SET spend = :spend',
		ExpressionAttributeValues: {
			':spend': { N: test.total_spend.toString() },
		},
	});
	await dynamoClient.send(slotSpendUpdateCommand);
};

const getBudgetFromChannelTestsTable = async (test: Test) => {
	const channelTestsGetCommand = new GetItemCommand({
		TableName: channelTestsTableName,
		Key: {
			channel: { S: ChannelMapping[test.channel] ?? test.channel },
			name: { S: test.test_name },
		},
		ProjectionExpression: 'variants',
	});
	const response = await dynamoClient.send(channelTestsGetCommand);
	return Number(response.Item?.variants?.L?.[0]?.M?.budget?.N);
};

const updateChannelTestsTable = async (test: Test) => {
	const channelTestsUpdateCommand = new UpdateItemCommand({
		TableName: channelTestsTableName,
		Key: {
			channel: { S: ChannelMapping[test.channel] ?? test.channel },
			name: { S: test.test_name },
		},
		UpdateExpression: 'SET #status = :status',
		ExpressionAttributeNames: {
			'#status': 'status',
		},
		ExpressionAttributeValues: {
			':status': { S: 'Draft' },
		},
	});
	await dynamoClient.send(channelTestsUpdateCommand);
};

export const handler = async (event: Payload) => {
	const chatWebhookUrl = await getSSMParam(
		`/slot-spend/${stageFromEnvironment()}/google-chat-webhook-url`,
	);
	const chatClient = GoogleChatClient.create(chatWebhookUrl);
	await Promise.all(
		event.tests.map(async (test) => {
			await updateSlotSpendTable(test);
			const budget = await getBudgetFromChannelTestsTable(test);
			if (!isNaN(budget)) {
				if (test.total_spend > budget) {
					await updateChannelTestsTable(test);
					await chatClient
						.sendMessage({
							text: `Test ${test.channel} exceeded its budget of ${budget} (total spend: ${test.total_spend})`,
						})
						.catch((error: unknown) => {
							logger.error(`Failed to send message to google chat`, error);
						});
				}
			}
		}),
	);
};
