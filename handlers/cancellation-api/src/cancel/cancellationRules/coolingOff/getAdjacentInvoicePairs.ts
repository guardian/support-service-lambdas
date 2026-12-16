import dayjs, { type Dayjs } from 'dayjs';
import utcPlugin from 'dayjs/plugin/utc';
import { groupByToMap, minBy, zip } from '@modules/arrayFunctions';
import type { SubscriptionInvoiceItem } from '../../../refund/subscriptionInvoiceItem';
import type { RecentInvoiceSummary } from '../../getRecentInvoiceSummary';

dayjs.extend(utcPlugin);

export type BilledCharge = {
	start: Dayjs;
	end: Dayjs;
};

export type InvoiceWithChargeDetails = {
	serviceStart: Dayjs;
	hasDiscount: boolean;
	charges: BilledCharge[];
};

export type InvoicePair = {
	current: InvoiceWithChargeDetails;
	previous: InvoiceWithChargeDetails;
};

function isHolidayOrDeliveryCredit({ ChargeName }: SubscriptionInvoiceItem) {
	return (
		ChargeName === 'Holiday Credit' || ChargeName === 'Delivery-problem credit'
	);
}

function hasProductDiscount(
	items: SubscriptionInvoiceItem[],
	productName: string,
): boolean {
	return items.some((item) => {
		const appliedTo = item.AppliedToInvoiceItemId;
		if (
			appliedTo == null ||
			item.ChargeAmount >= 0 ||
			isHolidayOrDeliveryCredit(item)
		) {
			return false;
		}
		const targetProduct = items.find(({ Id }) => Id === appliedTo)?.ProductName;
		if (!targetProduct) {
			throw new Error(
				`Cannot resolve discount ${item.Id} to a product via ${appliedTo} on invoice ${item.InvoiceId}`,
			);
		}
		return targetProduct === productName;
	});
}

function isPositivePlanCharge(item: SubscriptionInvoiceItem) {
	return (
		item.ChargeAmount > 0 &&
		item.AppliedToInvoiceItemId == null &&
		item.ProductName !== 'Discounts' &&
		!isHolidayOrDeliveryCredit(item)
	);
}

function toInvoiceWithChargeDetails(
	items: SubscriptionInvoiceItem[],
	productName: string,
): InvoiceWithChargeDetails | undefined {
	const hasDiscount = hasProductDiscount(items, productName);
	const planCharges = items.filter(isPositivePlanCharge);
	const firstPlanCharge = minBy(planCharges, ({ ServiceStartDate }) =>
		Date.parse(ServiceStartDate),
	);
	if (firstPlanCharge === undefined) {
		return undefined;
	}
	const charges = planCharges
		.filter((item) => item.ProductName === productName)
		.map((item) => ({
			start: dayjs.utc(item.ServiceStartDate),
			end: dayjs.utc(item.ServiceEndDate),
		}));
	return {
		serviceStart:
			minBy(charges, ({ start }) => start.valueOf())?.start ??
			dayjs.utc(firstPlanCharge.ServiceStartDate),
		hasDiscount,
		charges,
	};
}

export function getAdjacentInvoicePairs(
	{ subscriptionInvoiceItems, postedInvoices }: RecentInvoiceSummary,
	productName: string,
): InvoicePair[] {
	const itemsByInvoice = groupByToMap(
		subscriptionInvoiceItems,
		(item) => item.InvoiceId,
	);
	// TODO:delete comment - Keep oldest-first billing order when service starts tie.
	const invoices = postedInvoices
		.toReversed()
		.flatMap(({ id }) => {
			const invoice = toInvoiceWithChargeDetails(
				itemsByInvoice.get(id) ?? [],
				productName,
			);
			return invoice === undefined ? [] : [invoice];
		})
		.sort((a, b) => a.serviceStart.diff(b.serviceStart));
	return zip(invoices, invoices.slice(1)).map(([previous, current]) => ({
		previous,
		current,
	}));
}
