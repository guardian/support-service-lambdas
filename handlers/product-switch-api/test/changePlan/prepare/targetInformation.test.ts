import dayjs from 'dayjs';
import { DataExtensionNames } from '@modules/email/email';
import { ValidationError } from '@modules/errors';
import type { GuardianSubscription } from '@modules/guardian-subscription/getSinglePlanFlattenedSubscriptionOrThrow';
import { getSinglePlanFlattenedSubscriptionOrThrow } from '@modules/guardian-subscription/getSinglePlanFlattenedSubscriptionOrThrow';
import { GuardianSubscriptionParser } from '@modules/guardian-subscription/guardianSubscriptionParser';
import { SubscriptionFilter } from '@modules/guardian-subscription/subscriptionFilter';
import { generateProductCatalog } from '@modules/product-catalog/generateProductCatalog';
import { ProductCatalogHelper } from '@modules/product-catalog/productCatalog';
import {
	type ZuoraSubscription,
	zuoraSubscriptionSchema,
} from '@modules/zuora/types';
import { zuoraCatalogSchema } from '@modules/zuora-catalog/zuoraCatalogSchema';
import zuoraCatalogFixture from '../../../../../modules/zuora-catalog/test/fixtures/catalog-prod.json';
import type { TargetInformation } from '../../../src/changePlan/prepare/targetInformation';
import { getTargetInformation } from '../../../src/changePlan/prepare/targetInformation';
import { annualContribHalfPriceSupporterPlusForOneYear } from '../../../src/changePlan/switchDefinition/discounts';
import subscriptionJson from '../../fixtures/subscription.json';

const referenceDate = dayjs('2024-05-10');
const subscriptionFixture: ZuoraSubscription =
	zuoraSubscriptionSchema.parse(subscriptionJson);
const productCatalog = generateProductCatalog(
	zuoraCatalogSchema.parse(zuoraCatalogFixture),
);
const guardianSubscriptionParser = new GuardianSubscriptionParser(
	zuoraCatalogSchema.parse(zuoraCatalogFixture),
	productCatalog,
);
const productCatalogHelper = new ProductCatalogHelper(productCatalog);

const buildGuardianSubscriptionWithKeys = (): GuardianSubscription => {
	const guardianSubscription =
		guardianSubscriptionParser.toGuardianSubscription(subscriptionFixture);
	const filter =
		SubscriptionFilter.activeNonEndedSubscriptionFilter(referenceDate);
	return getSinglePlanFlattenedSubscriptionOrThrow(
		filter.filterSubscription(guardianSubscription),
	);
};

describe('getTargetInformation', () => {
	test('returns supporter plus target info for a valid contribution switch', () => {
		const subscription = buildGuardianSubscriptionWithKeys();
		const previousAmount = 50;

		const targetInfo = getTargetInformation(
			{
				mode: 'switchToBasePrice',
				targetProduct: 'SupporterPlus',
			},
			subscription.ratePlan,
			'EUR',
			previousAmount,
			false,
			productCatalogHelper,
		);

		const targetRatePlan = productCatalog.SupporterPlus.ratePlans.Annual;
		const expectedBasePrice = targetRatePlan.pricing.EUR;
		const expectedActualTotalPrice = Math.max(
			previousAmount,
			expectedBasePrice,
		);

		expect(targetInfo).toStrictEqual({
			startsNewContract: true,
			ongoingPrice: expectedActualTotalPrice,
			productRatePlanId: targetRatePlan.id,
			ratePlanName: 'Supporter Plus V2 - Annual',
			subscriptionChargeId: targetRatePlan.charges.Subscription.id,
			contributionCharge: {
				id: targetRatePlan.charges.Contribution.id,
				contributionAmount: expectedActualTotalPrice - expectedBasePrice,
			},
			discount: undefined,
			dataExtensionName:
				DataExtensionNames.recurringContributionToSupporterPlusSwitch,
			taxMode: 'TaxInclusive',
		} satisfies TargetInformation);
	});

	test('applies the supporter plus annual discount during save flows when eligible', () => {
		const subscription = buildGuardianSubscriptionWithKeys();
		const targetRatePlan = productCatalog.SupporterPlus.ratePlans.Annual;
		const targetBasePrice = targetRatePlan.pricing.EUR;
		const discountedPrice = targetBasePrice / 2;
		const discountEligiblePreviousAmount = Math.min(50, discountedPrice);
		const targetInfo = getTargetInformation(
			{
				mode: 'save',
				targetProduct: 'SupporterPlus',
			},
			subscription.ratePlan,
			'EUR',
			discountEligiblePreviousAmount,
			false,
			productCatalogHelper,
		);

		const { ongoingPrice, discount, contributionCharge } = targetInfo;
		const expectedDiscount = {
			discountPercentage:
				annualContribHalfPriceSupporterPlusForOneYear.discountPercentage,
		};
		expect({
			ongoingPrice,
			discount,
			contributionAmount: contributionCharge?.contributionAmount,
		}).toMatchObject({
			ongoingPrice: targetBasePrice,
			discount: expectedDiscount,
			contributionAmount: 0,
		});
	});

	test('throws when requesting a target product that is not a valid switch', () => {
		const subscription = buildGuardianSubscriptionWithKeys();

		expect(() =>
			getTargetInformation(
				{
					mode: 'switchToBasePrice',
					targetProduct: 'DigitalSubscription',
				},
				subscription.ratePlan,
				'EUR',
				50,
				false,
				productCatalogHelper,
			),
		).toThrow(ValidationError);
	});
});
