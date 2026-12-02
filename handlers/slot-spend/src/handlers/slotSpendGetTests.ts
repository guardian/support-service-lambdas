import { DynamoDBClient, QueryCommand } from '@aws-sdk/client-dynamodb';
import type { Stage } from '@modules/stage';

const getTableName = (stage: Stage) =>
	`support-admin-console-channel-tests-${stage}`;

export const handler = async () => {
	console.log('Running slotSpendGetTests');

	// Create client
	const dynamoClient = new DynamoDBClient({});

	// Get table name
	const tableName = getTableName('CODE'); // TODO: This needs to figure out which stage it's in from somewhere

	// Create 'query'
	const command = new QueryCommand({
		TableName: tableName,
		KeyConditionExpression: 'channel = :channel',
		FilterExpression: '#status = :status',
		ExpressionAttributeNames: {
			'#status': 'status',
		},
		ExpressionAttributeValues: {
			':channel': { S: 'Inline1' },
			':status': { S: 'Live' },
		},
	});

	// Run 'query' against repository
	const response = await dynamoClient.send(command);

	console.log(response); // TODO: Remove this after manual testing

	return Promise.resolve({ testNames: response.Items ?? [] });
};
