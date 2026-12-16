import type { Dayjs } from 'dayjs';
import { ValidationError } from '@modules/errors';
import type { GuardianRatePlan } from '@modules/guardian-subscription/reprocessRatePlans/guardianRatePlanBuilder';
import type { ProductKey } from '@modules/product-catalog/productCatalog';
import type { ZuoraSubscription } from '@modules/zuora/types';
import { adLite } from './adLite';
import { contribution } from './contribution';
import { digitalPlus } from './digitalPlus';
import { printSubscription } from './printSubscription';
import { supporterPlus } from './supporterPlus';

type RuleInput<P extends ProductKey> = {
	plan: GuardianRatePlan<P>;
	today: Dayjs;
	lastPlanAddedDate: ZuoraSubscription['LastPlanAddedDate__c'];
};

type ImmediateCancellation = { type: 'immediate'; willRefund: boolean };

export type CancellationOutcome =
	| ImmediateCancellation
	| { type: 'scheduled'; accessEndDate: Dayjs };

export type CancellationDecision = {
	emailProductType: string;
	requireReason?: false;
	customerOutcome: ImmediateCancellation | { type: 'scheduled' };
	zuoraTiming:
		| { type: 'cancelToday' }
		| { type: 'backdate'; effectiveDate: Dayjs }
		| { type: 'paymentFailureSensitive' };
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
	DigitalSubscription: digitalPlus,
	GuardianAdLite: adLite,
	GuardianWeeklyDomestic: printSubscription,
	GuardianWeeklyRestOfWorld: printSubscription,
	HomeDelivery: printSubscription,
	NationalDelivery: printSubscription,
	NewspaperVoucher: printSubscription,
	SubscriptionCard: printSubscription,
} as const satisfies CancellationCatalog;

export function getCancellationDecision<P extends ProductKey>(
	plan: GuardianRatePlan<P> | undefined,
	lastPlanAddedDate: ZuoraSubscription['LastPlanAddedDate__c'],
	today: Dayjs,
): CancellationDecision {
	if (plan === undefined) {
		return {
			customerOutcome: { type: 'immediate', willRefund: false },
			zuoraTiming: { type: 'cancelToday' },
			emailProductType: 'Subscription',
			requireReason: false,
		};
	}
	const { productKey } = plan;
	const catalog: CancellationCatalog = cancellationCatalog;
	const rule = catalog[productKey];
	if (rule === undefined) {
		throw new ValidationError(
			`Cancellation api not supported for ${productKey}`,
		);
	}
	return rule({ plan, today, lastPlanAddedDate });
}
