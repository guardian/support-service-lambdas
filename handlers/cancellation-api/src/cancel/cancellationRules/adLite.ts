import type { CancellationRule } from './cancellationCatalog';
import { digitalCoolingOff } from './digitalCoolingOff';

export const adLite: CancellationRule<'GuardianAdLite'> = ({
	lastPlanAddedDate,
	today,
}) => ({
	...digitalCoolingOff(lastPlanAddedDate, today),
	emailProductType: 'Guardian Ad-Lite',
	requireReason: false,
});
