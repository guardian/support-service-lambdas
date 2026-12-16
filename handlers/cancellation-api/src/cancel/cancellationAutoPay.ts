import type { Dayjs } from 'dayjs';
import dayjs from 'dayjs';
import { z } from 'zod';
import { updateAccount } from '@modules/zuora/account';
import { getSubscriptionsByAccountNumber } from '@modules/zuora/subscription';
import type { ZuoraClient } from '@modules/zuora/zuoraClient';

export const accountSubscriptionSchema = z.object({
	subscriptionNumber: z.string(),
	status: z.string(),
	subscriptionEndDate: z.iso
		.date()
		.transform((value) => dayjs(value))
		.nullish(),
});

export function hasOtherCollectableSubscription(
	subscriptions: Array<z.infer<typeof accountSubscriptionSchema>>,
	subscriptionNumber: string,
	today: Dayjs,
) {
	return subscriptions.some(
		(subscription) =>
			subscription.subscriptionNumber !== subscriptionNumber &&
			!(
				subscription.status === 'Cancelled' &&
				subscription.subscriptionEndDate &&
				!subscription.subscriptionEndDate.isAfter(today, 'day')
			),
	);
}

export async function disableCancellationAutoPay(
	client: ZuoraClient,
	accountNumber: string,
	subscriptionNumber: string,
	today: Dayjs,
) {
	const subscriptions = await getSubscriptionsByAccountNumber(
		client,
		accountNumber,
		accountSubscriptionSchema,
	);
	if (
		!hasOtherCollectableSubscription(subscriptions, subscriptionNumber, today)
	) {
		await updateAccount(client, accountNumber, { autoPay: false });
	}
}
