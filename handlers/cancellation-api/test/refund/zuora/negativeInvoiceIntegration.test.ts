/**
 * Generating the negative invoice for a cancellation, against Zuora CODE.
 *
 * Run with: STAGE=CODE AWS_PROFILE=membership pnpm it-test negativeInvoiceIntegration
 *
 * @group integration
 */
import dayjs from 'dayjs';
import { z } from 'zod';
import { getProductCatalogFromApi } from '@modules/product-catalog/api';
import { deleteAccount } from '@modules/zuora/account';
import { subscriptionNumberSchema } from '@modules/zuora/identifiers';
import { buildCancellationOrderRequest } from '@modules/zuora/orders/cancelSubscription';
import { executeOrderRequest } from '@modules/zuora/orders/orderRequests';
import { getSubscription } from '@modules/zuora/subscription';
import { zuoraSubscribeResponseSchema } from '@modules/zuora/types';
import { ZuoraClient } from '@modules/zuora/zuoraClient';
import { digiSubSubscribeBody } from '../../../../../modules/zuora/test/fixtures/request-bodies/digitalSub-subscribe-body-old-price';
import { createContribution } from '../../../../../modules/zuora/test/it-helpers/createGuardianSubscription';
import { handler as checkPaymentSettlement } from '../../../src/refund/handlers/checkPaymentSettlement';
import { handler as generateCancellationInvoice } from '../../../src/refund/handlers/generateCancellationInvoice';
import { toPence } from '../../../src/refund/money';
import { getInvoiceStatus } from '../../../src/refund/zuora/invoiceGeneration';
import { generateAndPostNegativeInvoice } from '../../../src/refund/zuora/negativeInvoice';
import { getSubscriptionInvoiceItems } from '../../../src/refund/zuora/subscriptionInvoiceItems';

describe('generateAndPostNegativeInvoice', () => {
	const accountNumbers: string[] = [];

	afterAll(async () => {
		if (accountNumbers.length > 0) {
			const zuoraClient = await ZuoraClient.create('CODE');
			await Promise.all(
				accountNumbers.map((accountNumber) =>
					deleteAccount(zuoraClient, accountNumber),
				),
			);
		}
	});

	it('generates and posts the negative invoice once, however many times it runs', async () => {
		const zuoraClient = await ZuoraClient.create('CODE');
		const today = dayjs();
		const subscriptionNumber = subscriptionNumberSchema.parse(
			await createContribution(zuoraClient),
		);
		const { accountNumber } = await getSubscription(
			zuoraClient,
			subscriptionNumber,
			z.object({ accountNumber: z.string() }),
		);
		accountNumbers.push(accountNumber);
		// the cancellation endpoint doesn't run billing
		await executeOrderRequest(
			zuoraClient,
			{
				...buildCancellationOrderRequest({
					accountNumber,
					subscriptionNumber,
					orderDate: today,
					cancellationEffectiveDate: today,
				}),
				processingOptions: { runBilling: false, collectPayment: false },
			},
			z.object({ orderNumber: z.string() }),
		);
		const input = {
			subscriptionNumber,
			targetDate: today,
			today,
			cancellationEffectiveDate: today.format('YYYY-MM-DD'),
		};

		const first = await generateAndPostNegativeInvoice(zuoraClient, input);
		const second = await generateAndPostNegativeInvoice(zuoraClient, input);

		expect(second).toEqual(first);
		if (first.type !== 'credit') {
			throw new Error('Expected a cancellation credit');
		}
		expect(await getInvoiceStatus(zuoraClient, first.invoiceId)).toBe('Posted');
		const invoiceItems = await getSubscriptionInvoiceItems(
			zuoraClient,
			subscriptionNumber,
			today,
		);
		expect(
			invoiceItems.filter(({ InvoiceId }) => InvoiceId === first.invoiceId),
		).toEqual([expect.objectContaining({ ChargeAmount: toPence(-100) })]);
	}, 300_000);

	it('settles without a credit when a Digital Plus trial is cancelled at acceptance before billing', async () => {
		const [client, catalog] = await Promise.all([
			ZuoraClient.create('CODE'),
			getProductCatalogFromApi('CODE'),
		]);
		const today = dayjs();
		const { subscribes } = digiSubSubscribeBody(
			today.subtract(16, 'day'),
			false,
			catalog,
		);
		const [created] = await client.post(
			'/v1/action/subscribe',
			JSON.stringify({
				subscribes: subscribes.map((subscription) => ({
					...subscription,
					Account: { ...subscription.Account, AutoPay: false },
					SubscribeOptions: { GenerateInvoice: false, ProcessPayments: false },
				})),
			}),
			zuoraSubscribeResponseSchema,
		);
		const subscriptionNumber = subscriptionNumberSchema.parse(
			created?.SubscriptionNumber,
		);
		const subscription = await getSubscription(client, subscriptionNumber);
		accountNumbers.push(subscription.accountNumber);
		const date = today.format('YYYY-MM-DD');
		expect(
			dayjs(subscription.customerAcceptanceDate).format('YYYY-MM-DD'),
		).toBe(date);
		expect(
			await getSubscriptionInvoiceItems(client, subscriptionNumber, today),
		).toEqual([]);
		await executeOrderRequest(
			client,
			buildCancellationOrderRequest({
				accountNumber: subscription.accountNumber,
				subscriptionNumber,
				orderDate: today,
				cancellationEffectiveDate: today,
				runBilling: false,
			}),
			z.object({ orderNumber: z.string() }),
		);
		const input = {
			subscriptionNumber,
			cancellationEffectiveDate: date,
			cancellationBillingDate: date,
			refundDue: true,
		};
		const state = await generateCancellationInvoice(input);
		expect(state).toEqual({ refundDue: false });
		await expect(
			checkPaymentSettlement({ ...input, ...state }),
		).resolves.toEqual({
			status: 'Settled',
			settlement: [],
		});
		expect(
			await getSubscriptionInvoiceItems(client, subscriptionNumber, today),
		).toEqual([]);
	}, 300_000);
});
