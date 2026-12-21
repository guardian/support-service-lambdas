import type { Dayjs } from 'dayjs';
import { z } from 'zod';
import { minBy } from '@modules/arrayFunctions';
import { zuoraDateFormat } from '@modules/zuora/utils';
import { dateOnlyCodec } from '@modules/zuora/utils/dateOnlyCodec';
import { consecutiveFailures } from './consecutiveFailures';
import { hasPositiveInvoiceAmount, toPence } from './money';
import { paymentSettlementStatusSchema } from './paymentSettlement';
import { PermanentError } from './permanentError';
import type { SubscriptionInvoiceItem } from './subscriptionInvoiceItem';

export const refundInvoiceIdsSchema = z.array(z.string());

export function selectRefundInvoiceIds(
	effectiveDate: Dayjs,
	{
		postedInvoices,
		subscriptionInvoiceItems,
	}: {
		postedInvoices: Array<{ id: string; amount: number }>;
		subscriptionInvoiceItems: SubscriptionInvoiceItem[];
	},
): string[] {
	const positiveInvoices = postedInvoices.filter(hasPositiveInvoiceAmount);
	const invoiceIds = positiveInvoices
		.filter(({ id }) => {
			const charges = positiveInvoiceCharges(subscriptionInvoiceItems, id);
			if (
				!charges.some(
					({ ServiceStartDate }) => !ServiceStartDate.isBefore(effectiveDate),
				)
			) {
				return false;
			}
			if (
				charges.some(({ ServiceStartDate }) =>
					ServiceStartDate.isBefore(effectiveDate),
				)
			) {
				throw new PermanentError(
					`Invoice ${id} has positive charges before and on or after ${zuoraDateFormat(effectiveDate)}; cannot safely refund the whole invoice`,
				);
			}
			return true;
		})
		.map(({ id }) => id);
	if (invoiceIds.some((id, index) => id !== positiveInvoices[index]?.id)) {
		throw new PermanentError(
			'Refund periods do not cover consecutive latest invoices',
		);
	}
	return invoiceIds;
}

export type ReconciliationPlan = {
	invoiceIds: string[];
	refunds: Array<{ invoiceId: string; paymentId: string; amount: number }>;
};

export const settlementSnapshotSchema = z.array(
	z.object({
		id: z.string(),
		amount: z.number(),
		balance: z.number(),
		serviceStart: dateOnlyCodec,
		status: paymentSettlementStatusSchema.exclude(['Pending']),
		payment: z.object({ id: z.string(), amount: z.number() }).optional(),
	}),
);

export type SettlementSnapshot = z.infer<typeof settlementSnapshotSchema>;

export function planSettledRefund(
	effectiveDate: Dayjs,
	refundInvoiceIds: string[],
	invoices: SettlementSnapshot,
): ReconciliationPlan {
	if (
		invoices.some(
			({ status, serviceStart }) =>
				status === 'Failed' && serviceStart.isBefore(effectiveDate),
		)
	) {
		throw new PermanentError(
			'An earlier failed payment would require reopening the cooling-off cancellation',
		);
	}
	const affected = invoices.filter(
		({ serviceStart }) => !serviceStart.isBefore(effectiveDate),
	);
	if (
		affected.length !== refundInvoiceIds.length ||
		affected.some(({ id }, index) => id !== refundInvoiceIds[index])
	) {
		throw new PermanentError(
			'The invoices affected by the cancellation changed during settlement',
		);
	}
	assertFullyUnpaid(affected.filter(({ status }) => status === 'Failed'));
	return {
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
	const earliestPeriod = minBy(failed, ({ serviceStart }) =>
		serviceStart.valueOf(),
	);
	if (earliestPeriod === undefined) {
		throw new PermanentError('Missing unpaid invoices for backdate');
	}
	assertFullyUnpaid(failed);
	return {
		unpaidPeriodStart: earliestPeriod.serviceStart,
		invoiceIds: failed.map(({ id }) => id),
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
): Dayjs {
	return minBy(
		positiveInvoiceCharges(invoiceItems, invoiceId),
		({ ServiceStartDate }) => ServiceStartDate.valueOf(),
	)!.ServiceStartDate;
}

function positiveInvoiceCharges(
	invoiceItems: SubscriptionInvoiceItem[],
	invoiceId: string,
) {
	const charges = invoiceItems.filter(
		({ InvoiceId, ChargeAmount }) =>
			InvoiceId === invoiceId && ChargeAmount > 0,
	);
	if (charges.length === 0) {
		throw new PermanentError(`Missing service start for invoice ${invoiceId}`);
	}
	return charges;
}
