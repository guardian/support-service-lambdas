/* Runs npm discovery and exposes dry-run, apply, and validation modes. */
import { execFile } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { promisify } from 'node:util';
import { readCatalog } from './catalog';
import { checkChanges } from './check';
import { metadataSchema, millisecondsPerDay, selectUpdates } from './select';

const root = resolve(__dirname, '../../..');
const path = resolve(root, 'buildcheck/data/dependencies.ts');
const run = promisify(execFile);

async function main(mode: string | undefined) {
	const logger = console;
	if (mode === '--check') {
		logger.log(checkChanges(root));
		return;
	}
	if (mode !== '--apply' && mode !== '--dry-run') {
		throw new Error('Use --dry-run, --apply or --check');
	}
	const cooldown = process.env.COOLDOWN_DAYS ?? '7';
	const cooldownDays = Number(cooldown);
	if (
		!/^\d+$/.test(cooldown) ||
		!Number.isSafeInteger(cooldownDays * millisecondsPerDay)
	) {
		throw new Error(
			'COOLDOWN_DAYS must be a non-negative whole number of days',
		);
	}
	const now = Date.now();
	const text = readFileSync(path, 'utf8');
	const { direct, aws } = readCatalog(text);
	const names = [...direct.keys(), ...aws.keys()];
	const metadata = new Map<string, ReturnType<typeof metadataSchema.parse>>();
	for (let index = 0; index < names.length; index += 8) {
		await Promise.all(
			names.slice(index, index + 8).map(async (name) => {
				try {
					const { stdout } = await run(
						'npm',
						['view', name, 'versions', 'time', '--json', '--fetch-retries=1'],
						{ timeout: 45_000, maxBuffer: 4 * 1024 * 1024 },
					);
					metadata.set(name, metadataSchema.parse(JSON.parse(stdout)));
				} catch (error) {
					throw new Error(
						`Failed to get release history for ${name}: ${String(error)}`,
					);
				}
			}),
		);
	}
	const { changes, unchanged, warning, updatedText } = selectUpdates(
		text,
		metadata,
		now,
		cooldownDays,
	);
	if (mode === '--apply' && changes.length) {
		writeFileSync(path, updatedText);
	}
	if (warning) {
		const kept = warning.selected
			? `selected \`${warning.selected}\``
			: 'kept the current pins';
		logger.log(
			`> **Warning: uneven AWS SDK releases.** The AWS group ${kept} instead of \`${warning.version}\`.`,
		);
		logger.log(
			`> Available for: ${warning.available.map((name) => `\`${name}\``).join(', ')}.`,
		);
		logger.log(
			`> Blocked by: ${warning.blocked.map(({ name, reason }) => `\`${name}\` (${reason})`).join(', ')}.\n`,
		);
	}
	if (changes.length) {
		logger.log('| Package | Current pin | New pin |\n| --- | --- | --- |');
		for (const { name, from, to } of changes) {
			logger.log(`| \`${name}\` | \`${from}\` | \`${to}\` |`);
		}
	} else {
		logger.log('No eligible dependency updates.');
	}
	if (unchanged.length) {
		logger.log(
			`\nUnchanged: ${unchanged.map((name) => `\`${name}\``).join(', ')}.`,
		);
	}
}

void main(process.argv[2]).catch((error: unknown) => {
	console.error(error);
	process.exitCode = 1;
});
