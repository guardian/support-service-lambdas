import { DynamoDBClient, QueryCommand } from '@aws-sdk/client-dynamodb';
import { stageFromEnvironment } from '@modules/stage';

const getTableName = () =>
	`support-admin-console-channel-tests-${stageFromEnvironment()}`;

export const handler = async () => {
	const dynamoClient = new DynamoDBClient({});

	const tableName = getTableName();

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

	const response = await dynamoClient.send(command);
	const names = response.Items?.map((item) => item.name?.S);

	console.log(names); // TODO: Remove this after manual testing

	return Promise.resolve({ testNames: names });
};
