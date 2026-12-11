import dayjs from 'dayjs';
import { generateProductCatalog } from '@modules/product-catalog/generateProductCatalog';
import { ProductCatalogHelper } from '@modules/product-catalog/productCatalog';
import {
	zuoraAccountSchema,
	zuoraSubscriptionSchema,
} from '@modules/zuora/types';
import { zuoraCatalogSchema } from '@modules/zuora-catalog/zuoraCatalogSchema';
import catalogJson from '../../../../../modules/zuora-catalog/test/fixtures/catalog-prod.json';
import { SwitchOrderRequestBuilder } from '../../../src/changePlan/prepare/buildSwitchOrderRequest';
import { getSwitchInformation } from '../../../src/changePlan/prepare/switchInformation';
import { ToSingleGuardianSubscription } from '../../../src/changePlan/toSingleGuardianSubscription';
import accountJson from '../../fixtures/account.json';
import supporterPlusJson from '../../fixtures/already-switched-subscription.json';
import contributionJson from '../../fixtures/subscription.json';

const zuoraCatalog = zuoraCatalogSchema.parse(catalogJson);
const productCatalog = generateProductCatalog(zuoraCatalog);
const parser = new ToSingleGuardianSubscription(zuoraCatalog, productCatalog);
const catalog = new ProductCatalogHelper(productCatalog);
const account = zuoraAccountSchema.parse(accountJson);

it.each([
	{
		name: 'RC to S+ starts a new contract',
		fixture: contributionJson,
		targetProduct: 'SupporterPlus',
		orderDate: '2024-05-10',
		existingDate: '2024-04-25',
		expectedDate: '2024-05-10',
	},
	{
		name: 'S+ to D+ preserves the existing date',
		fixture: supporterPlusJson,
		targetProduct: 'DigitalSubscription',
		orderDate: '2024-06-10',
		existingDate: '2024-05-25',
		expectedDate: undefined,
	},
	{
		name: 'S+ to D+ leaves an absent date unset',
		fixture: supporterPlusJson,
		targetProduct: 'DigitalSubscription',
		orderDate: '2024-06-10',
		existingDate: undefined,
		expectedDate: undefined,
	},
] as const)(
	'$name',
	({ fixture, targetProduct, orderDate, existingDate, expectedDate }) => {
		const date = dayjs(orderDate);
		const subscription = parser.getSubscription(
			date,
			zuoraSubscriptionSchema.parse({
				...fixture,
				LastPlanAddedDate__c: existingDate,
			}),
		);
		const information = getSwitchInformation(
			catalog,
			{ mode: 'switchToBasePrice', targetProduct },
			account,
			subscription,
		);
		const { target } = information;
		const [orderSubscription] = new SwitchOrderRequestBuilder(
			target.productRatePlanId,
			target.contributionCharge,
			target.discount?.productRatePlanId.PROD,
			information.subscription,
			target.startsNewContract,
		).build(date).subscriptions;

		expect(orderSubscription?.orderActions[0]?.type).toBe('ChangePlan');
		if (expectedDate === undefined) {
			expect(orderSubscription).not.toHaveProperty('customFields');
		} else {
			expect(orderSubscription?.customFields).toEqual({
				LastPlanAddedDate__c: expectedDate,
			});
		}
	},
);
