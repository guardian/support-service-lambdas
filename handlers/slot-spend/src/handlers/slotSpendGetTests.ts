import { DynamoDBClient, QueryCommand } from '@aws-sdk/client-dynamodb';
import { unmarshall } from '@aws-sdk/util-dynamodb';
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

	response.Items?.map((item) => console.log(unmarshall(item).name));
	const names = response.Items?.map((item) => item.name?.S);

	return Promise.resolve({ testNames: names });
};
