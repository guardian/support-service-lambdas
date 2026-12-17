import type { CancellationRule } from '../cancellationCatalog';

export const contribution: CancellationRule<'Contribution'> = () => ({
	emailProductType: 'Contribution',
	customerOutcome: {
		type: 'immediate',
		willRefund: false,
		reason: 'Your recurring contribution stops today. No refund is planned.',
	},
	zuoraTiming: { type: 'paymentFailureSensitive' },
});
