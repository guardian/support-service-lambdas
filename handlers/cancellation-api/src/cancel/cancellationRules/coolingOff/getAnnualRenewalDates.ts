import type { Dayjs } from 'dayjs';
import type { BilledCharge, InvoicePair } from './getAdjacentInvoicePairs';

const isAnnual = ({ start, end }: BilledCharge) =>
	!end.isBefore(start.add(1, 'year').subtract(1, 'day'), 'day');

const isContiguous = (previous: BilledCharge, current: BilledCharge) =>
	previous.end.add(1, 'day').isSame(current.start, 'day');

export function getAnnualRenewalDates(invoicePairs: InvoicePair[]): Dayjs[] {
	return invoicePairs.flatMap(({ previous, current }) => {
		const previousAnnualCharges = previous.charges.filter(isAnnual);
		return current.charges
			.filter(
				(charge) =>
					isAnnual(charge) &&
					previousAnnualCharges.some((prior) => isContiguous(prior, charge)),
			)
			.map(({ start }) => start);
	});
}
