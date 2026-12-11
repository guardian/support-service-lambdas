import { buildPaymentFailureReport } from '../src/paymentFailure/report';
import { paymentFailureReportSection } from '../src/paymentFailure/reportSection';
import { renderReport } from '../src/renderReport';

const counts = {
	as_of_date: { value: '2026-12-10' },
	invoice_due_since: { value: '2025-11-10' },
	subscriptions_in_scope: 400,
	subscriptions_unresolved: 120,
	subscriptions_overdue: 50,
	subscriptions_overdue_known_gap: 36,
	subscriptions_overdue_other_violation: 14,
	subscriptions_with_coverage_gaps: 30,
};
const overall = {
	...counts,
	breakdown: 'overall',
	category: 'All subscriptions',
};

it('publishes only aggregate rows and combines unfamiliar product labels', () => {
	const report = buildPaymentFailureReport([
		overall,
		{
			...counts,
			breakdown: 'product',
			category: 'Tier Three',
			subscriptions_in_scope: 240,
			subscriptions_unresolved: 70,
			subscriptions_overdue: 30,
			subscriptions_overdue_known_gap: 30,
			subscriptions_overdue_other_violation: 0,
			subscriptions_with_coverage_gaps: 2,
		},
		{
			...counts,
			breakdown: 'product',
			category: 'customer@example.invalid',
			subscriptions_in_scope: 80,
			subscriptions_unresolved: 25,
			subscriptions_overdue: 10,
			subscriptions_overdue_known_gap: 6,
			subscriptions_overdue_other_violation: 4,
			subscriptions_with_coverage_gaps: 28,
		},
		{
			...counts,
			breakdown: 'product',
			category: 'unrecognised product',
			subscriptions_in_scope: 80,
			subscriptions_unresolved: 25,
			subscriptions_overdue: 10,
			subscriptions_overdue_known_gap: 0,
			subscriptions_overdue_other_violation: 10,
			subscriptions_with_coverage_gaps: 0,
		},
	]);
	expect(report.rows.map(({ category }) => category)).toEqual([
		'All subscriptions',
		'Tier Three',
		'Other',
	]);
	expect(report.rows[1]?.subscriptions_with_coverage_gaps).toBeNull();
	expect(report.rows[2]).toMatchObject({
		subscriptions_overdue: 20,
		subscriptions_overdue_known_gap: 6,
		subscriptions_overdue_other_violation: 14,
	});
	const html = renderReport(
		[paymentFailureReportSection(report)],
		'datatech-platform-prod',
		undefined,
		'2026-12-10T12:00:00.000Z',
	);
	expect(html).toContain(
		'https://console.cloud.google.com/bigquery?project=datatech-platform-prod',
	);
	expect(html).toContain('DEFAULT DATE &#39;2026-12-10&#39;');
	expect(html).not.toContain('customer@example.invalid');
	expect(JSON.stringify(report)).not.toContain('customer@example.invalid');
});

it('publishes small known gap and other violation counts in JSON and HTML', () => {
	const report = buildPaymentFailureReport([
		{
			...overall,
			subscriptions_in_scope: 3,
			subscriptions_unresolved: 2,
			subscriptions_overdue: 1,
			subscriptions_overdue_known_gap: 1,
			subscriptions_overdue_other_violation: 0,
			subscriptions_with_coverage_gaps: 1,
		},
		{
			...counts,
			breakdown: 'product',
			category: 'Patron',
			subscriptions_in_scope: 3,
			subscriptions_unresolved: 2,
			subscriptions_overdue: 1,
			subscriptions_overdue_known_gap: 1,
			subscriptions_overdue_other_violation: 0,
			subscriptions_with_coverage_gaps: 0,
		},
		{
			...counts,
			breakdown: 'payment_method',
			category: 'Direct Debit',
			subscriptions_in_scope: null,
			subscriptions_unresolved: 2,
			subscriptions_overdue: 1,
			subscriptions_overdue_known_gap: 1,
			subscriptions_overdue_other_violation: 0,
			subscriptions_with_coverage_gaps: null,
		},
	]);
	expect(
		report.rows.map((row) => [
			row.category,
			row.subscriptions_overdue_known_gap,
			row.subscriptions_overdue_other_violation,
		]),
	).toEqual([
		['All subscriptions', 1, 0],
		['Patron', 1, 0],
		['Direct Debit', 1, 0],
	]);
	const html = renderReport(
		[paymentFailureReportSection(report)],
		'datatech-platform-prod',
		undefined,
		'2026-12-10T12:00:00.000Z',
	);
	expect(html).toContain('<th scope="row">Patron</th>');
	expect(html).toContain('<th scope="row">Direct Debit</th>');
	expect(html).toContain('<th>Known gap</th><th>Other violations</th>');
});

it('renders independent rule sections in the same HTML document', () => {
	const html = renderReport(
		[
			paymentFailureReportSection(buildPaymentFailureReport([overall])),
			{
				title: 'Another <rule>',
				summary: [],
				columns: ['Category'],
				rowHeaderColumn: 0,
				rows: [['Pass']],
			},
		],
		'datatech-platform-prod',
		undefined,
		'2026-12-10T12:00:00.000Z',
	);
	expect(html.match(/<!doctype html>/g)).toHaveLength(1);
	expect(html).toContain('<h2>Zuora payment failure</h2>');
	expect(html).toContain('<h2>Another &lt;rule&gt;</h2>');
	expect(html).toContain('<th scope="row">Pass</th>');
});

it('rejects an overdue split that does not account for all violations', () => {
	expect(() =>
		buildPaymentFailureReport([
			{ ...overall, subscriptions_overdue_other_violation: 0 },
		]),
	).toThrow('unexpected report schema');
});

it('rejects query results carrying unexpected customer-level fields', () => {
	expect(() =>
		buildPaymentFailureReport([
			{ ...overall, subscription_name: 'not-for-export' },
		]),
	).toThrow('unexpected report schema');
});
