import type { Dayjs } from 'dayjs';
import { minBy } from '@modules/arrayFunctions';
import { isWithinCoolingOff } from '@modules/cancellations/coolingOff';
import { paidPeriodCancellationReason } from '../../paymentBasedCancellationTiming';
import type { CancellationDecision } from '../cancellationCatalog';

function isWithinCoolingOffWindow(windowStart: Dayjs, today: Dayjs) {
	return (
		!windowStart.isAfter(today, 'day') && isWithinCoolingOff(windowStart, today)
	);
}

export function earliestCoolingOffBackdate(
	dates: ReadonlyArray<Dayjs | null | undefined>,
	today: Dayjs,
) {
	return minBy(
		dates.filter(
			(date): date is Dayjs =>
				date != null && isWithinCoolingOffWindow(date, today),
		),
		(date) => Date.parse(date.format('YYYY-MM-DD')),
	);
}

export function digitalCoolingOffDecision(
	effectiveDate: Dayjs | undefined,
): Pick<CancellationDecision, 'customerOutcome' | 'zuoraTiming'> {
	return effectiveDate === undefined
		? {
				customerOutcome: {
					type: 'scheduled',
					reason: paidPeriodCancellationReason,
				},
				zuoraTiming: { type: 'paymentFailureSensitive' },
			}
		: {
				customerOutcome: {
					type: 'immediate',
					willRefund: true,
					reason:
						'Your cancellation is within the cooling-off period, so a refund is planned.',
				},
				zuoraTiming: { type: 'backdate', effectiveDate },
			};
}
