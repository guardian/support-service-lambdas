import {
	DynamoDBClient,
	GetItemCommand,
	UpdateItemCommand,
} from '@aws-sdk/client-dynamodb';
import { stageFromEnvironment } from '@modules/stage';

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
	await Promise.all(
		event.tests.map(async (test) => {
			await updateSlotSpendTable(test);
			const budget = await getBudgetFromChannelTestsTable(test);
			if (!isNaN(budget)) {
				if (test.total_spend > budget) {
					await updateChannelTestsTable(test);
				}
			}
		}),
	);
};
