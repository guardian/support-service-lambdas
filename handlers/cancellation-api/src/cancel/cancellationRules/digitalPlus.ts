import { ValidationError } from '@modules/errors';
import type { CancellationRule } from './cancellationCatalog';
import { digitalCoolingOff } from './digitalCoolingOff';

export const digitalPlus: CancellationRule<'DigitalSubscription'> = ({
	plan,
	lastPlanAddedDate,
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
		...digitalCoolingOff(lastPlanAddedDate, today),
		emailProductType: 'Digital Plus',
	};
};
