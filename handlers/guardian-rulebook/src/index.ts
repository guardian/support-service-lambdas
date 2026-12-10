import {
	CloudWatchClient,
	PutMetricDataCommand,
} from '@aws-sdk/client-cloudwatch';
import { PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { z } from 'zod';
import { loadConfig } from '@modules/aws/appConfig';
import { awsConfig } from '@modules/aws/config';
import { buildAuthClient, runQueryWithStats } from '@modules/bigquery/bigquery';
import { logger } from '@modules/logger/logger';
import { stageFromEnvironment } from '@modules/stage';
import { paymentFailureReportSql } from './paymentFailure/query';
import { renderPaymentFailureReport } from './paymentFailure/renderReport';
import { buildPaymentFailureReport } from './paymentFailure/report';
import { estimateQueryUsage } from './queryUsage';
import {
	bigQueryProjectForStage,
	queryCostMetricName,
	reportApp,
	reportBucketName,
	reportPrefix,
	reportStack,
	reportStage,
} from './reportConfig';

const configSchema = z.object({ gcpCredentials: z.string().min(1) });

async function fetchReportRows(stage: string, project: string) {
	try {
		const { gcpCredentials } = await loadConfig(
			stage,
			reportStack,
			reportApp,
			configSchema,
		);
		const auth = await buildAuthClient(gcpCredentials);
		return await runQueryWithStats(auth, project, paymentFailureReportSql);
	} catch {
		throw new Error('Could not read the Zuora aggregate report from BigQuery');
	}
}

async function recordQueryCost(estimatedCostUsd: number) {
	try {
		const cloudWatch = new CloudWatchClient(awsConfig);
		await cloudWatch.send(
			new PutMetricDataCommand({
				Namespace: reportApp,
				MetricData: [
					{ MetricName: queryCostMetricName, Value: estimatedCostUsd },
				],
			}),
		);
	} catch {
		logger.log('Could not publish the Guardian Rulebook query cost metric');
	}
}

export const handler = async (): Promise<void> => {
	const stage = stageFromEnvironment();
	if (stage !== reportStage) {
		throw new Error('Guardian Rulebook must only run in PROD');
	}

	const project = bigQueryProjectForStage(stage);
	const { rows, totalSlotMs } = await fetchReportRows(stage, project);
	const queryUsage = estimateQueryUsage(totalSlotMs);
	if (queryUsage) {
		await recordQueryCost(queryUsage.estimatedCostUsd);
	} else {
		logger.log('BigQuery slot usage unavailable for the Guardian Rulebook run');
	}

	const report = buildPaymentFailureReport(rows);
	const s3 = new S3Client(awsConfig);
	const upload = (key: string, body: string, contentType: string) =>
		s3.send(
			new PutObjectCommand({
				Bucket: reportBucketName,
				Key: `${reportPrefix}/${key}`,
				Body: body,
				ContentType: contentType,
			}),
		);

	const json = JSON.stringify(report, null, 2);
	const html = renderPaymentFailureReport(report, project, queryUsage);
	const uploadReport = (prefix: string) =>
		Promise.all([
			upload(`${prefix}.json`, json, 'application/json'),
			upload(`${prefix}.html`, html, 'text/html; charset=utf-8'),
		]);

	await uploadReport(`history/${report.asOfDate}`);
	await uploadReport('latest');
	logger.log(
		`Published the Guardian Rulebook payment failure report for ${report.asOfDate}`,
	);
};
