import type { PutMetricDataCommand } from '@aws-sdk/client-cloudwatch';
import type { PutObjectCommand } from '@aws-sdk/client-s3';
import { loadConfig } from '@modules/aws/appConfig';
import { buildAuthClient, runQueryWithStats } from '@modules/bigquery/bigquery';
import { stageFromEnvironment } from '@modules/stage';
import { handler } from '../src';

const mockSend = jest.fn<Promise<void>, [PutObjectCommand]>();
const mockSendMetric = jest.fn<Promise<void>, [PutMetricDataCommand]>();

jest.mock('@aws-sdk/client-cloudwatch', () => ({
	...jest.requireActual<object>('@aws-sdk/client-cloudwatch'),
	CloudWatchClient: jest.fn(() => ({
		send: mockSendMetric,
		middlewareStack: { add: jest.fn() },
	})),
}));
jest.mock('@aws-sdk/client-s3', () => ({
	...jest.requireActual<object>('@aws-sdk/client-s3'),
	S3Client: jest.fn(() => ({ send: mockSend })),
}));
jest.mock('@modules/aws/appConfig');
jest.mock('@modules/bigquery/bigquery');
jest.mock('@modules/stage');

const rows = [
	{
		as_of_date: '2026-12-10',
		invoice_due_since: '2025-11-10',
		breakdown: 'overall',
		category: 'All subscriptions',
		subscriptions_in_scope: 400,
		subscriptions_unresolved: 120,
		subscriptions_overdue: 50,
		subscriptions_overdue_known_gap: 40,
		subscriptions_overdue_other_violation: 10,
		subscriptions_with_coverage_gaps: 30,
	},
];

beforeEach(() => {
	jest.clearAllMocks();
	mockSend.mockResolvedValue(undefined);
	mockSendMetric.mockResolvedValue(undefined);
	jest.mocked(stageFromEnvironment).mockReturnValue('PROD');
	jest.mocked(loadConfig).mockResolvedValue({ gcpCredentials: 'fixture' });
	jest.mocked(runQueryWithStats).mockResolvedValue({
		rows,
		totalSlotMs: '54000000',
	});
});

it('publishes the per-run usage estimate and saves dated reports before latest', async () => {
	await handler();

	expect(runQueryWithStats).toHaveBeenCalledWith(
		undefined,
		'datatech-platform-prod',
		expect.stringContaining('DECLARE report_as_of DATE'),
	);
	expect(mockSendMetric).toHaveBeenCalledTimes(1);
	const metric = mockSendMetric.mock.calls[0]?.[0].input;
	expect(metric).toMatchObject({
		Namespace: 'guardian-rulebook',
		MetricData: [{ MetricName: 'EstimatedQueryCostUsd' }],
	});
	expect(metric?.MetricData?.[0]?.Value).toBeCloseTo(1.17);
	expect(mockSend.mock.calls.map(([command]) => command.input.Key)).toEqual([
		'PROD/reports/history/2026-12-10.json',
		'PROD/reports/history/2026-12-10.html',
		'PROD/reports/latest.json',
		'PROD/reports/latest.html',
	]);
	expect(mockSend.mock.calls[2]?.[0].input).toMatchObject({
		Bucket: 'gu-guardian-rulebook',
		ContentType: 'application/json',
	});
	const latestHtml = mockSend.mock.calls[3]?.[0].input;
	expect(latestHtml?.ContentType).toBe('text/html; charset=utf-8');
	expect(latestHtml?.Body).toContain(
		'15.00 slot-hours; ~$1.17 estimated compute cost',
	);
	const latestJsonBody = mockSend.mock.calls[2]?.[0].input.Body;
	const generatedAt =
		typeof latestJsonBody === 'string'
			? /"generatedAt": "([^"]+)"/.exec(latestJsonBody)?.[1]
			: undefined;
	expect(generatedAt).toMatch(/^\d{4}-\d{2}-\d{2}T.*Z$/);
	expect(latestHtml?.Body).toContain(`Generated at ${generatedAt}.`);
});

it.each([undefined, '-1'])(
	'reports unavailable usage (%s) without publishing a cost metric',
	async (totalSlotMs) => {
		jest.mocked(runQueryWithStats).mockResolvedValue({ rows, totalSlotMs });

		await handler();

		expect(mockSendMetric).not.toHaveBeenCalled();
		expect(mockSend.mock.calls[3]?.[0].input.Body).toContain(
			'Query usage: Unavailable',
		);
	},
);

it('still publishes the report when CloudWatch rejects the cost metric', async () => {
	mockSendMetric.mockRejectedValue(new Error('CloudWatch unavailable'));

	await handler();

	expect(mockSend.mock.calls[3]?.[0].input.Body).toContain('15.00 slot-hours');
});

it('skips a CODE run before loading credentials or accessing BigQuery', async () => {
	jest.mocked(stageFromEnvironment).mockReturnValue('CODE');

	await handler();
	expect(loadConfig).not.toHaveBeenCalled();
	expect(runQueryWithStats).not.toHaveBeenCalled();
	expect(mockSend).not.toHaveBeenCalled();
});

it('leaves the latest report untouched when the query fails', async () => {
	jest
		.mocked(runQueryWithStats)
		.mockRejectedValue(new Error('warehouse unavailable'));

	await expect(handler()).rejects.toThrow(
		'Could not read the Zuora aggregate report',
	);
	expect(mockSend).not.toHaveBeenCalled();
});

it('reports missing warehouse configuration without exposing the underlying error', async () => {
	jest.mocked(loadConfig).mockRejectedValueOnce(new Error('config contents'));

	await expect(handler()).rejects.toThrow(
		/^Could not load Guardian Rulebook warehouse configuration$/,
	);
	expect(buildAuthClient).not.toHaveBeenCalled();
});

it('distinguishes an authentication configuration failure from a query failure', async () => {
	jest
		.mocked(buildAuthClient)
		.mockRejectedValueOnce(new Error('credential contents'));

	await expect(handler()).rejects.toThrow(
		/^Could not configure Guardian Rulebook BigQuery authentication$/,
	);
	expect(runQueryWithStats).not.toHaveBeenCalled();
});
