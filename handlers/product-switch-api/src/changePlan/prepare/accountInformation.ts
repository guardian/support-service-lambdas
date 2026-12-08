import { type CurrencyCode } from '@modules/internationalisation/currency';
import {
	paymentMethodFromGateway,
	type PaymentMethodType,
} from '@modules/zuora/paymentMethodFromGateway';
import type { ZuoraAccount } from '@modules/zuora/types';

export type { PaymentMethodType } from '@modules/zuora/paymentMethodFromGateway';

export type AccountInformation = {
	id: string; // create payment
	identityId: string; // email, supporter product data
	emailAddress: string; // email
	firstName: string; // email
	lastName: string; // email
	currency: CurrencyCode; // email
	defaultPaymentMethodId: string; // create payment
	paymentMethodType: PaymentMethodType; // email
};
export const getAccountInformation = (
	account: ZuoraAccount,
): AccountInformation => ({
	id: account.basicInfo.id,
	identityId: account.basicInfo.identityId,
	emailAddress: account.billToContact.workEmail,
	firstName: account.billToContact.firstName,
	lastName: account.billToContact.lastName,
	currency: account.metrics.currency,
	defaultPaymentMethodId: account.billingAndPayment.defaultPaymentMethodId,
	paymentMethodType: paymentMethodFromGateway(
		account.billingAndPayment.paymentGateway,
	),
});
