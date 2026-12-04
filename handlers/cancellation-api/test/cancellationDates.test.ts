import dayjs from 'dayjs';
import { GuardianSubscriptionParser } from '@modules/guardian-subscription/guardianSubscriptionParser';
import { generateProductCatalog } from '@modules/product-catalog/generateProductCatalog';
import { zuoraSubscriptionSchema } from '@modules/zuora/types';
import { zuoraCatalogSchema } from '@modules/zuora-catalog/zuoraCatalogSchema';
import catalogJson from '../../../modules/zuora-catalog/test/fixtures/catalog-prod.json';
import supporterPlusJson from '../../product-switch-api/test/fixtures/already-switched-subscription.json';
import subscriptionJson from '../../product-switch-api/test/fixtures/subscription.json';
import { getCurrentSegmentPaidThroughDate } from '../src/cancel/cancellationDates';

const catalog = zuoraCatalogSchema.parse(catalogJson);
const parser = new GuardianSubscriptionParser(
	catalog,
	generateProductCatalog(catalog),
);
const now = dayjs('2026-12-02T14:00:00');
const today = now.startOf('day');

function subscription() {
	const raw = zuoraSubscriptionSchema.parse(subscriptionJson);
	for (const plan of raw.ratePlans) {
		for (const charge of plan.ratePlanCharges) {
			charge.effectiveStartDate = today.subtract(1, 'day').toDate();
			charge.effectiveEndDate = new Date('2027-01-01');
			charge.chargedThroughDate = new Date('2027-01-01');
		}
	}
	return parser.toGuardianSubscription(raw);
}

it('uses the main Guardian plan charged-through date without invoice service-end conversion', () => {
	expect(
		getCurrentSegmentPaidThroughDate(subscription(), now)?.format('YYYY-MM-DD'),
	).toBe('2027-01-01');
});

it('returns no paid period for charges ending at midnight or no plans', () => {
	const sub = subscription();
	for (const plan of sub.ratePlans) {
		for (const charge of plan.ratePlanCharges.values()) {
			charge.effectiveEndDate = today.toDate();
		}
	}
	expect(getCurrentSegmentPaidThroughDate(sub, now)).toBeUndefined();
	expect(
		getCurrentSegmentPaidThroughDate({ ...sub, ratePlans: [] }, now),
	).toBeUndefined();
});

it('returns no current paid period for a plan awaiting activation', () => {
	const sub = subscription();
	for (const plan of sub.ratePlans) {
		for (const charge of plan.ratePlanCharges.values()) {
			charge.effectiveStartDate = today.add(1, 'day').toDate();
		}
	}
	expect(getCurrentSegmentPaidThroughDate(sub, now)).toBeUndefined();
});

it('rejects a missing charged-through date rather than assuming a trial', () => {
	const sub = subscription();
	for (const plan of sub.ratePlans) {
		for (const charge of plan.ratePlanCharges.values()) {
			charge.chargedThroughDate = null;
		}
	}
	expect(() => getCurrentSegmentPaidThroughDate(sub, now)).toThrow(
		'Missing chargedThroughDate',
	);
});

it('rejects multiple current main product plans', () => {
	const sub = subscription();
	sub.ratePlans.push(...sub.ratePlans);
	expect(() => getCurrentSegmentPaidThroughDate(sub, now)).toThrow(
		'single current paid rate plan',
	);
});

it.each(['2027-01-01', '2026-12-15'])(
	'accepts only one unique charged-through date across charges (second date %s)',
	(secondDate) => {
		const raw = zuoraSubscriptionSchema.parse(supporterPlusJson);
		raw.ratePlans = raw.ratePlans.filter(
			({ productName }) => productName === 'Supporter Plus',
		);
		for (const plan of raw.ratePlans) {
			for (const [index, charge] of plan.ratePlanCharges.entries()) {
				charge.effectiveStartDate = today.subtract(1, 'day').toDate();
				charge.effectiveEndDate = new Date('2027-01-01');
				charge.chargedThroughDate = new Date(
					index === 0 ? '2027-01-01' : secondDate,
				);
			}
		}
		const sub = parser.toGuardianSubscription(raw);
		if (secondDate === '2027-01-01') {
			expect(getCurrentSegmentPaidThroughDate(sub, now)).toEqual(
				dayjs('2027-01-01'),
			);
		} else {
			expect(() => getCurrentSegmentPaidThroughDate(sub, now)).toThrow(
				'single chargedThroughDate',
			);
		}
	},
);

it('preserves MDAPI bill-run handling of stale charged-through dates', () => {
	const sub = subscription();
	for (const plan of sub.ratePlans) {
		for (const charge of plan.ratePlanCharges.values()) {
			charge.chargedThroughDate = today.toDate();
		}
	}
	expect(getCurrentSegmentPaidThroughDate(sub, today.add(9, 'hour'))).toEqual(
		today,
	);
	expect(() => getCurrentSegmentPaidThroughDate(sub, now)).toThrow(
		'bill-run deadline',
	);
});
