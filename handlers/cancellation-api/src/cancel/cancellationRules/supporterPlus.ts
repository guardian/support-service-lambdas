import type { CancellationRule } from './cancellationCatalog';
import { digitalCoolingOff } from './digitalCoolingOff';

export const supporterPlus: CancellationRule<'SupporterPlus'> = ({
	today,
	lastPlanAddedDate,
	plan,
}) => {
	if (plan.productRatePlanKey === 'Discount') {
		// not sure what this Discount is for, but either way it's an error
		throw new Error('Cannot cancel a Supporter Plus discount rate plan');
	}
	return {
		...digitalCoolingOff(lastPlanAddedDate, today),
		emailProductType: 'Supporter Plus',
	};
};
