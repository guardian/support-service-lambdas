import { z } from 'zod';
import { getCallerInfo } from '@modules/logger/getCallerInfo';
import { logger } from '@modules/logger/logger';
import { LambdaHandlerWithServices } from '@modules/routing/lambdaHandler';
import { getSubscription } from '@modules/zuora/subscription';
import { ZuoraClient } from '@modules/zuora/zuoraClient';
import type { ProcessorServices } from './processor/decideNoticeTypeForSubscription';
import {
	decideNoticeTypeForSubscription,
	reminderSubscriptionSchema,
} from './processor/decideNoticeTypeForSubscription';
import {
	getInvoicedPayment,
	getReminderAccount,
	getUpcomingPayments,
} from './processor/emailData';
import type { EmailServices } from './processor/prepareEmail';
import { prepareEmail } from './processor/prepareEmail';
import type { Outcome } from './stepData';
import { isNoticeOutcome, processorInputSchema } from './stepData';

// Invoked by the state machine's map state, once per subscription and billing date
export const handler = LambdaHandlerWithServices(
	z.void(),
	async (
		event: unknown,
		services: ProcessorServices & EmailServices,
	): Promise<Outcome> => {
		const input = processorInputSchema.parse(event);
		logger.mutableAddContext(input.subscriptionNumber);
		const subscription = await services.getSubscription(
			input.subscriptionNumber,
		);
		const outcome = decideNoticeTypeForSubscription(subscription, input);
		if (!isNoticeOutcome(outcome)) {
			return outcome;
		}
		return {
			...outcome,
			email: await prepareEmail(services, subscription, input, outcome),
		};
	},
	async ({ stage }): Promise<ProcessorServices & EmailServices> => {
		const zuoraClient = await ZuoraClient.create(stage);
		return {
			getSubscription: (subscriptionNumber) =>
				getSubscription(
					zuoraClient,
					subscriptionNumber,
					reminderSubscriptionSchema,
				),
			getAccount: (accountNumber) =>
				getReminderAccount(zuoraClient, accountNumber),
			getUpcomingPayments: (accountNumber, subscriptionNumber, billingDate) =>
				getUpcomingPayments(
					zuoraClient,
					accountNumber,
					subscriptionNumber,
					billingDate,
				),
			getInvoicedPayment: (subscriptionNumber, date) =>
				getInvoicedPayment(zuoraClient, subscriptionNumber, date),
		};
	},
	getCallerInfo(),
);
