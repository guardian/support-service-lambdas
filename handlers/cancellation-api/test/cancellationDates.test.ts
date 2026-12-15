import dayjs from 'dayjs';
import { GuardianSubscriptionParser } from '@modules/guardian-subscription/guardianSubscriptionParser';
import { Lazy } from '@modules/lazy';
import { generateProductCatalog } from '@modules/product-catalog/generateProductCatalog';
import { subscriptionNumberSchema } from '@modules/zuora/identifiers';
import {
	zuoraAccountSchema,
	zuoraSubscriptionSchema,
} from '@modules/zuora/types';
import { ZuoraClient } from '@modules/zuora/zuoraClient';
import { zuoraCatalogSchema } from '@modules/zuora-catalog/zuoraCatalogSchema';
import zuoraCatalogJson from '../../../modules/zuora-catalog/test/fixtures/catalog-prod.json';
import accountJson from '../../product-switch-api/test/fixtures/account.json';
import supporterPlusJson from '../../product-switch-api/test/fixtures/already-switched-subscription.json';
import subscriptionJson from '../../product-switch-api/test/fixtures/subscription.json';
import { supporterPlus } from '../src/cancel/cancellationRules/products/supporterPlus';
import { getCurrentCancellationPlan } from '../src/cancel/getCurrentCancellationPlan';
import { getRecentInvoiceSummary } from '../src/cancel/getRecentInvoiceSummary';
import {
	findUnpaidInvoiceId,
	getPaidPeriodEnd,
} from '../src/cancel/paymentBasedCancellationTiming';
import { selectRefundInvoiceIds } from '../src/refund/reconciliationPlan';
import { subscriptionInvoiceItemSchema } from '../src/refund/subscriptionInvoiceItem';

const now = dayjs('2026-12-02T14:00:00');
const today = now.startOf('day');

it('looks up all posted invoice headers when non-positive invoices cross the per-query limit', async () => {
	const client = new ZuoraClient({
		getAuthorisation: () =>
			Promise.reject(new Error('Unexpected Zuora request')),
	});
	const items = Array.from({ length: 101 }, (_, index) => ({
		Id: `item-${index}`,
		InvoiceId: `invoice-${index}`,
		ChargeDate: '2026-12-01T00:00:00',
		ServiceStartDate: '2026-12-01',
		ChargeAmount: index === 100 ? -5 : index === 99 ? 0 : 10,
		TaxAmount: 0,
	}));
	const post = jest.spyOn(client, 'post').mockResolvedValueOnce({
		done: true,
		records: items,
	});
	for (const batch of [items.slice(0, 100), items.slice(100)]) {
		post.mockResolvedValueOnce({
			done: true,
			records: batch.map(({ InvoiceId, ChargeAmount }) => ({
				Id: InvoiceId,
				Amount: ChargeAmount,
				Balance: 0,
				InvoiceDate: dayjs('2026-12-01'),
			})),
		});
	}
	const summary = await getRecentInvoiceSummary(
		client,
		subscriptionNumberSchema.parse('A-S123'),
		today,
	);
	expect(summary.postedInvoices).toHaveLength(101);
	expect(summary.postedInvoices.at(-1)).toMatchObject({
		id: 'invoice-100',
		amount: -5,
	});
	expect(post.mock.calls[1]?.[1]).not.toContain("Id = 'invoice-100'");
	expect(post.mock.calls[2]?.[1]).toContain("Id = 'invoice-100'");
});

it.each([true, false])(
	'returns posted invoices newest first with header amounts (posted: %s)',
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
				ServiceStartDate: '2026-11-01',
				ChargeAmount: 10,
				TaxAmount: 0,
			},
			{
				Id: 'item-2',
				InvoiceId: 'latest',
				ChargeDate: '2026-12-01T00:00:00',
				ServiceStartDate: '2026-12-01',
				ChargeAmount: 10,
				TaxAmount: 0,
			},
			{
				Id: 'item-3',
				InvoiceId: 'oldest',
				ChargeDate: '2026-10-01T00:00:00',
				ServiceStartDate: '2026-10-01',
				ChargeAmount: 10,
				TaxAmount: 0,
			},
			{
				Id: 'free-charge',
				InvoiceId: 'free',
				ChargeDate: '2026-09-01T00:00:00',
				ServiceStartDate: '2026-09-01',
				ChargeAmount: 0,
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
							{
								Id: 'free',
								Amount: 0,
								Balance: 0,
								InvoiceDate: dayjs('2026-09-01'),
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
		).resolves.toMatchObject({
			subscriptionInvoiceItems: items.map((item) => ({
				...item,
				ChargeAmount: item.ChargeAmount * 100,
			})),
			postedInvoices: hasPostedInvoices
				? [
						{ id: 'latest', amount: 10 },
						{ id: 'previous', amount: 10 },
						{ id: 'oldest', amount: 10 },
						{ id: 'free', amount: 0 },
					]
				: [],
		});
		expect(post).toHaveBeenCalledTimes(2);
		expect(post.mock.calls[1]?.[1]).toContain("Id = 'free'");
	},
);

it('ignores zero-value and credit invoices when deciding payment failure and selecting refund invoices', () => {
	const summary = {
		postedInvoices: [
			{ id: 'free', amount: 0, balance: 0, invoiceDate: today },
			{ id: 'credit', amount: -5, balance: 0, invoiceDate: today },
			{
				id: 'unpaid',
				amount: 10,
				balance: 10,
				invoiceDate: today.subtract(1, 'day'),
			},
		],
		subscriptionInvoiceItems: [
			subscriptionInvoiceItemSchema.parse({
				Id: 'charge',
				InvoiceId: 'unpaid',
				ChargeDate: '2026-12-01T00:00:00',
				ServiceStartDate: '2026-12-01',
				ChargeAmount: 10,
				TaxAmount: 0,
			}),
		],
	};
	expect(findUnpaidInvoiceId(summary, today)).toBe('unpaid');
	expect(selectRefundInvoiceIds('2026-12-01', summary)).toEqual(['unpaid']);
});

describe('Supporter Plus cancellation rule', () => {
	const catalogue = zuoraCatalogSchema.parse(zuoraCatalogJson);
	const subscriptionParser = new GuardianSubscriptionParser(
		catalogue,
		generateProductCatalog(catalogue),
	);
	const subscription = zuoraSubscriptionSchema.parse(supporterPlusJson);
	const context = {
		subscription,
		account: zuoraAccountSchema.parse(accountJson),
		applyDmccaRules: false,
		recentInvoices: new Lazy<never>(
			() => Promise.reject(new Error('Unexpected invoice lookup')),
			undefined,
		),
	};
	const monthlyPlan = getCurrentCancellationPlan(
		{ subscriptionParser },
		subscription,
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

	it.each(['2026-11-18', '2026-12-02'])(
		'uses %s as a cooling-off backdate even without a charged-through date',
		async (lastPlanAddedDate) => {
			const decision = await supporterPlus({
				...context,
				plan: plan(null),
				today,
				subscription: {
					...subscription,
					LastPlanAddedDate__c: dayjs(lastPlanAddedDate),
				},
			});
			expect(decision.zuoraTiming).toEqual({
				type: 'backdate',
				effectiveDate: dayjs(lastPlanAddedDate),
			});
			expect(decision.customerOutcome).toEqual({
				type: 'immediate',
				willRefund: true,
			});
		},
	);

	it.each(['2026-11-17', '2026-12-03', null, undefined])(
		'schedules access end without a backdate when the last-plan-added date is %s',
		async (lastPlanAddedDate) => {
			const decision = await supporterPlus({
				...context,
				plan: plan(new Date('2027-01-01')),
				today,
				subscription: {
					...subscription,
					LastPlanAddedDate__c:
						lastPlanAddedDate == null
							? lastPlanAddedDate
							: dayjs(lastPlanAddedDate),
				},
			});
			expect(decision).toMatchObject({
				customerOutcome: { type: 'scheduled' },
				zuoraTiming: { type: 'paymentFailureSensitive' },
			});
		},
	);

	it('rejects an S+ discount rate plan before applying cooling-off', () => {
		expect(() =>
			supporterPlus({
				...context,
				plan: {
					...monthlyPlan,
					productRatePlanKey: 'Discount',
					productRatePlan: { ...monthlyPlan.productRatePlan, pricing: {} },
					ratePlanCharges: {
						Percentage: monthlyPlan.ratePlanCharges.Contribution,
					},
				},
				today,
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
