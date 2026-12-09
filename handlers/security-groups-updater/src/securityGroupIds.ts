import type { Stage } from '@modules/stage';

/**
 * The security groups this lambda is allowed to manage, hardcoded here
 * so the CDK can scope the lambda's IAM permissions down to exactly
 * these security groups.
 */
type ManagedStack = {
	// A human-readable name for this entry
	name: string;
	stage: Stage;
	securityGroupId: string;
};

// Add stacks to manage here.
const managedStacks: ManagedStack[] = [
	{
		name: 'support-frontend',
		stage: 'CODE',
		securityGroupId: 'sg-00319d7c826a34db0',
	},
	{
		name: 'support-frontend',
		stage: 'PROD',
		securityGroupId: 'sg-089d1a001c21018c3',
	},
	{
		name: 'payment-api',
		stage: 'CODE',
		securityGroupId: 'sg-0de5bec7b4a59db59',
	},
	{
		name: 'payment-api',
		stage: 'PROD',
		securityGroupId: 'sg-0d505a895577bf73d',
	},
	{
		name: 'support-backend',
		stage: 'CODE',
		securityGroupId: 'sg-086c1ce6612bffb40',
	},
	{
		name: 'support-backend',
		stage: 'PROD',
		securityGroupId: 'sg-06a99bfa97f4da92e',
	},
];

export type ManagedSecurityGroup = { name: string; id: string };

export function securityGroupsForStage(stage: Stage): ManagedSecurityGroup[] {
	return managedStacks
		.filter((managedStack) => managedStack.stage === stage)
		.map((managedStack) => ({
			name: managedStack.name + ' ' + managedStack.stage,
			id: managedStack.securityGroupId,
		}));
}

export function securityGroupIdsForStage(stage: Stage): string[] {
	return securityGroupsForStage(stage).map((securityGroup) => securityGroup.id);
}
