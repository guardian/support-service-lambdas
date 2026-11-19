import type { Dayjs } from 'dayjs';
import { z } from 'zod';
import { getInvoice } from '@modules/zuora/invoice';
import { zuoraDateFormat } from '@modules/zuora/utils';
import type { ZuoraClient } from '@modules/zuora/zuoraClient';
import { orderNumberSchema } from '../identifiers';
import { createOrderAsynchronously } from './asyncOrderRequests';
import type {
	CancelSubscriptionOrderAction,
	OrderAction,
} from './orderActions';
import { singleTriggerDate } from './orderActions';
import type {
	CancellationReasonCustomFields,
	CreateOrderRequest,
} from './orderRequests';
import { executeOrderRequest } from './orderRequests';

export type CancellationOrderInput = {
	accountNumber: string;
	subscriptionNumber: string;
	orderDate: Dayjs;
	cancellationEffectiveDate: Dayjs;
	// set on the cancelled subscription version by the same order
	cancellationReasons?: CancellationReasonCustomFields;
	// defaults to true
	runBilling?: boolean;
};

const cancellationAction = (
	cancellationEffectiveDate: Dayjs,
): CancelSubscriptionOrderAction => {
	const effectiveDate = zuoraDateFormat(cancellationEffectiveDate);
	return {
		type: 'CancelSubscription',
		triggerDates: [
			{
				name: 'ContractEffective',
				triggerDate: effectiveDate,
			},
		],
		cancelSubscription: {
			cancellationPolicy: 'SpecificDate',
			cancellationEffectiveDate: effectiveDate,
		},
	};
};

export const buildCancellationOrderRequest = (
	input: CancellationOrderInput,
): CreateOrderRequest => ({
	orderDate: zuoraDateFormat(input.orderDate),
	existingAccountNumber: input.accountNumber,
	subscriptions: [
		{
			subscriptionNumber: input.subscriptionNumber,
			orderActions: [cancellationAction(input.cancellationEffectiveDate)],
			...(input.cancellationReasons && {
				customFields: input.cancellationReasons,
			}),
		},
	],
	processingOptions: {
		runBilling: input.runBilling ?? true,
		collectPayment: false,
	},
});

const cancellationOrderResponseSchema = z.object({
	success: z.literal(true),
	orderNumber: orderNumberSchema,
	status: z.literal('Completed'),
});

export function buildCancellationOrder(
	input: CancellationOrderInput & { termEndDate: Dayjs },
): CreateOrderRequest {
	const actions: OrderAction[] = [];
	if (input.cancellationEffectiveDate.isAfter(input.termEndDate, 'day')) {
		actions.push({
			type: 'RenewSubscription',
			triggerDates: singleTriggerDate(input.orderDate),
		});
	}
	actions.push(cancellationAction(input.cancellationEffectiveDate));
	return {
		orderDate: zuoraDateFormat(input.orderDate),
		existingAccountNumber: input.accountNumber,
		subscriptions: [
			{
				subscriptionNumber: input.subscriptionNumber,
				orderActions: actions,
			},
		],
		processingOptions: { runBilling: false, collectPayment: false },
	};
}

export async function cancelSubscription(
	zuoraClient: ZuoraClient,
	input: CancellationOrderInput & { termEndDate: Dayjs },
) {
	return (
		await executeOrderRequest(
			zuoraClient,
			buildCancellationOrder(input),
			cancellationOrderResponseSchema,
		)
	).orderNumber;
}

export const zeroOrOneInvoiceNumber = (
	invoiceNumbers: string[] | undefined,
): string | undefined => {
	if (invoiceNumbers === undefined || invoiceNumbers.length === 0) {
		return undefined;
	}
	if (invoiceNumbers.length > 1) {
		throw new Error(
			'Zuora generated more than one invoice for a single subscription cancellation',
		);
	}
	return invoiceNumbers[0];
};

export const cancelSubscriptionWithOrder = async (
	zuoraClient: ZuoraClient,
	input: CancellationOrderInput,
	maximumDurationInMilliseconds: number,
	idempotencyKey: string,
): Promise<string | undefined> => {
	const orderResult = await createOrderAsynchronously(
		zuoraClient,
		buildCancellationOrderRequest(input),
		maximumDurationInMilliseconds,
		{ idempotencyKey },
	);
	const invoiceNumber = zeroOrOneInvoiceNumber(orderResult.invoiceNumbers);
	return invoiceNumber === undefined
		? undefined
		: (await getInvoice(zuoraClient, invoiceNumber)).id;
};
