import type { CancellationRule } from '../cancellationCatalog';
import {
	digitalCoolingOffDecision,
	earliestCoolingOffBackdate,
} from '../coolingOff/digitalCoolingOff';

export const supporterPlus: CancellationRule<'SupporterPlus'> = ({
	today,
	subscription,
	plan,
}) => {
	if (plan.productRatePlanKey === 'Discount') {
		// not sure what this Discount is for, but either way it's an error
		throw new Error('Cannot cancel a Supporter Plus discount rate plan');
	}
	return {
		...digitalCoolingOffDecision(
			earliestCoolingOffBackdate([subscription.LastPlanAddedDate__c], today),
		),
		emailProductType: 'Supporter Plus',
	};
};
