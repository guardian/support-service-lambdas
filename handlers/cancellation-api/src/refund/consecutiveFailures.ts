import type { Dayjs } from 'dayjs';

export function isInSettlementWindow(invoiceDate: Dayjs, requestedOn: Dayjs) {
	const age = requestedOn.startOf('day').diff(invoiceDate, 'day');
	return age >= 0 && age < 40;
}

export function consecutiveFailures<T>(
	newestFirst: T[],
	isFailed: (invoice: T) => boolean,
): T[] | undefined {
	const firstOther = newestFirst.findIndex((invoice) => !isFailed(invoice));
	if (firstOther === -1) {
		return newestFirst;
	}
	return newestFirst.slice(firstOther).some(isFailed)
		? undefined
		: newestFirst.slice(0, firstOther);
}
