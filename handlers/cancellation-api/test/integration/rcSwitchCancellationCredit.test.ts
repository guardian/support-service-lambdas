/**
 * @group integration
 */
import '@hono/zod-openapi';
import dayjs from 'dayjs';
import { z } from 'zod';
import { logger } from '@modules/logger/logger';
import { getIfDefined } from '@modules/nullAndUndefined';
import { getProductCatalogFromApi } from '@modules/product-catalog/api';
import { deleteAccount } from '@modules/zuora/account';
import { subscriptionNumberSchema } from '@modules/zuora/identifiers';
import { cancelSubscription } from '@modules/zuora/orders/cancelSubscription';
import { singleTriggerDate } from '@modules/zuora/orders/orderActions';
import { executeOrderRequest } from '@modules/zuora/orders/orderRequests';
import { ZuoraClient } from '@modules/zuora/zuoraClient';
import { getRecentInvoiceSummary } from '../../src/cancel/getRecentInvoiceSummary';
import { hasPositiveInvoiceAmount } from '../../src/refund/money';
import { selectRefundInvoiceIds } from '../../src/refund/reconciliationPlan';
import { generateAndPostNegativeInvoice } from '../../src/refund/zuora/negativeInvoice';
import { createTestContext } from './helpers/testContext';

it('selects the net switch invoice rather than the gross cancellation credit in CODE', async () => {
	const context = await createTestContext();
	expect(context.target).toBe('local');
	const client = await ZuoraClient.create('CODE');
	const catalog = await getProductCatalogFromApi('CODE');
	const today = dayjs().startOf('day');
	const date = today.format('YYYY-MM-DD');
	const fixture = await context.createRc({
		startDate: today.subtract(20, 'day'),
	});
	try {
		const subscriptionNumber = subscriptionNumberSchema.parse(
			fixture.subscriptionNumber,
		);
		const source = getIfDefined(
			fixture.subscription.ratePlans[0],
			'No source plan',
		);
		await executeOrderRequest(
			client,
			{
				orderDate: date,
				existingAccountNumber: fixture.accountNumber,
				subscriptions: [
					{
						subscriptionNumber,
						customFields: { LastPlanAddedDate__c: date },
						orderActions: [
							{
								type: 'ChangePlan',
								triggerDates: singleTriggerDate(today),
								changePlan: {
									ratePlanId: source.id,
									subType: 'Upgrade',
									newProductRatePlan: {
										productRatePlanId:
											catalog.SupporterPlus.ratePlans.Monthly.id,
									},
								},
							},
						],
					},
				],
				processingOptions: { runBilling: true, collectPayment: false },
			},
			z.object({ success: z.literal(true), status: z.literal('Completed') }),
		);
		await cancelSubscription(client, {
			accountNumber: fixture.accountNumber,
			subscriptionNumber,
			orderDate: today,
			cancellationEffectiveDate: today,
			termEndDate: dayjs(fixture.subscription.termEndDate),
		});
		const credit = await generateAndPostNegativeInvoice(client, {
			subscriptionNumber,
			targetDate: today,
			today,
			cancellationEffectiveDate: today,
		});
		if (credit.type !== 'credit') {
			throw new Error('Expected a cancellation credit');
		}
		const summary = await getRecentInvoiceSummary(
			client,
			subscriptionNumber,
			today,
		);
		const upgrade = getIfDefined(
			summary.postedInvoices.find(hasPositiveInvoiceAmount),
			'No upgrade invoice',
		);
		expect(upgrade.id).not.toBe(fixture.invoice.id);
		expect(selectRefundInvoiceIds(today, summary)).toEqual([upgrade.id]);
		const negative = await fixture.getInvoice(credit.invoiceId);
		expect(-negative.amount).toBeGreaterThan(upgrade.amount);
		logger.log(
			`Selected net switch invoice ${upgrade.amount}, not gross cancellation credit ${-negative.amount}`,
		);
	} finally {
		await deleteAccount(client, fixture.accountNumber);
	}
}, 180_000);
