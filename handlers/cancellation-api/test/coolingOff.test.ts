import dayjs from 'dayjs';
import { earliestCoolingOffBackdate } from '../src/cancel/cancellationRules/coolingOff/digitalCoolingOff';
import { getAdjacentInvoicePairs } from '../src/cancel/cancellationRules/coolingOff/getAdjacentInvoicePairs';
import { getAnnualRenewalDates } from '../src/cancel/cancellationRules/coolingOff/getAnnualRenewalDates';
import { getDiscountExpiryDates } from '../src/cancel/cancellationRules/coolingOff/getDiscountExpiryDates';
import type { RecentInvoiceSummary } from '../src/cancel/getRecentInvoiceSummary';
import { subscriptionInvoiceItemSchema } from '../src/refund/subscriptionInvoiceItem';

type BillCharge = {
	start: string;
	end: string;
	product?: string;
	amount?: number;
	discount?: number;
	creditName?: string;
	appliedTo?: string;
};

type Bill = BillCharge & {
	invoiceDate?: string;
	balance?: number;
	extraCharges?: BillCharge[];
};

function invoiceSummary(bills: Bill[]): RecentInvoiceSummary {
	const invoices = bills.map((bill, index) => ({
		id: `invoice-${index}`,
		amount: [bill, ...(bill.extraCharges ?? [])].reduce(
			(total, line) => total + (line.amount ?? 10) - (line.discount ?? 0),
			0,
		),
		balance: bill.balance ?? 0,
		invoiceDate: dayjs.utc(bill.invoiceDate ?? bill.start),
	}));
	return {
		subscriptionInvoiceItems: bills.flatMap((bill, index) =>
			[bill, ...(bill.extraCharges ?? [])].flatMap((line, lineIndex) => {
				const charge = {
					Id: `item-${index}-${lineIndex}`,
					InvoiceId: `invoice-${index}`,
					ChargeDate: bill.invoiceDate ?? bill.start,
					ServiceStartDate: line.start,
					ServiceEndDate: line.end,
					ProductName: line.product ?? 'Supporter Plus',
					ChargeAmount: line.amount ?? 10,
					TaxAmount: 0,
				};
				return [
					charge,
					...(line.discount === undefined
						? []
						: [
								{
									...charge,
									Id: `credit-${index}-${lineIndex}`,
									ProductName: 'Discounts',
									ChargeName: line.creditName,
									ChargeAmount: -line.discount,
									AppliedToInvoiceItemId: line.appliedTo ?? charge.Id,
								},
							]),
				].map((item) => subscriptionInvoiceItemSchema.parse(item));
			}),
		),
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
	const evidence = getAdjacentInvoicePairs(invoiceSummary(bills));
	return earliestCoolingOffBackdate(
		[
			existingDate ? dayjs.utc(existingDate) : undefined,
			...getAnnualRenewalDates(evidence),
			...getDiscountExpiryDates(evidence),
		],
		dayjs.utc(today),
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

it('dates a billed annual renewal from the matching charge instead of an earlier catch-up charge', () => {
	expect(
		coolingOffDate([
			priorYear,
			{
				...currentYear,
				extraCharges: [{ start: '2025-05-20', end: '2025-05-31' }],
			},
		]),
	).toBe(currentYear.start);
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

it('detects discount expiry without requiring adjacent service periods', () => {
	expect(
		coolingOffDate([
			{
				...priorMonth,
				end: '2025-05-30',
				discount: 5,
			},
			currentMonth,
		]),
	).toBe(currentMonth.start);
});

it.each([false, true])(
	'ignores other products’ discounts when assessing S+ discount expiry (S+ expiry: %s)',
	(supporterPlusExpiry) => {
		const discountedOtherProduct = { product: 'Digital Pack', discount: 3 };
		const bills = [
			{
				...priorMonth,
				discount: supporterPlusExpiry ? 5 : undefined,
				extraCharges: [{ ...priorMonth, ...discountedOtherProduct }],
			},
			{
				...currentMonth,
				extraCharges: [{ ...currentMonth, ...discountedOtherProduct }],
			},
		];
		expect(coolingOffDate(bills)).toBe(
			supporterPlusExpiry ? currentMonth.start : undefined,
		);
	},
);

it('rejects unresolved discount links even when the invoice pair is outside cooling-off', () => {
	expect(() =>
		coolingOffDate(
			[{ ...priorMonth, discount: 5, appliedTo: 'another-item' }, currentMonth],
			{ today: '2025-06-16' },
		),
	).toThrow('Cannot resolve discount credit-0-0 to a product via another-item');
});

it('rejects broken links even after all billed products have a confirmed discount', () => {
	expect(() =>
		coolingOffDate([
			{
				...priorMonth,
				discount: 5,
				extraCharges: [
					{ ...priorMonth, product: 'Digital Pack', discount: 3 },
					{
						...priorMonth,
						discount: 3,
						appliedTo: 'another-item',
					},
				],
			},
			currentMonth,
		]),
	).toThrow('Cannot resolve discount credit-0-2 to a product via another-item');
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

it('finds discount expiry across an intervening bill for another product', () => {
	expect(
		coolingOffDate([
			{ start: '2025-04-01', end: '2025-04-30', discount: 5 },
			{ ...priorMonth, product: 'Digital Pack' },
			currentMonth,
		]),
	).toBe(currentMonth.start);
});

it('does not read a same-start discounted rebill as discount expiry', () => {
	expect(
		coolingOffDate([
			{
				...currentMonth,
				invoiceDate: '2025-06-01T12:58:02Z',
				discount: 5,
			},
			{ ...currentMonth, invoiceDate: '2025-06-01T12:57:05Z' },
		]),
	).toBeUndefined();
});

it('does not let a pre-switch bill hide expiry on the destination product', () => {
	expect(
		coolingOffDate([
			currentMonth,
			{
				...priorMonth,
				invoiceDate: '2025-05-01T12:58:02Z',
				discount: 5,
				extraCharges: [{ ...priorMonth, product: 'Contributor', amount: -2 }],
			},
			{
				...priorMonth,
				invoiceDate: '2025-05-01T12:57:05Z',
				product: 'Contributor',
			},
		]),
	).toBe(currentMonth.start);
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
