import { logger } from '@modules/logger/logger';
import { getCustomerFacingName } from '@modules/product-catalog/productCatalog';
import { zuoraCatalogToProductKey } from '@modules/product-catalog/zuoraToProductNameMappings';
import type { EmailStatus, NoticeOutcome, ProcessorInput } from '../stepData';
import { buildReminderEmail } from './buildReminderEmail';
import type { ReminderSubscription } from './decideNoticeTypeForSubscription';
import type { Payment, ReminderAccount } from './emailData';
import { previousBillingDate } from './emailData';

export type EmailServices = {
	getAccount: (accountNumber: string) => Promise<ReminderAccount>;
	getUpcomingPayments: (
		accountNumber: string,
		subscriptionNumber: string,
		billingDate: string,
	) => Promise<Payment[]>;
	getInvoicedPayment: (
		subscriptionNumber: string,
		date: string,
	) => Promise<Payment | undefined>;
};

export const emailBuiltMessage = 'EMAIL_REMINDER_EMAIL_BUILT';
export const emailNotBuiltMessage = 'EMAIL_REMINDER_EMAIL_NOT_BUILT';
export const emailFailedMessage = 'EMAIL_REMINDER_EMAIL_FAILED';

// Puts together the email for a notice and logs it; nothing is sent yet
export async function prepareEmail(
	services: EmailServices,
	subscription: ReminderSubscription,
	input: ProcessorInput,
	outcome: NoticeOutcome,
): Promise<EmailStatus> {
	try {
		const productKey = zuoraCatalogToProductKey[outcome.productName];
		if (productKey === undefined) {
			const reason = `unknown product ${outcome.productName}`;
			logger.log(emailNotBuiltMessage, { reason });
			return { status: 'notBuilt', reason };
		}
		const needsPayments = outcome.outcome !== 'coolingOff';
		const previousDate = needsPayments
			? previousBillingDate(subscription.ratePlans, input.billingDate)
			: undefined;
		const [account, upcomingPayments, previousPayment] = await Promise.all([
			services.getAccount(input.accountNumber),
			needsPayments
				? services.getUpcomingPayments(
						input.accountNumber,
						input.subscriptionNumber,
						input.billingDate,
					)
				: Promise.resolve([]),
			previousDate === undefined
				? Promise.resolve(undefined)
				: services.getInvoicedPayment(input.subscriptionNumber, previousDate),
		]);
		const result = buildReminderEmail({
			notice: outcome.outcome,
			subscriptionNumber: input.subscriptionNumber,
			customerFacingProductName: getCustomerFacingName(productKey),
			billingPeriod: outcome.billingPeriod,
			billingDate: input.billingDate,
			account,
			previousPayment,
			upcomingPayments,
		});
		if (result.status === 'notBuilt') {
			logger.log(emailNotBuiltMessage, {
				reason: result.reason,
				previousPayment,
				upcomingPayments: upcomingPayments.slice(0, 2),
			});
			return result;
		}
		logger.log(emailBuiltMessage, result.email);
		return { status: 'built' };
	} catch (error) {
		logger.error(emailFailedMessage, error);
		return {
			status: 'failed',
			reason: error instanceof Error ? error.message : String(error),
		};
	}
}
