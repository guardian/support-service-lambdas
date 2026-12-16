// Copy this file to integration.local.ts and choose your CODE reference subscription.
// Its account email receives the test emails. Both targets use real CODE services.
// Set target to 'local' or 'deployed-code'; integration.local.ts is gitignored.
import type { IntegrationConfig } from './helpers/integrationConfig';

export default {
	referenceSubscriptionNumber: 'A-S...',
	target: 'local',
} satisfies IntegrationConfig;
