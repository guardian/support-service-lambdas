import dayjs from 'dayjs';
import type { CancellationRule } from './cancellationCatalog';

export const supporterPlus: CancellationRule<'SupporterPlus'> = ({
	today,
	lastPlanAddedDate,
	plan,
}) => {
	if (plan.productRatePlanKey === 'Discount') {
		// not sure what this Discount is for, but either way it's an error
		throw new Error('Cannot cancel a Supporter Plus discount rate plan');
	}
	if (
		lastPlanAddedDate != null &&
		today.isBefore(lastPlanAddedDate.add(15, 'day'), 'day')
	) {
		return {
			backdate: lastPlanAddedDate,
			outcome: { type: 'immediate', willRefund: true },
		};
	}
	const { chargedThroughDate } = plan.ratePlanCharges.Subscription;
	if (chargedThroughDate === null) {
		throw new Error(
			'Missing chargedThroughDate for current Supporter Plus plan (before bill run?)',
		);
	}
	const accessEndDate = dayjs(chargedThroughDate.toISOString().slice(0, 10));
	return {
		outcome: { type: 'scheduled', accessEndDate },
	};
};
