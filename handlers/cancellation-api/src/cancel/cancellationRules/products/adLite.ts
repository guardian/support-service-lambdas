import type { CancellationRule } from '../cancellationCatalog';
import {
	coolingOffDecision,
	earliestCoolingOffBackdate,
} from '../coolingOff/digitalCoolingOff';

export const adLite: CancellationRule<'GuardianAdLite'> = ({
	subscription,
	today,
}) => ({
	...coolingOffDecision(
		earliestCoolingOffBackdate([subscription.LastPlanAddedDate__c], today),
	),
	emailProductType: 'Guardian Ad-Lite',
	requireReason: false,
});
