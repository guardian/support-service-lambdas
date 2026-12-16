import type { Dayjs } from 'dayjs';
import type { InvoicePair } from './getAdjacentInvoicePairs';

export function getDiscountExpiryDates(invoicePairs: InvoicePair[]): Dayjs[] {
	return invoicePairs
		.filter(
			({ previous, current }) => previous.hasDiscount && !current.hasDiscount,
		)
		.map(({ current }) => current.serviceStart);
}
