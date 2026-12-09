import dayjs from 'dayjs';
import utcPlugin from 'dayjs/plugin/utc';
import { z } from 'zod';
import { logger } from '@modules/logger/logger';
import type { ProductKey } from '@modules/product-catalog/productCatalog';
import { zuoraCatalogToProductKey } from '@modules/product-catalog/zuoraToProductNameMappings';
import { zuoraSubscriptionSchema } from '@modules/zuora/types';
import type { Outcome, ProcessorInput } from '../stepData';
import type { Classification } from './classifyNotice';
import { classifyNotice, isDiscountRatePlan } from './classifyNotice';

dayjs.extend(utcPlugin);

export const reminderSubscriptionSchema = zuoraSubscriptionSchema.extend({
	autoRenew: z.boolean(),
});

export type ReminderSubscription = z.infer<typeof reminderSubscriptionSchema>;

export type ProcessorServices = {
	getSubscription: (
		subscriptionNumber: string,
	) => Promise<ReminderSubscription>;
};

// Every product must be listed, so a new product needs a decision on whether it gets notices; Stripe products are never in Zuora
const inScopeProducts: Record<ProductKey, boolean> = {
	Contribution: false,
	DigitalSubscription: true,
	GuardianAdLite: true,
	GuardianPatron: false,
	GuardianWeeklyDomestic: true,
	GuardianWeeklyRestOfWorld: true,
	GuardianWeeklyZoneA: true,
	GuardianWeeklyZoneB: true,
	GuardianWeeklyZoneC: true,
	HomeDelivery: true,
	NationalDelivery: true,
	NewspaperVoucher: true,
	OneTimeContribution: false,
	PartnerMembership: true,
	Patron: true,
	SubscriptionCard: true,
	SupporterMembership: true,
	SupporterPlus: true,
	TierThree: true,
};

const isInScope = (key: ProductKey) => inScopeProducts[key];

// Logged when no charge bills on the date any more, i.e. the subscription changed after the query; an alarm is based on this text
export const chargeNotBillingMessage = 'EMAIL_REMINDER_CHARGE_NOT_BILLING';
export const outcomeMessage = 'EMAIL_REMINDER_OUTCOME';

function checkEligibility(subscription: ReminderSubscription) {
	const productKeys = subscription.ratePlans
		.filter((ratePlan) => ratePlan.lastChangeType !== 'Remove')
		.map((ratePlan) => zuoraCatalogToProductKey[ratePlan.productName])
		.filter((key) => key !== undefined);
	const inScopeProduct = productKeys.some(isInScope);
	return {
		status: subscription.status,
		autoRenew: subscription.autoRenew,
		productKeys,
		inScopeProduct,
		eligible:
			subscription.status === 'Active' &&
			subscription.autoRenew &&
			inScopeProduct,
	};
}

const isBillingDate = (date: Date | null, message: ProcessorInput) =>
	date !== null && dayjs.utc(date).isSame(dayjs.utc(message.billingDate));

// On the billing date the bill run may already have billed the charge, see queryZuora
const chargeBillsOnBillingDate =
	(message: ProcessorInput) =>
	(charge: {
		chargedThroughDate: Date | null;
		processedThroughDate: Date | null;
	}) =>
		isBillingDate(charge.chargedThroughDate, message) ||
		(message.daysBefore === 0 &&
			isBillingDate(charge.processedThroughDate, message));

// False when the subscription changed after the query
const subscriptionStillBillsOnBillingDate = (
	subscription: ReminderSubscription,
	message: ProcessorInput,
) =>
	subscription.ratePlans
		.flatMap((ratePlan) => ratePlan.ratePlanCharges)
		.some(chargeBillsOnBillingDate(message));

// The query matches any charge, but the classifier assumes the product itself bills on the date.
// A replacement plan, e.g. after a price rise, has no charged-through date until it starts, so the removed plan it replaces carries the date.
const productChargeBillsOnBillingDate = (
	subscription: ReminderSubscription,
	message: ProcessorInput,
) =>
	subscription.ratePlans
		.filter((ratePlan) => !isDiscountRatePlan(ratePlan))
		.flatMap((ratePlan) =>
			ratePlan.lastChangeType === 'Remove'
				? ratePlan.ratePlanCharges.filter((charge) =>
						isBillingDate(charge.effectiveEndDate, message),
					)
				: ratePlan.ratePlanCharges,
		)
		.some(chargeBillsOnBillingDate(message));

export function decideNoticeTypeForSubscription(
	subscription: ReminderSubscription,
	message: ProcessorInput,
): Outcome {
	const eligibility = checkEligibility(subscription);
	if (!eligibility.eligible) {
		const outcome: Outcome = { outcome: 'ineligible' };
		logger.log(outcomeMessage, { ...message, ...eligibility, outcome });
		return outcome;
	}

	if (!subscriptionStillBillsOnBillingDate(subscription, message)) {
		logger.error(chargeNotBillingMessage, message);
		return { outcome: 'chargeNotBilling' };
	}

	if (!productChargeBillsOnBillingDate(subscription, message)) {
		const outcome: Outcome = {
			outcome: 'notDue',
			reason: 'only a discount or credit bills on this date',
		};
		logger.log(outcomeMessage, { ...message, outcome });
		return outcome;
	}

	const classification = classifyNotice(
		subscription,
		message.billingDate,
		message.daysBefore,
	);
	const outcome = toOutcome(classification);
	logger.log(outcomeMessage, {
		...message,
		...eligibility,
		contractEffectiveDate: subscription.contractEffectiveDate,
		termEndDate: subscription.termEndDate,
		classification,
		outcome,
	});
	return outcome;
}

function toOutcome(classification: Classification): Outcome {
	if (classification.status === 'unsupported') {
		return { outcome: 'unsupported', reason: classification.reason };
	}
	if (classification.notice === 'none') {
		return { outcome: 'notDue' };
	}
	return {
		outcome: classification.notice,
		productName: classification.productName,
		billingPeriod: classification.billingPeriod,
	};
}
