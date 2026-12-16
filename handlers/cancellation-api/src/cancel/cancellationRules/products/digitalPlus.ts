import { ValidationError } from '@modules/errors';
import type { CancellationRule } from '../cancellationCatalog';
import {
	digitalCoolingOffDecision,
	earliestCoolingOffBackdate,
} from '../coolingOff/digitalCoolingOff';

export const digitalPlus: CancellationRule<'DigitalSubscription'> = ({
	plan,
	subscription,
	today,
}) => {
	if (plan.productRatePlanKey === 'Discount') {
		throw new Error('Cannot cancel a Digital Plus discount rate plan');
	}
	if (
		plan.productRatePlanKey === 'OneYearGift' ||
		plan.productRatePlanKey === 'ThreeMonthGift'
	) {
		throw new ValidationError(
			'Cancellation api not supported for fixed-term Digital Plus gifts',
		);
	}

	return {
		...digitalCoolingOffDecision(
			earliestCoolingOffBackdate([subscription.LastPlanAddedDate__c], today),
		),
		emailProductType: 'Digital Plus',
	};
};
