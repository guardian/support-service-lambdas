import { stageFromEnvironment } from '@modules/stage';
import { ZuoraClient } from '@modules/zuora/zuoraClient';
import {
	createRefund,
	handler,
} from '../../../src/refund/handlers/createRefund';
import { PermanentError } from '../../../src/refund/permanentError';
import { refundWorkflowInputSchema } from '../../../src/refund/refundWorkflowInput';
import {
	getPaymentInvoiceIds,
	getPaymentRefundAmount,
} from '../../../src/refund/zuora/invoicePayment';
import {
	createRefund as createZuoraRefund,
	getRefund,
	getRefundsByComment,
} from '../../../src/refund/zuora/refund';

jest.mock('../../../src/refund/zuora/refund');
jest.mock('../../../src/refund/zuora/invoicePayment');
jest.mock('@modules/stage');

const zuoraClient = {} as ZuoraClient;
const input = {
	refundKey: 'A-S00123456-O-00123456',
	invoiceId: 'invoice-1',
	paymentId: 'payment-1',
	refundAmount: 12,
};

describe('createRefund', () => {
	beforeEach(() => {
		jest.resetAllMocks();
		jest.mocked(getPaymentInvoiceIds).mockResolvedValue(['invoice-1']);
		jest.mocked(getPaymentRefundAmount).mockResolvedValue(0);
	});

	it('refunds the payment with the refund key as its comment', async () => {
		jest.mocked(getRefundsByComment).mockResolvedValue([]);
		jest.mocked(createZuoraRefund).mockResolvedValue('refund-1');
		jest
			.mocked(getRefund)
			.mockResolvedValue({ id: 'refund-1', amount: 12, status: 'Processed' });

		expect(await createRefund(zuoraClient, input)).toEqual({
			refundId: 'refund-1',
		});
		expect(createZuoraRefund).toHaveBeenCalledWith({
			zuoraClient,
			paymentId: 'payment-1',
			amount: 12,
			comment: 'A-S00123456-O-00123456',
		});
	});

	it('does not refund again on a re-run', async () => {
		jest
			.mocked(getRefundsByComment)
			.mockResolvedValue([{ id: 'refund-1', amount: 12, status: 'Processed' }]);

		expect(await createRefund(zuoraClient, input)).toEqual({
			refundId: 'refund-1',
		});
		expect(createZuoraRefund).not.toHaveBeenCalled();
	});

	it('fails without refunding again if the existing refund is not processed yet', async () => {
		jest
			.mocked(getRefundsByComment)
			.mockResolvedValue([
				{ id: 'refund-1', amount: 12, status: 'Processing' },
			]);

		const error: unknown = await createRefund(zuoraClient, input).catch(
			(e: unknown) => e,
		);
		expect(error).toEqual(new Error('Refund refund-1 is still processing'));
		expect(error).not.toBeInstanceOf(PermanentError);
		expect(createZuoraRefund).not.toHaveBeenCalled();
	});

	it('fails permanently if the refund has errored', async () => {
		jest
			.mocked(getRefundsByComment)
			.mockResolvedValue([{ id: 'refund-1', amount: 12, status: 'Error' }]);

		await expect(createRefund(zuoraClient, input)).rejects.toThrow(
			new PermanentError(
				'Refund refund-1 has status Error, expected Processed',
			),
		);
	});

	it('fails if the existing refund is for a different amount', async () => {
		jest
			.mocked(getRefundsByComment)
			.mockResolvedValue([{ id: 'refund-1', amount: 5, status: 'Processed' }]);

		await expect(createRefund(zuoraClient, input)).rejects.toThrow(
			'Refund refund-1 is for 5, expected 12',
		);
	});

	it('fails permanently without refunding if the payment was also applied to another invoice', async () => {
		jest.mocked(getRefundsByComment).mockResolvedValue([]);
		jest
			.mocked(getPaymentInvoiceIds)
			.mockResolvedValue(['invoice-1', 'other-invoice']);

		await expect(createRefund(zuoraClient, input)).rejects.toBeInstanceOf(
			PermanentError,
		);
		expect(getPaymentInvoiceIds).toHaveBeenCalledWith(zuoraClient, 'payment-1');
		expect(createZuoraRefund).not.toHaveBeenCalled();
	});

	it('fails permanently without refunding if the payment has already been refunded', async () => {
		jest.mocked(getRefundsByComment).mockResolvedValue([]);
		jest.mocked(getPaymentRefundAmount).mockResolvedValue(12);

		await expect(createRefund(zuoraClient, input)).rejects.toThrow(
			'Payment payment-1 has already had 12 refunded',
		);
		expect(createZuoraRefund).not.toHaveBeenCalled();
	});
});

it('resumes a batch without reissuing the completed refund and returns only the invoices to balance', async () => {
	jest.resetAllMocks();
	const state = refundWorkflowInputSchema.parse({
		subscriptionNumber: 'A-S00123456',
		accountNumber: 'A001',
		cancellationOrderNumber: 'O-00123456',
		cancellationBillingDate: '2026-12-08',
		cancellationEffectiveDate: '2026-12-01',
		refundDue: true,
	});
	jest
		.mocked(getPaymentInvoiceIds)
		.mockImplementation((_, id) =>
			Promise.resolve([id === 'payment-1' ? 'invoice-1' : 'invoice-2']),
		);
	jest
		.mocked(getRefundsByComment)
		.mockResolvedValueOnce([
			{ id: 'refund-1', amount: 12, status: 'Processed' },
		])
		.mockResolvedValueOnce([]);
	jest.mocked(getPaymentRefundAmount).mockResolvedValue(0);
	jest.mocked(createZuoraRefund).mockResolvedValue('refund-2');
	jest
		.mocked(getRefund)
		.mockResolvedValue({ id: 'refund-2', amount: 18, status: 'Processed' });

	jest.mocked(stageFromEnvironment).mockReturnValue('CODE');
	const create = jest
		.spyOn(ZuoraClient, 'create')
		.mockResolvedValue(zuoraClient);
	try {
		await expect(
			handler({
				...state,
				negativeInvoiceId: 'credit',
				refundInvoiceIds: ['invoice-1', 'invoice-2'],
				settlement: [
					{
						id: 'invoice-1',
						amount: 12,
						balance: 0,
						serviceStart: '2026-12-02',
						status: 'Settled',
						payment: { id: 'payment-1', amount: 12 },
					},
					{
						id: 'invoice-2',
						amount: 18,
						balance: 0,
						serviceStart: '2026-12-01',
						status: 'Settled',
						payment: { id: 'payment-2', amount: 18 },
					},
				],
			}),
		).resolves.toEqual({ invoiceIdsToBalance: ['invoice-1', 'invoice-2'] });
	} finally {
		create.mockRestore();
	}
	expect(createZuoraRefund).toHaveBeenCalledTimes(1);
	expect(createZuoraRefund).toHaveBeenCalledWith({
		zuoraClient,
		paymentId: 'payment-2',
		amount: 18,
		comment: 'A-S00123456-O-00123456-payment-2',
	});
});

it('rejects a missing cancellation credit before calling Zuora', async () => {
	const create = jest.spyOn(ZuoraClient, 'create');
	try {
		await expect(
			handler({
				subscriptionNumber: 'A-S00123456',
				cancellationOrderNumber: 'O-00123456',
				cancellationEffectiveDate: '2026-12-01',
				refundInvoiceIds: ['invoice-1'],
				settlement: [
					{
						id: 'invoice-1',
						amount: 12,
						balance: 0,
						serviceStart: '2026-12-01',
						status: 'Settled',
						payment: { id: 'payment-1', amount: 12 },
					},
				],
			}),
		).rejects.toThrow(/negativeInvoiceId/);
		expect(create).not.toHaveBeenCalled();
	} finally {
		create.mockRestore();
	}
});
