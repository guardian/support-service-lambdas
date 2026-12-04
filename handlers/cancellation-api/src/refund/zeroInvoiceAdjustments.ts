import { sum } from '@modules/arrayFunctions';
import type {
	InvoiceItemAdjustmentSourceType,
	InvoiceItemAdjustmentType,
} from '@modules/zuora/types';
import type { CreditableInvoiceItem } from './creditableInvoiceItem';
import type { Pence } from './money';
import { fromPence } from './money';
import { PermanentError } from './permanentError';

/**
 * Builds the invoice item adjustments that bring an invoice's balance to zero, e.g. the paid invoice after
 * it is refunded, so the next bill run doesn't collect the money again.
 * Every item and tax line is adjusted by its availableToCreditAmount (net of earlier adjustments):
 * positive amounts are credited and negative ones (e.g. discounts) are charged.
 * balance should be the invoice's current balance, so a partly adjusted invoice can be finished off.
 *
 * Zuora rejects an adjustment that takes the balance outside 0 to the invoice amount, so on a discounted
 * invoice neither the charge nor the discount can be adjusted in full first. Instead the adjustments
 * alternate, each going as far as the range allows, e.g. on a £10.50 invoice of £14 less a £3.50 discount:
 * credit £10.50 of the charge, charge the £3.50 discount, then credit the remaining £3.50 of the charge.
 */

export type InvoiceAdjustment = {
	SourceType: InvoiceItemAdjustmentSourceType;
	SourceId: string;
	Type: InvoiceItemAdjustmentType;
	Amount: number;
};

type Line = {
	SourceType: InvoiceItemAdjustmentSourceType;
	SourceId: string;
	// in the invoice's direction, so positive amounts move the balance towards zero
	remaining: number;
};

export function zeroInvoiceAdjustments({
	invoiceItems,
	invoiceAmount,
	balance,
}: {
	invoiceItems: CreditableInvoiceItem[];
	invoiceAmount: Pence;
	balance: Pence;
}): InvoiceAdjustment[] {
	const available = invoiceItems.flatMap((item) => [
		{
			SourceType: 'InvoiceDetail' as const,
			SourceId: item.id,
			pence: item.availableToCreditAmount,
		},
		...item.taxationItems.data.map((tax) => ({
			SourceType: 'Tax' as const,
			SourceId: tax.id,
			pence: tax.availableToCreditAmount,
		})),
	]);

	const totalPence = sum(available, ({ pence }) => pence);
	if (totalPence !== balance) {
		throw new PermanentError(
			`Invoice items have ${fromPence(totalPence)} available to credit, expected ${fromPence(balance)}`,
		);
	}
	if (invoiceAmount === 0) {
		// the balance can't move from zero, and the items already net to zero
		return [];
	}

	const direction = Math.sign(invoiceAmount);
	const limit = Math.abs(invoiceAmount);
	let remainingBalance = balance * direction;
	if (remainingBalance < 0 || remainingBalance > limit) {
		throw new PermanentError(
			`Invoice balance ${fromPence(balance)} is outside 0 to the invoice amount ${fromPence(invoiceAmount)}`,
		);
	}
	const lines: Line[] = available.map(({ SourceType, SourceId, pence }) => ({
		SourceType,
		SourceId,
		remaining: pence * direction,
	}));

	const adjustments: InvoiceAdjustment[] = [];
	const adjust = (line: Line, towardsZero: number) => {
		line.remaining -= towardsZero;
		remainingBalance -= towardsZero;
		const pence = towardsZero * direction;
		adjustments.push({
			SourceType: line.SourceType,
			SourceId: line.SourceId,
			Type: pence > 0 ? 'Credit' : 'Charge',
			Amount: fromPence(Math.abs(pence)),
		});
	};
	while (lines.some(({ remaining }) => remaining !== 0)) {
		const adjustmentCount = adjustments.length;
		for (const line of lines) {
			if (line.remaining > 0 && remainingBalance > 0) {
				adjust(line, Math.min(line.remaining, remainingBalance));
			}
		}
		for (const line of lines) {
			if (line.remaining < 0 && remainingBalance < limit) {
				adjust(line, -Math.min(-line.remaining, limit - remainingBalance));
			}
		}
		if (adjustments.length === adjustmentCount) {
			// can't happen while the lines add up to the balance, but guards against looping forever
			throw new PermanentError('Invoice adjustments made no progress');
		}
	}
	return adjustments;
}
