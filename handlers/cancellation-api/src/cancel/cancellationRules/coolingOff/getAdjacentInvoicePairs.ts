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

function getDiscountedProducts(
	items: SubscriptionInvoiceItem[],
	billedProducts: ReadonlyMap<string, unknown>,
): ReadonlySet<string> {
	return items.reduce<ReadonlySet<string>>((discountedProducts, item) => {
		const appliedTo = item.AppliedToInvoiceItemId;
		if (
			discountedProducts.size === billedProducts.size ||
			appliedTo == null ||
			item.ChargeAmount >= 0 ||
			isHolidayOrDeliveryCredit(item)
		) {
			return discountedProducts;
		}
		const targetProduct = items.find(({ Id }) => Id === appliedTo)?.ProductName;
		if (!targetProduct) {
			throw new Error(
				`Cannot resolve discount ${item.Id} to a product via ${appliedTo} on invoice ${item.InvoiceId}`,
			);
		}
		return billedProducts.has(targetProduct) &&
			!discountedProducts.has(targetProduct)
			? new Set([...discountedProducts, targetProduct])
			: discountedProducts;
	}, new Set<string>());
}

function isBilledPlanCharge(
	item: SubscriptionInvoiceItem,
): item is SubscriptionInvoiceItem & { ProductName: string } {
	return (
		!!item.ProductName &&
		item.ChargeAmount > 0 &&
		item.AppliedToInvoiceItemId == null &&
		item.ProductName !== 'Discounts' &&
		!isHolidayOrDeliveryCredit(item)
	);
}

function getProductBills(items: SubscriptionInvoiceItem[]) {
	const chargesByProduct = groupByToMap(
		items.filter(isBilledPlanCharge),
		({ ProductName }) => ProductName,
	);
	const discountedProducts = getDiscountedProducts(items, chargesByProduct);
	return [...chargesByProduct].map(([productName, items]) => {
		const charges = items.map(({ ServiceStartDate, ServiceEndDate }) => ({
			start: dayjs.utc(ServiceStartDate),
			end: dayjs.utc(ServiceEndDate),
		}));
		return {
			productName,
			serviceStart: minBy(charges, ({ start }) => start.valueOf())!.start,
			hasDiscount: discountedProducts.has(productName),
			charges,
		};
	});
}

export function getAdjacentInvoicePairs({
	subscriptionInvoiceItems,
	postedInvoices,
}: RecentInvoiceSummary): InvoicePair[] {
	const itemsByInvoice = groupByToMap(
		subscriptionInvoiceItems,
		(item) => item.InvoiceId,
	);
	// Keep oldest-first billing order when someone signs up and switches on the same day/switches twice
	const bills = postedInvoices
		.toReversed()
		.flatMap(({ id }) => getProductBills(itemsByInvoice.get(id) ?? []));
	const billsByProduct = groupByToMap(bills, ({ productName }) => productName);
	return [...billsByProduct.values()].flatMap((productBills) => {
		const ordered = productBills.toSorted((a, b) =>
			a.serviceStart.diff(b.serviceStart),
		);
		return zip(ordered, ordered.slice(1)).map(([previous, current]) => ({
			previous,
			current,
		}));
	});
}
