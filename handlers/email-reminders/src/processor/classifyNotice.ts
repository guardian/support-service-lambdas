import dayjs from 'dayjs';
import utcPlugin from 'dayjs/plugin/utc';

dayjs.extend(utcPlugin);

export type ClassifiableCharge = {
	type: string;
	model: string;
	billingPeriod: string | null;
	effectiveStartDate: Date;
	effectiveEndDate: Date;
	upToPeriods: number | null;
	upToPeriodsType: string | null;
	triggerEvent?: string;
};

type RatePlan = {
	productName: string;
	lastChangeType?: string;
	ratePlanCharges: ClassifiableCharge[];
};

export type ClassifiableSubscription = {
	contractEffectiveDate: Date;
	customerAcceptanceDate: Date;
	termEndDate: Date;
	ratePlans: RatePlan[];
};

export type Notice = 'endOfOffer' | 'renewalReminder' | 'coolingOff' | 'none';

export type Classification =
	| { status: 'unsupported'; reason: string }
	| {
			status: 'classified';
			notice: Notice;
			productName: string;
			billingPeriod: string;
			billingStartDate: string;
			productSwitchDate: string | undefined;
			anchorDate: string;
			monthsSinceAnchor: number;
			discountEndDates: string[];
	  };

const isDiscountCharge = (charge: ClassifiableCharge) =>
	charge.model.startsWith('Discount');

// The Discounts product also holds credits such as holiday stops
export const isDiscountRatePlan = (ratePlan: { productName: string }) =>
	ratePlan.productName === 'Discounts';

const billingPeriodMonths: Record<string, number> = {
	Month: 1,
	Quarter: 3,
	Annual: 12,
};

const utc = (date: Date) => dayjs.utc(date);

// Rounded to absorb bill cycle day alignment
const monthsBetween = (from: Date, to: Date) =>
	Math.round(utc(to).diff(utc(from), 'month', true));

// Zuora caps a discount's effectiveEndDate at the term end, so work out the real end from its periods.
// A discount's billing periods are its own, which can differ from the product's (e.g. 12 months off an annual plan).
export function discountEndDate(
	charge: ClassifiableCharge,
	productPeriodMonths: number,
): Date | undefined {
	const { upToPeriods, upToPeriodsType, effectiveStartDate } = charge;
	const periodMonths =
		(charge.billingPeriod === null
			? undefined
			: billingPeriodMonths[charge.billingPeriod]) ?? productPeriodMonths;
	if (upToPeriods === null) {
		return undefined;
	}
	switch (upToPeriodsType) {
		case 'Months':
			return utc(effectiveStartDate).add(upToPeriods, 'month').toDate();
		case 'Billing_Periods':
			return utc(effectiveStartDate)
				.add(upToPeriods * periodMonths, 'month')
				.toDate();
		case 'Years':
			return utc(effectiveStartDate)
				.add(upToPeriods * 12, 'month')
				.toDate();
		case null:
		default:
			return undefined;
	}
}

// Billing starts on the customer acceptance date for almost all charges, which can be weeks after the contract date,
// e.g. after a trial or when delivery starts; some older charges are triggered on the contract date instead.
// These dates are fixed, so amendments such as price rises don't move the anchor.
function billingStartDate(
	subscription: ClassifiableSubscription,
	charge: ClassifiableCharge | undefined,
): Date {
	return charge?.triggerEvent === 'CustomerAcceptance'
		? subscription.customerAcceptanceDate
		: subscription.contractEffectiveDate;
}

// Charges end at the term end, but the subscription renews then, so they carry on.
// The term end needn't be a billing date, e.g. after a product switch moves the billing day.
const ratePlanEndsBefore = (ratePlan: RatePlan, date: Date, termEnd: Date) =>
	ratePlan.ratePlanCharges.every(
		(charge) =>
			charge.effectiveEndDate.getTime() !== termEnd.getTime() &&
			charge.effectiveEndDate.getTime() < date.getTime(),
	);

// An introductory plan such as Guardian Weekly's 6 for 6 ends on a billing date, when the main plan takes over
function getActiveProductRatePlans(
	ratePlans: RatePlan[],
	billing: Date,
	termEnd: Date,
) {
	const activeOnBillingDate = ratePlans.filter(
		(ratePlan) =>
			!isDiscountRatePlan(ratePlan) &&
			!ratePlanEndsBefore(ratePlan, billing, termEnd),
	);
	const activeOnAndAfterBillingDate = activeOnBillingDate.filter(
		(ratePlan) =>
			!ratePlanEndsBefore(
				ratePlan,
				utc(billing).add(1, 'day').toDate(),
				termEnd,
			),
	);
	return activeOnAndAfterBillingDate.length > 0
		? activeOnAndAfterBillingDate
		: activeOnBillingDate;
}

// A product or billing frequency switch removes the old product rate plan, ending its charges on the switch date.
// Introductory plans such as Guardian Weekly's 6 for 6 aren't removed, but end when the main plan starts billing, so count the same way.
// The added rate plan's own dates aren't reliable: its trigger dates are the subscription's, and later amendments add charge segments.
// Price rises and catalogue migrations also replace the rate plan, but keep the product, frequency and billing date, so aren't switches.
function productSwitchDates(
	subscription: ClassifiableSubscription,
	current: RatePlan,
	billingPeriod: string,
): Date[] {
	return subscription.ratePlans
		.filter((ratePlan) => ratePlan !== current && !isDiscountRatePlan(ratePlan))
		.filter(
			(ratePlan) =>
				ratePlan.productName !== current.productName ||
				ratePlan.ratePlanCharges.find((charge) => charge.type === 'Recurring')
					?.billingPeriod !== billingPeriod,
		)
		.flatMap((ratePlan) => ratePlan.ratePlanCharges)
		.map((charge) => charge.effectiveEndDate);
}

const latestUpTo = (billing: Date, dates: Date[]) =>
	dates
		.filter((date) => date.getTime() <= billing.getTime())
		.sort((a, b) => a.getTime() - b.getTime())
		.at(-1);

// Monthly and quarterly subscriptions get a renewal reminder every 6 months after the anchor
const reminderIntervalMonths = 6;

// Which notice is due a number of days before a billing date; an offer ending takes priority over a renewal reminder
function noticeFor({
	daysBefore,
	isAnnual,
	isOfferEnd,
	monthsSinceAnchor,
}: {
	daysBefore: number;
	isAnnual: boolean;
	isOfferEnd: boolean;
	monthsSinceAnchor: number;
}): Notice {
	// every annual payment after the first is a renewal
	const isRenewal = isAnnual
		? monthsSinceAnchor > 0
		: monthsSinceAnchor > 0 && monthsSinceAnchor % reminderIntervalMonths === 0;
	if (daysBefore === 0) {
		return isOfferEnd || (isAnnual && isRenewal) ? 'coolingOff' : 'none';
	}
	if (daysBefore === 7 || (isAnnual && daysBefore === 14)) {
		return isOfferEnd ? 'endOfOffer' : isRenewal ? 'renewalReminder' : 'none';
	}
	return 'none';
}

export function classifyNotice(
	subscription: ClassifiableSubscription,
	billingDate: string,
	daysBefore: number,
): Classification {
	const billing = dayjs.utc(billingDate).toDate();
	// Includes ended discounts, which give the last offer end
	const currentRatePlans = subscription.ratePlans.filter(
		(ratePlan) => ratePlan.lastChangeType !== 'Remove',
	);
	const activeProductRatePlans = getActiveProductRatePlans(
		currentRatePlans,
		billing,
		subscription.termEndDate,
	);
	const [activeProductRatePlan, ...otherActiveProductRatePlans] =
		activeProductRatePlans;
	if (
		activeProductRatePlan === undefined ||
		otherActiveProductRatePlans.length > 0
	) {
		return {
			status: 'unsupported',
			reason: `expected one product rate plan, found ${activeProductRatePlans.length}`,
		};
	}
	const productCharge = activeProductRatePlan.ratePlanCharges.find(
		(charge) => charge.type === 'Recurring',
	);
	const billingPeriod = productCharge?.billingPeriod;
	const periodMonths =
		billingPeriod === undefined || billingPeriod === null
			? undefined
			: billingPeriodMonths[billingPeriod];
	if (billingPeriod === undefined || billingPeriod === null || !periodMonths) {
		return {
			status: 'unsupported',
			reason: `unsupported billing period ${billingPeriod}`,
		};
	}

	const discountPeriods = currentRatePlans
		.flatMap((ratePlan) => ratePlan.ratePlanCharges)
		.filter(isDiscountCharge)
		.map((charge) => ({
			start: charge.effectiveStartDate,
			end: discountEndDate(charge, periodMonths),
		}));
	// An offer only ends when no other discount carries on, as the price doesn't go up.
	// Usually a cancellation save discount followed by another one, booked together or before the first ends.
	const isStillDiscounted = (date: Date) =>
		discountPeriods.some(
			({ start, end }) =>
				start.getTime() <= date.getTime() &&
				(end === undefined || end.getTime() > date.getTime()),
		);
	const discountEnds = discountPeriods
		.map(({ end }) => end)
		.filter((date): date is Date => date !== undefined)
		.filter((date) => !isStillDiscounted(date))
		.sort((a, b) => a.getTime() - b.getTime());
	const discountEndDates = discountEnds.map((date) =>
		utc(date).format('YYYY-MM-DD'),
	);

	const billingStart = billingStartDate(subscription, productCharge);
	// Including a switch on the billing date, which starts the new product's billing rather than renewing
	const lastProductSwitch = latestUpTo(
		billing,
		productSwitchDates(subscription, activeProductRatePlan, billingPeriod),
	);
	// An offer ending on the billing date gives its own notices, see noticeFor
	const lastOfferEnd = latestUpTo(billing, discountEnds);
	// The anchor is the latest of when billing started, the last product switch and the end of the last offer, i.e. its first full-price payment
	const anchor = [lastProductSwitch, lastOfferEnd].reduce<Date>(
		(latest, date) =>
			date !== undefined && date.getTime() > latest.getTime() ? date : latest,
		billingStart,
	);
	const monthsSinceAnchor = monthsBetween(anchor, billing);

	return {
		status: 'classified',
		notice: noticeFor({
			daysBefore,
			isAnnual: periodMonths === 12,
			isOfferEnd: discountEndDates.includes(billingDate),
			monthsSinceAnchor,
		}),
		productName: activeProductRatePlan.productName,
		billingPeriod,
		billingStartDate: utc(billingStart).format('YYYY-MM-DD'),
		productSwitchDate:
			lastProductSwitch && utc(lastProductSwitch).format('YYYY-MM-DD'),
		anchorDate: utc(anchor).format('YYYY-MM-DD'),
		monthsSinceAnchor,
		discountEndDates,
	};
}
