import dayjs from 'dayjs';
import {
	orderNumberSchema,
	subscriptionNumberSchema,
} from '@modules/zuora/identifiers';
import { getInvoiceItems } from '@modules/zuora/invoice';
import type { GetInvoiceItemsResponse } from '@modules/zuora/types';
import type { ZuoraClient } from '@modules/zuora/zuoraClient';
import { balanceInvoices } from '../../../src/refund/handlers/balanceInvoices';
import { PermanentError } from '../../../src/refund/permanentError';
import { subscriptionInvoiceItemSchema } from '../../../src/refund/subscriptionInvoiceItem';
import { getSubscriptionInvoiceItems } from '../../../src/refund/zuora/subscriptionInvoiceItems';
import { zeroInvoices } from '../../../src/refund/zuora/zeroInvoices';

jest.mock('@modules/zuora/invoice');
jest.mock('../../../src/refund/zuora/subscriptionInvoiceItems');
jest.mock('../../../src/refund/zuora/zeroInvoices');

const zuoraClient = {} as ZuoraClient;
const today = dayjs('2026-11-23');
const start = '2026-11-01';
const end = '2026-11-30';
const input = {
	subscriptionNumber: subscriptionNumberSchema.parse('A-S00123456'),
	cancellationOrderNumber: orderNumberSchema.parse('O-00012345'),
	negativeInvoiceId: 'negative',
	reconciliationPlan: {
		invoiceIds: ['paid'],
		refunds: [],
	},
};

const subscriptionItem = (InvoiceId: string) =>
	subscriptionInvoiceItemSchema.parse({
		Id: `${InvoiceId}-item`,
		InvoiceId,
		ChargeDate: '2026-11-01T10:00:00.000+00:00',
		ChargeAmount: InvoiceId === 'negative' ? -10 : 10,
		TaxAmount: 0,
		ServiceStartDate: start,
		ServiceEndDate: end,
	});

const invoiceItems = (...ids: string[]) =>
	({ invoiceItems: ids.map((id) => ({ id })) }) as GetInvoiceItemsResponse;

describe('balanceInvoices', () => {
	beforeEach(() => {
		jest.resetAllMocks();
		jest
			.mocked(getSubscriptionInvoiceItems)
			.mockResolvedValue([
				subscriptionItem('paid'),
				subscriptionItem('negative'),
			]);
	});

	it('zeroes the paid invoice then the negative invoice, commented with the refund key', async () => {
		jest
			.mocked(getInvoiceItems)
			.mockImplementation((_, invoiceId) =>
				Promise.resolve(invoiceItems(`${invoiceId}-item`)),
			);

		await balanceInvoices(zuoraClient, input, today);

		expect(jest.mocked(zeroInvoices).mock.calls).toEqual([
			[
				{
					zuoraClient,
					invoiceIds: ['paid', 'negative'],
					adjustmentDate: today,
					comment: 'A-S00123456-O-00012345',
				},
			],
		]);
	});

	it.each(['paid', 'negative'])(
		'adjusts neither invoice when the %s invoice has another subscription’s items',
		async (sharedInvoiceId) => {
			jest
				.mocked(getInvoiceItems)
				.mockImplementation((_, invoiceId) =>
					Promise.resolve(
						invoiceId === sharedInvoiceId
							? invoiceItems(`${invoiceId}-item`, 'other-subscription-item')
							: invoiceItems(`${invoiceId}-item`),
					),
				);

			await expect(
				balanceInvoices(zuoraClient, input, today),
			).rejects.toBeInstanceOf(PermanentError);
			expect(zeroInvoices).not.toHaveBeenCalled();
		},
	);

	it('balances the whole matched plan and no unrelated invoice', async () => {
		jest.mocked(getSubscriptionInvoiceItems).mockResolvedValue([
			subscriptionItem('paid'),
			subscriptionItem('earlier'),
			subscriptionItem('unrelated'),
			subscriptionInvoiceItemSchema.parse({
				Id: 'negative-item',
				InvoiceId: 'negative',
				ChargeDate: '2026-11-23T10:00:00Z',
				ChargeAmount: -20,
				TaxAmount: 0,
				ServiceStartDate: start,
				ServiceEndDate: end,
			}),
		]);
		jest
			.mocked(getInvoiceItems)
			.mockImplementation((_, id) =>
				Promise.resolve(invoiceItems(`${id}-item`)),
			);
		await balanceInvoices(
			zuoraClient,
			{
				...input,
				reconciliationPlan: {
					invoiceIds: ['paid', 'earlier'],
					refunds: [],
				},
			},
			today,
		);
		expect(zeroInvoices).toHaveBeenCalledWith({
			zuoraClient,
			invoiceIds: ['paid', 'earlier', 'negative'],
			adjustmentDate: today,
			comment: 'A-S00123456-O-00012345',
		});
	});
});
