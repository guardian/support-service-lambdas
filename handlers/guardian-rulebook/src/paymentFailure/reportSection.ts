import type { ReportSection } from '../renderReport';
import { paymentFailureReportSql } from './query';
import type { PaymentFailureReport } from './report';
import { subscriptionRules } from './rules';

const formatCount = (count: number | null) =>
	count === null ? '-' : count.toLocaleString('en-GB');

export function paymentFailureReportSection(
	report: PaymentFailureReport,
): ReportSection {
	const [rule] = subscriptionRules;
	const sql = paymentFailureReportSql
		.replace("CURRENT_DATE('Europe/London')", `DATE '${report.asOfDate}'`)
		.replace(
			'DATE_SUB(report_as_of, INTERVAL 13 MONTH)',
			`DATE '${report.invoiceDueSince}'`,
		);
	return {
		title: 'Zuora payment failure',
		summary: [
			`As of ${report.asOfDate}. Invoices due since ${report.invoiceDueSince}.`,
			rule.expectation,
			`${rule.knownGap.description} All other overdue cases are other violations.`,
			rule.coverage,
		],
		columns: [
			'Breakdown',
			'Category',
			'In scope',
			'Unresolved',
			'Overdue',
			'Known gap',
			'Other violations',
			'Coverage gaps',
		],
		rowHeaderColumn: 1,
		rows: report.rows.map((row) => [
			row.breakdown,
			row.category,
			formatCount(row.subscriptions_in_scope),
			formatCount(row.subscriptions_unresolved),
			formatCount(row.subscriptions_overdue),
			formatCount(row.subscriptions_overdue_known_gap),
			formatCount(row.subscriptions_overdue_other_violation),
			formatCount(row.subscriptions_with_coverage_gaps),
		]),
		note: 'Unrecognised category labels are grouped under Other (combined). Missing counts are not zeros.',
		sql,
	};
}
