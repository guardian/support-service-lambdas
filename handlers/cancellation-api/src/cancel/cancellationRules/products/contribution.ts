import type { CancellationRule } from '../cancellationCatalog';

export const contribution: CancellationRule<'Contribution'> = () => ({
	emailProductType: 'Contribution',
	customerOutcome: { type: 'immediate', willRefund: false },
	zuoraTiming: { type: 'paymentFailureSensitive' },
});
