import type { ZuoraAccount } from './types';

export type AccountPaymentGateway =
	ZuoraAccount['billingAndPayment']['paymentGateway'];

const paymentMethodByGateway = {
	'GoCardless - Observer - Tortoise Media': 'BankTransfer',
	'PayPal Complete Payments': 'PayPal',
	'Stripe Bank Transfer - GNM Membership': 'BankTransfer',
	'Stripe PaymentIntents GNM Membership AUS': 'CreditCardReferenceTransaction',
	'PayPal - Observer - Tortoise Media': 'PayPal',
	'Stripe - Observer - Tortoise Media': 'CreditCardReferenceTransaction',
	'PayPal Express': 'PayPal',
	GoCardless: 'BankTransfer',
	'Stripe PaymentIntents GNM Membership': 'CreditCardReferenceTransaction',
} as const satisfies Record<AccountPaymentGateway, string>;

export type PaymentMethodType =
	(typeof paymentMethodByGateway)[AccountPaymentGateway];

export const paymentMethodFromGateway = (
	gateway: AccountPaymentGateway,
): PaymentMethodType => paymentMethodByGateway[gateway];

export const isDirectDebitPaymentMethod = (type: string) =>
	type === 'BankTransfer';
