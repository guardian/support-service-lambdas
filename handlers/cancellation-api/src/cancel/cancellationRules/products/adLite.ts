import type { CancellationRule } from '../cancellationCatalog';
import {
	digitalCoolingOffDecision,
	earliestCoolingOffBackdate,
} from '../coolingOff/digitalCoolingOff';

export const adLite: CancellationRule<'GuardianAdLite'> = ({
	subscription,
	today,
}) => ({
	...digitalCoolingOffDecision(
		earliestCoolingOffBackdate([subscription.LastPlanAddedDate__c], today),
	),
	emailProductType: 'Guardian Ad-Lite',
	requireReason: false,
});
