import type { CreditableInvoiceItem } from '../../src/refund/creditableInvoiceItem';
import { creditableInvoiceItemSchema } from '../../src/refund/creditableInvoiceItem';
import type { Pence } from '../../src/refund/money';
import { penceSchema, toPence } from '../../src/refund/money';
import type { InvoiceAdjustment } from '../../src/refund/zeroInvoiceAdjustments';
import { zeroInvoiceAdjustments } from '../../src/refund/zeroInvoiceAdjustments';

const item = (
	id: string,
	availableToCreditAmount: number,
	tax?: { id: string; availableToCreditAmount: number },
): CreditableInvoiceItem =>
	creditableInvoiceItemSchema.parse({
		id,
		availableToCreditAmount,
		taxationItems: { data: tax ? [tax] : [] },
	});

const pounds = (amount: number): Pence => penceSchema.parse(amount);

const credit = (
	SourceId: string,
	Amount: number,
	SourceType: InvoiceAdjustment['SourceType'] = 'InvoiceDetail',
) => ({ SourceType, SourceId, Type: 'Credit', Amount });
const charge = (
	SourceId: string,
	Amount: number,
	SourceType: InvoiceAdjustment['SourceType'] = 'InvoiceDetail',
) => ({ SourceType, SourceId, Type: 'Charge', Amount });

// Applies the adjustments as Zuora would: each must keep the balance between 0 and the invoice amount, and
// no line can be adjusted past zero. Afterwards the invoice and every line must be at zero.
function expectZuoraAccepts({
	invoiceItems,
	invoiceAmount,
	balance,
	adjustments,
}: {
	invoiceItems: CreditableInvoiceItem[];
	invoiceAmount: number;
	balance: number;
	adjustments: InvoiceAdjustment[];
}) {
	const lines = new Map(
		invoiceItems.flatMap((i) => [
			[i.id, i.availableToCreditAmount as number],
			...i.taxationItems.data.map(
				(t) => [t.id, t.availableToCreditAmount as number] as const,
			),
		]),
	);
	const amount = toPence(invoiceAmount);
	const [min, max] = amount >= 0 ? [0, amount] : [amount, 0];
	let balancePence = toPence(balance);
	for (const { SourceId, Type, Amount } of adjustments) {
		const pence = toPence(Amount) * (Type === 'Credit' ? 1 : -1);
		const before = lines.get(SourceId)!;
		const after = before - pence;
		expect(Math.sign(after) * Math.sign(before)).toBeGreaterThanOrEqual(0);
		lines.set(SourceId, after);
		balancePence -= pence;
		expect(balancePence).toBeGreaterThanOrEqual(min);
		expect(balancePence).toBeLessThanOrEqual(max);
	}
	expect(balancePence).toBe(0);
	expect([...lines.values()].every((pence) => pence === 0)).toBe(true);
}

function plan(
	invoiceItems: CreditableInvoiceItem[],
	invoiceAmount: number,
	balance: number = invoiceAmount,
) {
	const adjustments = zeroInvoiceAdjustments({
		invoiceItems,
		invoiceAmount: pounds(invoiceAmount),
		balance: pounds(balance),
	});
	expectZuoraAccepts({ invoiceItems, invoiceAmount, balance, adjustments });
	return adjustments;
}

describe('zeroInvoiceAdjustments', () => {
	it('credits each item and its tax separately', () => {
		expect(
			plan(
				[item('item-1', 10, { id: 'tax-1', availableToCreditAmount: 2 })],
				12,
			),
		).toEqual([credit('item-1', 10), credit('tax-1', 2, 'Tax')]);
	});

	it('charges every item on a negative invoice', () => {
		expect(
			plan(
				[item('item-1', -10, { id: 'tax-1', availableToCreditAmount: -2 })],
				-12,
			),
		).toEqual([charge('item-1', 10), charge('tax-1', 2, 'Tax')]);
	});

	it('alternates between the charge and the discount on a discounted invoice', () => {
		expect(
			plan([item('item-1', 14), item('discount', -3.5), item('used', 0)], 10.5),
		).toEqual([
			credit('item-1', 10.5),
			charge('discount', 3.5),
			credit('item-1', 3.5),
		]);
	});

	it('alternates between the charge and the discount on a discounted negative invoice', () => {
		expect(plan([item('item-1', -14), item('discount', 3.5)], -10.5)).toEqual([
			charge('item-1', 10.5),
			credit('discount', 3.5),
			charge('item-1', 3.5),
		]);
	});

	it('finishes off a partly adjusted discounted invoice', () => {
		expect(
			plan([item('item-1', 3.5), item('discount', -3.5)], 10.5, 0),
		).toEqual([charge('discount', 3.5), credit('item-1', 3.5)]);
	});

	it('zeroes a heavily discounted invoice with tax on every line', () => {
		plan(
			[
				item('item-1', 10, { id: 'tax-1', availableToCreditAmount: 2 }),
				item('discount', -9, {
					id: 'discount-tax',
					availableToCreditAmount: -1.8,
				}),
			],
			1.2,
		);
	});

	it('leaves a free invoice alone, as its balance cannot move from zero', () => {
		expect(
			zeroInvoiceAdjustments({
				invoiceItems: [item('item-1', 14), item('discount', -14)],
				invoiceAmount: pounds(0),
				balance: pounds(0),
			}),
		).toEqual([]);
	});

	it('throws if the items do not add up to the balance', () => {
		expect(() =>
			zeroInvoiceAdjustments({
				invoiceItems: [item('item-1', 10.1), item('item-2', 0.2)],
				invoiceAmount: pounds(10.31),
				balance: pounds(10.31),
			}),
		).toThrow('Invoice items have 10.3 available to credit, expected 10.31');
	});
});
