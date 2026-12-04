import { randomUUID } from 'node:crypto';
import type { Dayjs } from 'dayjs';
import dayjs from 'dayjs';
import { z } from 'zod';
import { getSingleOrThrow } from '@modules/arrayFunctions';
import { logger } from '@modules/logger/logger';
import type { ProductCatalog } from '@modules/product-catalog/productCatalog';
import {
	buildSubscriptionOrderAction,
	createSubscription,
	createSubscriptionResponseSchema,
} from '@modules/zuora/createSubscription/createSubscription';
import { addDiscount } from '@modules/zuora/discount';
import { getOrderResponseSchema } from '@modules/zuora/orders/getOrder';
import {
	type OrderAction,
	singleTriggerDate,
} from '@modules/zuora/orders/orderActions';
import { executeOrderRequest } from '@modules/zuora/orders/orderRequests';
import type { DirectDebit } from '@modules/zuora/orders/paymentMethods';
import { doQueryWithPageLimit, zoql } from '@modules/zuora/query';
import type { ZuoraSubscription } from '@modules/zuora/types';
import type { ZuoraClient } from '@modules/zuora/zuoraClient';
import { getZuoraCatalogFromS3 } from '@modules/zuora-catalog/S3';

export type CreateRcOptions = {
	startDate?: Dayjs;
	runBilling?: boolean;
	collectPayment?: boolean;
};

export async function addRcToAccount(
	client: ZuoraClient,
	productCatalog: ProductCatalog,
	accountNumber: string,
	options: CreateRcOptions = {},
) {
	const { contractEffectiveDate, createSubscriptionOrderAction } =
		buildSubscriptionOrderAction(
			productCatalog,
			{ product: 'Contribution', ratePlan: 'Monthly', amount: 5 },
			'GBP',
			undefined,
			undefined,
			options.startDate,
		);
	const created = await executeOrderRequest(
		client,
		{
			existingAccountNumber: accountNumber,
			orderDate: contractEffectiveDate.format('YYYY-MM-DD'),
			subscriptions: [
				{
					orderActions: [createSubscriptionOrderAction],
					customFields: {
						LastPlanAddedDate__c: contractEffectiveDate.format('YYYY-MM-DD'),
					},
				},
			],
			processingOptions: {
				runBilling: options.runBilling ?? true,
				collectPayment: options.collectPayment ?? true,
			},
		},
		createSubscriptionResponseSchema,
	);
	logger.log('Added CODE RC to test account', created);
	return created;
}

async function applyRcOrderAction(
	client: ZuoraClient,
	subscription: ZuoraSubscription,
	action: OrderAction,
) {
	await executeOrderRequest(
		client,
		{
			existingAccountNumber: subscription.accountNumber,
			orderDate: dayjs().format('YYYY-MM-DD'),
			subscriptions: [
				{
					subscriptionNumber: subscription.subscriptionNumber,
					orderActions: [action],
				},
			],
			processingOptions: { runBilling: false, collectPayment: false },
		},
		z.object({ success: z.literal(true), status: z.literal('Completed') }),
	);
}

export async function scheduleRcAmountChange(
	client: ZuoraClient,
	subscription: ZuoraSubscription,
	effectiveDate: Dayjs,
	amount: number,
) {
	const ratePlan = getSingleOrThrow(
		subscription.ratePlans,
		(message) => new Error(message),
	);
	const charge = getSingleOrThrow(
		ratePlan.ratePlanCharges,
		(message) => new Error(message),
	);
	await applyRcOrderAction(client, subscription, {
		type: 'UpdateProduct',
		triggerDates: singleTriggerDate(effectiveDate),
		updateProduct: {
			ratePlanId: ratePlan.id,
			chargeUpdates: [
				{
					chargeNumber: charge.number,
					pricing: { recurringFlatFee: { listPrice: amount } },
				},
			],
		},
	});
}

export async function shortenRcTerm(
	client: ZuoraClient,
	subscription: ZuoraSubscription,
	termEndDate: Dayjs,
) {
	await applyRcOrderAction(client, subscription, {
		type: 'TermsAndConditions',
		triggerDates: singleTriggerDate(dayjs()),
		termsAndConditions: {
			lastTerm: {
				termType: 'TERMED',
				endDate: termEndDate.format('YYYY-MM-DD'),
			},
		},
	});
}

export async function getRcCancellationOrder(
	client: ZuoraClient,
	subscription: ZuoraSubscription,
) {
	const result = await client.get(
		`/v1/orders/subscriptionOwner/${subscription.accountNumber}?pageSize=40`,
		z.object({
			success: z.literal(true),
			nextPage: z.never().optional(),
			orders: z.array(
				getOrderResponseSchema.shape.order.extend({
					status: z.string(),
				}),
			),
		}),
	);
	return getSingleOrThrow(
		result.orders.filter(({ subscriptions }) =>
			subscriptions.some(
				({ subscriptionNumber, orderActions }) =>
					subscriptionNumber === subscription.subscriptionNumber &&
					orderActions.some(({ type }) => type === 'CancelSubscription'),
			),
		),
		(message) => new Error(`Expected one cancellation order: ${message}`),
	);
}

export async function getAccountPaymentIds(
	client: ZuoraClient,
	accountId: string,
): Promise<string[]> {
	const payments = await doQueryWithPageLimit(
		client,
		zoql`SELECT Id FROM Payment WHERE AccountId = ${accountId}`,
		z.object({ Id: z.string().min(1) }),
		1,
	);
	return payments.map(({ Id }) => Id).sort();
}

export async function getAccountInvoiceIds(
	client: ZuoraClient,
	accountId: string,
): Promise<string[]> {
	const invoices = await doQueryWithPageLimit(
		client,
		zoql`SELECT Id FROM Invoice WHERE AccountId = ${accountId}`,
		z.object({ Id: z.string().min(1) }),
		1,
	);
	return invoices.map(({ Id }) => Id).sort();
}

export async function pauseRc(
	client: ZuoraClient,
	subscription: ZuoraSubscription,
	effectiveDate: Dayjs,
): Promise<void> {
	const catalog = await getZuoraCatalogFromS3('CODE');
	const discount = getSingleOrThrow(
		catalog.products
			.filter(({ name }) => name === 'Discounts')
			.flatMap(({ productRatePlans }) => productRatePlans)
			.filter(
				({ name, status }) =>
					name === 'Cancellation Save Discount - Free for 2 months' &&
					status === 'Active',
			),
		(message) =>
			new Error(`Cannot find contribution pause rate plan: ${message}`),
	);
	await addDiscount(client, {
		subscriptionNumber: subscription.subscriptionNumber,
		accountNumber: subscription.accountNumber,
		termStartDate: dayjs(subscription.termStartDate),
		termEndDate: dayjs(subscription.termEndDate),
		today: dayjs(),
		applyFromDate: effectiveDate,
		discountProductRatePlanId: discount.id,
	});
	logger.log('Applied CODE contribution pause', {
		subscriptionNumber: subscription.subscriptionNumber,
		effectiveDate: effectiveDate.format('YYYY-MM-DD'),
	});
}

export async function createRc(
	client: ZuoraClient,
	productCatalog: ProductCatalog,
	user: {
		email: string;
		identityId: string;
		salesforceAccountId: string;
		salesforceContactId: string;
	},
	options: CreateRcOptions = {},
) {
	const requestId = `rc-cancellation-it-${randomUUID()}`;
	const paymentMethod: DirectDebit = {
		type: 'Bacs',
		accountHolderInfo: { accountHolderName: 'Cancellation Integration Test' },
		accountNumber: '55779911',
		bankCode: '200000',
	};
	const created = await createSubscription(
		client,
		productCatalog,
		{
			accountName: requestId,
			createdRequestId: requestId,
			salesforceAccountId: user.salesforceAccountId,
			salesforceContactId: user.salesforceContactId,
			identityId: user.identityId,
			currency: 'GBP',
			paymentGateway: 'GoCardless',
			paymentMethod,
			billToContact: {
				firstName: 'Cancellation',
				lastName: 'Integration Test',
				workEmail: user.email,
				country: 'GB',
			},
			productPurchase: {
				product: 'Contribution',
				ratePlan: 'Monthly',
				amount: 5,
			},
			runBilling: options.runBilling ?? true,
			collectPayment: options.collectPayment ?? true,
			startDate: options.startDate,
		},
		undefined,
	);
	logger.log('Created CODE cancellation integration fixture', {
		accountNumber: created.accountNumber,
		subscriptionNumbers: created.subscriptionNumbers,
		invoiceNumbers: created.invoiceNumbers,
	});
	return created;
}
