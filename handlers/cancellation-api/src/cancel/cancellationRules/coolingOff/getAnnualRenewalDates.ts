import type { Dayjs } from 'dayjs';
import type {
	BilledCharge,
	InvoicePair,
	InvoiceWithChargeDetails,
} from './getAdjacentInvoicePairs';

const isAnnual = ({ start, end }: BilledCharge) =>
	!end.isBefore(start.add(1, 'year').subtract(1, 'day'), 'day');

const isContiguous = (previous: BilledCharge, current: BilledCharge) =>
	previous.end.add(1, 'day').isSame(current.start, 'day');

function isAnnualRenewal(
	previous: InvoiceWithChargeDetails,
	current: InvoiceWithChargeDetails,
) {
	const previousAnnualCharges = previous.charges.filter(isAnnual);
	const currentAnnualCharges = current.charges.filter(isAnnual);
	return currentAnnualCharges.some((currentCharge) =>
		previousAnnualCharges.some((previousCharge) =>
			isContiguous(previousCharge, currentCharge),
		),
	);
}

export function getAnnualRenewalDates(invoicePairs: InvoicePair[]): Dayjs[] {
	return invoicePairs
		.filter(({ previous, current }) => isAnnualRenewal(previous, current))
		.map(({ current }) => current.serviceStart);
}
