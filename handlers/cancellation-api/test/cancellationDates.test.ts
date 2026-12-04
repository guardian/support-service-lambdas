import dayjs from 'dayjs';
import { zuoraSubscriptionSchema } from '@modules/zuora/types';
import supporterPlusJson from '../../product-switch-api/test/fixtures/already-switched-subscription.json';
import subscriptionJson from '../../product-switch-api/test/fixtures/subscription.json';
import { getPaidPeriodEnd } from '../src/cancel/cancellationDates';

const now = dayjs('2026-12-02T14:00:00');
const today = now.startOf('day');

function contributionCharges() {
	return zuoraSubscriptionSchema
		.parse(subscriptionJson)
		.ratePlans.flatMap(({ ratePlanCharges }) => ratePlanCharges);
}

it('rejects a missing charged-through date rather than assuming a trial', () => {
	const charges = contributionCharges().map((charge) => ({
		...charge,
		chargedThroughDate: null,
	}));
	expect(() => getPaidPeriodEnd(charges, now)).toThrow(
		'Missing chargedThroughDate',
	);
});

it.each(['2027-01-01', '2026-12-15'])(
	'accepts only one unique charged-through date across charges (second date %s)',
	(secondDate) => {
		const charges = zuoraSubscriptionSchema
			.parse(supporterPlusJson)
			.ratePlans.filter(({ productName }) => productName === 'Supporter Plus')
			.flatMap(({ ratePlanCharges }) => ratePlanCharges)
			.map((charge, index) => ({
				...charge,
				chargedThroughDate: new Date(index === 0 ? '2027-01-01' : secondDate),
			}));
		if (secondDate === '2027-01-01') {
			expect(getPaidPeriodEnd(charges, now)).toEqual(dayjs('2027-01-01'));
		} else {
			expect(() => getPaidPeriodEnd(charges, now)).toThrow(
				'single chargedThroughDate',
			);
		}
	},
);

it('preserves MDAPI bill-run handling of stale charged-through dates', () => {
	const charges = contributionCharges().map((charge) => ({
		...charge,
		chargedThroughDate: today.toDate(),
	}));
	expect(getPaidPeriodEnd(charges, today.add(9, 'hour'))).toEqual(today);
	expect(() => getPaidPeriodEnd(charges, now)).toThrow('bill-run deadline');
});
