import dayjs from 'dayjs';
import utcPlugin from 'dayjs/plugin/utc';
import { ValidationError } from '@modules/errors';
import type { CancellationRule } from '../cancellationCatalog';
import {
	digitalCoolingOffDecision,
	earliestCoolingOffBackdate,
} from '../coolingOff/digitalCoolingOff';

dayjs.extend(utcPlugin);

const emailProductTypes = {
	GuardianWeeklyDomestic: 'Guardian Weekly',
	GuardianWeeklyRestOfWorld: 'Guardian Weekly',
	HomeDelivery: 'Newspaper - Home Delivery',
	NationalDelivery: 'Newspaper - National Delivery',
	NewspaperVoucher: 'Newspaper - Voucher Book',
	SubscriptionCard: 'Newspaper - Digital Voucher',
} as const;

export const printSubscription: CancellationRule<
	keyof typeof emailProductTypes
> = ({ plan, subscription, today }) => {
	const emailProductType = emailProductTypes[plan.productKey];
	if (plan.productRatePlanKey === 'Discount') {
		throw new Error(`Cannot cancel a ${emailProductType} discount rate plan`);
	}
	if (plan.productRatePlan.termType !== 'Recurring') {
		throw new ValidationError(
			`Cancellation api not supported for fixed-term ${emailProductType} plans`,
		);
	}
	return {
		emailProductType,
		...digitalCoolingOffDecision(
			earliestCoolingOffBackdate(
				[dayjs.utc(subscription.customerAcceptanceDate)],
				today,
			),
		),
	};
};
