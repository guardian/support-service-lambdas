import type { SendMessageCommandOutput } from '@aws-sdk/client-sqs';
import { sendMessageToQueue } from '@modules/aws/sqs';
import { prettyPrint } from '@modules/prettyPrint';
import type { Stage } from '@modules/stage';

type EmailMessage = {
	To: EmailPayload;
	DataExtensionName: DataExtensionName;
};

export type EmailMessageWithSfContactId = EmailMessage & {
	SfContactId: string;
};

export type EmailMessageWithIdentityUserId = EmailMessage & {
	IdentityUserId: string;
};

export type EmailMessageWithUserId =
	| EmailMessageWithSfContactId
	| EmailMessageWithIdentityUserId;

export type EmailPayload = {
	Address: string; // email address
	ContactAttributes: {
		SubscriberAttributes: Record<string, string>;
	};
};

export const DataExtensionNames = {
	recurringContributionToSupporterPlusSwitch: 'SV_RCtoSP_Switch',
	supporterPlusToDigitalPlusSwitch: 'SV_SPtoDP_SwitchConfirmation',
	subscriptionCancelledEmail: 'subscription-cancelled-email',
	subscriptionCancelledEmailObserver: 'subscription-cancelled-email-observer',
	cancelledPaymentEmail: 'cancelled-payment-email',
	updateSupporterPlusAmount: 'payment-amount-changed-email',
	cancellationDiscountConfirmation: 'cancellation-discount-confirmation-email',
	contributionPauseConfirmationEmail: 'contribution-pause-confirmation-email',
	digipackAnnualDiscountConfirmationEmail:
		'digipack-annual-discount-confirmation-email',
	digipackMonthlyDiscountConfirmationEmail:
		'digipack-monthly-discount-confirmation-email',
	supporterPlusAnnualDiscountConfirmationEmail:
		'supporter-plus-annual-discount-confirmation-email',
	discountExpiryNotificationEmail: 'discount-expiry-email',
	stripeDisputeCancellation: 'stripe-dispute-cancellation',
	imovoVoucherReward: 'imovo-voucher-reward',
	supporterPlusFrequencySwitchConfirmation:
		'SV_MonthlyToAnnualSwitchConfirmation',
	day0Emails: {
		// Day 0 thank you emails, sent by support-workers
		supporterPlus: 'supporter-plus', // SV_SP_WelcomeDay0
		recurringContribution: 'regular-contribution-thank-you', // SV_RC_WelcomeDay0
		digitalSubscription: 'digipack', // SV_DP_WelcomeDay0v2 (PROD), SV_DP_WelcomeDay0 (CODE)
		guardianAdLite: 'guardian-ad-lite', // SV_CorP_WelcomeDay0
		guardianWeekly: 'guardian-weekly', // SV_GW_WelcomeDay0
		guardianWeeklyPlus: 'guardian-weekly-plus', // SV_GW_WelcomeDay0v2
		homeDelivery: 'paper-delivery', // SV_HD_WelcomeDay0
		homeDeliveryObserver: 'sunday-paper-delivery', // SV_HD_ObserverWelcomeDay0
		subscriptionCard: 'paper-subscription-card', // SV_SC_WelcomeDay0
		subscriptionCardObserver: 'sunday-paper-subscription-card', // SV_SC_ObserverWelcomeDay0
		nationalDelivery: 'paper-national-delivery', // SV_ND_WelcomeDay0
		tierThree: 'tier-three', // SV_T3_WelcomeDay0
	},
	failedCheckoutEmails: {
		// Failed checkout emails, sent by support-workers
		supporterPlus: 'supporter-plus-failed',
		recurringContribution: 'contribution-failed',
		digitalSubscription: 'digipack-failed',
		guardianAdLite: 'guardian-ad-lite-failed',
		guardianWeekly: 'guardian-weekly-failed',
		paper: 'paper-failed',
		tierThree: 'tier-three-failed',
	},
	multipleAccountEmails: {
		secondaryUser: {
			invitation: 'SV_DP_SecondaryUserInvitation', // Invite secondary user to join subscription
			invitationCancelled: 'SV_DP_SecondaryUserCancellation', // The invitation has been cancelled
			invitationRedeemed: 'SV_DP_InvitationRedeemedConfirmation', // Confirm successful invite redemption
			day0Email: 'SV_DP_SecondaryUserOnboardingDay0', // Secondary user day 0 email
			leaveSubscription: 'SV_DP_LeaveSharedSubscriptionConfirmation', // Confirm leaving the subscription
			accessRemoved: 'SV_DP_SecondaryUserAccessRemoved', // Secondary user access has been removed
			subscriptionCancelled:
				'SV_DP_MultipleAccounts_SecondaryUser_SharedSubscriptionEnding', // The subscription has been cancelled
		},
		primaryUser: {
			invitationRedeemed: 'SV_DP_InvitationRedeemed',
			invitationDeclined: 'SV_DP_InvitationDeclined',
			invitationLapsed: 'SV_DP_InvitationLapsed',
			secondaryUserLeftSubscription:
				'SV_DP_SecondaryUserLeftSubscriptionNotification',
		},
	},
} as const;

// This type extracts all possible string values from nested objects, to support eg.
// const a: DataExtensionName = DataExtensionNames.day0Emails.homeDeliveryObserver;
type RecursiveValues<T> = T extends object
	? { [K in keyof T]: RecursiveValues<T[K]> }[keyof T]
	: T;

export type DataExtensionName = RecursiveValues<typeof DataExtensionNames>;

export type UserIdentifier =
	| { IdentityUserId: string }
	| { SfContactId: string };

export function buildEmailMessage(
	emailAddress: string,
	dataExtensionName: DataExtensionName,
	subscriberAttributes: Record<string, string>,
	user: UserIdentifier,
): EmailMessageWithUserId {
	return {
		To: {
			Address: emailAddress,
			ContactAttributes: {
				SubscriberAttributes: subscriberAttributes,
			},
		},
		DataExtensionName: dataExtensionName,
		...user,
	};
}

export const sendEmail = async (
	stage: Stage,
	emailMessage: EmailMessageWithUserId,
	log: (messsage: string) => void = console.log,
): Promise<SendMessageCommandOutput> => {
	const queueName = `braze-emails-${stage}`;
	log(
		`Sending email message ${prettyPrint(emailMessage)} to queue ${queueName}`,
	);

	const response = await sendMessageToQueue({
		queueName,
		messageBody: JSON.stringify(emailMessage),
	});
	log(`Response from email send was ${prettyPrint(response)}`);
	return response;
};
