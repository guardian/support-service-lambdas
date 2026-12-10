import type { QueryUsage } from '../queryUsage';
import { paymentFailureReportSql } from './query';
import type { PaymentFailureReport } from './report';

const escapeHtml = (value: string) =>
	value
		.replaceAll('&', '&amp;')
		.replaceAll('<', '&lt;')
		.replaceAll('>', '&gt;')
		.replaceAll('"', '&quot;')
		.replaceAll("'", '&#39;');

const formatCount = (count: number | null) =>
	count === null ? '-' : count.toLocaleString('en-GB');

export function renderPaymentFailureReport(
	report: PaymentFailureReport,
	bigQueryProject: string,
	queryUsage: QueryUsage | undefined,
): string {
	const reportSql = paymentFailureReportSql
		.replace("CURRENT_DATE('Europe/London')", `DATE '${report.asOfDate}'`)
		.replace(
			'DATE_SUB(report_as_of, INTERVAL 13 MONTH)',
			`DATE '${report.invoiceDueSince}'`,
		);
	const bigQueryUrl = `https://console.cloud.google.com/bigquery?project=${encodeURIComponent(bigQueryProject)}`;
	const tableRows = report.rows.map(
		(
			row,
		) => `<tr><td>${escapeHtml(row.breakdown)}</td><th scope="row">${escapeHtml(row.category)}</th>
<td>${formatCount(row.subscriptions_in_scope)}</td>
<td>${formatCount(row.subscriptions_unresolved)}</td>
<td>${formatCount(row.subscriptions_overdue)}</td>
<td>${formatCount(row.subscriptions_overdue_known_gap)}</td>
<td>${formatCount(row.subscriptions_overdue_other_violation)}</td>
<td>${formatCount(row.subscriptions_with_coverage_gaps)}</td></tr>`,
	);

	return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'">
<title>Guardian Rulebook: Zuora payment failure</title>
<style>
body { font: 1rem/1.5 system-ui, sans-serif; max-width: 70rem; margin: 2rem auto; padding: 0 1rem; }
table { border-collapse: collapse; width: 100%; margin-bottom: 1rem; }
th, td { border-bottom: 1px solid #bbb; padding: .5rem; text-align: left; }
pre { overflow: auto; padding: 1rem; background: #f2f2f2; }
</style>
</head>
<body>
<h1>Guardian Rulebook: Zuora payment failure</h1>
<p>As of ${escapeHtml(report.asOfDate)}. Invoices due since ${escapeHtml(report.invoiceDueSince)}.</p>
<p>Query usage: ${queryUsage ? `${queryUsage.slotHours.toFixed(2)} slot-hours; ~$${queryUsage.estimatedCostUsd.toFixed(2)} estimated compute cost (not actual billing)` : 'Unavailable'}.</p>
<p>Overdue means an unresolved payment failure older than 40 days. Overdue Direct Debit cases are a known gap, not an allowed exception. All other overdue cases are other violations.</p>
<table>
<thead><tr><th>Breakdown</th><th>Category</th><th>In scope</th><th>Unresolved</th><th>Overdue</th><th>Known gap</th><th>Other violations</th><th>Coverage gaps</th></tr></thead>
<tbody>${tableRows.join('\n')}</tbody>
</table>
<p>Unrecognised category labels are grouped under Other (combined). Missing counts are not zeros.</p>
<p><a href="${escapeHtml(bigQueryUrl)}">Open BigQuery</a> and paste the SQL below to check the same observation window with your own warehouse access.</p>
<details><summary>Aggregate SQL to copy</summary><pre>${escapeHtml(reportSql)}</pre></details>
</body>
</html>`;
}
