import dayjs from 'dayjs';
import { z } from 'zod';
import type { ZuoraClient } from '@modules/zuora/zuoraClient';
import { generateInvoice } from '../../../src/refund/zuora/invoiceGeneration';

const generateWithErrors = (
	errors: Array<{ Code: string; Message: string }>,
) => {
	const client = {
		post: (_path: string, _body: string, schema: z.ZodType) =>
			schema.parseAsync([{ Success: false, Errors: errors }]),
	} as unknown as ZuoraClient;
	return generateInvoice(client, {
		accountId: 'account',
		invoiceDate: dayjs('2026-11-19'),
		targetDate: dayjs('2026-11-18'),
	});
};

it('rejects a failed Zuora response with no errors at schema parsing', async () => {
	await expect(generateWithErrors([])).rejects.toBeInstanceOf(z.ZodError);
});

it('still recognises an explicit nothing-to-bill response', async () => {
	await expect(
		generateWithErrors([
			{
				Code: 'test-code',
				Message:
					'The invoice will not be generated because there are no charges due on this account.',
			},
		]),
	).resolves.toBeUndefined();
});
