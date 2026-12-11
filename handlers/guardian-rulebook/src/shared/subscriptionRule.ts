type RuleDefinition = {
	id: string;
	expectation: string;
	policy: 'expected' | 'supportedException' | 'proposed';
};

export type EnabledSubscriptionRule = RuleDefinition & {
	check: 'enabled';
	coverage: string;
	violations: string;
	knownGap?: { predicate: string; description: string };
};

export type SubscriptionRule =
	| EnabledSubscriptionRule
	| (RuleDefinition & {
			check: 'notImplemented';
			violations?: string;
			knownGap?: { description: string };
	  });
