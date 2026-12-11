import type { Dayjs } from 'dayjs';
import { isWithinCoolingOff } from '@modules/cancellations/coolingOff';
import type { CancellationDecision } from './cancellationCatalog';

export function digitalCoolingOff(
	lastPlanAddedDate: Dayjs | null | undefined,
	today: Dayjs,
): Pick<CancellationDecision, 'customerOutcome' | 'zuoraTiming'> {
	if (
		lastPlanAddedDate != null &&
		!today.isBefore(lastPlanAddedDate, 'day') &&
		isWithinCoolingOff(lastPlanAddedDate, today)
	) {
		return {
			customerOutcome: { type: 'immediate', willRefund: true },
			zuoraTiming: { type: 'backdate', effectiveDate: lastPlanAddedDate },
		};
	}
	return {
		customerOutcome: { type: 'scheduled' },
		zuoraTiming: { type: 'paymentFailureSensitive' },
	};
}
