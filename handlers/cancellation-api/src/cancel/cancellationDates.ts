import type { Dayjs } from 'dayjs';
import dayjs from 'dayjs';
import { distinct, getSingleOrThrow } from '@modules/arrayFunctions';
import type { SubscriptionNumber } from '@modules/zuora/identifiers';
import type { RatePlanCharge } from '@modules/zuora/types';
import type { ZuoraClient } from '@modules/zuora/zuoraClient';
import { getPositiveInvoices } from '../refund/latestInvoice';
import { getInvoiceServiceStartDate } from '../refund/zuora/invoiceServiceStartDate';
import { getSubscriptionInvoiceItems } from '../refund/zuora/subscriptionInvoiceItems';
import { getPostedInvoiceBalances } from '../refund/zuora/unpaidInvoices';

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

export async function getRecentInvoiceSummary(
	zuoraClient: ZuoraClient,
	subscriptionNumber: SubscriptionNumber,
	now: Dayjs,
) {
	const subscriptionInvoiceItems = await getSubscriptionInvoiceItems(
		zuoraClient,
		subscriptionNumber,
		now,
	);
	const positiveInvoices = getPositiveInvoices(subscriptionInvoiceItems);
	const posted = await getPostedInvoiceBalances(
		zuoraClient,
		positiveInvoices.map(({ invoiceId }) => invoiceId),
	);
	const postedById = new Map(
		posted.map(({ Id, Amount, Balance }) => [
			Id,
			{ id: Id, amount: Amount, balance: Balance },
		]),
	);
	const [latest, previous] = positiveInvoices
		.filter(({ invoiceId }) => postedById.has(invoiceId))
		.sort((a, b) => b.chargeDate - a.chargeDate);
	return {
		subscriptionInvoiceItems,
		latestInvoice:
			latest === undefined ? undefined : postedById.get(latest.invoiceId),
		previousInvoice:
			previous === undefined ? undefined : postedById.get(previous.invoiceId),
	};
}

export async function findUnpaidInvoiceId(
	zuoraClient: ZuoraClient,
	subscriptionNumber: SubscriptionNumber,
	now: Dayjs,
): Promise<string | undefined> {
	const { latestInvoice, previousInvoice } = await getRecentInvoiceSummary(
		zuoraClient,
		subscriptionNumber,
		now,
	);
	if (latestInvoice === undefined || latestInvoice.balance <= 0) {
		return undefined;
	}
	if (previousInvoice !== undefined && previousInvoice.balance > 0) {
		throw new Error(
			`Subscription ${subscriptionNumber} has multiple unpaid invoices: ${latestInvoice.id}, ${previousInvoice.id}`,
		);
	}
	return latestInvoice.id;
}

export async function getUnpaidPeriodStart(
	zuoraClient: ZuoraClient,
	subscriptionNumber: SubscriptionNumber,
	now: Dayjs,
): Promise<Dayjs | undefined> {
	const invoiceId = await findUnpaidInvoiceId(
		zuoraClient,
		subscriptionNumber,
		now,
	);
	return invoiceId === undefined
		? undefined
		: getInvoiceServiceStartDate(zuoraClient, subscriptionNumber, invoiceId);
}
