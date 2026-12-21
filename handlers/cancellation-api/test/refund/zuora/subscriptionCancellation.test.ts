import { z } from 'zod';
import { subscriptionNumberSchema } from '@modules/zuora/identifiers';
import type { ZuoraClient } from '@modules/zuora/zuoraClient';
import { getSubscriptionCancellation } from '../../../src/refund/zuora/subscriptionCancellation';

it.each([
	{ subscriptionEndDate: null },
	{},
	{ subscriptionEndDate: '2026-12-12T00:00:00Z' },
])(
	'rejects a missing or non-date-only Zuora subscription end date: %j',
	async (fields) => {
		const client = {
			get: (_path: string, schema: z.ZodType) =>
				schema.parseAsync({ status: 'Active', ...fields }),
		} as unknown as ZuoraClient;
		await expect(
			getSubscriptionCancellation(
				client,
				subscriptionNumberSchema.parse('A-S00123456'),
			),
		).rejects.toBeInstanceOf(z.ZodError);
	},
);
