import dayjs from 'dayjs';
import { GuardianSubscriptionParser } from '@modules/guardian-subscription/guardianSubscriptionParser';
import { generateProductCatalog } from '@modules/product-catalog/generateProductCatalog';
import { subscriptionNumberSchema } from '@modules/zuora/identifiers';
import { zuoraSubscriptionSchema } from '@modules/zuora/types';
import { ZuoraClient } from '@modules/zuora/zuoraClient';
import { zuoraCatalogSchema } from '@modules/zuora-catalog/zuoraCatalogSchema';
import zuoraCatalogJson from '../../../modules/zuora-catalog/test/fixtures/catalog-prod.json';
import supporterPlusJson from '../../product-switch-api/test/fixtures/already-switched-subscription.json';
import subscriptionJson from '../../product-switch-api/test/fixtures/subscription.json';
import {
	getPaidPeriodEnd,
	getRecentInvoiceSummary,
} from '../src/cancel/cancellationDates';
import { supporterPlus } from '../src/cancel/cancellationRules/supporterPlus';
import { getCurrentCancellationPlan } from '../src/cancel/getCurrentCancellationPlan';

const now = dayjs('2026-12-02T14:00:00');
const today = now.startOf('day');

it.each([true, false])(
	'returns the two latest posted invoices and retains all subscription items (posted: %s)',
	async (hasPostedInvoices) => {
		const client = new ZuoraClient({
			getAuthorisation: () =>
				Promise.reject(new Error('Unexpected Zuora request')),
		});
		const items = [
			{
				Id: 'item-1',
				InvoiceId: 'previous',
				ChargeDate: '2026-11-01T00:00:00',
				ChargeAmount: 10,
				TaxAmount: 0,
			},
			{
				Id: 'item-2',
				InvoiceId: 'latest',
				ChargeDate: '2026-12-01T00:00:00',
				ChargeAmount: 10,
				TaxAmount: 0,
			},
			{
				Id: 'item-3',
				InvoiceId: 'oldest',
				ChargeDate: '2026-10-01T00:00:00',
				ChargeAmount: 10,
				TaxAmount: 0,
			},
		];
		const post = jest
			.spyOn(client, 'post')
			.mockResolvedValueOnce({
				done: true,
				records: items,
			})
			.mockResolvedValueOnce({
				done: true,
				records: hasPostedInvoices
					? [
							{
								Id: 'oldest',
								Amount: 10,
								Balance: 10,
								InvoiceDate: dayjs('2026-10-01'),
							},
							{
								Id: 'latest',
								Amount: 10,
								Balance: 0,
								InvoiceDate: dayjs('2026-12-01'),
							},
							{
								Id: 'previous',
								Amount: 10,
								Balance: 0,
								InvoiceDate: dayjs('2026-11-01'),
							},
						]
					: [],
			});
		await expect(
			getRecentInvoiceSummary(
				client,
				subscriptionNumberSchema.parse('A-S123'),
				today,
			),
		).resolves.toEqual({
			subscriptionInvoiceItems: items.map((item) => ({
				...item,
				ChargeAmount: 1000,
			})),
			latestInvoice: hasPostedInvoices
				? {
						id: 'latest',
						amount: 10,
						balance: 0,
						invoiceDate: dayjs('2026-12-01'),
					}
				: undefined,
			previousInvoice: hasPostedInvoices
				? {
						id: 'previous',
						amount: 10,
						balance: 0,
						invoiceDate: dayjs('2026-11-01'),
					}
				: undefined,
		});
		expect(post).toHaveBeenCalledTimes(2);
	},
);

describe('Supporter Plus cancellation rule', () => {
	const catalogue = zuoraCatalogSchema.parse(zuoraCatalogJson);
	const subscriptionParser = new GuardianSubscriptionParser(
		catalogue,
		generateProductCatalog(catalogue),
	);
	const monthlyPlan = getCurrentCancellationPlan(
		{ subscriptionParser },
		zuoraSubscriptionSchema.parse(supporterPlusJson),
		dayjs('2024-06-10'),
	);
	if (
		monthlyPlan?.productKey !== 'SupporterPlus' ||
		monthlyPlan.productRatePlanKey !== 'Monthly'
	) {
		throw new Error('Expected a monthly S+ fixture');
	}
	const plan = (chargedThroughDate: Date | null) => ({
		...monthlyPlan,
		ratePlanCharges: {
			...monthlyPlan.ratePlanCharges,
			Subscription: {
				...monthlyPlan.ratePlanCharges.Subscription,
				chargedThroughDate,
			},
		},
	});

	it.each(['2026-11-18', '2026-12-03'])(
		'uses %s as a cooling-off backdate even without a charged-through date',
		(lastPlanAddedDate) => {
			const decision = supporterPlus({
				plan: plan(null),
				today,
				lastPlanAddedDate: dayjs(lastPlanAddedDate),
			});
			expect(decision.backdate?.format('YYYY-MM-DD')).toBe(lastPlanAddedDate);
			expect(decision.outcome).toEqual({
				type: 'immediate',
				willRefund: true,
			});
		},
	);

	it.each(['2026-11-17', null, undefined])(
		'schedules access end without a backdate when the last-plan-added date is %s',
		(lastPlanAddedDate) => {
			expect(
				supporterPlus({
					plan: plan(new Date('2027-01-01')),
					today,
					lastPlanAddedDate:
						lastPlanAddedDate == null
							? lastPlanAddedDate
							: dayjs(lastPlanAddedDate),
				}),
			).toEqual({
				outcome: { type: 'scheduled', accessEndDate: dayjs('2027-01-01') },
			});
		},
	);

	it('requires a charged-through date outside cooling-off', () => {
		expect(() =>
			supporterPlus({ plan: plan(null), today, lastPlanAddedDate: undefined }),
		).toThrow('Missing chargedThroughDate for current Supporter Plus plan');
	});

	it('rejects an S+ discount rate plan before applying cooling-off', () => {
		expect(() =>
			supporterPlus({
				plan: {
					...monthlyPlan,
					productRatePlanKey: 'Discount',
					productRatePlan: { ...monthlyPlan.productRatePlan, pricing: {} },
					ratePlanCharges: {
						Percentage: monthlyPlan.ratePlanCharges.Contribution,
					},
				},
				today,
				lastPlanAddedDate: today,
			}),
		).toThrow('Cannot cancel a Supporter Plus discount rate plan');
	});
});

function contributionCharges() {
	return zuoraSubscriptionSchema
		.parse(subscriptionJson)
		.ratePlans.flatMap(({ ratePlanCharges }) => ratePlanCharges);
}

it('rejects a missing charged-through date rather than assuming a trial', () => {
	const charges = contributionCharges().map((charge) => ({
		...charge,
		chargedThroughDate: null,
	}));
	expect(() => getPaidPeriodEnd(charges, now)).toThrow(
		'Missing chargedThroughDate',
	);
});

it.each(['2027-01-01', '2026-12-15'])(
	'accepts only one unique charged-through date across charges (second date %s)',
	(secondDate) => {
		const charges = zuoraSubscriptionSchema
			.parse(supporterPlusJson)
			.ratePlans.filter(({ productName }) => productName === 'Supporter Plus')
			.flatMap(({ ratePlanCharges }) => ratePlanCharges)
			.map((charge, index) => ({
				...charge,
				chargedThroughDate: new Date(index === 0 ? '2027-01-01' : secondDate),
			}));
		if (secondDate === '2027-01-01') {
			expect(getPaidPeriodEnd(charges, now)).toEqual(dayjs('2027-01-01'));
		} else {
			expect(() => getPaidPeriodEnd(charges, now)).toThrow(
				'single chargedThroughDate',
			);
		}
	},
);

it('preserves MDAPI bill-run handling of stale charged-through dates', () => {
	const charges = contributionCharges().map((charge) => ({
		...charge,
		chargedThroughDate: today.toDate(),
	}));
	expect(getPaidPeriodEnd(charges, today.add(9, 'hour'))).toEqual(today);
	expect(() => getPaidPeriodEnd(charges, now)).toThrow('bill-run deadline');
});
