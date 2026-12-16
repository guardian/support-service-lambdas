import type { EmailMessageWithUserId } from '@modules/email/email';
import { buildEmailMessage, DataExtensionNames } from '@modules/email/email';

export type PaymentFailedEmailData = {
	subscriptionNumber: string;
	sfContactId: string;
	emailAddress: string;
	firstName: string;
	lastName: string;
	product: string;
};

export function buildPaymentFailedEmail({
	subscriptionNumber,
	sfContactId,
	emailAddress,
	firstName,
	lastName,
	product,
}: PaymentFailedEmailData): EmailMessageWithUserId {
	return buildEmailMessage(
		emailAddress,
		DataExtensionNames.cancelledPaymentEmail,
		{
			subscriber_id: subscriptionNumber,
			product,
			first_name: firstName,
			last_name: lastName,
		},
		{ SfContactId: sfContactId },
	);
}
