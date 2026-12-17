import type { Dayjs } from 'dayjs';
import { ValidationError } from '@modules/errors';
import type { GuardianRatePlan } from '@modules/guardian-subscription/reprocessRatePlans/guardianRatePlanBuilder';
import type { Lazy } from '@modules/lazy';
import type { ProductKey } from '@modules/product-catalog/productCatalog';
import type { SubscriptionAndAccount } from '@modules/routing/withMMAIdentityCheck';
import type { RecentInvoiceSummary } from '../getRecentInvoiceSummary';
import { adLite } from './products/adLite';
import { contribution } from './products/contribution';
import { digitalPlus } from './products/digitalPlus';
import { printSubscription } from './products/printSubscription';
import { supporterPlus } from './products/supporterPlus';

type CancellationContext = SubscriptionAndAccount & {
	applyDmccaRules: boolean;
	recentInvoices: Lazy<RecentInvoiceSummary>;
};

type RuleInput<P extends ProductKey> = CancellationContext & {
	plan: GuardianRatePlan<P>;
	today: Dayjs;
};

type CancellationExplanation = { reason: string };

type ImmediateCancellation = { type: 'immediate'; willRefund: boolean };

type ProposedCancellationOutcome = CancellationExplanation &
	(ImmediateCancellation | { type: 'scheduled' });

export type CancellationOutcome = CancellationExplanation &
	(ImmediateCancellation | { type: 'scheduled'; accessEndDate: Dayjs });

export type CancellationDecision = {
	emailProductType: string;
	requireReason?: false;
	customerOutcome: ProposedCancellationOutcome;
	zuoraTiming:
		| { type: 'cancelToday' }
		| { type: 'backdate'; effectiveDate: Dayjs }
		| { type: 'paymentFailureSensitive' };
};

export type CancellationRule<P extends ProductKey> = (
	input: RuleInput<P>,
) => CancellationDecision | Promise<CancellationDecision>;

type CancellationCatalog = {
	[P in ProductKey]?: CancellationRule<P>;
};

function dmccaNotSupported<P extends ProductKey>(
	rule: CancellationRule<P>,
): CancellationRule<P> {
	return (input) => {
		if (input.applyDmccaRules) {
			throw new ValidationError(
				`DMCCA rules are not supported for ${input.plan.productKey}`,
			);
		}
		return rule(input);
	};
}

const cancellationCatalog = {
	Contribution: dmccaNotSupported(contribution),
	SupporterPlus: dmccaNotSupported(supporterPlus),
	DigitalSubscription: dmccaNotSupported(digitalPlus),
	GuardianAdLite: dmccaNotSupported(adLite),
	GuardianWeeklyDomestic: dmccaNotSupported(printSubscription),
	GuardianWeeklyRestOfWorld: dmccaNotSupported(printSubscription),
	HomeDelivery: dmccaNotSupported(printSubscription),
	NationalDelivery: dmccaNotSupported(printSubscription),
	NewspaperVoucher: dmccaNotSupported(printSubscription),
	SubscriptionCard: dmccaNotSupported(printSubscription),
} as const satisfies CancellationCatalog;

export function getCancellationDecision<P extends ProductKey>(
	plan: GuardianRatePlan<P> | undefined,
	today: Dayjs,
	context: CancellationContext,
): CancellationDecision | Promise<CancellationDecision> {
	if (plan === undefined) {
		return {
			customerOutcome: {
				type: 'immediate',
				willRefund: false,
				reason:
					'There is no current plan, so your cancellation takes effect today.',
			},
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
	return rule({ ...context, plan, today });
}
