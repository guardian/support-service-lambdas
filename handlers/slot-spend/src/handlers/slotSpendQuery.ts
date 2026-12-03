// import { BigQuery } from '@google-cloud/bigquery';
// import { getSSMParam } from '@modules/aws/ssm';
// import { buildAuthClient } from '@modules/bigquery/bigquery';
// import { stageFromEnvironment } from '@modules/stage';
// import { BigQueryResultSchema } from '../../types';

// interface Payload {
// 	names: string[];
// }

// eslint-disable-next-line @typescript-eslint/require-await -- for testing with mock data
export const handler = async () => {
	try {
		// const gcpConfig = await getSSMParam(
		// 	`/slot-spend/${stageFromEnvironment()}/gcp-wif-credentials-config`,
		// );

		// const projectId: string = `datatech-platform-${stageFromEnvironment().toLowerCase()}`;
		// const authClient = await buildAuthClient(gcpConfig);
		// const bigQueryClient = new BigQuery({ projectId, authClient });
		// const options = {
		// 	query: query,
		// 	params: {
		// 		names: event.names,
		// 		channel: 'Inline1',
		// 	},
		// };

		// const result = await bigQueryClient.query(options);
		// const parsedResult = BigQueryResultSchema.parse(result[0]); // result[0] is all the rows returned by the query
		console.log('Testing Slot Spend Query!');
		const testResult = [
			{
				dateHour: 0,
				channel: 'Inline1',
				testName: 'WM_BUDGET_TEST',
				inserts: 1000,
				views: 1000,
				totalSpend: 15,
			},
		];
		return { rows: testResult };
	} catch (error) {
		console.error('Error:', error);
		throw error;
	}
};

// Possibly add timestamp to avoid querying too many rows
// e.g. WHERE timestamp > ‘yyyy-mm-ddThh:mm:ss’
// const query = `
// SELECT
//   channel,
//   test_name,
//   sum(total_spend),
//   max(timestamp)
// FROM reader_revenue.slot_spend_hourly
// GROUP BY
//   channel,
//   test_name
// WHERE test_name IN UNNEST(@names)
// AND channel = @channel`;
