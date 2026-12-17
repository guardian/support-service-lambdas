import { ValidationError } from '@modules/errors';
import type { CancellationRule } from '../cancellationCatalog';
import {
	coolingOffDecision,
	getDigitalCoolingOffBackdate,
} from '../coolingOff/digitalCoolingOff';

export const digitalPlus: CancellationRule<'DigitalSubscription'> = async (
	input,
) => {
	const { plan } = input;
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

	const effectiveDate = await getDigitalCoolingOffBackdate(input);
	return {
		...coolingOffDecision(effectiveDate),
		emailProductType: 'Digital Plus',
	};
};
