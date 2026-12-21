import dayjs from 'dayjs';
import { subscriptionNumberSchema } from '@modules/zuora/identifiers';
import { getInvoiceItems } from '@modules/zuora/invoice';
import { getSubscription } from '@modules/zuora/subscription';
import { ZuoraClient } from '@modules/zuora/zuoraClient';
import { handler } from '../../../src/refund/handlers/generateCancellationInvoice';
import { PermanentError } from '../../../src/refund/permanentError';
import { subscriptionInvoiceItemSchema } from '../../../src/refund/subscriptionInvoiceItem';
import {
	generateInvoice,
	getInvoiceStatus,
	postInvoice,
} from '../../../src/refund/zuora/invoiceGeneration';
import { generateAndPostNegativeInvoice } from '../../../src/refund/zuora/negativeInvoice';
import { getSubscriptionInvoiceItems } from '../../../src/refund/zuora/subscriptionInvoiceItems';

jest.mock('@modules/zuora/subscription');
jest.mock('@modules/zuora/invoice');
jest.mock('../../../src/refund/zuora/invoiceGeneration');
jest.mock('../../../src/refund/zuora/subscriptionInvoiceItems');

const zuoraClient = {} as ZuoraClient;
const today = dayjs('2026-11-19');
const input = {
	subscriptionNumber: subscriptionNumberSchema.parse('A-S00123456'),
	targetDate: dayjs('2026-11-18'),
	today,
	cancellationEffectiveDate: dayjs('2026-11-10'),
};

const invoiceItem = (
	InvoiceId: string,
	ChargeAmount: number,
	ChargeDate: string,
	ServiceEndDate = '2026-11-30',
) =>
	subscriptionInvoiceItemSchema.parse({
		Id: `${InvoiceId}-item`,
		InvoiceId,
		ChargeDate,
		ServiceStartDate: '2026-11-01',
		ServiceEndDate,
		ChargeAmount,
		TaxAmount: 0,
	});

describe('generateAndPostNegativeInvoice', () => {
	beforeEach(() => {
		jest.resetAllMocks();
		jest.mocked(getSubscription).mockResolvedValue({ accountId: 'account-1' });
		jest.mocked(getInvoiceItems).mockResolvedValue({
			invoiceItems: [{ id: 'negative-item' }],
		} as Awaited<ReturnType<typeof getInvoiceItems>>);
		jest
			.mocked(getSubscriptionInvoiceItems)
			.mockResolvedValue([
				invoiceItem('paid', 10, '2026-11-01T10:00:00.000+00:00'),
				invoiceItem('negative', -10, '2026-11-18T10:00:00.000+00:00'),
			]);
	});

	it('generates the invoice dated today, billed to the target date, and posts it', async () => {
		jest.mocked(generateInvoice).mockResolvedValue('negative');
		jest.mocked(getInvoiceStatus).mockResolvedValue('Draft');

		await expect(
			generateAndPostNegativeInvoice(zuoraClient, input),
		).resolves.toEqual({ type: 'credit', invoiceId: 'negative' });
		expect(generateInvoice).toHaveBeenCalledWith(zuoraClient, {
			accountId: 'account-1',
			invoiceDate: today,
			targetDate: dayjs('2026-11-18'),
		});
		expect(postInvoice).toHaveBeenCalledWith(zuoraClient, 'negative');
	});

	it('fails if the generated invoice is not the latest invoice', async () => {
		jest.mocked(generateInvoice).mockResolvedValue('paid');

		await expect(
			generateAndPostNegativeInvoice(zuoraClient, input),
		).rejects.toThrow(
			'Generated invoice paid is not the latest invoice negative',
		);
		expect(postInvoice).not.toHaveBeenCalled();
	});

	it('fails permanently if the latest generated invoice is positive', async () => {
		jest.mocked(generateInvoice).mockResolvedValue('positive');
		jest
			.mocked(getSubscriptionInvoiceItems)
			.mockResolvedValue([
				invoiceItem('earlier-credit', -10, '2026-11-15T10:00:00Z'),
				invoiceItem('positive', 10, '2026-11-18T10:00:00Z'),
			]);

		await expect(
			generateAndPostNegativeInvoice(zuoraClient, input),
		).rejects.toThrow(
			new PermanentError(
				'Latest invoice positive is not a cancellation credit, its total is 10',
			),
		);
		expect(postInvoice).not.toHaveBeenCalled();
	});

	it('fails with a retryable error if the generated invoice is not visible yet', async () => {
		jest.mocked(generateInvoice).mockResolvedValue('new');
		jest.mocked(getSubscriptionInvoiceItems).mockResolvedValue([]);

		const error = await generateAndPostNegativeInvoice(
			zuoraClient,
			input,
		).catch((e: unknown) => e);
		expect(error).toEqual(
			new Error(
				"Generated invoice new isn't in the subscription's invoice items yet",
			),
		);
		expect(error).not.toBeInstanceOf(PermanentError);
		expect(postInvoice).not.toHaveBeenCalled();
	});

	it('fails permanently without posting a draft that includes another subscription’s charges', async () => {
		jest.mocked(generateInvoice).mockResolvedValue('negative');
		jest.mocked(getInvoiceStatus).mockResolvedValue('Draft');
		jest.mocked(getInvoiceItems).mockResolvedValue({
			invoiceItems: [
				{ id: 'negative-item' },
				{ id: 'other-subscription-item' },
			],
		} as Awaited<ReturnType<typeof getInvoiceItems>>);

		await expect(
			generateAndPostNegativeInvoice(zuoraClient, input),
		).rejects.toBeInstanceOf(PermanentError);
		expect(getInvoiceItems).toHaveBeenCalledWith(zuoraClient, 'negative');
		expect(postInvoice).not.toHaveBeenCalled();
	});

	it('clears refundDue without returning a credit when there is nothing to bill and no invoice history', async () => {
		jest.mocked(generateInvoice).mockResolvedValue(undefined);
		jest.mocked(getSubscriptionInvoiceItems).mockResolvedValue([]);
		const env = jest.replaceProperty(process, 'env', {
			...process.env,
			STAGE: 'CODE',
		});
		const create = jest
			.spyOn(ZuoraClient, 'create')
			.mockResolvedValue(zuoraClient);
		try {
			await expect(
				handler({
					subscriptionNumber: input.subscriptionNumber,
					cancellationBillingDate: input.targetDate.format('YYYY-MM-DD'),
					cancellationEffectiveDate:
						input.cancellationEffectiveDate.format('YYYY-MM-DD'),
					refundDue: true,
				}),
			).resolves.toEqual({ refundDue: false });
		} finally {
			create.mockRestore();
			env.restore();
		}
		expect(getInvoiceStatus).not.toHaveBeenCalled();
		expect(postInvoice).not.toHaveBeenCalled();
	});

	it('rejects a generation request without the agreed cancellation effective date', async () => {
		await expect(
			handler({
				subscriptionNumber: input.subscriptionNumber,
				cancellationBillingDate: input.targetDate.format('YYYY-MM-DD'),
				refundDue: true,
			}),
		).rejects.toBeInstanceOf(PermanentError);
		expect(generateInvoice).not.toHaveBeenCalled();
	});

	it.each([undefined, -3, 0])(
		'does not use a historical invoice as the credit (historical adjustment: %s)',
		async (amount) => {
			jest.mocked(generateInvoice).mockResolvedValue(undefined);
			jest
				.mocked(getSubscriptionInvoiceItems)
				.mockResolvedValue([
					invoiceItem('earlier', 10, '2026-11-01T10:00:00Z', '2026-11-09'),
					...(amount === undefined
						? []
						: [
								invoiceItem(
									'old-adjustment',
									amount,
									'2026-11-18T10:00:00Z',
									'2026-11-09',
								),
							]),
				]);
			await expect(
				generateAndPostNegativeInvoice(zuoraClient, input),
			).resolves.toEqual({ type: 'nothingToRefund' });
			expect(getInvoiceStatus).not.toHaveBeenCalled();
		},
	);

	it.each(['2026-11-10', '2026-11-15'])(
		'fails safely when billed service ending %s is affected but only an older credit exists',
		async (end) => {
			jest.mocked(generateInvoice).mockResolvedValue(undefined);
			jest
				.mocked(getSubscriptionInvoiceItems)
				.mockResolvedValue([
					invoiceItem('earlier', 10, '2026-11-01T10:00:00Z', end),
					invoiceItem('old-credit', -3, '2026-11-09T10:00:00Z', end),
				]);
			await expect(
				generateAndPostNegativeInvoice(zuoraClient, input),
			).rejects.toBeInstanceOf(PermanentError);
			expect(getInvoiceStatus).not.toHaveBeenCalled();
			expect(postInvoice).not.toHaveBeenCalled();
		},
	);

	it.each([-10, 0])(
		'reuses an existing cancellation credit of %s on retry',
		async (amount) => {
			jest.mocked(generateInvoice).mockResolvedValue(undefined);
			jest
				.mocked(getSubscriptionInvoiceItems)
				.mockResolvedValue([
					invoiceItem('paid', 10, '2026-11-01T10:00:00Z'),
					invoiceItem('negative', amount, '2026-11-18T10:00:00Z'),
				]);
			jest.mocked(getInvoiceStatus).mockResolvedValue('Posted');
			await expect(
				generateAndPostNegativeInvoice(zuoraClient, input),
			).resolves.toEqual({ type: 'credit', invoiceId: 'negative' });
			expect(postInvoice).not.toHaveBeenCalled();
		},
	);
});
