import type { CancellationRule } from './cancellationCatalog';

export const contribution: CancellationRule<'Contribution'> = () => ({
	outcome: { type: 'immediate', willRefund: false },
});
