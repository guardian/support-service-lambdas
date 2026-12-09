import { z } from 'zod';
import { ZuoraClient } from '@modules/zuora/zuoraClient';
import { handler as backdate } from '../../../src/refund/handlers/backdateCancellation';
import { handler as balance } from '../../../src/refund/handlers/balanceInvoices';
import { handler as calculateCredit } from '../../../src/refund/handlers/calculateRefund';
import { handler as refund } from '../../../src/refund/handlers/createRefund';
import { parseStepInput } from '../../../src/refund/handlers/stepInput';
import { PermanentError } from '../../../src/refund/permanentError';

describe('parseStepInput', () => {
	const schema = z.object({ invoiceId: z.string() });

	it('returns the parsed input', () => {
		expect(parseStepInput(schema, { invoiceId: 'invoice-1' })).toEqual({
			invoiceId: 'invoice-1',
		});
	});

	it.each([
		['backdate', backdate],
		['calculate credit', calculateCredit],
		['refund', refund],
		['balance', balance],
	] as const)(
		'does not %s an old execution that was not migrated at settlement',
		async (_, handler) => {
			await expect(
				Promise.resolve().then(() =>
					handler({
						subscriptionNumber: 'A-S123',
						accountNumber: 'A123',
						cancellationOrderNumber: 'O-123',
						invoiceId: 'invoice-1',
						paidInvoiceId: 'invoice-1',
						negativeInvoiceId: 'credit',
						paymentId: 'payment-1',
						paymentAmount: 12,
						refundAmount: 12,
					}),
				),
			).rejects.toBeInstanceOf(PermanentError);
		},
	);
	it('throws a PermanentError for invalid input', () => {
		expect(() => parseStepInput(schema, {})).toThrow(PermanentError);
	});

	it('lets the legacy CalculateCredit state pass through the backdate handoff without creating a Zuora client', () => {
		const create = jest.spyOn(ZuoraClient, 'create');
		try {
			expect(
				calculateCredit({
					status: 'Failed',
					invoiceIdsToBalance: ['invoice-1'],
				}),
			).toEqual({});
			expect(create).not.toHaveBeenCalled();
		} finally {
			create.mockRestore();
		}
	});
});
