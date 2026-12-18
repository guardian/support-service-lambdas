import { getLatestPositiveInvoiceId } from '../../src/refund/latestInvoice';
import { subscriptionInvoiceItemSchema } from '../../src/refund/subscriptionInvoiceItem';

const item = (InvoiceId: string, ChargeDate: string, ChargeAmount: number) =>
	subscriptionInvoiceItemSchema.parse({
		Id: `${InvoiceId}-item`,
		InvoiceId,
		ChargeDate,
		ServiceStartDate: ChargeDate.slice(0, 10),
		ServiceEndDate: ChargeDate.slice(0, 10),
		ChargeAmount,
		TaxAmount: 0,
	});

describe('getLatestPositiveInvoiceId', () => {
	it('ignores later invoices that are not positive', () => {
		expect(
			getLatestPositiveInvoiceId([
				item('first', '2026-09-01T00:00:00.000Z', 12),
				item('current', '2026-10-01T00:00:00.000Z', 12),
				item('negative', '2026-10-15T00:00:00.000Z', -12),
				item('zero', '2026-11-01T00:00:00.000Z', 0),
			]),
		).toBe('current');
	});

	it('throws if there is no positive invoice', () => {
		expect(() =>
			getLatestPositiveInvoiceId([item('zero', '2026-11-01T00:00:00.000Z', 0)]),
		).toThrow('Subscription has no positive invoice');
	});
});
