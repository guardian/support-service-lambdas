import type { Dayjs } from 'dayjs';
import dayjs from 'dayjs';
import { distinct, getSingleOrThrow } from '@modules/arrayFunctions';
import { getSinglePlanFlattenedSubscriptionOrThrow } from '@modules/guardian-subscription/getSinglePlanFlattenedSubscriptionOrThrow';
import type { GuardianSubscriptionMultiPlan } from '@modules/guardian-subscription/guardianSubscriptionParser';
import { SubscriptionFilter } from '@modules/guardian-subscription/subscriptionFilter';
import type { SubscriptionNumber } from '@modules/zuora/identifiers';
import { getSubscription } from '@modules/zuora/subscription';
import { zuoraSubscriptionSchema } from '@modules/zuora/types';
import { getUnpaidSubscriptionInvoices } from '@modules/zuora/unpaidSubscriptionInvoices';
import type { ZuoraClient } from '@modules/zuora/zuoraClient';
import type { CancellationServices } from '.';

export function getCurrentSegmentPaidThroughDate(
	subscription: GuardianSubscriptionMultiPlan,
	now: Dayjs,
): Dayjs | undefined {
	const today = now.startOf('day');
	const currentSubscription =
		SubscriptionFilter.activeCurrentSubscriptionFilter(
			today,
		).filterSubscription(subscription);
	if (currentSubscription.ratePlans.length === 0) {
		return undefined;
	}
	if (currentSubscription.ratePlans.length > 1) {
		throw new Error('Cannot determine a single current paid rate plan');
	}
	const { ratePlan } =
		getSinglePlanFlattenedSubscriptionOrThrow(currentSubscription);
	const dates = Object.values(ratePlan.ratePlanCharges).map(
		({ chargedThroughDate }) => {
			if (chargedThroughDate === null) {
				throw new Error('Missing chargedThroughDate for current paid period');
			}
			return dayjs(chargedThroughDate).format('YYYY-MM-DD');
		},
	);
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

export async function getPaidPeriodEnd(
	services: Pick<CancellationServices, 'zuoraClient' | 'subscriptionParser'>,
	subscriptionNumber: SubscriptionNumber,
	now: Dayjs,
): Promise<Dayjs | undefined> {
	const currentSubscription = await getSubscription(
		services.zuoraClient,
		subscriptionNumber,
		zuoraSubscriptionSchema,
		'current-segment',
	);
	const ratePlans = currentSubscription.ratePlans.filter(
		({ ratePlanCharges }) => ratePlanCharges.length > 0,
	);
	if (ratePlans.length === 0) {
		// could be in a free trial/not delivered yet
		return undefined;
	}
	const guardianSubscription =
		services.subscriptionParser.toGuardianSubscription({
			...currentSubscription,
			ratePlans,
		});
	return getCurrentSegmentPaidThroughDate(guardianSubscription, now);
}
