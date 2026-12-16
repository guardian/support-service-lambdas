import type { DataExtensionName } from '@modules/email/email';
import type { GuardianRatePlan } from '@modules/guardian-subscription/reprocessRatePlans/guardianRatePlanBuilder';
import { type CurrencyCode } from '@modules/internationalisation/currency';
import type {
	ProductAndRatePlanKey,
	ProductCatalogHelper,
	ProductKey,
	TaxMode,
} from '@modules/product-catalog/productCatalog';
import type { ProductSwitchTargetBody, SwitchMode } from '../schemas';
import type { Discount } from '../switchDefinition/discounts';
import type {
	AvailableTargetProducts,
	ValidTargetProduct,
} from './switchCatalogHelper';
import {
	getAvailableTargetProducts,
	getSwitchTargetInformation,
} from './switchCatalogHelper';

export type TargetInformation = {
	startsNewContract: boolean;
	ongoingPrice: number; // sf tracking
	productRatePlanId: string; // order, supporter product data
	ratePlanName: string; // supporter product data
	dataExtensionName: DataExtensionName; // email
	subscriptionChargeId: string; // adjust invoice, build response // used to find the price and service end date (next payment date) from the preview invoice, also to find and adjust out any charge less than 0.50
	contributionCharge?: TargetContribution; // order // used to find the price from the preview invoice as above, also to do the chargeOverrides in the order to set the additional amount to take
	discount?: Discount; // order (product rate plan id), return to client
	taxMode: TaxMode;
};

export type TargetContribution = {
	id: string;
	contributionAmount: number;
};

/**
 * this holds input or existing subscription information needed in order to add the new product
 */
export type SwitchActionData = {
	mode: SwitchMode;
	currency: CurrencyCode;
	discountEnabled?: boolean; // switch
} & (
	| {
			mode: 'switchToBasePrice' | 'save';
			previousAmount: number;
			includesContribution: boolean;
	  }
	| {
			mode: 'switchWithPriceOverride';
			userRequestedAmount: number;
	  }
);

/**
 * validate that the requested switch is possible and allowed for the situation, returning any information needed to
 * add the new subscription correctly (or report the preview as appropriate)
 */
export const getTargetInformation = (
	input: ProductSwitchTargetBody,
	productCatalogKeys: GuardianRatePlan,
	currency: CurrencyCode,
	previousAmount: number,
	includesContribution: boolean,
	productCatalogHelper: ProductCatalogHelper,
	discountEnabled?: boolean,
): TargetInformation => {
	const targetProductKeys: ProductAndRatePlanKey<typeof input.targetProduct> =
		productCatalogHelper.validateOrThrow(
			input.targetProduct,
			productCatalogKeys.productRatePlanKey, // keep the rate plan name (frequency) as the existing sub
		);

	let switchActionData: SwitchActionData;
	switch (input.mode) {
		case 'switchToBasePrice':
		case 'save':
			switchActionData = {
				mode: input.mode,
				currency,
				discountEnabled,
				previousAmount,
				includesContribution,
			};
			break;
		case 'switchWithPriceOverride':
			switchActionData = {
				mode: input.mode,
				currency,
				discountEnabled,
				userRequestedAmount: input.newAmount,
			};
			break;
	}

	return getSwitchSpecificTargetInformationOrThrow(
		productCatalogHelper,
		productCatalogKeys,
		targetProductKeys,
		switchActionData,
	);
};

function getSwitchSpecificTargetInformationOrThrow<
	SP extends ProductKey,
	TP extends ValidTargetProduct,
>(
	productCatalogHelper: ProductCatalogHelper,
	sourceProductKeys: ProductAndRatePlanKey<SP>,
	targetProductKeys: ProductAndRatePlanKey<TP>,
	switchActionData: SwitchActionData,
): TargetInformation {
	const validSwitches: AvailableTargetProducts = getAvailableTargetProducts(
		sourceProductKeys.productKey,
		sourceProductKeys.productRatePlanKey,
	);

	const targetInformation = getSwitchTargetInformation(
		validSwitches,
		targetProductKeys.productKey,
		targetProductKeys.productRatePlanKey,
		`${sourceProductKeys.productKey} ${sourceProductKeys.productRatePlanKey}`,
	);

	const targetProductRatePlan = productCatalogHelper.getProductRatePlan(
		targetProductKeys.productKey,
		targetProductKeys.productRatePlanKey,
	);

	return targetInformation.fromUserInformation(
		targetProductRatePlan,
		switchActionData,
	);
}
