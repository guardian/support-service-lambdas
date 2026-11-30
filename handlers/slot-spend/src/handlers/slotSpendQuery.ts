import { getSSMParam } from '@modules/aws/ssm';
import { buildAuthClient, runQuery } from '@modules/bigquery/bigquery';
import { stageFromEnvironment } from '@modules/stage';
import { BigQueryResultSchema } from '../../types';

export const handler = async () => {
	try {
		// TODO: Create this GCP param
		const gcpConfig = await getSSMParam(
			`/slot-spend/${stageFromEnvironment()}/gcp-credentials-config`,
		);

		const authClient = await buildAuthClient(gcpConfig);

		const result = await runQuery(
			authClient,
			`datatech-platform-${stageFromEnvironment().toLowerCase()}`,
			query,
		);

		const parsedResult = BigQueryResultSchema.parse(result[0]);  // result[0] is all the rows returned by the query 

		return {
			rows: parsedResult,
		};
	} catch (error) {
		console.error('Error:', error);
		throw error;
	}
};

const query = `
SELECT	date_hour, 
		channel, 
		test_name, 
		total_spend
FROM datatech.slot-spend-hourly;  -- TODO: get table name and prefix and filter by last hour
`;