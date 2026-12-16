import { z } from 'zod';
import { getFileFromS3, uploadFileToS3 } from '@modules/aws/s3';
import { getCallerInfo } from '@modules/logger/getCallerInfo';
import {
	getEnv,
	LambdaHandlerWithServices,
} from '@modules/routing/lambdaHandler';
import { summariseInputSchema } from './stepData';
import type { SummariseServices, Summary } from './summariseResults';
import { summariseResults } from './summariseResults';

// Invoked by the state machine after the map state; its output is the execution output
export const handler = LambdaHandlerWithServices(
	z.void(),
	async (event: unknown, services: SummariseServices): Promise<Summary> =>
		summariseResults(summariseInputSchema.parse(event), services),
	(): Promise<SummariseServices> => {
		const bucketName = getEnv('BUCKET_NAME');
		return Promise.resolve({
			getFile: (key) => getFileFromS3({ bucketName, filePath: key }),
			putFile: async (key, body) => {
				await uploadFileToS3({ bucketName, filePath: key, content: body });
			},
		});
	},
	getCallerInfo(),
);
