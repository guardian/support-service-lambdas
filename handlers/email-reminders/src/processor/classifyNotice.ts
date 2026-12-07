import dayjs, { type Dayjs } from 'dayjs';
import utcPlugin from 'dayjs/plugin/utc';
import { zuoraDateFormat } from '@modules/zuora/utils';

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

const latest = (dates: Dayjs[]) =>
	dates.reduce<Dayjs | undefined>(
		(acc, date) => (acc === undefined || date.isAfter(acc) ? date : acc),
		undefined,
	);

// Rounded to absorb bill cycle day alignment
const monthsBetween = (from: Dayjs, to: Dayjs) =>
	Math.round(to.diff(from, 'month', true));

// Zuora caps a discount's effectiveEndDate at the term end, so work out the real end from its periods.
// A discount's billing periods are its own, which can differ from the product's (e.g. 12 months off an annual plan).
function discountEndDate(
	charge: ClassifiableCharge,
	productPeriodMonths: number,
): Dayjs | undefined {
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
			return utc(effectiveStartDate).add(upToPeriods, 'month');
		case 'Billing_Periods':
			return utc(effectiveStartDate).add(upToPeriods * periodMonths, 'month');
		case 'Years':
			return utc(effectiveStartDate).add(upToPeriods * 12, 'month');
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
): Dayjs {
	return utc(
		charge?.triggerEvent === 'CustomerAcceptance'
			? subscription.customerAcceptanceDate
			: subscription.contractEffectiveDate,
	);
}

// Charges end at the term end, but the subscription renews then, so they carry on.
// The term end needn't be a billing date, e.g. after a product switch moves the billing day.
const ratePlanEndsBefore = (ratePlan: RatePlan, date: Dayjs, termEnd: Dayjs) =>
	ratePlan.ratePlanCharges.every((charge) => {
		const end = utc(charge.effectiveEndDate);
		return !end.isSame(termEnd) && end.isBefore(date);
	});

// An introductory plan such as Guardian Weekly's 6 for 6 ends on a billing date, when the main plan takes over
function getActiveProductRatePlans(
	ratePlans: RatePlan[],
	billing: Dayjs,
	termEnd: Dayjs,
) {
	const activeOnBillingDate = ratePlans.filter(
		(ratePlan) =>
			!isDiscountRatePlan(ratePlan) &&
			!ratePlanEndsBefore(ratePlan, billing, termEnd),
	);
	const activeOnAndAfterBillingDate = activeOnBillingDate.filter(
		(ratePlan) => !ratePlanEndsBefore(ratePlan, billing.add(1, 'day'), termEnd),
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
): Dayjs[] {
	return subscription.ratePlans
		.filter((ratePlan) => ratePlan !== current && !isDiscountRatePlan(ratePlan))
		.filter(
			(ratePlan) =>
				ratePlan.productName !== current.productName ||
				ratePlan.ratePlanCharges.find((charge) => charge.type === 'Recurring')
					?.billingPeriod !== billingPeriod,
		)
		.flatMap((ratePlan) => ratePlan.ratePlanCharges)
		.map((charge) => utc(charge.effectiveEndDate));
}

const latestUpTo = (billing: Dayjs, dates: Dayjs[]) =>
	latest(dates.filter((date) => !date.isAfter(billing)));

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
	const billing = dayjs.utc(billingDate);
	// Includes ended discounts, which give the last offer end
	const currentRatePlans = subscription.ratePlans.filter(
		(ratePlan) => ratePlan.lastChangeType !== 'Remove',
	);
	const activeProductRatePlans = getActiveProductRatePlans(
		currentRatePlans,
		billing,
		utc(subscription.termEndDate),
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
			start: utc(charge.effectiveStartDate),
			end: discountEndDate(charge, periodMonths),
		}));
	// We only count an offer as ended when no other discount follows directly on from it,
	// otherwise the price doesn't actually go up and we should not send a notice.
	// This can happen when there is a cancellation save discount followed immediately by
	// another one, either booked together or before the first ends.
	const isStillDiscounted = (date: Dayjs) =>
		discountPeriods.some(
			({ start, end }) =>
				!start.isAfter(date) && (end === undefined || end.isAfter(date)),
		);
	const discountEnds = discountPeriods
		.map(({ end }) => end)
		.filter((date): date is Dayjs => date !== undefined)
		.filter((date) => !isStillDiscounted(date))
		.sort((a, b) => a.diff(b));

	const billingStart = billingStartDate(subscription, productCharge);
	// Including a switch on the billing date, which starts the new product's billing rather than renewing
	const lastProductSwitch = latestUpTo(
		billing,
		productSwitchDates(subscription, activeProductRatePlan, billingPeriod),
	);
	// An offer ending on the billing date gives its own notices, see noticeFor
	const lastOfferEnd = latestUpTo(billing, discountEnds);
	// The anchor is the latest of when billing started, the last product switch and the end of the last offer, i.e. its first full-price payment
	const anchor =
		latest(
			[billingStart, lastProductSwitch, lastOfferEnd].filter(
				(date): date is Dayjs => date !== undefined,
			),
		) ?? billingStart;
	const monthsSinceAnchor = monthsBetween(anchor, billing);

	return {
		status: 'classified',
		notice: noticeFor({
			daysBefore,
			isAnnual: periodMonths === 12,
			isOfferEnd: discountEnds.some((date) => date.isSame(billing)),
			monthsSinceAnchor,
		}),
		productName: activeProductRatePlan.productName,
		billingPeriod,
		billingStartDate: zuoraDateFormat(billingStart),
		productSwitchDate: lastProductSwitch && zuoraDateFormat(lastProductSwitch),
		anchorDate: zuoraDateFormat(anchor),
		monthsSinceAnchor,
		discountEndDates: discountEnds.map(zuoraDateFormat),
	};
}
