import dayjs from 'dayjs';
import { subscriptionNumberSchema } from '@modules/zuora/identifiers';
import { disableInvoiceAutoPay, getInvoiceItems } from '@modules/zuora/invoice';
import type { GetInvoiceItemsResponse } from '@modules/zuora/types';
import type { ZuoraClient } from '@modules/zuora/zuoraClient';
import { checkPaymentSettlement } from '../../../src/refund/handlers/checkPaymentSettlement';
import { PermanentError } from '../../../src/refund/permanentError';
import { subscriptionInvoiceItemSchema } from '../../../src/refund/subscriptionInvoiceItem';
import { getLatestInvoicePayment } from '../../../src/refund/zuora/invoicePayment';
import { getSubscriptionInvoiceItems } from '../../../src/refund/zuora/subscriptionInvoiceItems';
import { getPostedInvoiceBalances } from '../../../src/refund/zuora/unpaidInvoices';

jest.mock('@modules/zuora/invoice');
jest.mock('../../../src/refund/zuora/invoicePayment');
jest.mock('../../../src/refund/zuora/subscriptionInvoiceItems');
jest.mock('../../../src/refund/zuora/unpaidInvoices');

const zuoraClient = {} as ZuoraClient;
const subscriptionNumber = subscriptionNumberSchema.parse('A-S00123456');
const today = dayjs('2026-12-01');
const postedInvoice = (Id: string, Balance = 0) => ({
	Id,
	Amount: 12,
	Balance,
	InvoiceDate: dayjs('2026-11-01'),
});
const pendingPayment = {
	id: 'payment-1',
	amount: 12,
	status: 'Processed',
	gatewayState: 'Submitted',
	paymentMethodType: 'BankTransfer',
};

const subscriptionItem = (InvoiceId: string, ChargeAmount: number) =>
	subscriptionInvoiceItemSchema.parse({
		Id: `${InvoiceId}-item`,
		InvoiceId,
		ChargeDate: '2026-11-01T00:00:00.000Z',
		ChargeAmount,
		TaxAmount: 0,
	});

const mockInvoiceItems = (sharedInvoiceId?: string) =>
	jest.mocked(getInvoiceItems).mockImplementation((_, invoiceId) =>
		Promise.resolve({
			invoiceItems: [
				{ id: `${invoiceId}-item` },
				...(invoiceId === sharedInvoiceId ? [{ id: 'other-item' }] : []),
			],
		} as GetInvoiceItemsResponse),
	);

describe('checkPaymentSettlement', () => {
	beforeEach(() => {
		jest.resetAllMocks();
		jest
			.mocked(getSubscriptionInvoiceItems)
			.mockResolvedValue([
				subscriptionItem('paid', 12),
				subscriptionItem('negative', -12),
			]);
		mockInvoiceItems();
		jest
			.mocked(getPostedInvoiceBalances)
			.mockResolvedValue([postedInvoice('paid')]);
		jest.mocked(getLatestInvoicePayment).mockResolvedValue(pendingPayment);
	});

	const refundDue = {
		subscriptionNumber,
		paidInvoiceId: 'paid',
		negativeInvoiceId: 'negative',
	};

	it('checks the paid invoice when a refund is due', async () => {
		expect(await checkPaymentSettlement(zuoraClient, refundDue, today)).toEqual(
			{
				invoiceId: 'paid',
				status: 'Pending',
				paymentId: 'payment-1',
				paymentAmount: 12,
			},
		);
		expect(getLatestInvoicePayment).toHaveBeenCalledWith(zuoraClient, 'paid');
		expect(getSubscriptionInvoiceItems).toHaveBeenCalledTimes(1);
		expect(getPostedInvoiceBalances).toHaveBeenCalledWith(zuoraClient, [
			'paid',
		]);
	});

	it('turns off AutoPay on the invoice before reading its payment', async () => {
		await checkPaymentSettlement(zuoraClient, refundDue, today);

		expect(disableInvoiceAutoPay).toHaveBeenCalledWith(zuoraClient, 'paid');
		expect(
			jest.mocked(disableInvoiceAutoPay).mock.invocationCallOrder[0],
		).toBeLessThan(
			jest.mocked(getLatestInvoicePayment).mock.invocationCallOrder[0]!,
		);
	});

	it('checks the latest posted positive invoice when no refund is due without rereading subscription items', async () => {
		jest.mocked(getSubscriptionInvoiceItems).mockResolvedValue([
			subscriptionItem('current', 12),
			{
				...subscriptionItem('draft', 12),
				ChargeDate: '2026-11-15T00:00:00.000Z',
			},
		]);
		jest
			.mocked(getPostedInvoiceBalances)
			.mockResolvedValue([postedInvoice('current')]);

		expect(
			await checkPaymentSettlement(zuoraClient, { subscriptionNumber }, today),
		).toEqual({
			invoiceId: 'current',
			status: 'Pending',
			paymentId: 'payment-1',
			paymentAmount: 12,
		});
		expect(disableInvoiceAutoPay).toHaveBeenCalledWith(zuoraClient, 'current');
		expect(getSubscriptionInvoiceItems).toHaveBeenCalledTimes(1);
		expect(getLatestInvoicePayment).toHaveBeenCalledTimes(1);
		expect(
			jest.mocked(getLatestInvoicePayment).mock.invocationCallOrder[0],
		).toBeLessThan(
			jest.mocked(disableInvoiceAutoPay).mock.invocationCallOrder[0]!,
		);
	});

	it.each([
		{ label: 'no payment', payment: undefined },
		{
			label: 'a settled Direct Debit',
			payment: { ...pendingPayment, gatewayState: 'Settled' },
		},
		{
			label: 'a card payment',
			payment: { ...pendingPayment, paymentMethodType: 'CreditCard' },
		},
	])(
		'exits without invoice writes at zero balance with $label',
		async ({ payment }) => {
			jest.mocked(getLatestInvoicePayment).mockResolvedValue(payment);
			await expect(
				checkPaymentSettlement(zuoraClient, { subscriptionNumber }, today),
			).resolves.toMatchObject({ status: 'Settled' });
			expect(disableInvoiceAutoPay).not.toHaveBeenCalled();
			expect(getInvoiceItems).not.toHaveBeenCalled();
		},
	);

	it('still disables invoice AutoPay for a balance owed without a payment', async () => {
		jest
			.mocked(getPostedInvoiceBalances)
			.mockResolvedValue([postedInvoice('paid', 12)]);
		jest.mocked(getLatestInvoicePayment).mockResolvedValue(undefined);
		await expect(
			checkPaymentSettlement(zuoraClient, { subscriptionNumber }, today),
		).resolves.toMatchObject({ status: 'Failed' });
		expect(disableInvoiceAutoPay).toHaveBeenCalledWith(zuoraClient, 'paid');
	});

	it('stops before changing AutoPay if no posted positive invoice exists', async () => {
		jest.mocked(getPostedInvoiceBalances).mockResolvedValue([]);
		await expect(
			checkPaymentSettlement(zuoraClient, { subscriptionNumber }, today),
		).rejects.toThrow(
			new PermanentError(
				`Subscription ${subscriptionNumber} has no posted positive invoice`,
			),
		);
		expect(disableInvoiceAutoPay).not.toHaveBeenCalled();
	});

	it('stops for manual recovery if a newer posted invoice does not match the refund invoice', async () => {
		jest.mocked(getSubscriptionInvoiceItems).mockResolvedValue([
			subscriptionItem('paid', 12),
			{
				...subscriptionItem('newer', 12),
				ChargeDate: '2026-11-15T00:00:00.000Z',
			},
		]);
		jest
			.mocked(getPostedInvoiceBalances)
			.mockResolvedValue([postedInvoice('paid'), postedInvoice('newer', 12)]);
		await expect(
			checkPaymentSettlement(zuoraClient, refundDue, today),
		).rejects.toThrow(
			new PermanentError(
				'Invoice paid selected for refund is not the latest posted positive invoice (newer)',
			),
		);
		expect(disableInvoiceAutoPay).not.toHaveBeenCalled();
		expect(getLatestInvoicePayment).not.toHaveBeenCalled();
	});

	it.each(['paid', 'negative'])(
		'fails without turning off AutoPay when the %s invoice has another subscription’s items',
		async (sharedInvoiceId) => {
			mockInvoiceItems(sharedInvoiceId);

			await expect(
				checkPaymentSettlement(zuoraClient, refundDue, today),
			).rejects.toBeInstanceOf(PermanentError);
			expect(disableInvoiceAutoPay).not.toHaveBeenCalled();
		},
	);
});
