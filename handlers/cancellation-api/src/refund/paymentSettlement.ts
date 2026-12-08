import { isDirectDebitPaymentMethod } from '@modules/zuora/paymentMethodFromGateway';
import { PermanentError } from './permanentError';
/**
 * Decides whether the payment for an invoice has settled, so the workflow knows whether to refund, keep waiting,
 * or treat it as failed.
 *
 * Direct Debit payments stay Processed while the bank collects them: only GatewayState shows whether they have
 * settled or failed. Card payments are settled once Processed.
 */

export type PaymentSettlementStatus = 'Settled' | 'Pending' | 'Failed';

export type SettlementPayment = {
	status: string;
	gatewayState: string;
	paymentMethodType: string;
};

export function isUnsettledDirectDebit(
	payment: SettlementPayment | undefined,
): boolean {
	return (
		payment !== undefined &&
		isDirectDebitPaymentMethod(payment.paymentMethodType) &&
		payment.gatewayState !== 'Settled'
	);
}

export function getPaymentSettlementStatus({
	invoiceAmount,
	invoiceBalance,
	latestPayment,
}: {
	invoiceAmount: number;
	invoiceBalance: number;
	latestPayment: SettlementPayment | undefined;
}): PaymentSettlementStatus {
	if (invoiceAmount === 0) {
		return 'Settled';
	}
	if (latestPayment === undefined) {
		// the caller turns off the invoice's AutoPay first, so a payment run won't pay an owed invoice later
		return invoiceBalance > 0 ? 'Failed' : 'Settled';
	}
	const { status, gatewayState, paymentMethodType } = latestPayment;
	switch (status) {
		case 'Error':
			return 'Failed';
		case 'Processing':
			return 'Pending';
		case 'Processed':
			return isDirectDebitPaymentMethod(paymentMethodType)
				? getDirectDebitSettlementStatus(gatewayState)
				: 'Settled';
		default:
			throw new PermanentError(`Unexpected payment status ${status}`);
	}
}

function getDirectDebitSettlementStatus(
	gatewayState: string,
): PaymentSettlementStatus {
	switch (gatewayState) {
		case 'Settled':
			return 'Settled';
		case 'Submitted':
			return 'Pending';
		case 'FailedToSettle':
			return 'Failed';
		default:
			throw new PermanentError(
				`Unexpected gateway state ${gatewayState} for a processed Direct Debit payment`,
			);
	}
}
