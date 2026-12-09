import dayjs from 'dayjs';
import { ZuoraError } from '@modules/zuora/errors/zuoraError';
import { subscriptionNumberSchema } from '@modules/zuora/identifiers';
import { executeOrderRequest } from '@modules/zuora/orders/orderRequests';
import type { ZuoraClient } from '@modules/zuora/zuoraClient';
import { backdateCancellation } from '../../../src/refund/handlers/backdateCancellation';
import { subscriptionInvoiceItemSchema } from '../../../src/refund/subscriptionInvoiceItem';
import {
	deleteOrder,
	orderExists,
} from '../../../src/refund/zuora/cancellationOrder';
import { getInvoiceServiceStartDate } from '../../../src/refund/zuora/invoiceServiceStartDate';
import { generateAndPostNegativeInvoice } from '../../../src/refund/zuora/negativeInvoice';
import { getSubscriptionCancellation } from '../../../src/refund/zuora/subscriptionCancellation';
import { getSubscriptionInvoiceItems } from '../../../src/refund/zuora/subscriptionInvoiceItems';
import { getUnpaidInvoiceIds } from '../../../src/refund/zuora/unpaidInvoices';

jest.mock('@modules/zuora/orders/orderRequests');
jest.mock('../../../src/refund/zuora/cancellationOrder');
jest.mock('../../../src/refund/zuora/invoiceServiceStartDate');
jest.mock('../../../src/refund/zuora/subscriptionCancellation');
jest.mock('../../../src/refund/zuora/negativeInvoice');
jest.mock('../../../src/refund/zuora/subscriptionInvoiceItems');
jest.mock('../../../src/refund/zuora/unpaidInvoices');

const zuoraClient = {} as ZuoraClient;
const input = {
	subscriptionNumber: subscriptionNumberSchema.parse('A-S00123456'),
	accountNumber: 'A00123456',
	cancellationOrderNumber: 'O-00123456',
	unpaidInvoiceId: 'unpaid',
};
const today = dayjs('2026-11-19');

describe('backdateCancellation', () => {
	beforeEach(() => {
		jest.resetAllMocks();
		jest
			.mocked(getInvoiceServiceStartDate)
			.mockResolvedValue(dayjs('2026-10-01'));
		jest.mocked(generateAndPostNegativeInvoice).mockResolvedValue('credit');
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
			subscriptionEndDate: '2026-11-01',
		});

		expect(await backdateCancellation(zuoraClient, input, today)).toEqual({
			backdated: true,
			creditInvoiceId: 'credit',
			cancellationEffectiveDate: '2026-10-01',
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

	it('backdates once for the selected consecutive unpaid invoices and checks for other debt', async () => {
		jest.mocked(orderExists).mockResolvedValue(true);
		jest.mocked(getSubscriptionCancellation).mockResolvedValue({
			status: 'Cancelled',
			subscriptionEndDate: '2026-11-12',
		});
		jest.mocked(getSubscriptionInvoiceItems).mockResolvedValue(
			['older', 'unpaid', 'latest'].map((InvoiceId) =>
				subscriptionInvoiceItemSchema.parse({
					Id: `${InvoiceId}-item`,
					InvoiceId,
					ChargeDate: '2026-11-01T00:00:00Z',
					ChargeAmount: 12,
					TaxAmount: 0,
				}),
			),
		);
		await expect(
			backdateCancellation(
				zuoraClient,
				{
					...input,
					failure: {
						effectiveDate: '2026-10-05',
						invoiceIds: ['latest', 'unpaid'],
					},
				},
				today,
			),
		).resolves.toEqual({
			backdated: true,
			creditInvoiceId: 'credit',
			cancellationEffectiveDate: '2026-10-05',
		});
		expect(getUnpaidInvoiceIds).toHaveBeenCalledWith(zuoraClient, ['older']);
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
				subscriptionEndDate: '2026-11-01',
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
		jest
			.mocked(getSubscriptionCancellation)
			.mockResolvedValue({ status: 'Active' });

		expect(await backdateCancellation(zuoraClient, input, today)).toEqual({
			backdated: true,
			creditInvoiceId: 'credit',
			cancellationEffectiveDate: '2026-10-01',
		});
		expect(deleteOrder).not.toHaveBeenCalled();
		expect(executeOrderRequest).toHaveBeenCalledTimes(1);
	});

	it('changes nothing when the cancellation already covers the unpaid period', async () => {
		jest.mocked(orderExists).mockResolvedValue(true);
		jest.mocked(getSubscriptionCancellation).mockResolvedValue({
			status: 'Cancelled',
			subscriptionEndDate: '2026-09-25',
		});

		expect(await backdateCancellation(zuoraClient, input, today)).toEqual({
			backdated: false,
			creditInvoiceId: 'credit',
			cancellationEffectiveDate: '2026-09-25',
		});
		expect(deleteOrder).not.toHaveBeenCalled();
		expect(executeOrderRequest).not.toHaveBeenCalled();
		expect(generateAndPostNegativeInvoice).toHaveBeenCalledWith(zuoraClient, {
			subscriptionNumber: 'A-S00123456',
			targetDate: dayjs('2026-10-01'),
			today,
		});
	});
});
