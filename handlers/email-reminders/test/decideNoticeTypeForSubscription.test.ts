import { logger } from '@modules/logger/logger';
import type { ReminderSubscription } from '../src/processor/decideNoticeTypeForSubscription';
import {
	chargeNotBillingMessage,
	decideNoticeTypeForSubscription,
	outcomeMessage,
} from '../src/processor/decideNoticeTypeForSubscription';
import { processorInputSchema } from '../src/stepData';

const charge = (number: string, name: string, chargedThroughDate: string) => ({
	id: number,
	productRatePlanChargeId: 'prpc',
	number,
	name,
	type: 'Recurring',
	model: 'FlatFee',
	currency: 'GBP',
	effectiveStartDate: new Date('2026-06-09'),
	effectiveEndDate: new Date('2027-06-09'),
	billingPeriod: 'Month' as const,
	processedThroughDate: new Date('2026-11-09'),
	chargedThroughDate: new Date(chargedThroughDate),
	upToPeriodsType: null,
	upToPeriods: null,
	price: 10,
	discountPercentage: null,
	billingPeriodAlignment: null,
});

const subscription = {
	subscriptionNumber: 'A-S00123456',
	status: 'Active',
	autoRenew: true,
	contractEffectiveDate: new Date('2026-06-09'),
	termEndDate: new Date('2027-06-09'),
	ratePlans: [
		{
			productName: 'Supporter Plus',
			ratePlanCharges: [
				charge('C-00000002', 'Subscription', '2026-12-09'),
				charge('C-00000001', 'Contribution', '2026-12-09'),
			],
		},
	],
} as unknown as ReminderSubscription;

const message = (billingDate: string, daysBefore = 7) =>
	processorInputSchema.parse({
		subscriptionNumber: 'A-S00123456',
		accountNumber: 'A00123456',
		billingDate,
		daysBefore,
	});

describe('decideNoticeTypeForSubscription', () => {
	let logSpy: jest.SpyInstance;
	let errorSpy: jest.SpyInstance;

	beforeEach(() => {
		logSpy = jest.spyOn(logger, 'log').mockImplementation(() => undefined);
		errorSpy = jest.spyOn(logger, 'error').mockImplementation(() => undefined);
	});

	afterEach(() => jest.restoreAllMocks());

	it('logs the notice that would be sent', () => {
		expect(
			decideNoticeTypeForSubscription(subscription, message('2026-12-09')),
		).toEqual({
			outcome: 'renewalReminder',
			productName: 'Supporter Plus',
			billingPeriod: 'Month',
		});
		expect(logSpy).toHaveBeenCalledWith(
			outcomeMessage,
			expect.objectContaining({
				productKeys: ['SupporterPlus'],
				eligible: true,
				outcome: {
					outcome: 'renewalReminder',
					productName: 'Supporter Plus',
					billingPeriod: 'Month',
				},
			}),
		);
	});

	it('reports when no charge bills on the date any more', () => {
		expect(
			decideNoticeTypeForSubscription(subscription, message('2026-12-10')),
		).toEqual({
			outcome: 'chargeNotBilling',
		});

		expect(errorSpy).toHaveBeenCalledWith(
			chargeNotBillingMessage,
			expect.anything(),
		);
		expect(logSpy).not.toHaveBeenCalledWith(outcomeMessage, expect.anything());
	});

	it('does not report out-of-scope products that no longer bill on the date', () => {
		const contribution = {
			...subscription,
			ratePlans: [{ ...subscription.ratePlans[0], productName: 'Contributor' }],
		} as unknown as ReminderSubscription;

		expect(
			decideNoticeTypeForSubscription(contribution, message('2026-12-10')),
		).toEqual({
			outcome: 'ineligible',
		});
		expect(errorSpy).not.toHaveBeenCalled();
	});

	it('on the billing date, accepts a charge the bill run has already billed', () => {
		// processedThroughDate is 2026-11-09 and chargedThroughDate has moved on to 2026-12-09
		expect(
			decideNoticeTypeForSubscription(subscription, message('2026-11-09', 0))
				.outcome,
		).not.toBe('chargeNotBilling');
		expect(
			decideNoticeTypeForSubscription(subscription, message('2026-11-09'))
				.outcome,
		).toBe('chargeNotBilling');
	});

	it('classifies a date when a replacement product plan starts, before it has been billed', () => {
		const [ratePlan] = subscription.ratePlans;
		const replaced = {
			...subscription,
			ratePlans: [
				{
					...ratePlan,
					lastChangeType: 'Remove',
					ratePlanCharges: [
						{
							...charge('C-00000001', 'Subscription', '2026-12-09'),
							effectiveEndDate: new Date('2026-12-09'),
						},
					],
				},
				{
					...ratePlan,
					ratePlanCharges: [
						{
							...charge('C-00000003', 'Subscription', '2026-12-09'),
							effectiveStartDate: new Date('2026-12-09'),
							chargedThroughDate: null,
							processedThroughDate: null,
						},
					],
				},
			],
		} as unknown as ReminderSubscription;

		expect(
			decideNoticeTypeForSubscription(replaced, message('2026-12-09')),
		).toEqual({
			outcome: 'renewalReminder',
			productName: 'Supporter Plus',
			billingPeriod: 'Month',
		});
	});

	it('is not due when only a discount bills on the date', () => {
		const withDiscount = {
			...subscription,
			ratePlans: [
				...subscription.ratePlans,
				{
					productName: 'Discounts',
					ratePlanCharges: [
						{
							...charge('C-00000003', 'Discount', '2026-11-20'),
							model: 'DiscountPercentage',
						},
					],
				},
			],
		} as unknown as ReminderSubscription;

		expect(
			decideNoticeTypeForSubscription(withDiscount, message('2026-11-20')),
		).toEqual({
			outcome: 'notDue',
			reason: 'only a discount or credit bills on this date',
		});
		expect(errorSpy).not.toHaveBeenCalled();
	});
});
