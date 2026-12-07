import type { Dayjs } from 'dayjs';
import dayjs from 'dayjs';
import { distinct, getSingleOrThrow } from '@modules/arrayFunctions';
import type { SubscriptionNumber } from '@modules/zuora/identifiers';
import type { RatePlanCharge } from '@modules/zuora/types';
import { getUnpaidSubscriptionInvoices } from '@modules/zuora/unpaidSubscriptionInvoices';
import type { ZuoraClient } from '@modules/zuora/zuoraClient';

export function getPaidPeriodEnd(charges: RatePlanCharge[], now: Dayjs): Dayjs {
	const today = now.startOf('day');
	const dates = charges.map(({ chargedThroughDate }) => {
		if (chargedThroughDate === null) {
			throw new Error('Missing chargedThroughDate for current paid period');
		}
		return dayjs(chargedThroughDate).format('YYYY-MM-DD');
	});
	const date = dayjs(
		getSingleOrThrow(
			distinct(dates),
			(message) =>
				new Error(`Cannot determine a single chargedThroughDate: ${message}`),
		),
	);
	if (!date.isAfter(today) && now.isAfter(today.add(12, 'hour'))) {
		throw new Error('chargedThroughDate is stale after the bill-run deadline');
	}
	return date;
}

export async function getUnpaidPeriodStart(
	zuoraClient: ZuoraClient,
	subscriptionNumber: SubscriptionNumber,
	accountId: string,
	now: Dayjs,
): Promise<Dayjs | undefined> {
	const invoices = await getUnpaidSubscriptionInvoices(
		zuoraClient,
		subscriptionNumber,
		accountId,
		now,
	);
	return invoices
		.flatMap(({ serviceStartDates }) => serviceStartDates)
		.sort((a, b) => a.valueOf() - b.valueOf())[0];
}
