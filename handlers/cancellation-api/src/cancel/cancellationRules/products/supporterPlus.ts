import type { CancellationRule } from '../cancellationCatalog';
import {
	coolingOffDecision,
	getDigitalCoolingOffBackdate,
} from '../coolingOff/digitalCoolingOff';

export const supporterPlus: CancellationRule<'SupporterPlus'> = async (
	input,
) => {
	if (input.plan.productRatePlanKey === 'Discount') {
		// not sure what this Discount is for, but either way it's an error
		throw new Error('Cannot cancel a Supporter Plus discount rate plan');
	}
	const effectiveDate = await getDigitalCoolingOffBackdate(input);
	return {
		...coolingOffDecision(effectiveDate),
		emailProductType: 'Supporter Plus',
	};
};
