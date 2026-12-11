export type SubscriptionRule = {
	id: string;
	expectation: string;
	coverage: string;
	violations: string;
	knownGap?: { predicate: string; description: string };
};
