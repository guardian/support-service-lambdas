/**
 * One-off migration: convert invitation `expiryDate` values stored in epoch
 * milliseconds to epoch seconds (the unit DynamoDB TTL requires).
 *
 * Dry run (default):
 *   STAGE=CODE npx tsx scripts/migrateInvitationExpiryToSeconds.ts
 * Apply:
 *   STAGE=CODE npx tsx scripts/migrateInvitationExpiryToSeconds.ts --apply
 */
import type { AttributeValue } from '@aws-sdk/client-dynamodb';
import {
	DynamoDBClient,
	ScanCommand,
	UpdateItemCommand,
} from '@aws-sdk/client-dynamodb';

// Seconds values stay below 1e11 until the year 5138; ms values are above it for any date after 1973.
const MILLISECOND_THRESHOLD = 1e11;

// Must be set before the client is created
process.env.AWS_PROFILE = 'membership';

const stage = process.env.STAGE;
if (stage !== 'CODE' && stage !== 'PROD') {
	throw new Error('STAGE must be CODE or PROD');
}
const apply = process.argv.includes('--apply');
const tableName = `multiple-account-invitation-${stage}`;
const client = new DynamoDBClient({ region: 'eu-west-1' });

async function main() {
	let startKey: Record<string, AttributeValue> | undefined;
	let scanned = 0;
	let migrated = 0;

	do {
		const page = await client.send(
			new ScanCommand({
				TableName: tableName,
				ProjectionExpression: 'subscriptionName, invitationCode, expiryDate',
				ExclusiveStartKey: startKey,
			}),
		);
		startKey = page.LastEvaluatedKey;

		for (const item of page.Items ?? []) {
			scanned++;
			const { subscriptionName, invitationCode } = item;
			const expiryDate = Number(item.expiryDate?.N);
			if (
				!subscriptionName ||
				!invitationCode ||
				!Number.isFinite(expiryDate) ||
				expiryDate < MILLISECOND_THRESHOLD
			) {
				continue;
			}
			const seconds = Math.floor(expiryDate / 1000);
			console.log(
				`${apply ? 'Updating' : 'Would update'} ${invitationCode.S}: ${expiryDate} -> ${seconds}`,
			);
			if (apply) {
				await client.send(
					new UpdateItemCommand({
						TableName: tableName,
						Key: { subscriptionName, invitationCode },
						// Guards against racing with a concurrent update
						ConditionExpression: 'expiryDate = :old',
						UpdateExpression: 'SET expiryDate = :new',
						ExpressionAttributeValues: {
							':old': { N: expiryDate.toString() },
							':new': { N: seconds.toString() },
						},
					}),
				);
			}
			migrated++;
		}
	} while (startKey);

	console.log(
		`${tableName}: scanned ${scanned}, ${apply ? 'updated' : 'would update'} ${migrated}`,
	);
}

main().catch((error: unknown) => {
	console.error(error);
	process.exit(1);
});
