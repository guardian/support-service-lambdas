import type {
	ClassifiableCharge,
	ClassifiableSubscription,
} from '../src/processor/classifyNotice';
import { classifyNotice } from '../src/processor/classifyNotice';

const date = (iso: string) => new Date(`${iso}T00:00:00Z`);

const recurring = (
	billingPeriod: string,
	startDate: string,
	endDate = '2099-01-01',
): ClassifiableCharge => ({
	type: 'Recurring',
	model: 'FlatFee',
	billingPeriod,
	effectiveStartDate: date(startDate),
	effectiveEndDate: date(endDate),
	upToPeriods: null,
	upToPeriodsType: null,
});

const discount = (
	billingPeriod: string,
	startDate: string,
	upToPeriods: number,
	upToPeriodsType: string,
): ClassifiableCharge => ({
	type: 'Recurring',
	model: 'DiscountPercentage',
	billingPeriod,
	effectiveStartDate: date(startDate),
	effectiveEndDate: date('2099-01-01'),
	upToPeriods,
	upToPeriodsType,
});

const subscription = (
	billingPeriod: string,
	startDate: string,
	discountCharge?: ClassifiableCharge,
): ClassifiableSubscription => ({
	contractEffectiveDate: date(startDate),
	customerAcceptanceDate: date(startDate),
	ratePlans: [
		{
			productName: 'Supporter Plus',
			ratePlanCharges: [recurring(billingPeriod, startDate)],
		},
		...(discountCharge
			? [
					{
						productName: 'Discounts',
						ratePlanCharges: [discountCharge],
					},
				]
			: []),
	],
});

const noticeFor = (
	sub: ClassifiableSubscription,
	billingDate: string,
	daysBefore = 7,
) => {
	const result = classifyNotice(sub, billingDate, daysBefore);
	if (result.status !== 'classified') {
		throw new Error(result.reason);
	}
	return result;
};

describe('classifyNotice', () => {
	it('counts discount billing periods in the discount period, not the product period', () => {
		const sub = subscription(
			'Annual',
			'2026-05-30',
			discount('Month', '2026-05-30', 12, 'Billing_Periods'),
		);

		expect(noticeFor(sub, '2027-05-30').notice).toBe('endOfOffer');
	});

	it('anchors renewals to when billing starts, not the contract date', () => {
		const sub: ClassifiableSubscription = {
			contractEffectiveDate: date('2022-05-14'),
			customerAcceptanceDate: date('2022-05-30'),
			ratePlans: [
				{
					productName: 'Digital Pack',
					ratePlanCharges: [
						{
							...recurring('Annual', '2022-05-30'),
							triggerEvent: 'CustomerAcceptance',
						},
					],
				},
			],
		};

		expect(noticeFor(sub, '2024-05-30').notice).toBe('renewalReminder');
	});

	it('ignores credits under the Discounts product', () => {
		const sub = subscription('Month', '2026-06-01');
		sub.ratePlans.push({
			productName: 'Discounts',
			ratePlanCharges: [recurring('Month', '2026-08-01')],
		});

		expect(noticeFor(sub, '2026-12-01').notice).toBe('renewalReminder');
	});

	it('ends a discount on the last day of a shorter month, as Zuora does', () => {
		const sub = subscription(
			'Month',
			'2026-01-31',
			discount('Month', '2026-01-31', 1, 'Months'),
		);

		expect(noticeFor(sub, '2026-02-28').notice).toBe('endOfOffer');
	});

	it('treats discounts under the legacy Promotions product as discounts', () => {
		const sub: ClassifiableSubscription = {
			contractEffectiveDate: date('2026-06-10'),
			customerAcceptanceDate: date('2026-06-10'),
			ratePlans: [
				{
					productName: 'Promotions',
					ratePlanCharges: [discount('Month', '2026-06-10', 3, 'Months')],
				},
				{
					productName: 'Digital Pack',
					ratePlanCharges: [recurring('Month', '2026-06-10')],
				},
			],
		};

		const result = noticeFor(sub, '2026-09-10');

		expect(result.productName).toBe('Digital Pack');
		expect(result.notice).toBe('endOfOffer');
	});

	it('sends a renewal reminder six months after a monthly subscription starts', () => {
		const sub = subscription('Month', '2026-06-01');

		expect(noticeFor(sub, '2026-11-01').notice).toBe('none');
		expect(noticeFor(sub, '2026-12-01').notice).toBe('renewalReminder');
		expect(noticeFor(sub, '2027-01-01').notice).toBe('none');
		expect(noticeFor(sub, '2027-06-01').notice).toBe('renewalReminder');
	});

	it('sends a renewal reminder every second quarterly payment', () => {
		const sub = subscription('Quarter', '2026-01-10');

		expect(noticeFor(sub, '2026-04-10').notice).toBe('none');
		expect(noticeFor(sub, '2026-07-10').notice).toBe('renewalReminder');
		expect(noticeFor(sub, '2026-10-10').notice).toBe('none');
	});

	it('sends a renewal reminder every annual renewal', () => {
		const sub = subscription('Annual', '2026-02-28');

		expect(noticeFor(sub, '2027-02-28').notice).toBe('renewalReminder');
		expect(noticeFor(sub, '2028-02-28').notice).toBe('renewalReminder');
	});

	it('sends only an end-of-offer notice when a monthly discount ends on a reminder date', () => {
		const sub = subscription(
			'Month',
			'2026-06-01',
			discount('Month', '2026-06-01', 6, 'Months'),
		);

		const atOfferEnd = noticeFor(sub, '2026-12-01');
		expect(atOfferEnd.notice).toBe('endOfOffer');
		expect(atOfferEnd.discountEndDates).toEqual(['2026-12-01']);
		expect(noticeFor(sub, '2027-06-01').notice).toBe('renewalReminder');
	});

	it('sends an end-of-offer notice at the first annual renewal after a discount', () => {
		const sub = subscription(
			'Annual',
			'2026-01-15',
			discount('Annual', '2026-01-15', 1, 'Years'),
		);

		expect(noticeFor(sub, '2027-01-15').notice).toBe('endOfOffer');
		expect(noticeFor(sub, '2028-01-15').notice).toBe('renewalReminder');
	});

	it('only ends an offer when no other discount carries on', () => {
		const sub = subscription(
			'Month',
			'2026-01-18',
			discount('Month', '2026-01-18', 4, 'Months'),
		);
		sub.ratePlans.push({
			productName: 'Discounts',
			ratePlanCharges: [discount('Month', '2026-05-18', 2, 'Months')],
		});

		expect(noticeFor(sub, '2026-05-18').notice).toBe('none');
		const atOfferEnd = noticeFor(sub, '2026-07-18');
		expect(atOfferEnd.notice).toBe('endOfOffer');
		expect(atOfferEnd.discountEndDates).toEqual(['2026-07-18']);
	});

	it('works out discount ends given in billing periods', () => {
		const sub = subscription(
			'Quarter',
			'2026-01-01',
			discount('Quarter', '2026-01-01', 2, 'Billing_Periods'),
		);

		expect(noticeFor(sub, '2026-07-01').notice).toBe('endOfOffer');
	});

	it('anchors monthly and quarterly reminders to the end of the last offer', () => {
		const sub = subscription(
			'Quarter',
			'2026-01-01',
			discount('Quarter', '2026-01-01', 3, 'Months'),
		);

		expect(noticeFor(sub, '2026-04-01').notice).toBe('endOfOffer');
		expect(noticeFor(sub, '2026-07-01').notice).toBe('none');
		const reminder = noticeFor(sub, '2026-10-01');
		expect(reminder.notice).toBe('renewalReminder');
		expect(reminder.anchorDate).toBe('2026-04-01');
	});

	it('sends annual notices 14 and 7 days before a renewal, and cooling-off on the day', () => {
		const sub = subscription('Annual', '2026-02-28');

		expect(noticeFor(sub, '2027-02-28', 14).notice).toBe('renewalReminder');
		expect(noticeFor(sub, '2027-02-28', 7).notice).toBe('renewalReminder');
		expect(noticeFor(sub, '2027-02-28', 0).notice).toBe('coolingOff');
	});

	it('sends annual end-of-offer notices 14 and 7 days before, and cooling-off on the day', () => {
		const sub = subscription(
			'Annual',
			'2026-01-15',
			discount('Annual', '2026-01-15', 12, 'Months'),
		);

		expect(noticeFor(sub, '2027-01-15', 14).notice).toBe('endOfOffer');
		expect(noticeFor(sub, '2027-01-15', 7).notice).toBe('endOfOffer');
		expect(noticeFor(sub, '2027-01-15', 0).notice).toBe('coolingOff');
	});

	it('sends monthly cooling-off notices only at the first full-price payment after an offer', () => {
		const sub = subscription(
			'Month',
			'2026-06-01',
			discount('Month', '2026-06-01', 3, 'Months'),
		);

		expect(noticeFor(sub, '2026-09-01', 0).notice).toBe('coolingOff');
		expect(noticeFor(sub, '2027-03-01', 7).notice).toBe('renewalReminder');
		expect(noticeFor(sub, '2027-03-01', 0).notice).toBe('none');
	});

	it('sends monthly notices only 7 days before', () => {
		const sub = subscription('Month', '2026-06-01');

		expect(noticeFor(sub, '2026-12-01', 7).notice).toBe('renewalReminder');
		expect(noticeFor(sub, '2026-12-01', 14).notice).toBe('none');
	});

	it('ignores removed rate plans', () => {
		const sub = subscription('Month', '2026-06-01');
		sub.ratePlans.push({
			productName: 'Digital Pack',
			lastChangeType: 'Remove',
			ratePlanCharges: [recurring('Annual', '2025-06-01', '2026-06-01')],
		});

		expect(noticeFor(sub, '2026-12-01').notice).toBe('renewalReminder');
	});

	// The added rate plan's charges are triggered by customer acceptance, so billing appears to start with the subscription
	const switched = (billingPeriod: string, switchDate: string) => {
		const sub = subscription(billingPeriod, '2026-01-01');
		sub.ratePlans.push({
			productName: 'Contributor',
			lastChangeType: 'Remove',
			ratePlanCharges: [recurring('Month', '2026-01-01', switchDate)],
		});
		return sub;
	};

	it('anchors monthly reminders to the last product switch', () => {
		const sub = switched('Month', '2026-05-01');

		expect(noticeFor(sub, '2026-07-01').notice).toBe('none');
		const reminder = noticeFor(sub, '2026-11-01');
		expect(reminder.notice).toBe('renewalReminder');
		expect(reminder.productSwitchDate).toBe('2026-05-01');
		expect(reminder.anchorDate).toBe('2026-05-01');
	});

	it('applies annual rules from a switch to annual billing, with no cooling-off on the day of the switch', () => {
		const sub = switched('Annual', '2026-05-01');

		expect(noticeFor(sub, '2026-05-01', 0).notice).toBe('none');
		expect(noticeFor(sub, '2027-05-01', 14).notice).toBe('renewalReminder');
		expect(noticeFor(sub, '2027-05-01', 0).notice).toBe('coolingOff');
	});

	it('does not treat a migration to a new rate plan for the same product and frequency as a switch', () => {
		const sub = subscription('Month', '2026-01-01');
		sub.ratePlans.push({
			productName: 'Supporter Plus',
			lastChangeType: 'Remove',
			ratePlanCharges: [recurring('Month', '2026-01-01', '2026-05-01')],
		});

		const reminder = noticeFor(sub, '2026-07-01');
		expect(reminder.notice).toBe('renewalReminder');
		expect(reminder.productSwitchDate).toBeUndefined();
	});

	it('treats a billing frequency change within the same product as a switch', () => {
		const sub = subscription('Annual', '2026-01-01');
		sub.ratePlans.push({
			productName: 'Supporter Plus',
			lastChangeType: 'Remove',
			ratePlanCharges: [recurring('Month', '2026-01-01', '2026-05-01')],
		});

		expect(noticeFor(sub, '2026-05-01', 0).notice).toBe('none');
		expect(noticeFor(sub, '2026-05-01').productSwitchDate).toBe('2026-05-01');
	});

	it('treats an ended introductory plan that was never removed as a switch', () => {
		const sub: ClassifiableSubscription = {
			contractEffectiveDate: date('2026-01-01'),
			customerAcceptanceDate: date('2026-01-01'),
			ratePlans: [
				{
					productName: 'Guardian Weekly - Domestic',
					ratePlanCharges: [
						recurring('Specific_Weeks', '2026-01-01', '2026-02-12'),
					],
				},
				{
					productName: 'Guardian Weekly - Domestic',
					ratePlanCharges: [recurring('Quarter', '2026-01-01', '2027-01-01')],
				},
			],
		};

		const reminder = noticeFor(sub, '2026-08-12');
		expect(reminder.notice).toBe('renewalReminder');
		expect(reminder.anchorDate).toBe('2026-02-12');
	});

	it('still counts a product plan ending at the term end on that billing date', () => {
		const sub = subscription('Annual', '2026-01-01');
		sub.ratePlans[0]!.ratePlanCharges = [
			recurring('Annual', '2026-01-01', '2027-01-01'),
		];

		expect(noticeFor(sub, '2027-01-01', 14).notice).toBe('renewalReminder');
	});

	it('does not classify subscriptions it does not understand', () => {
		const twoProducts = subscription('Month', '2026-06-01');
		twoProducts.ratePlans.push({
			productName: 'Digital Pack',
			ratePlanCharges: [recurring('Month', '2026-06-01')],
		});

		expect(classifyNotice(twoProducts, '2026-12-01', 7).status).toBe(
			'unsupported',
		);
		expect(
			classifyNotice(subscription('Semi_Annual', '2026-06-01'), '2026-12-01', 7)
				.status,
		).toBe('unsupported');
	});
});
