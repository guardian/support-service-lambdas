import dayjs from 'dayjs';
import { earliestCoolingOffBackdate } from '../src/cancel/cancellationRules/coolingOff/digitalCoolingOff';
import { getAdjacentInvoicePairs } from '../src/cancel/cancellationRules/coolingOff/getAdjacentInvoicePairs';
import { getAnnualRenewalDates } from '../src/cancel/cancellationRules/coolingOff/getAnnualRenewalDates';
import { getDiscountExpiryDates } from '../src/cancel/cancellationRules/coolingOff/getDiscountExpiryDates';
import type { RecentInvoiceSummary } from '../src/cancel/getRecentInvoiceSummary';
import { subscriptionInvoiceItemSchema } from '../src/refund/subscriptionInvoiceItem';

type Bill = {
	start: string;
	end: string;
	invoiceDate?: string;
	balance?: number;
	product?: string;
	amount?: number;
	discount?: number;
	creditName?: string;
	appliedTo?: string;
};

function invoiceSummary(bills: Bill[]): RecentInvoiceSummary {
	const invoices = bills.map((bill, index) => ({
		id: `invoice-${index}`,
		amount: (bill.amount ?? 10) - (bill.discount ?? 0),
		balance: bill.balance ?? 0,
		invoiceDate: dayjs(bill.invoiceDate ?? bill.start),
	}));
	return {
		subscriptionInvoiceItems: bills.flatMap((bill, index) => {
			const charge = {
				Id: `item-${index}`,
				InvoiceId: `invoice-${index}`,
				ChargeDate: bill.invoiceDate ?? bill.start,
				ServiceStartDate: bill.start,
				ServiceEndDate: bill.end,
				ProductName: bill.product ?? 'Supporter Plus',
				ChargeAmount: bill.amount ?? 10,
				TaxAmount: 0,
			};
			return [
				charge,
				...(bill.discount === undefined
					? []
					: [
							{
								...charge,
								Id: `credit-${index}`,
								ProductName: 'Discounts',
								ChargeName: bill.creditName,
								ChargeAmount: -bill.discount,
								AppliedToInvoiceItemId: bill.appliedTo ?? charge.Id,
							},
						]),
			].map((item) => subscriptionInvoiceItemSchema.parse(item));
		}),
		postedInvoices: invoices,
	};
}

function coolingOffDate(
	bills: Bill[],
	{
		today = '2025-06-10',
		existingDate,
	}: {
		today?: string;
		existingDate?: string;
	} = {},
) {
	const evidence = getAdjacentInvoicePairs(
		invoiceSummary(bills),
		'Supporter Plus',
	);
	return earliestCoolingOffBackdate(
		[
			existingDate ? dayjs(existingDate) : undefined,
			...getAnnualRenewalDates(evidence),
			...getDiscountExpiryDates(evidence),
		],
		dayjs(today),
	)?.format('YYYY-MM-DD');
}

const priorMonth = { start: '2025-05-01', end: '2025-05-31' };
const currentMonth = { start: '2025-06-01', end: '2025-06-30' };
const priorYear = { start: '2024-06-01', end: '2025-05-31' };
const currentYear = { start: '2025-06-01', end: '2026-05-31' };

it('picks the earliest calendar day and keeps the first candidate on that day', () => {
	const first = dayjs('2025-06-01T18:00:00');
	expect(
		earliestCoolingOffBackdate(
			[dayjs('2025-06-02'), first, dayjs('2025-06-01T09:00:00')],
			dayjs('2025-06-10'),
		),
	).toBe(first);
});

it.each([
	['2025-05-31', undefined],
	['2025-06-15', '2025-06-01'],
	['2025-06-16', undefined],
])('evaluates a consecutive annual renewal on %s', (today, expected) => {
	expect(
		coolingOffDate([priorYear, { ...currentYear, invoiceDate: '2025-06-03' }], {
			today,
		}),
	).toBe(expected);
});

it('does not open a renewal window for the first annual bill after a monthly period', () => {
	expect(coolingOffDate([priorMonth, currentYear])).toBeUndefined();
});

it('does not treat annual periods separated by a gap as a renewal', () => {
	expect(
		coolingOffDate([{ ...priorYear, end: '2025-05-30' }, currentYear]),
	).toBeUndefined();
});

it.each([
	{ previous: { discount: 10 }, current: {} },
	{ previous: {}, current: { discount: 15 } },
])(
	'allows a positive annual plan charge even when discounts make the invoice zero or negative ($previous/$current)',
	({ previous, current }) => {
		expect(
			coolingOffDate([
				{ ...priorYear, ...previous },
				{ ...currentYear, ...current },
			]),
		).toBe(currentYear.start);
	},
);

it('does not treat a £0 plan charge as a billed annual renewal', () => {
	expect(
		coolingOffDate([priorYear, { ...currentYear, amount: 0 }]),
	).toBeUndefined();
});

it('opens a renewal window even if both annual bills have an outstanding balance', () => {
	expect(
		coolingOffDate([
			{ ...priorYear, balance: 10 },
			{ ...currentYear, balance: 10 },
		]),
	).toBe(currentYear.start);
});

it.each([5, 10])(
	'recognises expiry of a linked discount worth %s from the billed service start',
	(discount) => {
		const bills = [
			{ ...priorMonth, discount },
			{ ...currentMonth, invoiceDate: '2025-06-03', balance: 10 },
		];
		expect(coolingOffDate(bills, { today: '2025-06-15' })).toBe('2025-06-01');
		expect(coolingOffDate(bills, { today: '2025-06-16' })).toBeUndefined();
	},
);

it('does not open a discount-expiry window for service billed in advance', () => {
	expect(
		coolingOffDate(
			[
				{ ...priorMonth, discount: 5 },
				{ ...currentMonth, invoiceDate: '2025-05-30' },
			],
			{ today: '2025-05-31' },
		),
	).toBeUndefined();
});

it.each([
	{
		scenario: 'another discount follows',
		previous: {},
		current: { discount: 3 },
	},
	{
		scenario: 'the previous discount was a holiday credit',
		previous: { creditName: 'Holiday Credit' },
		current: {},
	},
	{
		scenario: 'the previous discount was a delivery credit',
		previous: { creditName: 'Delivery-problem credit' },
		current: {},
	},
	{
		scenario: 'the current invoice is for a different product',
		previous: {},
		current: { product: 'Digital Pack' },
	},
])('does not infer offer expiry when $scenario', ({ previous, current }) => {
	expect(
		coolingOffDate([
			{ ...priorMonth, discount: 5, ...previous },
			{ ...currentMonth, ...current },
		]),
	).toBeUndefined();
});

it('detects discount expiry at subscription level without requiring adjacent service periods', () => {
	expect(
		coolingOffDate([
			{
				...priorMonth,
				end: '2025-05-30',
				discount: 5,
				appliedTo: 'another-item',
			},
			currentMonth,
		]),
	).toBe(currentMonth.start);
});

it('opens a discount-expiry window even if both bills have an outstanding balance', () => {
	expect(
		coolingOffDate([
			{ ...priorMonth, discount: 5, balance: 5 },
			{ ...currentMonth, balance: 10 },
		]),
	).toBe(currentMonth.start);
});

it('does not infer offer expiry from the first bill alone', () => {
	expect(coolingOffDate([currentMonth])).toBeUndefined();
});

it.each([
	['2025-05-31', undefined],
	['2025-06-01', '2025-06-01'],
	['2025-06-15', '2025-06-01'],
	['2025-06-16', undefined],
])(
	'uses the customer acceptance date for first-payment cooling-off on %s',
	(today, expected) => {
		expect(
			earliestCoolingOffBackdate([dayjs('2025-06-01')], dayjs(today))?.format(
				'YYYY-MM-DD',
			),
		).toBe(expected);
	},
);

it('skips credit-only invoices without losing evidence of discount expiry', () => {
	expect(
		coolingOffDate([
			{ ...priorMonth, discount: 5 },
			{ start: '2025-05-15', end: '2025-05-15', amount: -3 },
			currentMonth,
		]),
	).toBe(currentMonth.start);
});

it('does not match discount expiry across an intervening bill for another product', () => {
	expect(
		coolingOffDate([
			{ start: '2025-04-01', end: '2025-04-30', discount: 5 },
			{ ...priorMonth, product: 'Digital Pack' },
			currentMonth,
		]),
	).toBeUndefined();
});

it('does not move an upgrade backdate to an earlier RC bill', () => {
	expect(
		coolingOffDate(
			[{ ...priorMonth, discount: 5, product: 'Contributor' }, currentMonth],
			{ existingDate: '2025-06-10' },
		),
	).toBe('2025-06-10');
});

it('keeps the earliest qualifying backdate ahead of a later upgrade', () => {
	expect(
		coolingOffDate([{ ...priorMonth, discount: 5 }, currentMonth], {
			existingDate: '2025-06-10',
		}),
	).toBe('2025-06-01');
});
