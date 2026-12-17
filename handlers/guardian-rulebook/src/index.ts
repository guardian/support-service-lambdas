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
import { wrapAwsClient } from '@modules/logger/wrapAwsClient';
import { stageFromEnvironment } from '@modules/stage';
import { paymentFailureReportSql } from './paymentFailure/query';
import { buildPaymentFailureReport } from './paymentFailure/report';
import { paymentFailureReportSection } from './paymentFailure/reportSection';
import { estimateQueryUsage } from './queryUsage';
import { renderReport } from './renderReport';
import {
	bigQueryProjectForStage,
	queryCostMetricName,
	reportApp,
	reportBucketName,
	reportPrefixForStage,
	reportStack,
	reportStage,
} from './reportConfig';

const configSchema = z.object({ gcpCredentials: z.string().min(1) });

async function withSafeError<T>(step: () => Promise<T>, message: string) {
	try {
		return await step();
	} catch {
		throw new Error(message);
	}
}

async function fetchReportRows(stage: string, project: string) {
	const { gcpCredentials } = await withSafeError(
		() => loadConfig(stage, reportStack, reportApp, configSchema),
		'Could not load Guardian Rulebook warehouse configuration',
	);
	const auth = await withSafeError(
		() => buildAuthClient(gcpCredentials),
		'Could not configure Guardian Rulebook BigQuery authentication',
	);
	logger.log(`Running the Guardian Rulebook query in ${project}`);
	return withSafeError(
		() => runQueryWithStats(auth, project, paymentFailureReportSql),
		'Could not read the Zuora aggregate report from BigQuery',
	);
}

async function recordQueryCost(estimatedCostUsd: number) {
	try {
		const cloudWatch = wrapAwsClient(new CloudWatchClient(awsConfig));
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
		logger.log(
			'Skipping Guardian Rulebook: no non-PROD warehouse source configured',
		);
		return;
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
	const upload = (key: string, body: string, contentType: string) => {
		const objectKey = `${reportPrefixForStage(stage)}/${key}`;
		return s3
			.send(
				new PutObjectCommand({
					Bucket: reportBucketName,
					Key: objectKey,
					Body: body,
					ContentType: contentType,
				}),
			)
			.catch(() => {
				throw new Error(
					`Could not publish Guardian Rulebook report to ${objectKey}`,
				);
			});
	};

	const generatedAt = new Date().toISOString();
	const json = JSON.stringify({ ...report, generatedAt }, null, 2);
	const html = renderReport(
		[paymentFailureReportSection(report)],
		project,
		queryUsage,
		generatedAt,
	);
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
