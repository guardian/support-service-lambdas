import type { QueryRowsResponse } from '@google-cloud/bigquery';
import { BigQuery } from '@google-cloud/bigquery';
import type {
	BaseExternalAccountClient,
	ExternalAccountClientOptions,
} from 'google-auth-library';
import { ExternalAccountClient } from 'google-auth-library';
import { z } from 'zod';

const jobMetadata = z.object({
	statistics: z.object({ totalSlotMs: z.string() }).optional(),
});

export const buildAuthClient = async (
	clientConfig: string,
): Promise<BaseExternalAccountClient> => {
	try {
		// eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- todo use zod
		const parsedConfig = JSON.parse(
			clientConfig,
		) as ExternalAccountClientOptions;
		const authClient = ExternalAccountClient.fromJSON(parsedConfig);

		if (!authClient) {
			throw new Error('Failed to create Google Auth Client');
		}

		return await Promise.resolve(authClient);
	} catch (error) {
		// eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- todo fix in next refactor
		throw new Error(`Error building auth client: ${(error as Error).message}`);
	}
};

export const runQuery = async (
	authClient: BaseExternalAccountClient,
	projectId: string,
	query: string,
): Promise<QueryRowsResponse> => {
	const bigQueryClient = new BigQuery({ projectId, authClient });
	return await bigQueryClient.query(query);
};

export async function runQueryWithStats(
	authClient: BaseExternalAccountClient,
	projectId: string,
	query: string,
): Promise<{ rows: unknown; totalSlotMs: string | undefined }> {
	const bigQueryClient = new BigQuery({ projectId, authClient });
	const [job] = await bigQueryClient.createQueryJob(query);
	const [rows] = await job.getQueryResults();
	const metadata = await job.getMetadata().catch(() => undefined);
	const { data } = jobMetadata.safeParse(metadata?.[0]);
	return { rows, totalSlotMs: data?.statistics?.totalSlotMs };
}
