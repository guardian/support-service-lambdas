import { DataExtensionNames } from '@modules/email/email';
import type { SubscriptionInformation } from '../src/changePlan/prepare/subscriptionInformation';
import type { TargetInformation } from '../src/changePlan/prepare/targetInformation';
import { createSQSMessageBody } from '../src/salesforceTracking';

test('salesforce tracking data is serialised to the queue correctly', () => {
	const targetInformation: TargetInformation = {
		startsNewContract: true,
		dataExtensionName:
			DataExtensionNames.recurringContributionToSupporterPlusSwitch,
		ongoingPrice: 45.5,
		contributionCharge: {
			id: '',
			contributionAmount: 10.5,
		},
		productRatePlanId: '',
		ratePlanName: 'Supporter Plus V2 - Monthly',
		subscriptionChargeId: '',
		taxMode: 'TaxInclusive',
	};
	const subscriptionInformation: SubscriptionInformation = {
		accountNumber: '',
		chargeIds: [''],
		chargedThroughDate: undefined,
		previousAmount: 20,
		includesContribution: true,
		previousProductName: 'Contributor',
		previousRatePlanName: 'Monthly Contribution',
		ratePlanId: '',
		productRatePlanKey: 'Monthly',
		subscriptionNumber: 'A-S0123',
	};
	const expected = {
		subscriptionName: 'A-S0123',
		previousAmount: 20,
		newAmount: 45.5,
		previousProductName: 'Contributor',
		previousRatePlanName: 'Monthly Contribution',
		newRatePlanName: 'Supporter Plus',
		requestedDate: '2025-05-12',
		effectiveDate: '2025-05-12',
		paidAmount: 15.81,
		caseId: 'caseid1234',
		csrUserId: 'csruser1234',
	};
	const MAY = 4;
	const actual = createSQSMessageBody(
		targetInformation,
		subscriptionInformation,
		{ caseId: 'caseid1234', csrUserId: 'csruser1234' },
		15.81,
		new Date(2025, MAY, 12, 2, 2, 2, 2),
	);
	expect(JSON.parse(actual)).toEqual(expected);
});
