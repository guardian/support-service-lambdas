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
import { stageFromEnvironment } from '@modules/stage';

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

export const handler = async (event: Payload) => {
	await Promise.all(
		event.tests.map(async (test) => {
			await updateSlotSpendTable(test);
			const budget = await getBudgetFromChannelTestsTable(test);
			if (!isNaN(budget)) {
				if (test.total_spend > budget) {
					const updatedTest = await updateChannelTestsTable(test);
					await updateAuditTable(test, updatedTest);
				}
			}
		}),
	);
};
