import type { SummariseServices } from '../src/summariseResults';
import { summariseResults } from '../src/summariseResults';

const input = (daysBefore: number) =>
	JSON.stringify({
		subscriptionNumber: 'A-S00000001',
		accountNumber: 'A00000001',
		billingDate: '2026-12-11',
		daysBefore,
	});

const succeeded = (...results: Array<[number, object]>) =>
	JSON.stringify(
		results.map(([daysBefore, output]) => ({
			Status: 'SUCCEEDED',
			Input: input(daysBefore),
			Output: JSON.stringify(output),
		})),
	);

const notice = (outcome: string, email: object) => ({
	outcome,
	productName: 'Supporter Plus',
	billingPeriod: 'Month',
	email,
});

describe('summariseResults', () => {
	const files: Record<string, string> = {
		'2026-12-11/exec1/results/run1/manifest.json': JSON.stringify({
			ResultFiles: {
				SUCCEEDED: [
					{ Key: 'succeeded0', Size: 1 },
					{ Key: 'succeeded1', Size: 1 },
				],
				FAILED: [{ Key: 'failed0', Size: 1 }],
				PENDING: [],
			},
		}),
		succeeded0: succeeded(
			[14, notice('renewalReminder', { status: 'built' })],
			[7, notice('renewalReminder', { status: 'failed', reason: '500' })],
			[7, { outcome: 'notDue' }],
			[7, { outcome: 'unsupported', reason: 'two rate plans' }],
		),
		succeeded1: succeeded(
			[
				7,
				notice('endOfOffer', {
					status: 'notBuilt',
					reason: 'no email address',
				}),
			],
			[7, { outcome: 'ineligible' }],
			[0, { outcome: 'chargeNotBilling' }],
			[7, { outcome: 'unsupported', reason: 'two rate plans' }],
		),
		failed0: JSON.stringify([
			{ Status: 'FAILED', Input: input(0), Error: 'Error' },
		]),
	};

	const empty = {
		subscriptions: 0,
		emails: { renewalReminder: 0, endOfOffer: 0, coolingOff: 0 },
		emailData: { built: 0, notBuilt: {}, failed: 0 },
		notDue: 0,
		ineligible: 0,
		unsupported: {},
		chargeNotBilling: 0,
		failed: 0,
	};

	it('counts the outcomes for each offset across the result files and writes the summary', async () => {
		const services: SummariseServices = {
			getFile: (key) => Promise.resolve(files[key] ?? ''),
			putFile: jest.fn(() => Promise.resolve()),
		};

		const summary = await summariseResults(
			{
				date: '2026-12-11',
				folder: '2026-12-11/exec1',
				manifestKey: '2026-12-11/exec1/results/run1/manifest.json',
			},
			services,
		);

		expect(summary).toEqual({
			date: '2026-12-11',
			subscriptions: 9,
			failed: 1,
			byDaysBefore: [
				{
					...empty,
					daysBefore: 14,
					billingDate: '2026-12-25',
					subscriptions: 1,
					emails: { renewalReminder: 1, endOfOffer: 0, coolingOff: 0 },
					emailData: { built: 1, notBuilt: {}, failed: 0 },
				},
				{
					...empty,
					daysBefore: 7,
					billingDate: '2026-12-18',
					subscriptions: 6,
					emails: { renewalReminder: 1, endOfOffer: 1, coolingOff: 0 },
					emailData: {
						built: 0,
						notBuilt: { 'no email address': 1 },
						failed: 1,
					},
					notDue: 1,
					ineligible: 1,
					unsupported: { 'two rate plans': 2 },
				},
				{
					...empty,
					daysBefore: 0,
					billingDate: '2026-12-11',
					subscriptions: 2,
					chargeNotBilling: 1,
					failed: 1,
				},
			],
		});
		expect(services.putFile).toHaveBeenCalledWith(
			'2026-12-11/exec1/summary.json',
			JSON.stringify(summary, null, 2),
		);
	});
});
