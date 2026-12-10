import 'source-map-support/register';
import { App } from 'aws-cdk-lib';
import { AlarmsHandler } from '../lib/alarms-handler';
import { BatchEmailSender } from '../lib/batch-email-sender';
import { BrazeAcquisitionEventsSync } from '../lib/braze-acquisition-events-sync';
import { CancellationApi } from '../lib/cancellation-api';
import { CancellationSfCasesApi } from '../lib/cancellation-sf-cases-api';
import { CancellationsBus } from '../lib/cancellations-bus';
import type { SrStageNames } from '../lib/cdk/SrStack';
import { stages } from '../lib/cdk/SrStack';
import {
	membershipApisDomain,
	membershipCertificateId,
	membershipHostedZoneId,
} from '../lib/constants';
import { ContributionsOnlyCountriesApi } from '../lib/contributions-only-countries-api';
import { DeliveryProblemCreditProcessor } from '../lib/delivery-problem-credit-processor';
import { DiscountApi } from '../lib/discount-api';
import { DiscountExpiryNotifier } from '../lib/discount-expiry-notifier';
import { EmailReminders } from '../lib/email-reminders';
import { GenerateProductCatalog } from '../lib/generate-product-catalog';
import { GuardianRulebook } from '../lib/guardian-rulebook/guardianRulebook';
import { HolidayStopProcessor } from '../lib/holiday-stop-processor';
import { IamPolicies } from '../lib/iam-policies';
import { IdentityDeletionCleanup } from '../lib/identity-deletion-cleanup';
import { ImovoVoucherApi } from '../lib/imovo-voucher-api';
import { MetricPushApi } from '../lib/metric-push-api';
import { MobilePurchasesToSupporterProductData } from '../lib/mobile-purchases-to-supporter-product-data';
import { MparticleAcquisitionsPublisher } from '../lib/mparticle-acquisitions-publisher';
import { MParticleApi } from '../lib/mparticle-api';
import { MultipleAccountApi } from '../lib/multiple-account-api';
import { NegativeInvoicesProcessor } from '../lib/negative-invoices-processor';
import type { NewProductApiProps } from '../lib/new-product-api';
import { NewProductApi } from '../lib/new-product-api';
import { NewSubscriptionApi } from '../lib/new-subscription-api';
import { NewsletterAcquisition } from '../lib/newsletter-acquisition';
import { ObserverBenefitsApi } from '../lib/observer-benefits-api';
import { ObserverDataExport } from '../lib/observer-data-export';
import { PaymentFailureCommsExitApi } from '../lib/payment-failure-comms-exit-api';
import { PressReaderEntitlements } from '../lib/press-reader-entitlements';
import { ProductSwitchApi } from '../lib/product-switch-api';
import { PromotionsApi } from '../lib/promotions-api';
import { PromotionsLambdas } from '../lib/promotions-lambdas';
import { SalesTaxApi } from '../lib/sales-tax-api';
import { SalesforceDisasterRecovery } from '../lib/salesforce-disaster-recovery';
import { SalesforceDisasterRecoveryHealthCheck } from '../lib/salesforce-disaster-recovery-health-check';
import { SalesforceEventBus } from '../lib/salesforce-event-bus';
import { ScrubNonTokenisedPaymentMethods } from '../lib/scrub-non-tokenised-payment-methods';
import { SecurityGroupsUpdater } from '../lib/security-groups-updater';
import { SendTestDataToMparticle } from '../lib/send-test-data-to-mparticle';
import { SfEmailsToS3Exporter } from '../lib/sf-emails-to-s3-exporter';
import { SfMoveSubscriptionsApi } from '../lib/sf-move-subscriptions-api';
import {
	APP_NAME as SINGLE_CONTRIBUTION_SALESFORCE_WRITES_APP_NAME,
	SingleContributionSalesforceWrites,
} from '../lib/single-contribution-salesforce-writes';
import { SlotSpend } from '../lib/slot-spend';
import { SoftOptInConsentSetter } from '../lib/soft-opt-in-consent-setter';
import { StripeDisputes } from '../lib/stripe-disputes';
import type { StripeWebhookEndpointsProps } from '../lib/stripe-webhook-endpoints';
import { StripeWebhookEndpoints } from '../lib/stripe-webhook-endpoints';
import { SupporterProductDataLambdas } from '../lib/supporter-product-data-lambdas';
import { TicketTailorWebhook } from '../lib/ticket-tailor-webhook';
import { UpdateSupporterPlusAmount } from '../lib/update-supporter-plus-amount';
import { UserBenefits } from '../lib/user-benefits';
import { UserSubscriptionsApi } from '../lib/user-subscriptions-api';
import { WriteOffUnpaidInvoices } from '../lib/write-off-unpaid-invoices';
import { ZuoraAutoCancel } from '../lib/zuora-auto-cancel';
import { ZuoraSalesforceLinkRemover } from '../lib/zuora-salesforce-link-remover';

const app = new App();

export const codeProps: NewProductApiProps = {
	stack: 'membership',
	stage: 'CODE',
	domainName: `new-product-api-code.${membershipApisDomain}`,
	hostedZoneId: membershipHostedZoneId,
	certificateId: membershipCertificateId,
	apiGatewayTargetDomainName:
		'd-ecyddyj7nk.execute-api.eu-west-1.amazonaws.com',
	zuoraCatalogLocation:
		'arn:aws:s3:::gu-zuora-catalog/CODE/Zuora-UAT/catalog.json',
	fulfilmentDateCalculatorS3Resource:
		'arn:aws:s3:::fulfilment-date-calculator-code/*',
};
export const prodProps: NewProductApiProps = {
	stack: 'membership',
	stage: 'PROD',
	domainName: `new-product-api-prod.${membershipApisDomain}`,
	hostedZoneId: membershipHostedZoneId,
	certificateId: membershipCertificateId,
	apiGatewayTargetDomainName:
		'd-yyh9pmqphi.execute-api.eu-west-1.amazonaws.com',
	zuoraCatalogLocation:
		'arn:aws:s3:::gu-zuora-catalog/PROD/Zuora-PROD/catalog.json',
	fulfilmentDateCalculatorS3Resource:
		'arn:aws:s3:::fulfilment-date-calculator-prod/*',
};

new SoftOptInConsentSetter(app, 'soft-opt-in-consent-setter-CODE', {
	mobileAccountIdSSMParam: 'mobileAccountId',
	schedule: 'rate(30 minutes)',
	acquisitionsEventBusArn:
		'arn:aws:events:eu-west-1:865473395570:event-bus/acquisitions-bus-CODE',
	stack: 'membership',
	stage: 'CODE',
});
new SoftOptInConsentSetter(app, 'soft-opt-in-consent-setter-PROD', {
	mobileAccountIdSSMParam: 'mobileAccountId',
	schedule: 'rate(30 minutes)',
	acquisitionsEventBusArn:
		'arn:aws:events:eu-west-1:865473395570:event-bus/acquisitions-bus-PROD',
	stack: 'membership',
	stage: 'PROD',
});

new BatchEmailSender(app, 'batch-email-sender-CODE', {
	stack: 'membership',
	stage: 'CODE',
	domainName: `batch-email-sender-code.${membershipApisDomain}`,
	hostedZoneId: membershipHostedZoneId,
	certificateId: membershipCertificateId,
});
new BatchEmailSender(app, 'batch-email-sender-PROD', {
	stack: 'membership',
	stage: 'PROD',
	domainName: `batch-email-sender-prod.${membershipApisDomain}`,
	hostedZoneId: membershipHostedZoneId,
	certificateId: membershipCertificateId,
});

new CancellationSfCasesApi(app, 'cancellation-sf-cases-api-CODE', {
	stack: 'membership',
	stage: 'CODE',
});
new CancellationSfCasesApi(app, 'cancellation-sf-cases-api-PROD', {
	stack: 'membership',
	stage: 'PROD',
});

new NewProductApi(app, 'new-product-api-CODE', codeProps);
new NewProductApi(app, 'new-product-api-PROD', prodProps);

new SingleContributionSalesforceWrites(
	app,
	`${SINGLE_CONTRIBUTION_SALESFORCE_WRITES_APP_NAME}-CODE`,
	{ stack: 'membership', stage: 'CODE' },
);
new SingleContributionSalesforceWrites(
	app,
	`${SINGLE_CONTRIBUTION_SALESFORCE_WRITES_APP_NAME}-PROD`,
	{ stack: 'membership', stage: 'PROD' },
);
new SlotSpend(app, 'slot-spend-CODE', {
	stack: 'support',
	stage: 'CODE',
});
new SlotSpend(app, 'slot-spend-PROD', {
	stack: 'support',
	stage: 'PROD',
});
new PromotionsLambdas(app, 'CODE', {
	newPromoStreamLabel: '2026-01-05T11:33:36.603',
});
new PromotionsLambdas(app, 'PROD', {
	newPromoStreamLabel: '2026-01-05T11:50:46.239',
});

new SendTestDataToMparticle(app, 'CODE');
new GuardianRulebook(app);

const stacks: Array<new (app: App, stage: SrStageNames) => unknown> = [
	ImovoVoucherApi,
	DiscountApi,
	ProductSwitchApi,
	UpdateSupporterPlusAmount,
	MParticleApi,
	IdentityDeletionCleanup,
	MetricPushApi,
	PressReaderEntitlements,
	UserBenefits,
	AlarmsHandler,
	GenerateProductCatalog,
	TicketTailorWebhook,
	MobilePurchasesToSupporterProductData,
	StripeDisputes,
	ZuoraAutoCancel,
	NewSubscriptionApi,
	MultipleAccountApi,
	ObserverBenefitsApi,
	ContributionsOnlyCountriesApi,
	UserSubscriptionsApi,
	SalesTaxApi,
	SupporterProductDataLambdas,
	BrazeAcquisitionEventsSync,
	MparticleAcquisitionsPublisher,
	SfMoveSubscriptionsApi,
	SfEmailsToS3Exporter,
	DeliveryProblemCreditProcessor,
	HolidayStopProcessor,
	IamPolicies,
	ScrubNonTokenisedPaymentMethods,
	PromotionsApi,
	PaymentFailureCommsExitApi,
	CancellationsBus,
	SecurityGroupsUpdater,
	CancellationApi,
	EmailReminders,
	// MARKER new-lambda: cdk-bin
];

// generate all stacks for all stages
stacks.forEach((Constructor) => {
	stages.forEach((stage) => {
		new Constructor(app, stage);
	});
});

new SalesforceDisasterRecovery(app, 'salesforce-disaster-recovery-CODE', {
	stack: 'membership',
	stage: 'CODE',
	salesforceApiDomain: 'https://gnmtouchpoint--dev1.sandbox.my.salesforce.com',
	salesforceApiConnectionResourceId:
		'salesforce-disaster-recovery-CODE-salesforce-api/c8d71d2e-9101-439d-a3e2-d8fa7e6b155f',
	salesforceOauthSecretName:
		'events!connection/salesforce-disaster-recovery-CODE-salesforce-api/e2792d75-414a-48f3-89a1-5e8eac15f627',
	salesforceQueryWaitSeconds: 1,
});
new SalesforceDisasterRecovery(app, 'salesforce-disaster-recovery-CSBX', {
	stack: 'membership',
	stage: 'CSBX',
	salesforceApiDomain:
		'https://gnmtouchpoint--partial24.sandbox.my.salesforce.com',
	salesforceApiConnectionResourceId:
		'salesforce-disaster-recovery-CSBX-salesforce-api/c8d71d2e-9101-439d-a3e2-d8fa7e6b155f',
	salesforceOauthSecretName:
		'events!connection/salesforce-disaster-recovery-CSBX-salesforce-api/56d7692d-e186-4b5a-9745-9d0a7ce33f1b',
	salesforceQueryWaitSeconds: 1,
});
new SalesforceDisasterRecovery(app, 'salesforce-disaster-recovery-PROD', {
	stack: 'membership',
	stage: 'PROD',
	salesforceApiDomain: 'https://gnmtouchpoint.my.salesforce.com',
	salesforceApiConnectionResourceId:
		'salesforce-disaster-recovery-PROD-salesforce-api/e6e43d71-2fd7-45cf-a051-0e901dbd170e',
	salesforceOauthSecretName:
		'events!connection/salesforce-disaster-recovery-PROD-salesforce-api/583f9d1a-7244-453e-9bb9-ca2639ef27d3',
	salesforceQueryWaitSeconds: 30,
});

export const stripeWebhookEndpointsCodeProps: StripeWebhookEndpointsProps = {
	stack: 'membership',
	stage: 'CODE',
	certificateId: membershipCertificateId,
	domainName: `stripe-webhook-endpoints-code.${membershipApisDomain}`,
	hostedZoneId: membershipHostedZoneId,
};
export const stripeWebhookEndpointsProdProps: StripeWebhookEndpointsProps = {
	stack: 'membership',
	stage: 'PROD',
	certificateId: membershipCertificateId,
	domainName: `stripe-webhook-endpoints-prod.${membershipApisDomain}`,
	hostedZoneId: membershipHostedZoneId,
};

new StripeWebhookEndpoints(
	app,
	'stripe-webhook-endpoints-CODE',
	stripeWebhookEndpointsCodeProps,
);
new StripeWebhookEndpoints(
	app,
	'stripe-webhook-endpoints-PROD',
	stripeWebhookEndpointsProdProps,
);

new SalesforceDisasterRecoveryHealthCheck(
	app,
	'salesforce-disaster-recovery-health-check-CODE',
	{
		stack: 'membership',
		stage: 'CODE',
	},
);
new SalesforceDisasterRecoveryHealthCheck(
	app,
	'salesforce-disaster-recovery-health-check-PROD',
	{
		stack: 'membership',
		stage: 'PROD',
	},
);

new ZuoraSalesforceLinkRemover(app, 'zuora-salesforce-link-remover-CODE', {
	stack: 'membership',
	stage: 'CODE',
});
new ZuoraSalesforceLinkRemover(app, 'zuora-salesforce-link-remover-PROD', {
	stack: 'membership',
	stage: 'PROD',
});

new DiscountExpiryNotifier(app, 'discount-expiry-notifier-CODE', {
	stack: 'support',
	stage: 'CODE',
});
new DiscountExpiryNotifier(app, 'discount-expiry-notifier-PROD', {
	stack: 'support',
	stage: 'PROD',
});

new ObserverDataExport(app, 'observer-data-export-CODE', {
	stack: 'support',
	stage: 'CODE',
});
new ObserverDataExport(app, 'observer-data-export-PROD', {
	stack: 'support',
	stage: 'PROD',
});
new NegativeInvoicesProcessor(app, 'negative-invoices-processor-CODE', {
	stack: 'support',
	stage: 'CODE',
});
new NegativeInvoicesProcessor(app, 'negative-invoices-processor-PROD', {
	stack: 'support',
	stage: 'PROD',
});
new WriteOffUnpaidInvoices(app, 'write-off-unpaid-invoices-CODE', {
	stack: 'support',
	stage: 'CODE',
});
new WriteOffUnpaidInvoices(app, 'write-off-unpaid-invoices-PROD', {
	stack: 'support',
	stage: 'PROD',
});
new SalesforceEventBus(app, 'salesforce-event-bus-CODE', {
	stack: 'support',
	stage: 'CODE',
});
new SalesforceEventBus(app, 'salesforce-event-bus-PROD', {
	stack: 'support',
	stage: 'PROD',
});
new NewsletterAcquisition(app, 'newsletter-acquisition-CODE', {
	stack: 'support',
	stage: 'CODE',
	identitySnsTopicArn:
		'arn:aws:sns:eu-west-1:942464564246:identity-identity-api-public-CODE-NewsletterAcquisitionTopic',
});
new NewsletterAcquisition(app, 'newsletter-acquisition-PROD', {
	stack: 'support',
	stage: 'PROD',
	identitySnsTopicArn:
		'arn:aws:sns:eu-west-1:942464564246:identity-identity-api-public-PROD-NewsletterAcquisitionTopic',
});
