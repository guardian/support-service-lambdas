import { ValidationError } from '@modules/errors';
import type { CancellationRule } from './cancellationCatalog';

type GuardianWeeklyProduct =
	| 'GuardianWeeklyDomestic'
	| 'GuardianWeeklyRestOfWorld'
	| 'GuardianWeeklyZoneA'
	| 'GuardianWeeklyZoneB'
	| 'GuardianWeeklyZoneC';

export const guardianWeekly: CancellationRule<GuardianWeeklyProduct> = ({
	plan,
}) => {
	if (plan.productRatePlanKey === 'Discount') {
		throw new Error('Cannot cancel a Guardian Weekly discount rate plan');
	}
	if (plan.productRatePlan.termType !== 'Recurring') {
		throw new ValidationError(
			'Cancellation api not supported for fixed-term Guardian Weekly plans',
		);
	}
	return {
		emailProductType: 'Guardian Weekly',
		customerOutcome: { type: 'scheduled' },
		zuoraTiming: { type: 'paymentFailureSensitive' },
	};
};
