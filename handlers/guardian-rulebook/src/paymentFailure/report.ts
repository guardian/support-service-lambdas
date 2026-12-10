import { z } from 'zod';
import { subscriptionRules } from './rules';

const date = z.union([
	z.iso.date(),
	z.object({ value: z.iso.date() }).transform(({ value }) => value),
]);
const count = z.int().nonnegative();
const reportRowSchema = z
	.strictObject({
		as_of_date: date,
		invoice_due_since: date,
		breakdown: z.enum(['overall', 'product', 'payment_method']),
		category: z.string(),
		subscriptions_in_scope: count.nullable(),
		subscriptions_unresolved: count,
		subscriptions_overdue: count,
		subscriptions_overdue_known_gap: count,
		subscriptions_overdue_other_violation: count,
		subscriptions_with_coverage_gaps: count.nullable(),
	})
	.refine((row) => {
		if (
			row.subscriptions_overdue > row.subscriptions_unresolved ||
			row.subscriptions_overdue_known_gap +
				row.subscriptions_overdue_other_violation !==
				row.subscriptions_overdue
		) {
			return false;
		}
		const scope = row.subscriptions_in_scope;
		const gaps = row.subscriptions_with_coverage_gaps;
		return row.breakdown === 'payment_method'
			? scope === null && gaps === null
			: scope !== null &&
					gaps !== null &&
					scope >= row.subscriptions_unresolved &&
					scope >= gaps;
	});

type ReportRow = z.infer<typeof reportRowSchema>;
type Breakdown = Exclude<ReportRow['breakdown'], 'overall'>;

const publicLabels: Record<Breakdown, ReadonlySet<string>> = {
	product: new Set([
		'Contributor',
		'Supporter Plus',
		'Newspaper Voucher',
		'Digital Pack',
		'Newspaper Digital Voucher',
		'Guardian Ad-Lite',
		'Newspaper Delivery',
		'Supporter',
		'Newspaper - National Delivery',
		'Guardian Weekly - Domestic',
		'Guardian Weekly - ROW',
		'Unknown product',
		'Multiple products',
	]),
	payment_method: new Set([
		'Direct Debit',
		'Card',
		'PayPal',
		'No payment record',
		'Unknown payment method',
	]),
};

function publicBreakdown(rows: ReportRow[], breakdown: Breakdown): ReportRow[] {
	const selected = rows
		.filter((row) => row.breakdown === breakdown)
		.map((row) => ({ ...row, subscriptions_with_coverage_gaps: null }));
	const recognised = selected.filter((row) =>
		publicLabels[breakdown].has(row.category),
	);
	const [first, ...rest] = selected.filter(
		(row) => !publicLabels[breakdown].has(row.category),
	);
	if (!first) {
		return recognised;
	}

	const combined = rest.reduce<ReportRow>(
		(total, row) => ({
			...total,
			subscriptions_in_scope:
				total.subscriptions_in_scope === null
					? null
					: total.subscriptions_in_scope + (row.subscriptions_in_scope ?? 0),
			subscriptions_unresolved:
				total.subscriptions_unresolved + row.subscriptions_unresolved,
			subscriptions_overdue:
				total.subscriptions_overdue + row.subscriptions_overdue,
			subscriptions_overdue_known_gap:
				total.subscriptions_overdue_known_gap +
				row.subscriptions_overdue_known_gap,
			subscriptions_overdue_other_violation:
				total.subscriptions_overdue_other_violation +
				row.subscriptions_overdue_other_violation,
		}),
		{ ...first, category: 'Other (combined)' },
	);
	return [...recognised, combined];
}

export function buildPaymentFailureReport(rawRows: unknown) {
	const parsed = z.array(reportRowSchema).safeParse(rawRows);
	if (!parsed.success) {
		throw new Error('BigQuery returned an unexpected report schema');
	}
	const rows = parsed.data;
	const totals = rows.filter((row) => row.breakdown === 'overall');
	const [overall] = totals;
	if (
		totals.length !== 1 ||
		!overall ||
		rows.some(
			(row) =>
				row.as_of_date !== overall.as_of_date ||
				row.invoice_due_since !== overall.invoice_due_since,
		)
	) {
		throw new Error('BigQuery returned inconsistent report dates or totals');
	}

	return {
		ruleId: subscriptionRules[0].id,
		asOfDate: overall.as_of_date,
		invoiceDueSince: overall.invoice_due_since,
		rows: [
			{ ...overall, category: 'All subscriptions' },
			...publicBreakdown(rows, 'product'),
			...publicBreakdown(rows, 'payment_method'),
		],
	};
}

export type PaymentFailureReport = ReturnType<typeof buildPaymentFailureReport>;
