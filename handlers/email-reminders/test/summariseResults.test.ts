import type { SummariseServices } from '../src/summariseResults';
import { summariseResults } from '../src/summariseResults';

const succeeded = (...outputs: object[]) =>
	JSON.stringify(
		outputs.map((output) => ({
			Status: 'SUCCEEDED',
			Output: JSON.stringify(output),
		})),
	);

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
			{ outcome: 'renewalReminder' },
			{ outcome: 'renewalReminder' },
			{ outcome: 'notDue' },
			{ outcome: 'unsupported', reason: 'two rate plans' },
		),
		succeeded1: succeeded(
			{ outcome: 'endOfOffer' },
			{ outcome: 'ineligible' },
			{ outcome: 'chargeNotBilling' },
			{ outcome: 'unsupported', reason: 'two rate plans' },
		),
		failed0: JSON.stringify([{ Status: 'FAILED', Error: 'Error' }]),
	};

	it('counts the outcomes across the result files and writes the summary', async () => {
		const services: SummariseServices = {
			getFile: (key) => Promise.resolve(files[key] ?? ''),
			putFile: jest.fn(() => Promise.resolve()),
		};

		const summary = await summariseResults(
			{
				billingDate: '2026-12-11',
				folder: '2026-12-11/exec1',
				manifestKey: '2026-12-11/exec1/results/run1/manifest.json',
			},
			services,
		);

		expect(summary).toEqual({
			billingDate: '2026-12-11',
			subscriptions: 9,
			emails: { renewalReminder: 2, endOfOffer: 1 },
			notDue: 1,
			ineligible: 1,
			unsupported: { 'two rate plans': 2 },
			chargeNotBilling: 1,
			failed: 1,
		});
		expect(services.putFile).toHaveBeenCalledWith(
			'2026-12-11/exec1/summary.json',
			JSON.stringify(summary, null, 2),
		);
	});
});
