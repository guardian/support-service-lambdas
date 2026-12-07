import type { Dayjs } from 'dayjs';
import type { SubscriptionNumber } from '@modules/zuora/identifiers';
import { getInvoiceServiceStartDates } from '@modules/zuora/invoiceServiceStartDates';
import type { ZuoraClient } from '@modules/zuora/zuoraClient';
import { PermanentError } from '../permanentError';

/**
 * The start of the earliest period the subscription's items on an invoice pay for.
 */
export async function getInvoiceServiceStartDate(
	zuoraClient: ZuoraClient,
	subscriptionNumber: SubscriptionNumber,
	invoiceId: string,
): Promise<Dayjs> {
	const dates = await getInvoiceServiceStartDates(
		zuoraClient,
		subscriptionNumber,
		invoiceId,
	);
	const earliest = dates.sort((a, b) => a.valueOf() - b.valueOf())[0];
	if (earliest === undefined) {
		throw new PermanentError(
			`Invoice ${invoiceId} has no items for subscription ${subscriptionNumber}`,
		);
	}
	return earliest;
}
