import dayjs from 'dayjs';
import { ZuoraError } from '@modules/zuora/errors/zuoraError';
import { subscriptionNumberSchema } from '@modules/zuora/identifiers';
import { executeOrderRequest } from '@modules/zuora/orders/orderRequests';
import type { ZuoraClient } from '@modules/zuora/zuoraClient';
import {
	backdateCancellation,
	backdateFailedPayments,
} from '../../../src/refund/handlers/backdateCancellation';
import { subscriptionInvoiceItemSchema } from '../../../src/refund/subscriptionInvoiceItem';
import {
	deleteOrder,
	orderExists,
} from '../../../src/refund/zuora/cancellationOrder';
import { generateAndPostNegativeInvoice } from '../../../src/refund/zuora/negativeInvoice';
import { getSubscriptionCancellation } from '../../../src/refund/zuora/subscriptionCancellation';
import { getSubscriptionInvoiceItems } from '../../../src/refund/zuora/subscriptionInvoiceItems';
import { getUnpaidInvoiceIds } from '../../../src/refund/zuora/unpaidInvoices';

jest.mock('@modules/zuora/orders/orderRequests');
jest.mock('../../../src/refund/zuora/cancellationOrder');
jest.mock('../../../src/refund/zuora/subscriptionCancellation');
jest.mock('../../../src/refund/zuora/negativeInvoice');
jest.mock('../../../src/refund/zuora/subscriptionInvoiceItems');
jest.mock('../../../src/refund/zuora/unpaidInvoices');

const zuoraClient = {} as ZuoraClient;
const input = {
	subscriptionNumber: subscriptionNumberSchema.parse('A-S00123456'),
	accountNumber: 'A00123456',
	cancellationOrderNumber: 'O-00123456',
	invoiceIds: ['unpaid'],
	unpaidPeriodStart: dayjs('2026-10-01'),
};
const today = dayjs('2026-11-19');

describe('backdateCancellation', () => {
	beforeEach(() => {
		jest.resetAllMocks();
		jest
			.mocked(generateAndPostNegativeInvoice)
			.mockResolvedValue({ type: 'credit', invoiceId: 'credit' });
		jest.mocked(getSubscriptionInvoiceItems).mockResolvedValue([]);
		jest.mocked(getUnpaidInvoiceIds).mockResolvedValue([]);
	});

	it('fails without changing anything if the subscription has other unpaid invoices', async () => {
		jest.mocked(getUnpaidInvoiceIds).mockResolvedValue(['earlier']);

		await expect(
			backdateCancellation(zuoraClient, input, today),
		).rejects.toThrow(
			'Subscription A-S00123456 has other unpaid invoices earlier, as well as unpaid',
		);
		expect(deleteOrder).not.toHaveBeenCalled();
		expect(executeOrderRequest).not.toHaveBeenCalled();
		expect(generateAndPostNegativeInvoice).not.toHaveBeenCalled();
	});

	it('deletes the order and re-cancels from the unpaid period start', async () => {
		jest.mocked(orderExists).mockResolvedValue(true);
		jest.mocked(getSubscriptionCancellation).mockResolvedValue({
			status: 'Cancelled',
			subscriptionEndDate: dayjs('2026-11-01'),
		});

		expect(await backdateCancellation(zuoraClient, input, today)).toEqual({
			backdated: true,
			creditInvoiceId: 'credit',
		});
		expect(deleteOrder).toHaveBeenCalledWith(zuoraClient, 'O-00123456');
		const [, request] = jest.mocked(executeOrderRequest).mock.calls[0] ?? [];
		expect(request?.processingOptions.runBilling).toBe(false);
		expect(request?.subscriptions[0]).toMatchObject({
			subscriptionNumber: 'A-S00123456',
			orderActions: [
				{
					cancelSubscription: { cancellationEffectiveDate: '2026-10-01' },
				},
			],
		});
	});

	it('hands off only the verified unpaid invoices, including on a retry after re-cancelling', async () => {
		jest
			.mocked(orderExists)
			.mockResolvedValueOnce(true)
			.mockResolvedValueOnce(false);
		jest
			.mocked(getSubscriptionCancellation)
			.mockResolvedValueOnce({
				status: 'Cancelled',
				subscriptionEndDate: dayjs('2026-11-12'),
			})
			.mockResolvedValueOnce({
				status: 'Cancelled',
				subscriptionEndDate: dayjs('2026-10-05'),
			});
		jest.mocked(getSubscriptionInvoiceItems).mockResolvedValue(
			['older', 'unpaid', 'latest'].map((InvoiceId) =>
				subscriptionInvoiceItemSchema.parse({
					Id: `${InvoiceId}-item`,
					InvoiceId,
					ChargeDate: '2026-11-01T00:00:00Z',
					ServiceStartDate: '2026-11-01',
					ServiceEndDate: '2026-11-30',
					ChargeAmount: 12,
					TaxAmount: 0,
				}),
			),
		);
		const event = {
			...input,
			settlement: [
				{
					id: 'latest',
					serviceStart: dayjs('2026-11-05'),
					status: 'Failed',
					amount: 12,
					balance: 12,
				},
				{
					id: 'unpaid',
					serviceStart: dayjs('2026-10-05'),
					status: 'Failed',
					amount: 12,
					balance: 12,
				},
				{
					id: 'older',
					serviceStart: dayjs('2026-09-05'),
					status: 'Settled',
					amount: 12,
					balance: 0,
					payment: { id: 'paid', amount: 12 },
				},
			] as const,
		};
		const backdate = () =>
			backdateFailedPayments(
				zuoraClient,
				{ ...event, settlement: [...event.settlement] },
				today,
			);
		const result = await backdate();
		expect(result).toEqual({
			backdated: true,
			negativeInvoiceId: 'credit',
			invoiceIdsToBalance: ['latest', 'unpaid'],
		});
		await expect(backdate()).resolves.toEqual(result);
		expect(getUnpaidInvoiceIds).toHaveBeenCalledWith(zuoraClient, ['older']);
		expect(deleteOrder).toHaveBeenCalledTimes(1);
		expect(executeOrderRequest).toHaveBeenCalledTimes(1);
		expect(
			jest.mocked(executeOrderRequest).mock.calls[0]?.[1].subscriptions[0],
		).toMatchObject({
			orderActions: [
				{ cancelSubscription: { cancellationEffectiveDate: '2026-10-05' } },
			],
		});
	});

	it.each([true, false])(
		'interprets deletion error 50000020 in context (order still exists: %s)',
		async (stillExists) => {
			jest
				.mocked(orderExists)
				.mockResolvedValueOnce(true)
				.mockResolvedValueOnce(stillExists);
			jest.mocked(getSubscriptionCancellation).mockResolvedValue({
				status: 'Cancelled',
				subscriptionEndDate: dayjs('2026-11-01'),
			});
			const deletionError = new ZuoraError(
				'Order deletion failed',
				{ status: 200, responseBody: {}, responseHeaders: {} },
				[{ code: '50000020', message: 'Deletion rejected' }],
			);
			jest.mocked(deleteOrder).mockRejectedValue(deletionError);

			const result = backdateCancellation(zuoraClient, input, today);
			if (stillExists) {
				await expect(result).rejects.toThrow(
					'Cannot backdate an already billed cancellation',
				);
			} else {
				await expect(result).rejects.toBe(deletionError);
			}
			expect(executeOrderRequest).not.toHaveBeenCalled();
			expect(generateAndPostNegativeInvoice).not.toHaveBeenCalled();
		},
	);

	it('only re-cancels on a re-run after the order was deleted', async () => {
		jest.mocked(orderExists).mockResolvedValue(false);
		jest.mocked(getSubscriptionCancellation).mockResolvedValue({
			status: 'Active',
			subscriptionEndDate: dayjs('2027-10-01'),
		});

		expect(await backdateCancellation(zuoraClient, input, today)).toEqual({
			backdated: true,
			creditInvoiceId: 'credit',
		});
		expect(deleteOrder).not.toHaveBeenCalled();
		expect(executeOrderRequest).toHaveBeenCalledTimes(1);
	});

	it('changes nothing when the cancellation already covers the unpaid period', async () => {
		jest.mocked(orderExists).mockResolvedValue(true);
		jest.mocked(getSubscriptionCancellation).mockResolvedValue({
			status: 'Cancelled',
			subscriptionEndDate: dayjs('2026-09-25'),
		});

		expect(await backdateCancellation(zuoraClient, input, today)).toEqual({
			backdated: false,
			creditInvoiceId: 'credit',
		});
		expect(deleteOrder).not.toHaveBeenCalled();
		expect(executeOrderRequest).not.toHaveBeenCalled();
		expect(generateAndPostNegativeInvoice).toHaveBeenCalledWith(zuoraClient, {
			subscriptionNumber: 'A-S00123456',
			targetDate: dayjs('2026-10-01'),
			today,
			cancellationEffectiveDate: dayjs('2026-09-25'),
		});
	});

	it('requires a credit for the unpaid invoice even when generation reports nothing to refund', async () => {
		jest.mocked(orderExists).mockResolvedValue(false);
		jest.mocked(getSubscriptionCancellation).mockResolvedValue({
			status: 'Cancelled',
			subscriptionEndDate: dayjs('2026-10-01'),
		});
		jest
			.mocked(generateAndPostNegativeInvoice)
			.mockResolvedValue({ type: 'nothingToRefund' });

		await expect(
			backdateCancellation(zuoraClient, input, today),
		).rejects.toThrow('No cancellation credit found for unpaid invoices');
		expect(generateAndPostNegativeInvoice).toHaveBeenCalledWith(zuoraClient, {
			subscriptionNumber: input.subscriptionNumber,
			targetDate: input.unpaidPeriodStart,
			today,
			cancellationEffectiveDate: input.unpaidPeriodStart,
		});
	});
});
