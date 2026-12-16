import dayjs from 'dayjs';
import type { Dayjs } from 'dayjs';
import { z } from 'zod';
import { getSingleOrThrow } from '@modules/arrayFunctions';
import { identityIdSchema } from '@modules/identity/identityId';
import { logger } from '@modules/logger/logger';
import { getIfDefined } from '@modules/nullAndUndefined';
import { getProductCatalogFromApi } from '@modules/product-catalog/api';
import { isDiscount, isNotRemovedOrDiscount } from '@modules/zuora/rateplan';
import { getSubscription } from '@modules/zuora/subscription';
import { getInvoiceSchema, type ZuoraSubscription } from '@modules/zuora/types';
import { buildCancellationServices } from '../../../src/cancel';
import type { StartRefundWorkflow } from '../../../src/cancel/startRefundWorkflow';
import {
	generateInvoice,
	postInvoice,
} from '../../../src/refund/zuora/invoiceGeneration';
import { createCancellationCaller } from './cancellationCaller';
import { loadIntegrationConfig } from './integrationConfig';
import {
	addRcToAccount,
	createRc,
	type CreateRcOptions,
	getAccountInvoiceIds,
	getAccountPaymentIds,
	getRcCancellationOrder,
	pauseRc,
	scheduleRcAmountChange,
	shortenRcTerm,
} from './rcFixtures';

jest.mock('@hono/aws-lambda', () => ({
	handle: () => {
		throw new Error('Integration tests must not use the Lambda adapter');
	},
}));

afterEach(() => logger.resetContext());

const invoiceSchema = getInvoiceSchema.extend({
	status: z.string(),
	dueDate: z.iso.date().transform((value) => dayjs(value)),
});

const accountSchema = z.object({
	basicInfo: z.object({ id: z.string() }),
	billingAndPayment: z.object({ autoPay: z.boolean() }),
});

const referenceAccountSchema = z.object({
	basicInfo: z.object({
		IdentityId__c: identityIdSchema,
		crmId: z.string().min(1),
		sfContactId__c: z.string().min(1),
	}),
	billToContact: z.object({ workEmail: z.email() }),
});

function paidThroughDate(subscription: ZuoraSubscription) {
	const charge = getSingleOrThrow(
		subscription.ratePlans
			.filter(isNotRemovedOrDiscount)
			.flatMap(({ ratePlanCharges }) => ratePlanCharges),
		(message) => new Error(`Expected one contribution charge: ${message}`),
	);
	return dayjs(
		getIfDefined(charge.chargedThroughDate, 'RC has no charged-through date'),
	);
}

export async function createTestContext() {
	const config = await loadIntegrationConfig();
	const stage = 'CODE';
	const [services, productCatalog] = await Promise.all([
		buildCancellationServices({ stage, config: undefined, now: () => dayjs() }),
		getProductCatalogFromApi(stage),
	]);
	const client = services.zuoraClient;
	const referenceSubscription = await getSubscription(
		client,
		config.referenceSubscriptionNumber,
	);
	const referenceAccount = await client.get(
		`/v1/accounts/${referenceSubscription.accountNumber}`,
		referenceAccountSchema,
	);
	const user = {
		email: referenceAccount.billToContact.workEmail,
		identityId: referenceAccount.basicInfo.IdentityId__c,
		salesforceAccountId: referenceAccount.basicInfo.crmId,
		salesforceContactId: referenceAccount.basicInfo.sfContactId__c,
	};
	const startRefundWorkflow = jest.fn<
		Promise<void>,
		Parameters<StartRefundWorkflow>
	>(() => Promise.resolve());
	const cancelRc = await createCancellationCaller(
		{ ...services, startRefundWorkflow },
		user.identityId,
		config.target,
	);

	return {
		target: config.target,
		startRefundWorkflow,
		async createRc({
			accountNumber,
			...options
		}: CreateRcOptions & { accountNumber?: string } = {}) {
			const created =
				accountNumber === undefined
					? await createRc(client, productCatalog, user, options)
					: await addRcToAccount(
							client,
							productCatalog,
							accountNumber,
							options,
						);
			const subscriptionNumber = getSingleOrThrow(
				created.subscriptionNumbers,
				(message) => new Error(message),
			);
			if (subscriptionNumber === config.referenceSubscriptionNumber) {
				throw new Error(
					'Cannot use the reference subscription as a cancellation fixture',
				);
			}
			logger.mutableAddContext(subscriptionNumber);
			const readSubscription = () =>
				getSubscription(client, subscriptionNumber);
			const readAccount = () =>
				client.get(`/v1/accounts/${created.accountNumber}`, accountSchema);
			const readInvoice = (invoiceId: string) =>
				client.get(`/v1/invoices/${invoiceId}`, invoiceSchema);
			const subscription = await readSubscription();
			const invoice = created.invoiceNumbers?.length
				? await readInvoice(
						getSingleOrThrow(
							created.invoiceNumbers,
							(message) => new Error(message),
						),
					)
				: undefined;
			const accountId =
				invoice?.accountId ?? (await readAccount()).basicInfo.id;

			return {
				subscriptionNumber,
				accountNumber: created.accountNumber,
				accountId,
				subscription,
				get invoice() {
					return getIfDefined(invoice, 'RC was created without an invoice');
				},
				get paidThroughDate() {
					return paidThroughDate(subscription);
				},
				getSubscription: readSubscription,
				getAccount: readAccount,
				getInvoice: (
					invoiceId = getIfDefined(invoice, 'Specify the generated invoice ID')
						.id,
				) => readInvoice(invoiceId),
				getInvoiceIds: () => getAccountInvoiceIds(client, accountId),
				getPaymentIds: () => getAccountPaymentIds(client, accountId),
				async getCancellationOrder() {
					const order = await getRcCancellationOrder(client, subscription);
					const orderSubscription = getSingleOrThrow(
						order.subscriptions.filter(
							(item) => item.subscriptionNumber === subscriptionNumber,
						),
						(message) => new Error(message),
					);
					return {
						orderNumber: order.orderNumber,
						status: order.status,
						orderActions: orderSubscription.orderActions,
					};
				},
				getPaidThroughDate: async () =>
					paidThroughDate(await readSubscription()),
				async getPauseCharge() {
					const paused = await readSubscription();
					return getSingleOrThrow(
						paused.ratePlans
							.filter(isDiscount)
							.flatMap(({ ratePlanCharges }) => ratePlanCharges),
						(message) => new Error(`Expected one pause charge: ${message}`),
					);
				},
				cancel: () => cancelRc(subscriptionNumber),
				billThrough: (targetDate: Dayjs) =>
					generateInvoice(client, {
						accountId,
						invoiceDate: dayjs(),
						targetDate,
					}),
				postInvoice: (invoiceId: string) => postInvoice(client, invoiceId),
				pause: async (effectiveDate: Dayjs) =>
					pauseRc(client, await readSubscription(), effectiveDate),
				scheduleAmountChange: async ({
					amount,
					effectiveDate,
				}: {
					amount: number;
					effectiveDate: Dayjs;
				}) =>
					scheduleRcAmountChange(
						client,
						await readSubscription(),
						effectiveDate,
						amount,
					),
				shortenTerm: async (termEndDate: Dayjs) =>
					shortenRcTerm(client, await readSubscription(), termEndDate),
			};
		},
	};
}
