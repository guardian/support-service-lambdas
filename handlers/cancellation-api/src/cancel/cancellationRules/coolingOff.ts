import dayjs, { type Dayjs } from 'dayjs';
import { groupByToMap } from '@modules/arrayFunctions';
import {
	getDiscountPeriods,
	getOfferEndDates,
	isDiscountedOn,
} from '@modules/zuora/discountPeriods';
import type { ZuoraAccount, ZuoraSubscription } from '@modules/zuora/types';
import type { SubscriptionInvoiceItem } from '../../refund/subscriptionInvoiceItem';
import type { RecentInvoiceSummary } from '../cancellationDates';

type BilledPeriod = { start: Dayjs; end: Dayjs };

export type CoolingOffOptions = {
	existingDate: Dayjs | undefined;
	checkAnnualRenewal: boolean;
	ratePlanId: string;
	periodMonths: number;
	matchesProduct: (productName: string) => boolean;
};

function isUK(country: string | null | undefined) {
	return ['GB', 'GBR', 'UK', 'UNITED KINGDOM'].includes(
		country?.trim().toUpperCase() ?? '',
	);
}

export function hasUKBillingOrDelivery(account: ZuoraAccount) {
	return (
		isUK(account.billToContact.country) || isUK(account.soldToContact?.country)
	);
}

function billedPeriods(items: SubscriptionInvoiceItem[]): BilledPeriod[] {
	return items.flatMap(({ ChargeAmount, ServiceStartDate, ServiceEndDate }) =>
		ChargeAmount > 0 && ServiceStartDate && ServiceEndDate
			? [{ start: dayjs.utc(ServiceStartDate), end: dayjs.utc(ServiceEndDate) }]
			: [],
	);
}

const isAnnualPeriod = ({ start, end }: BilledPeriod) =>
	!end.isBefore(start.add(1, 'year').subtract(1, 'day'), 'day');

type BilledInvoice = RecentInvoiceSummary['postedInvoices'][number] & {
	serviceStart: Dayjs;
	hasMatchingProduct: boolean;
	annualPeriods: BilledPeriod[];
};

function invoicesByServiceStart(
	summary: RecentInvoiceSummary,
	matchesProduct: CoolingOffOptions['matchesProduct'],
): BilledInvoice[] {
	const byInvoice = groupByToMap(
		summary.subscriptionInvoiceItems,
		(item) => item.InvoiceId,
	);
	return summary.postedInvoices
		.map((invoice) => {
			const items = byInvoice.get(invoice.id) ?? [];
			const productItems = items.filter(
				({ ProductName, ChargeAmount }) =>
					ProductName != null &&
					matchesProduct(ProductName) &&
					ChargeAmount > 0,
			);
			const hasMatchingProduct = productItems.length > 0;
			const serviceStart = (hasMatchingProduct ? productItems : items)
				.flatMap(({ ServiceStartDate }) =>
					ServiceStartDate ? [ServiceStartDate] : [],
				)
				.sort()[0];
			return {
				...invoice,
				hasMatchingProduct,
				serviceStart: serviceStart
					? dayjs.utc(serviceStart)
					: invoice.invoiceDate,
				annualPeriods: billedPeriods(productItems).filter(isAnnualPeriod),
			};
		})
		.toSorted((left, right) => left.serviceStart.diff(right.serviceStart));
}

function isAnnualRenewal(
	invoice: BilledInvoice,
	previous: BilledInvoice | undefined,
) {
	return (
		previous !== undefined &&
		previous.balance <= 0 &&
		invoice.annualPeriods.some(({ start }) =>
			previous.annualPeriods.some(({ end }) =>
				end.add(1, 'day').isSame(start, 'day'),
			),
		)
	);
}

function offerHistory(
	subscription: ZuoraSubscription,
	ratePlanId: string,
	periodMonths: number,
) {
	const ratePlans = subscription.ratePlans.filter(
		({ lastChangeType }) => lastChangeType !== 'Remove',
	);
	const discounts = getDiscountPeriods(
		ratePlans.flatMap((plan) => plan.ratePlanCharges),
		periodMonths,
	);
	const contractDate = dayjs.utc(subscription.contractEffectiveDate);
	const firstBillAfterTrial =
		ratePlans.some(
			({ id, ratePlanCharges }) =>
				id === ratePlanId &&
				ratePlanCharges.some(
					({ type, triggerEvent }) =>
						type === 'Recurring' && triggerEvent === 'CustomerAcceptance',
				),
		) &&
		dayjs.utc(subscription.customerAcceptanceDate).isAfter(contractDate, 'day')
			? dayjs.utc(subscription.customerAcceptanceDate)
			: undefined;
	const initialFreeOfferEnds = discounts.flatMap(({ charge, start, end }) =>
		charge.discountPercentage === 100 &&
		(start.isSame(contractDate, 'day') ||
			start.isSame(dayjs.utc(subscription.subscriptionStartDate), 'day')) &&
		end
			? [end]
			: [],
	);
	return {
		discounts,
		offerEnds: getOfferEndDates(discounts),
		initialPaymentDates: firstBillAfterTrial
			? [firstBillAfterTrial, ...initialFreeOfferEnds]
			: initialFreeOfferEnds,
	};
}

export async function getCoolingOffDate({
	today,
	existingDate,
	summary,
	checkAnnualRenewal,
	ratePlanId,
	periodMonths,
	matchesProduct,
	getSubscriptionHistory,
}: CoolingOffOptions & {
	today: Dayjs;
	summary: RecentInvoiceSummary;
	getSubscriptionHistory: () => Promise<ZuoraSubscription>;
}) {
	const invoices = invoicesByServiceStart(summary, matchesProduct);
	let history: ReturnType<typeof offerHistory> | undefined;
	for (const [index, invoice] of invoices.entries()) {
		const { invoiceDate, serviceStart } = invoice;
		if (existingDate && !serviceStart.isBefore(existingDate, 'day')) {
			break;
		}
		if (
			!invoice.hasMatchingProduct ||
			invoiceDate.isAfter(today, 'day') ||
			serviceStart.isAfter(today, 'day') ||
			!today.isBefore(invoiceDate.add(15, 'day'), 'day')
		) {
			continue;
		}

		const previous = invoices[index - 1];
		if (checkAnnualRenewal && isAnnualRenewal(invoice, previous)) {
			return serviceStart;
		}

		history ??= offerHistory(
			await getSubscriptionHistory(),
			ratePlanId,
			periodMonths,
		);
		if (
			previous === undefined &&
			history.initialPaymentDates.some((date) =>
				serviceStart.isSame(date, 'day'),
			)
		) {
			return serviceStart;
		}

		if (
			!isDiscountedOn(history.discounts, serviceStart) &&
			history.offerEnds.some(
				(end) =>
					!end.isAfter(serviceStart, 'day') &&
					end.isAfter(serviceStart.subtract(periodMonths, 'month'), 'day') &&
					(previous === undefined || end.isAfter(previous.serviceStart, 'day')),
			)
		) {
			return serviceStart;
		}
	}
	return existingDate;
}
