/* Checks generated manifest and lockfile changes before publication. */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { load } from 'js-yaml';
import { z } from 'zod';
import { readCatalog } from './catalog';

const source = 'buildcheck/data/dependencies.ts';
const lockfile = 'pnpm-lock.yaml';
const fields = ['dependencies', 'devDependencies'] as const;
const deps = z.record(z.string(), z.string());
const manifest = z.looseObject({
	NOTICE1: z.string().startsWith('MANAGED FILE:'),
	dependencies: deps.optional(),
	devDependencies: deps.optional(),
});
const locked = z.record(
	z.string(),
	z.object({ specifier: z.string(), version: z.string() }),
);
const lock = z.object({
	overrides: deps.optional().default({}),
	importers: z.record(
		z.string(),
		z.object({
			dependencies: locked.optional(),
			devDependencies: locked.optional(),
		}),
	),
	snapshots: z.record(z.string(), z.unknown()),
});

function git(root: string, ...args: string[]) {
	return execFileSync('git', args, {
		cwd: root,
		encoding: 'utf8',
		maxBuffer: 32 * 1024 * 1024,
	});
}

export function checkChanges(root: string) {
	const before = readCatalog(git(root, 'show', `HEAD:${source}`));
	const after = readCatalog(readFileSync(`${root}/${source}`, 'utf8'));
	const previous = new Map([...before.direct, ...before.aws]);
	const next = new Map([...after.direct, ...after.aws]);
	const oldLock = lock.parse(load(git(root, 'show', `HEAD:${lockfile}`)));
	const newLock = lock.parse(load(readFileSync(`${root}/${lockfile}`, 'utf8')));
	const importers = new Map(Object.entries(newLock.importers));
	if (!isDeepStrictEqual(oldLock.overrides, newLock.overrides)) {
		throw new Error('Unexpected pnpm override change');
	}
	const files = [
		git(root, 'diff', '--name-only', '-z', 'HEAD'),
		git(root, 'ls-files', '-z', '--others', '--exclude-standard'),
	].flatMap((value) => value.split('\0').filter(Boolean));
	const warnings = new Set<string>();

	for (const file of files) {
		if (file === source || file === lockfile) {
			continue;
		}
		if (!/^(handlers|modules)\/[^/]+\/package\.json$/.test(file)) {
			throw new Error(`Unexpected changed file: ${file}`);
		}
		const oldManifest = manifest.parse(
			JSON.parse(git(root, 'show', `HEAD:${file}`)),
		);
		const newManifest = manifest.parse(
			JSON.parse(readFileSync(`${root}/${file}`, 'utf8')),
		);
		const workspace = file.slice(0, -'/package.json'.length);
		for (const field of fields) {
			const oldDeps = oldManifest[field] ?? {};
			const newDeps = newManifest[field] ?? {};
			for (const name of new Set([
				...Object.keys(oldDeps),
				...Object.keys(newDeps),
			])) {
				if (oldDeps[name] === newDeps[name]) {
					continue;
				}
				const pin = next.get(name)?.version;
				if (
					!pin ||
					previous.get(name)?.version !== oldDeps[name] ||
					pin !== newDeps[name]
				) {
					throw new Error(`Unexpected specifier change for ${name} in ${file}`);
				}
				const entry = importers.get(workspace)?.[field]?.[name];
				if (!entry) {
					throw new Error(`Missing lockfile entry for ${name} in ${file}`);
				}
				const expected = newLock.overrides[name] ?? pin;
				if (entry.specifier !== expected) {
					throw new Error(
						`Unexpected lockfile specifier for ${name} in ${file}`,
					);
				}
				const [resolved] = entry.version.split('(');
				if (resolved !== pin) {
					if (!newLock.overrides[name]) {
						throw new Error(`Pin did not resolve for ${name} in ${file}`);
					}
					warnings.add(
						`- \`${name}\`: declared \`${pin}\`, resolved \`${resolved}\` due to pnpm override \`${expected}\`.`,
					);
				}
			}
			delete oldManifest[field];
			delete newManifest[field];
		}
		if (!isDeepStrictEqual(oldManifest, newManifest)) {
			throw new Error(`Unexpected non-dependency changes in ${file}`);
		}
	}
	const added = Object.keys(newLock.snapshots).filter(
		(key) => !(key in oldLock.snapshots),
	);
	const removed = Object.keys(oldLock.snapshots).filter(
		(key) => !(key in newLock.snapshots),
	);
	return [
		`Lockfile: ${added.length} snapshot entries added, ${removed.length} removed (including transitive or peer variants).`,
		...warnings,
	].join('\n');
}
