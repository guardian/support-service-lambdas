import { previousBillingDate } from '../src/processor/emailData';

const ratePlan = (productName: string, processedThroughDates: string[]) => ({
	productName,
	ratePlanCharges: processedThroughDates.map((date) => ({
		processedThroughDate: new Date(date),
	})),
});

describe('previousBillingDate', () => {
	it('is the latest product processed-through date before the billing date, ignoring discounts', () => {
		expect(
			previousBillingDate(
				[
					ratePlan('Supporter Plus', ['2026-10-09']),
					// replaced by a price rise, so it holds the current period
					ratePlan('Supporter Plus', ['2026-11-09']),
					ratePlan('Discounts', ['2026-11-20']),
				],
				'2026-12-09',
			),
		).toBe('2026-11-09');
	});

	it('is undefined when nothing has been billed before the billing date', () => {
		expect(
			previousBillingDate(
				[ratePlan('Supporter Plus', ['2026-12-09'])],
				'2026-12-09',
			),
		).toBeUndefined();
	});
});
