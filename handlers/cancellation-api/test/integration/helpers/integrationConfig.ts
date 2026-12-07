import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { subscriptionNumberSchema } from '@modules/zuora/identifiers';

const integrationConfigSchema = z.strictObject({
	referenceSubscriptionNumber: subscriptionNumberSchema,
	target: z.enum(['local', 'deployed-code']),
});

export type IntegrationConfig = z.input<typeof integrationConfigSchema>;

export async function loadIntegrationConfig() {
	const configPath = join(__dirname, '..', 'integration.local.ts');
	if (!existsSync(configPath)) {
		throw new Error(
			'Missing integration.local.ts. From the handler root, copy test/integration/integration.example.ts to test/integration/integration.local.ts, then choose your CODE reference subscription and target. See test/integration/README.md.',
		);
	}
	const loaded: unknown = await import(configPath);
	const result = z
		.object({ default: integrationConfigSchema })
		.safeParse(loaded);
	if (!result.success) {
		throw new Error(
			'Invalid integration.local.ts. Set referenceSubscriptionNumber to your CODE subscription number and target to "local" or "deployed-code". See test/integration/README.md.',
			{ cause: result.error },
		);
	}
	return result.data.default;
}
