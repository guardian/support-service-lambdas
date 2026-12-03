import {
	DynamoDBClient,
	GetItemCommand,
	UpdateItemCommand,
} from '@aws-sdk/client-dynamodb';
import { stageFromEnvironment } from '@modules/stage';

interface Row {
	timestamp: number;
	channel: string;
	test_name: string;
	inserts: number;
	views: number;
	totalSpend: number;
}

interface Payload {
	rows: Row[];
}

const dynamoClient = new DynamoDBClient({});
const slotSpendTableName = `slot-spend-${stageFromEnvironment()}`;
const channelTestsTableName = `support-admin-console-channel-tests-${stageFromEnvironment()}`;

const updateSlotSpendTable = async (row: Row) => {
	const slotSpendUpdateCommand = new UpdateItemCommand({
		TableName: slotSpendTableName,
		Key: {
			channel: { S: row.channel },
			testName: { S: row.test_name },
		},
		UpdateExpression: 'SET spend = :spend, last_modified = :last_modified',
		ExpressionAttributeValues: {
			':spend': { N: row.totalSpend.toString() },
			':last_modified': { S: Date.now().toString() },
		},
	});
	await dynamoClient.send(slotSpendUpdateCommand);
};

const getBudgetFromChannelTestsTable = async (row: Row) => {
	const channelTestsGetCommand = new GetItemCommand({
		TableName: channelTestsTableName,
		Key: {
			channel: { S: row.channel },
			name: { S: row.test_name },
		},
		ProjectionExpression: 'variants',
	});

	const response = await dynamoClient.send(channelTestsGetCommand);
	return Number(response.Item?.variants?.L?.[0]?.M?.budget?.N);
};

const updateChannelTestsTable = async (row: Row) => {
	const channelTestsUpdateCommand = new UpdateItemCommand({
		TableName: channelTestsTableName,
		Key: {
			channel: { S: row.channel },
			name: { S: row.test_name },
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
		event.rows.map(async (row) => {
			await updateSlotSpendTable(row);

			const budget = await getBudgetFromChannelTestsTable(row);
			if (row.totalSpend > budget) {
				await updateChannelTestsTable(row);
			}
		}),
	);
};
