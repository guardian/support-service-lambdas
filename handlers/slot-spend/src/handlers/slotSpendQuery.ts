import { BigQuery } from '@google-cloud/bigquery';
import { getSSMParam } from '@modules/aws/ssm';
import { buildAuthClient } from '@modules/bigquery/bigquery';
import { stageFromEnvironment } from '@modules/stage';
import { slotSpendQueryRowsSchema } from '../../types';

interface Payload {
	testNames: string[];
}

export const handler = async (event: Payload) => {
	try {
		const gcpConfig = await getSSMParam(
			`/slot-spend/${stageFromEnvironment()}/gcp-wif-credentials-config`,
		);

		const projectId: string = `datatech-platform-${stageFromEnvironment().toLowerCase()}`;
		const authClient = await buildAuthClient(gcpConfig);
		const bigQueryClient = new BigQuery({ projectId, authClient });
		const options = {
			query: query,
			params: {
				names: event.testNames,
				channel: 'ACQUISITIONS_INLINE',
			},
		};

		const result = await bigQueryClient.query(options);
		console.log(result[0]);
		const parsedResult = slotSpendQueryRowsSchema.parse(result[0]); // result[0] is all the rows returned by the query
		return { rows: parsedResult };
	} catch (error) {
		console.error('Error:', error);
		throw error;
	}
};

// Possibly add timestamp to avoid querying too many rows
// e.g. WHERE timestamp > ‘yyyy-mm-ddThh:mm:ss’
const query = `
SELECT
  channel,
  test_name,
  CAST(SUM(total_spend) AS FLOAT64) AS total_spend,
FROM intermediate.slot_spend_hourly
WHERE test_name IN UNNEST(@names)
AND channel = @channel
GROUP BY
  channel,
  test_name`;
