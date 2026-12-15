import type { ZuoraAccount } from '@modules/zuora/types';

export function dmccaApplies(account: ZuoraAccount) {
	return (
		account.billToContact.country === 'United Kingdom' ||
		account.soldToContact?.country === 'United Kingdom' ||
		account.metrics.currency === 'GBP'
	);
}
