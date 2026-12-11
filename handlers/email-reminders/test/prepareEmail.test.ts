import { logger } from '@modules/logger/logger';
import type { ReminderSubscription } from '../src/processor/decideNoticeTypeForSubscription';
import type { Payment, ReminderAccount } from '../src/processor/emailData';
import { emailBuiltMessage, prepareEmail } from '../src/processor/prepareEmail';
import type { NoticeOutcome } from '../src/stepData';
import { processorInputSchema } from '../src/stepData';

const subscription = {
	ratePlans: [
		{
			productName: 'Supporter Plus',
			ratePlanCharges: [{ processedThroughDate: new Date('2026-11-09') }],
		},
	],
} as unknown as ReminderSubscription;

const input = processorInputSchema.parse({
	subscriptionNumber: 'A-S00123456',
	accountNumber: 'A00123456',
	billingDate: '2026-12-09',
	daysBefore: 7,
});

const outcome = (notice: NoticeOutcome['outcome']): NoticeOutcome => ({
	outcome: notice,
	productName: 'Supporter Plus',
	billingPeriod: 'Month',
});

const account: ReminderAccount = {
	identityId: '123',
	sfContactId: undefined,
	currency: 'GBP',
	firstName: 'Jo',
	emailAddress: 'jo@example.com',
};
const upcomingPayments: Payment[] = [
	{ date: '2026-12-09', amount: 12 },
	{ date: '2027-01-09', amount: 12 },
];
const previousPayment: Payment = { date: '2026-11-09', amount: 12 };

const services = () => ({
	getAccount: jest.fn(() => Promise.resolve(account)),
	getUpcomingPayments: jest.fn(() => Promise.resolve(upcomingPayments)),
	getInvoicedPayment: jest.fn(() => Promise.resolve(previousPayment)),
});

describe('prepareEmail', () => {
	let logSpy: jest.SpyInstance;

	beforeEach(() => {
		logSpy = jest.spyOn(logger, 'log').mockImplementation(() => undefined);
		jest.spyOn(logger, 'error').mockImplementation(() => undefined);
	});

	afterEach(() => jest.restoreAllMocks());

	it('fetches the previous and upcoming payments and logs the email', async () => {
		const stubs = services();
		expect(
			await prepareEmail(
				stubs,
				subscription,
				input,
				outcome('renewalReminder'),
			),
		).toEqual({ status: 'built' });
		expect(stubs.getInvoicedPayment).toHaveBeenCalledWith(
			'A-S00123456',
			'2026-11-09',
		);
		expect(logSpy).toHaveBeenCalledWith(
			emailBuiltMessage,
			expect.objectContaining({ emailAddress: 'jo@example.com' }),
		);
	});

	it('does not fetch payments for a cooling-off notice', async () => {
		const stubs = services();
		expect(
			await prepareEmail(stubs, subscription, input, outcome('coolingOff')),
		).toEqual({ status: 'built' });
		expect(stubs.getUpcomingPayments).not.toHaveBeenCalled();
		expect(stubs.getInvoicedPayment).not.toHaveBeenCalled();
	});

	it('reports a failure fetching the data rather than throwing', async () => {
		const stubs = services();
		stubs.getAccount.mockRejectedValue(new Error('zuora down'));
		expect(
			await prepareEmail(
				stubs,
				subscription,
				input,
				outcome('renewalReminder'),
			),
		).toEqual({ status: 'failed', reason: 'zuora down' });
	});
});
