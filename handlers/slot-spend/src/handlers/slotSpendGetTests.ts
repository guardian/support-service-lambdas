import { DynamoDBClient, QueryCommand } from '@aws-sdk/client-dynamodb';
import { stageFromEnvironment } from '@modules/stage';

export const handler = async () => {
	const dynamoClient = new DynamoDBClient({});

	const tableName = `support-admin-console-channel-tests-${stageFromEnvironment()}`;

	const getLiveTestNamesCommand = new QueryCommand({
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

	const response = await dynamoClient.send(getLiveTestNamesCommand);
	const testNames = response.Items?.map((test) => test.name?.S);

	if (testNames === undefined || testNames.length == 0) {
		return { hasLiveTests: false };
	}

	return Promise.resolve({ testNames, hasLiveTests: true });
};
