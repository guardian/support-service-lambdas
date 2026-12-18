import console from 'node:console';
import dayjs from 'dayjs';
import { disableInvoiceAutoPay, getInvoiceItems } from '@modules/zuora/invoice';
import { getOrder } from '@modules/zuora/orders/getOrder';
import type { GetInvoiceItemsResponse } from '@modules/zuora/types';
import { ZuoraClient } from '@modules/zuora/zuoraClient';
import {
	checkPaymentSettlement,
	handler,
} from '../../../src/refund/handlers/checkPaymentSettlement';
import { PermanentError } from '../../../src/refund/permanentError';
import {
	planSettledRefund,
	selectFailedPeriods,
} from '../../../src/refund/reconciliationPlan';
import { refundWorkflowInputSchema } from '../../../src/refund/refundWorkflowInput';
import { subscriptionInvoiceItemSchema } from '../../../src/refund/subscriptionInvoiceItem';
import {
	getLatestInvoicePayment,
	type InvoicePayment,
} from '../../../src/refund/zuora/invoicePayment';
import { getSubscriptionInvoiceItems } from '../../../src/refund/zuora/subscriptionInvoiceItems';
import { getPostedInvoiceBalances } from '../../../src/refund/zuora/unpaidInvoices';

jest.mock('@modules/zuora/invoice');
jest.mock('@modules/zuora/orders/getOrder');
jest.mock('../../../src/refund/zuora/invoicePayment');
jest.mock('../../../src/refund/zuora/subscriptionInvoiceItems');
jest.mock('../../../src/refund/zuora/unpaidInvoices');

const client = {} as ZuoraClient;
const workflowEvent = {
	subscriptionNumber: 'A-S123',
	accountNumber: 'A001',
	cancellationOrderNumber: 'O-123',
	cancellationBillingDate: '2026-12-08',
	cancellationEffectiveDate: '2026-12-05',
	refundDue: false,
};
const input = refundWorkflowInputSchema.parse(workflowEvent);
const olderPeriod = '2026-11-05';
const latestPeriod = '2026-12-05';
const item = (
	InvoiceId: string,
	start: string,
	ChargeAmount: number,
	ProductName = 'Supporter Plus',
	end = dayjs(start).add(1, 'month').subtract(1, 'day').format('YYYY-MM-DD'),
) =>
	subscriptionInvoiceItemSchema.parse({
		Id: `${InvoiceId}-${ProductName}-${start}`,
		InvoiceId,
		ChargeDate:
			InvoiceId === 'credit' ? '2026-12-08T12:00:00Z' : `${start}T00:00:00Z`,
		ChargeAmount,
		TaxAmount: 0,
		ServiceStartDate: start,
		ServiceEndDate: end,
		ProductName,
	});
const posted = (Id: string, date: string, Balance: number, Amount = 12) => ({
	Id,
	InvoiceDate: dayjs(date),
	Balance,
	Amount,
});
const payment = (
	id: string,
	overrides: Partial<InvoicePayment> = {},
): InvoicePayment => ({
	id,
	amount: 12,
	status: 'Processed',
	gatewayState: 'Settled',
	paymentMethodType: 'CreditCard',
	...overrides,
});

function invoices(
	items: Array<ReturnType<typeof item>>,
	invoiceBalances: Array<ReturnType<typeof posted>>,
	shared?: string,
) {
	jest.mocked(getSubscriptionInvoiceItems).mockResolvedValue(items);
	jest.mocked(getPostedInvoiceBalances).mockResolvedValue(invoiceBalances);
	jest.mocked(getInvoiceItems).mockImplementation((_, id) =>
		Promise.resolve({
			invoiceItems: [
				...items
					.filter(({ InvoiceId }) => InvoiceId === id)
					.map(({ Id }) => ({ id: Id })),
				...(id === shared ? [{ id: 'unrelated' }] : []),
			],
		} as GetInvoiceItemsResponse),
	);
}

function order(effectiveDate: string) {
	jest.mocked(getOrder).mockResolvedValue({
		success: true,
		order: {
			orderNumber: input.cancellationOrderNumber,
			subscriptions: [
				{
					subscriptionNumber: input.subscriptionNumber,
					orderActions: [
						{
							type: 'CancelSubscription',
							cancelSubscription: {
								cancellationEffectiveDate: dayjs.utc(effectiveDate),
							},
						},
					],
				},
			],
		},
	});
}

beforeEach(() => {
	jest.resetAllMocks();
	jest
		.mocked(getLatestInvoicePayment)
		.mockImplementation((_, id) => Promise.resolve(payment(`${id}-payment`)));
});

it.each([false, true])(
	'settles without refund candidates or a credit (earlier paid invoice present: %s)',
	async (hasEarlierInvoice) => {
		invoices(
			hasEarlierInvoice ? [item('older', olderPeriod, 12)] : [],
			hasEarlierInvoice ? [posted('older', olderPeriod, 0)] : [],
		);
		await expect(checkPaymentSettlement(client, input)).resolves.toEqual({
			status: 'Settled',
			settlement: hasEarlierInvoice
				? [expect.objectContaining({ id: 'older', status: 'Settled' })]
				: [],
		});
	},
);

it('still waits on an earlier Direct Debit without a credit, then uses the failed period', async () => {
	invoices([item('older', olderPeriod, 12)], [posted('older', olderPeriod, 0)]);
	jest.mocked(getLatestInvoicePayment).mockResolvedValueOnce(
		payment('dd', {
			paymentMethodType: 'BankTransfer',
			gatewayState: 'Submitted',
		}),
	);
	await expect(checkPaymentSettlement(client, input)).resolves.toEqual({
		status: 'Pending',
		settlement: null,
	});
	invoices(
		[item('older', olderPeriod, 12)],
		[posted('older', olderPeriod, 12)],
	);
	jest.mocked(getLatestInvoicePayment).mockResolvedValueOnce(
		payment('dd', {
			paymentMethodType: 'BankTransfer',
			gatewayState: 'FailedToSettle',
		}),
	);
	const result = await planObservedFailure();
	expect(result).toMatchObject({
		status: 'Failed',
		failure: { unpaidPeriodStart: dayjs(olderPeriod), invoiceIds: ['older'] },
	});
	expect(result).not.toHaveProperty('refundInvoiceIds');
});

it.each([
	{
		status: 'Processed',
		paymentMethodType: 'BankTransfer',
		gatewayState: 'Submitted',
	},
	{ status: 'Processing', paymentMethodType: 'CreditCard', gatewayState: '' },
])(
	'waits on an earlier $paymentMethodType payment even at zero balance',
	async (pending) => {
		invoices(
			[item('older', olderPeriod, 12), item('latest', latestPeriod, 12)],
			[posted('older', olderPeriod, 0), posted('latest', latestPeriod, 0)],
		);
		jest
			.mocked(getLatestInvoicePayment)
			.mockImplementation((_, id) =>
				Promise.resolve(
					payment(`${id}-payment`, id === 'older' ? pending : {}),
				),
			);
		await expect(checkPaymentSettlement(client, input)).resolves.toEqual({
			status: 'Pending',
			settlement: null,
		});
		expect(getOrder).not.toHaveBeenCalled();
		expect(disableInvoiceAutoPay).toHaveBeenCalledTimes(2);
		expect(
			jest.mocked(disableInvoiceAutoPay).mock.invocationCallOrder.at(-1),
		).toBeLessThan(
			jest.mocked(getLatestInvoicePayment).mock.invocationCallOrder[0]!,
		);
	},
);

async function planObservedFailure() {
	const result = await checkPaymentSettlement(client, input);
	if (result.settlement === null) {
		throw new Error('Expected terminal settlement');
	}
	return {
		...result,
		failure: selectFailedPeriods(result.settlement),
	};
}

it('does not check a pending debit on the latest unpaid invoice outside the settlement window', async () => {
	const date = '2026-10-29';
	invoices([item('old', date, 12)], [posted('old', date, 12)]);
	jest.mocked(getLatestInvoicePayment).mockResolvedValue(
		payment('pending', {
			paymentMethodType: 'BankTransfer',
			gatewayState: 'Submitted',
		}),
	);

	await expect(checkPaymentSettlement(client, input)).resolves.toEqual({
		status: 'Settled',
		settlement: [],
	});
	expect(getLatestInvoicePayment).not.toHaveBeenCalled();
	expect(disableInvoiceAutoPay).not.toHaveBeenCalled();
});

it('uses the oldest consecutive failed period and ignores cleared invoices outside the window', async () => {
	invoices(
		[
			item('old', '2026-10-05', 12),
			item('older', olderPeriod, 12),
			item('latest', latestPeriod, 12),
		],
		[
			posted('old', '2026-10-05', 0),
			posted('older', olderPeriod, 12),
			posted('latest', latestPeriod, 12),
		],
	);
	jest.mocked(getLatestInvoicePayment).mockImplementation((_, id) =>
		Promise.resolve(
			payment(`${id}-payment`, {
				paymentMethodType: 'BankTransfer',
				gatewayState: 'FailedToSettle',
			}),
		),
	);
	const result = await planObservedFailure();
	expect(result).toMatchObject({
		status: 'Failed',
		failure: {
			unpaidPeriodStart: dayjs(olderPeriod),
			invoiceIds: ['latest', 'older'],
		},
	});
	expect(result).not.toHaveProperty('refundInvoiceIds');
	expect(disableInvoiceAutoPay).not.toHaveBeenCalledWith(client, 'old');
});

it('rejects an earlier failure followed by a settled invoice posted during the wait', async () => {
	invoices(
		[item('older', olderPeriod, 12), item('latest', latestPeriod, 12)],
		[posted('older', olderPeriod, 12), posted('latest', '2026-12-09', 0)],
	);
	jest
		.mocked(getLatestInvoicePayment)
		.mockResolvedValueOnce(payment('latest-payment'))
		.mockResolvedValueOnce(undefined);
	await expect(planObservedFailure()).rejects.toThrow(
		'Cannot determine a safe backdate',
	);
});

it('does not treat a later invoice cleared without payment as a successful payment', async () => {
	invoices(
		[item('older', olderPeriod, 12), item('latest', latestPeriod, 12)],
		[posted('older', olderPeriod, 12), posted('latest', latestPeriod, 0)],
	);
	jest.mocked(getLatestInvoicePayment).mockResolvedValue(undefined);
	await expect(planObservedFailure()).resolves.toMatchObject({
		status: 'Failed',
		failure: {
			unpaidPeriodStart: dayjs(olderPeriod),
			invoiceIds: ['older'],
		},
	});
});

it('clears a stale payment ID when a sleeping legacy execution wakes', async () => {
	order(latestPeriod);
	invoices(
		[item('older', olderPeriod, 12), item('latest', latestPeriod, 12)],
		[posted('older', olderPeriod, 12), posted('latest', latestPeriod, 12)],
	);
	jest.mocked(getLatestInvoicePayment).mockImplementation((_, id) =>
		Promise.resolve(
			payment(`${id}-payment`, {
				paymentMethodType: 'BankTransfer',
				gatewayState: 'FailedToSettle',
			}),
		),
	);
	const env = jest.replaceProperty(process, 'env', {
		...process.env,
		STAGE: 'CODE',
	});
	const create = jest.spyOn(ZuoraClient, 'create').mockResolvedValue(client);
	try {
		await expect(
			handler({
				...workflowEvent,
				cancellationEffectiveDate: undefined,
				status: 'Pending',
				invoiceId: 'latest',
				paymentId: 'latest-payment',
			}),
		).resolves.toMatchObject({
			status: 'Failed',
			cancellationEffectiveDate: latestPeriod,
			paymentId: null,
			settlement: [
				{ id: 'latest', status: 'Failed', serviceStart: latestPeriod },
				{ id: 'older', status: 'Failed', serviceStart: olderPeriod },
			],
		});
	} finally {
		create.mockRestore();
		env.restore();
	}
});

it('checks ownership before disabling AutoPay anywhere in the window', async () => {
	invoices(
		[item('older', olderPeriod, 12), item('latest', latestPeriod, 12)],
		[posted('older', olderPeriod, 0), posted('latest', latestPeriod, 0)],
		'older',
	);
	await expect(checkPaymentSettlement(client, input)).rejects.toBeInstanceOf(
		PermanentError,
	);
	expect(disableInvoiceAutoPay).not.toHaveBeenCalled();
});

const refundInput = { ...input, refundDue: true, negativeInvoiceId: 'credit' };
const refundEvent = {
	...workflowEvent,
	refundDue: true,
	negativeInvoiceId: 'credit',
};

it('blocks settlement on a positive shared invoice even if this subscription nets to zero', async () => {
	invoices(
		[
			item('latest', latestPeriod, 12),
			item('free', '2026-12-06', 0),
			item('credit', latestPeriod, -12),
		],
		[posted('latest', latestPeriod, 0), posted('free', '2026-12-06', 12)],
		'free',
	);

	await expect(checkPaymentSettlement(client, refundInput)).rejects.toThrow(
		'from other subscriptions',
	);
	expect(disableInvoiceAutoPay).not.toHaveBeenCalled();
	expect(getLatestInvoicePayment).not.toHaveBeenCalled();
});

async function planObservedRefund(cancellationEffectiveDate = latestPeriod) {
	const result = await checkPaymentSettlement(client, {
		...refundInput,
		cancellationEffectiveDate: dayjs(cancellationEffectiveDate),
	});
	if (result.settlement === null || result.refundInvoiceIds === undefined) {
		throw new Error('Expected terminal refund settlement');
	}
	return {
		...result,
		reconciliationPlan: planSettledRefund(
			dayjs(cancellationEffectiveDate),
			result.refundInvoiceIds,
			result.settlement,
		),
	};
}

it('keeps migrated refund waiters on the refund path even if a payment fails after another wait', async () => {
	order(latestPeriod);
	invoices(
		[item('latest', latestPeriod, 12), item('credit', latestPeriod, -12)],
		[posted('latest', latestPeriod, 0)],
	);
	jest
		.mocked(getLatestInvoicePayment)
		.mockResolvedValueOnce(
			payment('payment', {
				paymentMethodType: 'BankTransfer',
				gatewayState: 'Submitted',
			}),
		)
		.mockResolvedValueOnce(
			payment('payment', {
				paymentMethodType: 'BankTransfer',
				gatewayState: 'FailedToSettle',
			}),
		);
	const env = jest.replaceProperty(process, 'env', {
		...process.env,
		STAGE: 'CODE',
	});
	const create = jest.spyOn(ZuoraClient, 'create').mockResolvedValue(client);
	try {
		const first = await handler({
			...refundEvent,
			cancellationEffectiveDate: undefined,
			status: 'Pending',
		});
		expect(first).toEqual({
			status: 'Pending',
			cancellationEffectiveDate: latestPeriod,
			paymentId: null,
			settlement: null,
		});
		const next = await handler({ ...refundEvent, ...first });
		expect(next).toMatchObject({
			status: 'Settled',
			settlement: [
				{ id: 'latest', status: 'Failed', serviceStart: latestPeriod },
			],
			refundInvoiceIds: ['latest'],
		});
		expect(next).not.toHaveProperty('cancellationEffectiveDate');
	} finally {
		create.mockRestore();
		env.restore();
	}
	expect(getOrder).toHaveBeenCalledTimes(1);
});

it('rejects a missing effective date outside a pending legacy execution', async () => {
	const create = jest.spyOn(ZuoraClient, 'create').mockResolvedValue(client);
	try {
		await expect(
			handler({ ...workflowEvent, cancellationEffectiveDate: undefined }),
		).rejects.toBeInstanceOf(PermanentError);
		expect(create).not.toHaveBeenCalled();
		expect(getOrder).not.toHaveBeenCalled();
		expect(disableInvoiceAutoPay).not.toHaveBeenCalled();
	} finally {
		create.mockRestore();
	}
});

it('selects refund invoices when a credit is present without needing refundDue or an order number', async () => {
	invoices(
		[item('latest', latestPeriod, 12), item('credit', latestPeriod, -12)],
		[posted('latest', latestPeriod, 0)],
	);
	const env = jest.replaceProperty(process, 'env', {
		...process.env,
		STAGE: 'CODE',
	});
	const create = jest.spyOn(ZuoraClient, 'create').mockResolvedValue(client);
	const logs = jest.spyOn(console, 'log').mockImplementation(() => undefined);
	try {
		const output = await handler({
			subscriptionNumber: input.subscriptionNumber,
			cancellationBillingDate: workflowEvent.cancellationBillingDate,
			cancellationEffectiveDate: latestPeriod,
			negativeInvoiceId: 'credit',
		});
		expect(JSON.parse(JSON.stringify(output))).toEqual({
			status: 'Settled',
			refundInvoiceIds: ['latest'],
			settlement: [
				{
					id: 'latest',
					amount: 12,
					balance: 0,
					status: 'Settled',
					serviceStart: latestPeriod,
					payment: { id: 'latest-payment', amount: 12 },
				},
			],
		});
		expect(logs).toHaveBeenCalledWith(
			expect.stringMatching(
				/TRACE checkPaymentSettlement ENTRY ARGS[\s\S]*cancellationEffectiveDate: "2026-12-05"/,
			),
		);
		expect(logs).toHaveBeenCalledWith(
			expect.stringMatching(
				/A-S123 .*TRACE checkPaymentSettlement EXIT[\s\S]*serviceStart: "2026-12-05"/,
			),
		);
		expect(getOrder).not.toHaveBeenCalled();
	} finally {
		logs.mockRestore();
		create.mockRestore();
		env.restore();
	}
});

it('selects both paid periods removed by the order', async () => {
	invoices(
		[
			item('prior', '2026-10-05', 12),
			item('older', olderPeriod, 12),
			item('latest', latestPeriod, 12),
			item('credit', olderPeriod, -12),
			item('credit', latestPeriod, -12),
		],
		[
			posted('prior', '2026-10-05', 0),
			posted('older', olderPeriod, 0),
			posted('latest', latestPeriod, 0),
		],
	);
	await expect(planObservedRefund(olderPeriod)).resolves.toMatchObject({
		status: 'Settled',
		reconciliationPlan: {
			invoiceIds: ['latest', 'older'],
			refunds: [
				{ invoiceId: 'latest', paymentId: 'latest-payment', amount: 12 },
				{ invoiceId: 'older', paymentId: 'older-payment', amount: 12 },
			],
		},
	});
	expect(getSubscriptionInvoiceItems).toHaveBeenCalledTimes(1);
	expect(getOrder).not.toHaveBeenCalled();
});

it.each(['2026-12-04', '2026-12-10'])(
	'fails safely when a refund candidate also has an earlier positive charge ending on %s',
	async (earlierEnd) => {
		invoices(
			[
				item('renewal', olderPeriod, 10, 'Contributor', earlierEnd),
				item('renewal', latestPeriod, 15),
				item('credit', latestPeriod, -15),
			],
			[posted('renewal', latestPeriod, 0, 25)],
		);
		const error = await checkPaymentSettlement(client, refundInput).catch(
			(error: unknown) => error,
		);
		expect(error).toBeInstanceOf(PermanentError);
		expect(error).toHaveProperty(
			'message',
			'Invoice renewal has positive charges before and on or after 2026-12-05; cannot safely refund the whole invoice',
		);
		expect(disableInvoiceAutoPay).not.toHaveBeenCalled();
		expect(getLatestInvoicePayment).not.toHaveBeenCalled();
	},
);

it('leaves an out-of-window refund candidate out of settlement and refuses to refund an incomplete set', async () => {
	invoices(
		[
			item('older', olderPeriod, 12),
			item('latest', latestPeriod, 12),
			item('credit', olderPeriod, -24),
		],
		[posted('older', '2026-10-15', 0), posted('latest', latestPeriod, 0)],
	);
	await expect(planObservedRefund(olderPeriod)).rejects.toThrow(
		'The invoices affected by the cancellation changed during settlement',
	);
	expect(getLatestInvoicePayment).toHaveBeenCalledWith(client, 'latest');
	expect(getLatestInvoicePayment).not.toHaveBeenCalledWith(client, 'older');
});

it('refunds only the cash paid on a switch, not the old product credit', async () => {
	invoices(
		[
			item('older', olderPeriod, 20, 'Contributor', '2026-12-10'),
			item('latest', latestPeriod, -4, 'Contributor', '2026-12-10'),
			item('latest', latestPeriod, 18),
			item('credit', latestPeriod, -18),
		],
		[
			posted('older', olderPeriod, 0, 20),
			posted('latest', latestPeriod, 0, 14),
		],
	);
	jest
		.mocked(getLatestInvoicePayment)
		.mockResolvedValueOnce(payment('switch-payment', { amount: 14 }));
	await expect(planObservedRefund()).resolves.toMatchObject({
		reconciliationPlan: {
			invoiceIds: ['latest'],
			refunds: [
				{ invoiceId: 'latest', paymentId: 'switch-payment', amount: 14 },
			],
		},
	});
});

it('returns no cash refund or balance adjustment for an invoice cleared without a payment', async () => {
	invoices(
		[item('latest', latestPeriod, 12), item('credit', latestPeriod, -12)],
		[posted('latest', latestPeriod, 0)],
	);
	jest.mocked(getLatestInvoicePayment).mockResolvedValue(undefined);
	await expect(planObservedRefund()).resolves.toMatchObject({
		status: 'Settled',
		reconciliationPlan: { invoiceIds: [], refunds: [] },
	});
});

it('checks for a pending earlier debit on a zero-value refund and stops if it fails', async () => {
	invoices(
		[item('older', olderPeriod, 12), item('credit', latestPeriod, 0)],
		[posted('older', olderPeriod, 0)],
	);
	jest
		.mocked(getLatestInvoicePayment)
		.mockResolvedValueOnce(
			payment('dd', {
				paymentMethodType: 'BankTransfer',
				gatewayState: 'Submitted',
			}),
		)
		.mockResolvedValueOnce(
			payment('dd', {
				paymentMethodType: 'BankTransfer',
				gatewayState: 'FailedToSettle',
			}),
		);
	const event = refundInput;
	await expect(checkPaymentSettlement(client, event)).resolves.toMatchObject({
		status: 'Pending',
	});
	const result = await checkPaymentSettlement(client, event);
	expect(result).toMatchObject({ status: 'Failed', refundInvoiceIds: [] });
	expect(() =>
		planSettledRefund(
			input.cancellationEffectiveDate,
			result.refundInvoiceIds ?? [],
			result.settlement ?? [],
		),
	).toThrow('would require reopening the cooling-off cancellation');
});
