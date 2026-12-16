import type { UpdateItemCommandOutput } from '@aws-sdk/client-dynamodb';
import {
	DynamoDBClient,
	GetItemCommand,
	PutItemCommand,
	UpdateItemCommand,
} from '@aws-sdk/client-dynamodb';
import { marshall } from '@aws-sdk/util-dynamodb';
import dayjs from 'dayjs';
import utc from 'dayjs/plugin/utc';
import { getSSMParam } from '@modules/aws/ssm';
import { stageFromEnvironment } from '@modules/stage';
import type { ChatMessage } from '../lib/googleChatClient';
import { GoogleChatClient } from '../lib/googleChatClient';

interface Test {
	channel: string;
	test_name: string;
	total_spend: number;
}

interface Payload {
	tests: Test[];
}

type UpdatedTest = NonNullable<UpdateItemCommandOutput['Attributes']>;

const dynamoClient = new DynamoDBClient({});
const slotSpendTableName = `slot-spend-${stageFromEnvironment()}`;
const channelTestsTableName = `support-admin-console-channel-tests-${stageFromEnvironment()}`;
const auditTableName = `support-admin-console-channel-tests-audit-${stageFromEnvironment()}`;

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

const updateChannelTestsTable = async (test: Test): Promise<UpdatedTest> => {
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
		ReturnValues: 'ALL_NEW',
	});
	const { Attributes } = await dynamoClient.send(channelTestsUpdateCommand);
	if (!Attributes) {
		throw new Error(
			`Channel test update for ${test.channel}/${test.test_name} did not return updated attributes`,
		);
	}
	return Attributes;
};

const updateAuditTable = async (test: Test, updatedTest: UpdatedTest) => {
	dayjs.extend(utc);
	const now = dayjs();
	const timestamp = now.toISOString().replace(/Z$/, '000000Z');
	const ttlInSecondsSinceEpoch = now
		.utc(true)
		.add(1, 'year')
		.subtract(now.utcOffset(), 'minute')
		.unix();

	const record = marshall({
		channelAndName: `${ChannelMapping[test.channel] ?? test.channel}_${test.test_name}`,
		timestamp,
		ttlInSecondsSinceEpoch,
		userEmail: 'Budget system',
	});

	const auditUpdateCommand = new PutItemCommand({
		TableName: auditTableName,
		Item: {
			...record,
			item: { M: updatedTest },
		},
	});
	await dynamoClient.send(auditUpdateCommand);
};

const processTest = async (
	test: Test,
): Promise<{
	test: Test;
	budget: number;
}> => {
	await updateSlotSpendTable(test);

	const budget = await getBudgetFromChannelTestsTable(test);
	if (!isNaN(budget) && test.total_spend > budget) {
		const updatedTest = await updateChannelTestsTable(test);
		await updateAuditTable(test, updatedTest);
	}
	return {
		test,
		budget,
	};
};

const buildChatMessage = (
	tests: Array<{ test: Test; budget: number }>,
): ChatMessage => ({
	cardsV2: [
		{
			cardId: 'inline1-tests',
			card: {
				header:
					tests.length === 1
						? {
								title: `An Inline1 message test has exceeded its budget`,
								subtitle: 'The following test has been set to Draft:',
							}
						: {
								title: `${tests.length} Inline1 message tests have exceeded their budgets`,
								subtitle: 'The following tests have been set to Draft:',
							},
				sections: [
					{
						widgets: tests.map(({ test, budget }) => ({
							decoratedText: {
								text: `<b>${test.test_name}</b>`,
								bottomLabel: `Spend of £${test.total_spend} exceeded the budget of £${budget}`,
								button: {
									text: 'Open in RRCP',
									onClick: {
										openLink: {
											url: `${RRCP_URL}/inline1-tests/${encodeURIComponent(test.test_name)}`,
										},
									},
								},
							},
						})),
					},
				],
			},
		},
	],
});

const RRCP_URL =
	stageFromEnvironment() === 'CODE'
		? 'https://support.code.dev-gutools.co.uk'
		: 'https://support.gutools.co.uk';

export const handler = async (event: Payload) => {
	const results = await Promise.all(
		event.tests.map((test) => processTest(test)),
	);
	const endedTests = results.filter(
		({ test, budget }) => test.total_spend > budget,
	);

	if (endedTests.length > 0 && stageFromEnvironment() === 'PROD') {
		const chatWebhookUrl = await getSSMParam(
			`/slot-spend/${stageFromEnvironment()}/google-chat-webhook-url`,
		);
		const chatClient = GoogleChatClient.create(chatWebhookUrl);
		const message = buildChatMessage(endedTests);
		await chatClient.sendMessage(message);
	}
};
