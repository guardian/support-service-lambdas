import type { CancellationRule } from '../cancellationCatalog';

export const supporterPlus: CancellationRule<'SupporterPlus'> = ({
	today,
	lastPlanAddedDate,
	plan,
}) => {
	if (plan.productRatePlanKey === 'Discount') {
		// not sure what this Discount is for, but either way it's an error
		throw new Error('Cannot cancel a Supporter Plus discount rate plan');
	}
	const emailProductType = 'Supporter Plus';
	const isWithinCoolingOff =
		lastPlanAddedDate != null &&
		today.isBefore(lastPlanAddedDate.add(15, 'day'), 'day');
	if (isWithinCoolingOff) {
		return {
			emailProductType,
			customerOutcome: { type: 'immediate', willRefund: true },
			zuoraTiming: {
				type: 'backdate',
				effectiveDate: lastPlanAddedDate,
			},
		};
	}
	return {
		emailProductType,
		customerOutcome: { type: 'scheduled' },
		zuoraTiming: { type: 'paymentFailureSensitive' },
	};
};
