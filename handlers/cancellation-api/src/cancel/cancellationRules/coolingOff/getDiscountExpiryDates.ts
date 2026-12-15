import type { Dayjs } from 'dayjs';
import type { InvoicePair } from './getAdjacentInvoicePairs';

export function getDiscountExpiryDates(invoicePairs: InvoicePair[]): Dayjs[] {
	return invoicePairs
		.filter(
			({ previous, current }) =>
				previous.charges.length > 0 &&
				current.charges.length > 0 &&
				previous.hasDiscount &&
				!current.hasDiscount,
		)
		.map(({ current }) => current.serviceStart);
}
