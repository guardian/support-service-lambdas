import { z } from 'zod';
import { consecutiveFailures } from './consecutiveFailures';
import { toPence } from './money';
import { PermanentError } from './permanentError';
import type { SubscriptionInvoiceItem } from './subscriptionInvoiceItem';

export const refundBasisSchema = z.object({
	invoiceIds: z.array(z.string()),
});

export const reconciliationPlanSchema = refundBasisSchema.extend({
	refunds: z.array(
		z.object({
			invoiceId: z.string(),
			paymentId: z.string(),
			amount: z.number().positive(),
		}),
	),
	failedPayment: z
		.object({ invoiceId: z.string(), paymentId: z.string() })
		.optional(),
});

export type ReconciliationPlan = z.infer<typeof reconciliationPlanSchema>;
export type RefundBasis = z.infer<typeof refundBasisSchema>;

export const settlementSnapshotSchema = z.array(
	z.object({
		id: z.string(),
		amount: z.number(),
		balance: z.number(),
		serviceStart: z.iso.date(),
		status: z.enum(['Settled', 'Failed']),
		payment: z.object({ id: z.string(), amount: z.number() }).optional(),
	}),
);

export type SettlementSnapshot = z.infer<typeof settlementSnapshotSchema>;

export function planSettledRefund(
	effectiveDate: string,
	basis: RefundBasis,
	invoices: SettlementSnapshot,
): ReconciliationPlan {
	if (
		invoices.some(
			({ status, serviceStart }) =>
				status === 'Failed' && serviceStart < effectiveDate,
		)
	) {
		throw new PermanentError(
			'An earlier failed payment would require reopening the cooling-off cancellation',
		);
	}
	const affected = invoices.filter(
		({ serviceStart }) => serviceStart >= effectiveDate,
	);
	if (
		affected.length !== basis.invoiceIds.length ||
		affected.some(({ id }, index) => id !== basis.invoiceIds[index])
	) {
		throw new PermanentError(
			'The invoices affected by the cancellation changed during settlement',
		);
	}
	assertFullyUnpaid(affected.filter(({ status }) => status === 'Failed'));
	return {
		...basis,
		invoiceIds: affected
			.filter(({ payment, balance }) => payment !== undefined || balance !== 0)
			.map(({ id }) => id),
		refunds: affected.flatMap(({ id, payment, status, balance, amount }) => {
			if (status === 'Failed' || payment === undefined) {
				return [];
			}
			if (balance !== 0 || toPence(payment.amount) !== toPence(amount)) {
				throw new PermanentError(
					`Invoice ${id} is not fully paid by a single payment`,
				);
			}
			return [{ invoiceId: id, paymentId: payment.id, amount }];
		}),
	};
}

export function selectFailedPeriods(invoices: SettlementSnapshot) {
	const cleared = invoices.filter(
		({ balance, payment }) => balance === 0 && payment === undefined,
	);
	const failed = consecutiveFailures(
		invoices.filter((invoice) => !cleared.includes(invoice)),
		({ status }) => status === 'Failed',
	);
	if (failed === undefined) {
		throw new PermanentError(
			'Cannot determine a safe backdate: a later invoice was paid',
		);
	}
	const oldest = failed.toSorted((a, b) =>
		a.serviceStart.localeCompare(b.serviceStart),
	)[0];
	if (oldest === undefined) {
		throw new PermanentError('Missing unpaid invoices for backdate');
	}
	assertFullyUnpaid(failed);
	return {
		effectiveDate: oldest.serviceStart,
		invoiceIds: failed.map(({ id }) => id),
		failedPayment:
			oldest.payment === undefined
				? undefined
				: { invoiceId: oldest.id, paymentId: oldest.payment.id },
	};
}

function assertFullyUnpaid(
	invoices: Array<{ id: string; amount: number; balance: number }>,
) {
	for (const { id, amount, balance } of invoices) {
		if (toPence(amount) !== toPence(balance)) {
			throw new PermanentError(`Failed invoice ${id} is not fully unpaid`);
		}
	}
}

export function serviceStart(
	invoiceItems: SubscriptionInvoiceItem[],
	invoiceId: string,
): string {
	const charges = invoiceItems.filter(
		({ InvoiceId, ChargeAmount }) =>
			InvoiceId === invoiceId && ChargeAmount > 0,
	);
	const dates = charges.flatMap(({ ServiceStartDate }) =>
		ServiceStartDate === undefined ? [] : [ServiceStartDate],
	);
	const earliest = dates.toSorted()[0];
	if (earliest === undefined || dates.length !== charges.length) {
		throw new PermanentError(`Missing service start for invoice ${invoiceId}`);
	}
	return earliest;
}
