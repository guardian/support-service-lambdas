import dayjs from 'dayjs';
import utcPlugin from 'dayjs/plugin/utc';
import type { Notice } from '../stepData';
import type { Payment, ReminderAccount } from './emailData';

dayjs.extend(utcPlugin);

export type ReminderEmailInputs = {
	notice: Notice;
	subscriptionNumber: string;
	customerFacingProductName: string;
	billingPeriod: string;
	billingDate: string;
	account: ReminderAccount;
	previousPayment: Payment | undefined;
	upcomingPayments: Payment[];
};

export type ReminderEmail = {
	notice: Notice;
	emailAddress: string;
	user: { IdentityUserId: string } | { SfContactId: string };
	subscriberAttributes: Record<string, string>;
};

export type BuildResult =
	| { status: 'built'; email: ReminderEmail }
	| { status: 'notBuilt'; reason: string };

class NotBuilt extends Error {}

const required = <T>(value: T | undefined, reason: string): T => {
	if (value === undefined) {
		throw new NotBuilt(reason);
	}
	return value;
};

const billingFrequencies: Record<string, string> = {
	Month: 'monthly',
	Quarter: 'quarterly',
	Annual: 'annual',
};

// Cooling-off rights last 14 days from the start of the period
const coolingOffDays = 14;

const formatDate = (date: string) => dayjs.utc(date).format('D MMMM YYYY');

const formatAmount = (amount: number, currency: string) =>
	new Intl.NumberFormat('en-GB', { style: 'currency', currency }).format(
		amount,
	);

function paymentAttributes(
	notice: Exclude<Notice, 'coolingOff'>,
	{
		billingDate,
		account,
		previousPayment,
		upcomingPayments,
	}: ReminderEmailInputs,
): Record<string, string> {
	const previous = required(previousPayment, 'no previous payment');
	const [next, afterNext] = upcomingPayments;
	if (next?.date !== billingDate) {
		throw new NotBuilt('next payment is not on the billing date');
	}
	const paymentAfterNext = required(afterNext, 'no payment after next');
	const amount = (value: number) => formatAmount(value, account.currency);
	const common = {
		previous_payment_date: formatDate(previous.date),
		previous_payment_amount: amount(previous.amount),
		next_payment_date: formatDate(next.date),
		next_payment_amount: amount(next.amount),
		payment_date_after_next: formatDate(paymentAfterNext.date),
	};
	if (notice === 'endOfOffer') {
		const increase = next.amount - previous.amount;
		if (increase <= 0) {
			throw new NotBuilt('payment does not increase when the offer ends');
		}
		return { ...common, payment_increase_amount: amount(increase) };
	}
	return {
		...common,
		day_before_next_payment_date: formatDate(
			dayjs.utc(next.date).subtract(1, 'day').format('YYYY-MM-DD'),
		),
		payment_amount_after_next: amount(paymentAfterNext.amount),
	};
}

function noticeAttributes(inputs: ReminderEmailInputs): Record<string, string> {
	if (inputs.notice === 'coolingOff') {
		return {
			cooling_off_start_date: formatDate(inputs.billingDate),
			cooling_off_end_date: formatDate(
				dayjs
					.utc(inputs.billingDate)
					.add(coolingOffDays, 'day')
					.format('YYYY-MM-DD'),
			),
		};
	}
	return paymentAttributes(inputs.notice, inputs);
}

// The attributes each notice needs are listed in the handler README
export function buildReminderEmail(inputs: ReminderEmailInputs): BuildResult {
	try {
		const { account } = inputs;
		const emailAddress = required(account.emailAddress, 'no email address');
		const user = account.identityId
			? { IdentityUserId: account.identityId }
			: { SfContactId: required(account.sfContactId, 'no contact id') };
		const billingFrequency = required(
			billingFrequencies[inputs.billingPeriod],
			`unsupported billing period ${inputs.billingPeriod}`,
		);
		return {
			status: 'built',
			email: {
				notice: inputs.notice,
				emailAddress,
				user,
				subscriberAttributes: {
					first_name: account.firstName,
					subscription_id: inputs.subscriptionNumber,
					product_name: inputs.customerFacingProductName,
					billing_frequency: billingFrequency,
					...noticeAttributes(inputs),
				},
			},
		};
	} catch (error) {
		if (error instanceof NotBuilt) {
			return { status: 'notBuilt', reason: error.message };
		}
		throw error;
	}
}
