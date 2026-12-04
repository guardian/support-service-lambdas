import type { Dayjs } from 'dayjs';
import { ValidationError } from '@modules/errors';
import type { GuardianRatePlan } from '@modules/guardian-subscription/reprocessRatePlans/guardianRatePlanBuilder';
import type { ProductKey } from '@modules/product-catalog/productCatalog';
import type { ZuoraSubscription } from '@modules/zuora/types';
import { contribution } from './contribution';
import { supporterPlus } from './supporterPlus';

type RuleInput<P extends ProductKey> = {
	plan: GuardianRatePlan<P>;
	today: Dayjs;
	lastPlanAddedDate: ZuoraSubscription['LastPlanAddedDate__c'];
};

export type CancellationOutcome =
	| { type: 'immediate'; willRefund: boolean }
	| { type: 'scheduled'; accessEndDate: Dayjs };

type CancellationDecision = {
	outcome: CancellationOutcome;
	backdate?: Dayjs;
};

export type CancellationRule<P extends ProductKey> = (
	input: RuleInput<P>,
) => CancellationDecision;

type CancellationCatalog = {
	[P in ProductKey]?: CancellationRule<P>;
};

const cancellationCatalog = {
	Contribution: contribution,
	SupporterPlus: supporterPlus,
} as const satisfies CancellationCatalog;

export function getCancellationDecision<P extends ProductKey>(
	plan: GuardianRatePlan<P> | undefined,
	lastPlanAddedDate: ZuoraSubscription['LastPlanAddedDate__c'],
	today: Dayjs,
): CancellationDecision {
	if (plan === undefined) {
		return { outcome: { type: 'immediate', willRefund: false } };
	}
	const { productKey } = plan;
	const rules: CancellationCatalog = cancellationCatalog;
	const rule = rules[productKey];
	if (rule === undefined) {
		throw new ValidationError(
			`Cancellation api not supported for ${productKey}`,
		);
	}
	return rule({ plan, today, lastPlanAddedDate });
}
