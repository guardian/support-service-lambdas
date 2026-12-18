/**
 * Unit tests for frequency switch functionality.
 * Tests the candidate selection logic and edge cases without external API calls.
 */
import dayjs from 'dayjs';
import type { CurrencyCode } from '@modules/internationalisation/currency';
import { accountNumberSchema } from '@modules/zuora/identifiers';
import type {
	RatePlanCharge,
	ZuoraAccount,
	ZuoraSubscription,
} from '@modules/zuora/types';
import type { ZuoraClient } from '@modules/zuora/zuoraClient';
import type {
	ProductId,
	ProductRatePlanChargeId,
	ProductRatePlanId,
} from '@modules/zuora-catalog/zuoraCatalogSchema';
import { selectCandidateSubscriptionCharge } from '../src/frequencySwitchEndpoint';
import { productCatalog } from './productCatalogFixture';

/**
 * Creates a mock ZuoraClient for unit tests.
 * The mock returns a billing preview with a single positive invoice item.
 */
function makeMockZuoraClient(): ZuoraClient {
	return {
		post: jest.fn().mockResolvedValue({
			invoiceItems: [
				{
					subscriptionNumber: 'A-SUB123',
					serviceStartDate: '2024-12-01',
					chargeAmount: 10,
					taxAmount: 0,
				},
			],
		}),
		get: jest.fn(),
		delete: jest.fn(),
	} as unknown as ZuoraClient;
}

/**
 * Creates a minimal mock account object for testing payment status checks
 */
function makeAccount(overrides?: {
	totalInvoiceBalance?: number;
	creditBalance?: number;
	currency?: CurrencyCode;
}): ZuoraAccount {
	return {
		basicInfo: {
			id: 'basic-info-id',
			identityId: 'identity-123',
		},
		billingAndPayment: {
			currency: overrides?.currency ?? 'GBP',
			defaultPaymentMethodId: 'payment-method-123',
			paymentGateway: 'Stripe PaymentIntents GNM Membership',
		},
		billToContact: {
			firstName: 'Test',
			lastName: 'Customer',
			workEmail: 'test@example.com',
			zipCode: null,
		},
		metrics: {
			totalInvoiceBalance: overrides?.totalInvoiceBalance ?? 0,
			creditBalance: overrides?.creditBalance ?? 0,
			currency: overrides?.currency ?? 'GBP',
		},
	};
}

/**
 * Creates a minimal mock subscription object for testing frequency switch
 */
function makeSubscriptionWithSingleCharge(
	billingPeriod: 'Month' | 'Annual',
	price: number,
	overrides?: {
		chargedThroughDate?: Date | null;
		effectiveStartDate?: Date;
		effectiveEndDate?: Date;
		chargeName?: string;
		chargeType?: string;
		lastChangeType?: string;
		contributionAmount?: number;
	},
): ZuoraSubscription {
	const ratePlanId: ProductRatePlanId = (
		billingPeriod === 'Month'
			? productCatalog.SupporterPlus.ratePlans.Monthly.id
			: productCatalog.SupporterPlus.ratePlans.Annual.id
	) as ProductRatePlanId; // TODO product catalog should use proper ID types
	const chargeId: ProductRatePlanChargeId = (
		billingPeriod === 'Month'
			? productCatalog.SupporterPlus.ratePlans.Monthly.charges.Subscription.id
			: productCatalog.SupporterPlus.ratePlans.Annual.charges.Subscription.id
	) as ProductRatePlanChargeId;
	const contributionChargeId: ProductRatePlanChargeId = (
		billingPeriod === 'Month'
			? productCatalog.SupporterPlus.ratePlans.Monthly.charges.Contribution.id
			: productCatalog.SupporterPlus.ratePlans.Annual.charges.Contribution.id
	) as ProductRatePlanChargeId;
	const now = dayjs();

	const effectiveEndDate =
		overrides?.effectiveEndDate ?? now.add(11, 'months').toDate();

	const charges = [
		{
			id: 'subChargeId',
			productRatePlanChargeId: chargeId,
			number: 'C-00001',
			name: overrides?.chargeName ?? 'Subscription',
			type: overrides?.chargeType ?? 'Recurring',
			model: 'FlatFee',
			currency: 'GBP',
			price: price,
			billingPeriod: billingPeriod,
			effectiveStartDate:
				overrides?.effectiveStartDate ?? now.subtract(1, 'month').toDate(),
			effectiveEndDate: effectiveEndDate,
			processedThroughDate: now.subtract(1, 'day').toDate(),
			chargedThroughDate:
				overrides?.chargedThroughDate !== undefined
					? overrides.chargedThroughDate
					: null,
			upToPeriodsType: null,
			upToPeriods: null,
			discountPercentage: null,
			billingPeriodAlignment: 'AlignToCharge' as const,
		} satisfies RatePlanCharge,
	];

	charges.push({
		id: 'contributionChargeId',
		productRatePlanChargeId: contributionChargeId,
		number: 'C-00002',
		name: 'Contribution',
		type: 'Recurring',
		model: 'FlatFee',
		currency: 'GBP',
		price: overrides?.contributionAmount ?? 0,
		billingPeriod: billingPeriod,
		effectiveStartDate:
			overrides?.effectiveStartDate ?? now.subtract(1, 'month').toDate(),
		effectiveEndDate: effectiveEndDate,
		processedThroughDate: now.subtract(1, 'day').toDate(),
		chargedThroughDate:
			overrides?.chargedThroughDate !== undefined
				? overrides.chargedThroughDate
				: null,
		upToPeriodsType: null,
		upToPeriods: null,
		discountPercentage: null,
		billingPeriodAlignment: 'AlignToCharge' as const,
	});

	return {
		id: 'sub-id-123',
		accountNumber: accountNumberSchema.parse('ACC123'),
		subscriptionNumber: 'A-SUB123',
		status: 'Active',
		contractEffectiveDate: now.subtract(1, 'month').toDate(),
		serviceActivationDate: now.subtract(1, 'month').toDate(),
		customerAcceptanceDate: now.subtract(1, 'month').toDate(),
		subscriptionStartDate: now.subtract(1, 'month').toDate(),
		subscriptionEndDate: now.add(11, 'months').toDate(),
		lastBookingDate: now.subtract(1, 'month').toDate(),
		termStartDate: now.subtract(1, 'month').toDate(),
		termEndDate: now.add(11, 'months').toDate(),
		ratePlans: [
			{
				id: 'rp-id-123',
				lastChangeType: overrides?.lastChangeType ?? 'Add',
				productId: 'product-id-123' as ProductId,
				productName: 'Monthly Contribution',
				productRatePlanId: ratePlanId,
				ratePlanName: 'Monthly',
				ratePlanCharges: charges,
			},
		],
	};
}
describe('selectCandidateSubscriptionCharge', () => {
	test('finds single active monthly recurring subscription charge', async () => {
		const subscription = makeSubscriptionWithSingleCharge('Month', 10);
		const today = dayjs();
		const account = makeAccount();
		const zuoraClient = makeMockZuoraClient();
		const { charge, ratePlan } = await selectCandidateSubscriptionCharge(
			subscription,
			today,
			account,
			productCatalog,
			zuoraClient,
		);
		expect(charge.name).toBe('Subscription');
		expect(charge.billingPeriod).toBe('Month');
		expect(charge.price).toBe(10);
		expect(ratePlan.id).toBe('rp-id-123');
	});

	test('throws when subscription is already Annual (only Monthly to Annual switches supported)', async () => {
		const subscription = makeSubscriptionWithSingleCharge('Annual', 120);
		const today = dayjs();
		const account = makeAccount();
		const zuoraClient = makeMockZuoraClient();
		await expect(
			selectCandidateSubscriptionCharge(
				subscription,
				today,
				account,
				productCatalog,
				zuoraClient,
			),
		).rejects.toThrow('SupporterPlus Monthly rate plan not found');
	});

	test('throws when subscription has no rate plans', async () => {
		const now = dayjs();
		const subscription: ZuoraSubscription = {
			id: 'sub-id-123',
			accountNumber: accountNumberSchema.parse('ACC123'),
			subscriptionNumber: 'A-SUB123',
			status: 'Active',
			contractEffectiveDate: now.subtract(1, 'month').toDate(),
			serviceActivationDate: now.subtract(1, 'month').toDate(),
			customerAcceptanceDate: now.subtract(1, 'month').toDate(),
			subscriptionStartDate: now.subtract(1, 'month').toDate(),
			subscriptionEndDate: now.add(11, 'months').toDate(),
			lastBookingDate: now.subtract(1, 'month').toDate(),
			termStartDate: now.subtract(1, 'month').toDate(),
			termEndDate: now.add(11, 'months').toDate(),
			ratePlans: [],
		};
		const account = makeAccount();
		const zuoraClient = makeMockZuoraClient();
		await expect(
			selectCandidateSubscriptionCharge(
				subscription,
				now,
				account,
				productCatalog,
				zuoraClient,
			),
		).rejects.toThrow('SupporterPlus Monthly rate plan not found');
	});

	test('throws when rate plan lastChangeType is "Remove"', async () => {
		const subscription = makeSubscriptionWithSingleCharge('Month', 10, {
			lastChangeType: 'Remove',
		});
		const account = makeAccount();
		const zuoraClient = makeMockZuoraClient();
		await expect(
			selectCandidateSubscriptionCharge(
				subscription,
				dayjs(),
				account,
				productCatalog,
				zuoraClient,
			),
		).rejects.toThrow('SupporterPlus Monthly rate plan not found');
	});

	test('throws when account has outstanding invoice balance', async () => {
		const now = dayjs();
		const subscription = makeSubscriptionWithSingleCharge('Month', 10);
		const account = makeAccount({ totalInvoiceBalance: 50 });
		const zuoraClient = makeMockZuoraClient();
		await expect(
			selectCandidateSubscriptionCharge(
				subscription,
				now,
				account,
				productCatalog,
				zuoraClient,
			),
		).rejects.toThrow('account balance is zero');
	});

	test('includes charges with chargedThroughDate in the future', async () => {
		const now = dayjs();
		const subscription = makeSubscriptionWithSingleCharge('Month', 10, {
			chargedThroughDate: now.add(1, 'month').toDate(),
		});
		const account = makeAccount();
		const zuoraClient = makeMockZuoraClient();
		const { charge } = await selectCandidateSubscriptionCharge(
			subscription,
			now,
			account,
			productCatalog,
			zuoraClient,
		);
		expect(charge.id).toBe('subChargeId');
	});

	test('throws when charge has ended (effectiveEndDate is in past)', async () => {
		const now = dayjs();
		const subscription = makeSubscriptionWithSingleCharge('Month', 10, {
			effectiveEndDate: now.subtract(1, 'day').toDate(),
		});
		const account = makeAccount();
		const zuoraClient = makeMockZuoraClient();
		await expect(
			selectCandidateSubscriptionCharge(
				subscription,
				now,
				account,
				productCatalog,
				zuoraClient,
			),
		).rejects.toThrow('is in the past');
	});

	test('throws when subscription status is not Active', async () => {
		const now = dayjs();
		const subscription = makeSubscriptionWithSingleCharge('Month', 10);
		subscription.status = 'Cancelled';
		const account = makeAccount();
		const zuoraClient = makeMockZuoraClient();
		await expect(
			selectCandidateSubscriptionCharge(
				subscription,
				now,
				account,
				productCatalog,
				zuoraClient,
			),
		).rejects.toThrow('subscription status is active');
	});

	test('throws when subscription has non-zero contribution amount', async () => {
		const now = dayjs();
		const subscription = makeSubscriptionWithSingleCharge('Month', 12, {
			contributionAmount: 5,
		});
		const account = makeAccount();
		const zuoraClient = makeMockZuoraClient();

		await expect(
			selectCandidateSubscriptionCharge(
				subscription,
				now,
				account,
				productCatalog,
				zuoraClient,
			),
		).rejects.toThrow(
			'subscription did not meet precondition <contribution amount is zero (non-zero contributions cannot be preserved during frequency switch)> (was contribution amount is 5)',
		);
	});

	test('allows subscription with zero contribution amount', async () => {
		const now = dayjs();
		const subscription = makeSubscriptionWithSingleCharge('Month', 12);
		const account = makeAccount();
		const zuoraClient = makeMockZuoraClient();

		const { charge } = await selectCandidateSubscriptionCharge(
			subscription,
			now,
			account,
			productCatalog,
			zuoraClient,
		);
		expect(charge.name).toBe('Subscription');
	});

	test('throws when subscription has active discount', async () => {
		const now = dayjs();
		const subscription = makeSubscriptionWithSingleCharge('Month', 12);

		// Add an active discount rate plan
		subscription.ratePlans.push({
			id: 'discount-rp-id',
			lastChangeType: 'Add',
			productId: 'discount-product-id' as ProductId,
			productName: 'Discounts',
			productRatePlanId: 'discount-rate-plan-id' as ProductRatePlanId,
			ratePlanName: '25% Off',
			ratePlanCharges: [
				{
					id: 'discount-charge-id',
					productRatePlanChargeId:
						'discount-charge-product-id' as ProductRatePlanChargeId,
					number: 'C-DISCOUNT-001',
					name: 'Discount',
					type: 'Recurring',
					model: 'DiscountPercentage',
					currency: 'GBP',
					price: null,
					billingPeriod: 'Month',
					effectiveStartDate: now.subtract(1, 'day').toDate(),
					effectiveEndDate: now.add(2, 'months').toDate(),
					processedThroughDate: now.subtract(1, 'day').toDate(),
					chargedThroughDate: null,
					upToPeriodsType: null,
					upToPeriods: null,
					discountPercentage: 25,
					billingPeriodAlignment: 'AlignToCharge' as const,
				},
			],
		});

		const account = makeAccount();
		// Mock billing preview with a negative item (discount)
		const zuoraClient = {
			post: jest.fn().mockResolvedValue({
				invoiceItems: [
					{
						subscriptionNumber: 'A-SUB123',
						serviceStartDate: '2024-12-01',
						chargeAmount: 10,
						taxAmount: 0,
					},
					{
						subscriptionNumber: 'A-SUB123',
						serviceStartDate: '2024-12-01',
						chargeAmount: -3, // Negative item representing discount
						taxAmount: 0,
					},
				],
			}),
			get: jest.fn(),
			delete: jest.fn(),
		} as unknown as ZuoraClient;

		await expect(
			selectCandidateSubscriptionCharge(
				subscription,
				now,
				account,
				productCatalog,
				zuoraClient,
			),
		).rejects.toThrow('next invoice has no negative items');
	});
});
