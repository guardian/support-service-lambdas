import dayjs from 'dayjs';
import { getIfDefined } from '@modules/nullAndUndefined';
import { zuoraSubscriptionSchema } from '@modules/zuora/types';
import supporterPlusJson from '../../product-switch-api/test/fixtures/already-switched-subscription.json';
import type { RecentInvoiceSummary } from '../src/cancel/cancellationDates';
import { getCoolingOffDate } from '../src/cancel/cancellationRules/coolingOff';
import { subscriptionInvoiceItemSchema } from '../src/refund/subscriptionInvoiceItem';

const subscription = {
	...zuoraSubscriptionSchema.parse(supporterPlusJson),
	contractEffectiveDate: new Date('2024-01-01'),
	subscriptionStartDate: new Date('2024-01-01'),
	customerAcceptanceDate: new Date('2024-01-01'),
};
const plan = getIfDefined(
	subscription.ratePlans.find(
		({ productName }) => productName === 'Supporter Plus',
	),
	'Missing S+ fixture plan',
);
const charge = getIfDefined(
	plan.ratePlanCharges[0],
	'Missing S+ fixture charge',
);
const matchesSupporterPlus = (name: string) => name === 'Supporter Plus';

function withDiscounts(
	...discounts: Array<[start: string, months: number, percent: number]>
) {
	return {
		...subscription,
		ratePlans: [
			plan,
			{
				...plan,
				productName: 'Discounts',
				ratePlanCharges: discounts.map(
					([start, months, discountPercentage]) => ({
						...charge,
						model: 'DiscountPercentage',
						discountPercentage,
						upToPeriods: months,
						upToPeriodsType: 'Months',
						effectiveStartDate: new Date(start),
					}),
				),
			},
		],
	};
}

function summary(
	...periods: Array<
		[start: string, end: string, billDate?: string, product?: string]
	>
): RecentInvoiceSummary {
	return {
		subscriptionInvoiceItems: periods.map(
			([start, end, billDate, product], index) =>
				subscriptionInvoiceItemSchema.parse({
					Id: `item-${index}`,
					InvoiceId: `invoice-${index}`,
					ChargeDate: billDate ?? start,
					ServiceStartDate: start,
					ServiceEndDate: end,
					ProductName: product ?? 'Supporter Plus',
					ChargeAmount: 10,
					TaxAmount: 0,
				}),
		),
		postedInvoices: periods.map(([start, , billDate], index) => ({
			id: `invoice-${index}`,
			amount: 10,
			balance: 0,
			invoiceDate: dayjs(billDate ?? start),
		})),
	};
}

it('does not move an upgrade backdate to an earlier RC invoice', async () => {
	const getSubscriptionHistory = jest.fn(() =>
		Promise.resolve(withDiscounts(['2024-04-01', 2, 50])),
	);
	const date = await getCoolingOffDate({
		today: dayjs('2024-06-12'),
		existingDate: dayjs('2024-06-10'),
		summary: summary(
			['2024-06-01', '2024-06-09', '2024-06-01', 'Contributor'],
			['2024-06-10', '2024-07-09'],
		),
		checkAnnualRenewal: false,
		ratePlanId: plan.id,
		periodMonths: 1,
		matchesProduct: matchesSupporterPlus,
		getSubscriptionHistory,
	});
	expect(date?.format('YYYY-MM-DD')).toBe('2024-06-10');
	expect(getSubscriptionHistory).not.toHaveBeenCalled();
});

it.each([
	['Supporter Plus', '2025-06-15', '2025-06-01'],
	['Digital Pack', '2025-06-15', '2025-06-01'],
	['Digital Pack', '2025-06-16', undefined],
])(
	'applies the annual renewal window for %s on %s',
	async (product, today, expected) => {
		const getSubscriptionHistory = jest.fn(() => Promise.resolve(subscription));
		const date = await getCoolingOffDate({
			today: dayjs(today),
			existingDate: undefined,
			summary: summary(
				['2024-06-01', '2025-05-31', undefined, product],
				['2025-06-01', '2026-05-31', undefined, product],
			),
			checkAnnualRenewal: true,
			ratePlanId: plan.id,
			periodMonths: 12,
			matchesProduct: (name) => name === product,
			getSubscriptionHistory,
		});
		expect(date?.format('YYYY-MM-DD')).toBe(expected);
		expect(getSubscriptionHistory).not.toHaveBeenCalled();
	},
);

it.each([
	{
		name: 'first annual bill after a monthly period',
		previousStart: '2025-05-01',
		checkAnnualRenewal: true,
	},
	{
		name: 'annual billing without auto-renewal',
		previousStart: '2024-06-01',
		checkAnnualRenewal: false,
	},
])(
	'does not open renewal cooling-off for $name',
	async ({ previousStart, checkAnnualRenewal }) => {
		const date = await getCoolingOffDate({
			today: dayjs('2025-06-10'),
			existingDate: undefined,
			summary: summary(
				[previousStart, '2025-05-31'],
				['2025-06-01', '2026-05-31'],
			),
			checkAnnualRenewal,
			ratePlanId: plan.id,
			periodMonths: 12,
			matchesProduct: matchesSupporterPlus,
			getSubscriptionHistory: () => Promise.resolve(subscription),
		});
		expect(date).toBeUndefined();
	},
);

it('backdates to the earliest qualifying period, ahead of a later upgrade date', async () => {
	const getSubscriptionHistory = jest.fn(() =>
		Promise.resolve(withDiscounts(['2024-04-01', 2, 50])),
	);
	const date = await getCoolingOffDate({
		today: dayjs('2024-06-12'),
		existingDate: dayjs('2024-06-10'),
		summary: summary(
			['2024-05-01', '2024-05-31'],
			['2024-06-01', '2024-06-30', '2024-06-02'],
			['2024-06-10', '2024-07-09'],
		),
		checkAnnualRenewal: false,
		ratePlanId: plan.id,
		periodMonths: 1,
		matchesProduct: matchesSupporterPlus,
		getSubscriptionHistory,
	});
	expect(date?.format('YYYY-MM-DD')).toBe('2024-06-01');
	expect(getSubscriptionHistory).toHaveBeenCalledTimes(1);
});

it.each([
	{
		name: 'retention offers run back to back',
		firstStart: '2024-04-01',
		percent: 50,
		summary: summary(
			['2024-05-01', '2024-05-31'],
			['2024-06-01', '2024-06-30'],
		),
		expected: undefined,
	},
	{
		name: 'first payment after an initial free offer is still discounted',
		firstStart: '2024-01-01',
		percent: 100,
		summary: summary(['2024-06-01', '2024-06-30']),
		expected: '2024-06-01',
	},
])(
	'handles the offer window when $name',
	async ({ firstStart, percent, summary, expected }) => {
		const date = await getCoolingOffDate({
			today: dayjs('2024-06-10'),
			existingDate: undefined,
			summary,
			checkAnnualRenewal: false,
			ratePlanId: plan.id,
			periodMonths: 1,
			matchesProduct: matchesSupporterPlus,
			getSubscriptionHistory: () =>
				Promise.resolve(
					withDiscounts(
						[firstStart, firstStart === '2024-01-01' ? 5 : 2, percent],
						['2024-06-01', 1, 50],
					),
				),
		});
		expect(date?.format('YYYY-MM-DD')).toBe(expected);
	},
);
