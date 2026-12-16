import type { ReminderEmailInputs } from '../src/processor/buildReminderEmail';
import { buildReminderEmail } from '../src/processor/buildReminderEmail';

const inputs = (
	overrides: Partial<ReminderEmailInputs> = {},
): ReminderEmailInputs => ({
	notice: 'renewalReminder',
	subscriptionNumber: 'A-S00123456',
	customerFacingProductName: 'All-access digital',
	billingPeriod: 'Month',
	billingDate: '2026-12-09',
	account: {
		identityId: '123',
		sfContactId: 'sf123',
		currency: 'GBP',
		firstName: 'Jo',
		emailAddress: 'jo@example.com',
	},
	previousPayment: { date: '2026-11-09', amount: 6 },
	upcomingPayments: [
		{ date: '2026-12-09', amount: 12 },
		{ date: '2027-01-09', amount: 12.5 },
		{ date: '2027-02-09', amount: 12.5 },
	],
	...overrides,
});

const common = {
	first_name: 'Jo',
	subscription_id: 'A-S00123456',
	product_name: 'All-access digital',
	billing_frequency: 'monthly',
};

describe('buildReminderEmail', () => {
	it('builds a renewal reminder', () => {
		expect(buildReminderEmail(inputs())).toEqual({
			status: 'built',
			email: {
				notice: 'renewalReminder',
				emailAddress: 'jo@example.com',
				user: { IdentityUserId: '123' },
				subscriberAttributes: {
					...common,
					previous_payment_date: '9 November 2026',
					previous_payment_amount: '£6.00',
					next_payment_date: '9 December 2026',
					day_before_next_payment_date: '8 December 2026',
					next_payment_amount: '£12.00',
					payment_date_after_next: '9 January 2027',
					payment_amount_after_next: '£12.50',
				},
			},
		});
	});

	it('builds an end-of-offer notice with the increase', () => {
		const result = buildReminderEmail(inputs({ notice: 'endOfOffer' }));
		expect(
			result.status === 'built' && result.email.subscriberAttributes,
		).toEqual({
			...common,
			previous_payment_date: '9 November 2026',
			previous_payment_amount: '£6.00',
			next_payment_date: '9 December 2026',
			next_payment_amount: '£12.00',
			payment_increase_amount: '£6.00',
			payment_date_after_next: '9 January 2027',
		});
	});

	it('builds a cooling-off notice without payments', () => {
		const result = buildReminderEmail(
			inputs({
				notice: 'coolingOff',
				billingPeriod: 'Annual',
				previousPayment: undefined,
				upcomingPayments: [],
			}),
		);
		expect(
			result.status === 'built' && result.email.subscriberAttributes,
		).toEqual({
			...common,
			billing_frequency: 'annual',
			cooling_off_start_date: '9 December 2026',
			cooling_off_end_date: '23 December 2026',
		});
	});

	it('falls back to the Salesforce contact without an identity id', () => {
		const result = buildReminderEmail(
			inputs({ account: { ...inputs().account, identityId: undefined } }),
		);
		expect(result.status === 'built' && result.email.user).toEqual({
			SfContactId: 'sf123',
		});
	});

	it.each([
		[
			'no email address',
			inputs({ account: { ...inputs().account, emailAddress: undefined } }),
		],
		['no previous payment', inputs({ previousPayment: undefined })],
		[
			'next payment is not on the billing date',
			inputs({ upcomingPayments: inputs().upcomingPayments.slice(1) }),
		],
		[
			'no payment after next',
			inputs({ upcomingPayments: inputs().upcomingPayments.slice(0, 1) }),
		],
		[
			'payment does not increase when the offer ends',
			inputs({
				notice: 'endOfOffer',
				previousPayment: { date: '2026-11-09', amount: 12 },
			}),
		],
		[
			'unsupported billing period Semi_Annual',
			inputs({ billingPeriod: 'Semi_Annual' }),
		],
	])('is not built when there is %s', (reason, input) => {
		expect(buildReminderEmail(input)).toEqual({ status: 'notBuilt', reason });
	});
});
