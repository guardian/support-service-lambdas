import { z } from 'zod';
import { exactVersion, readCatalog } from './catalog';

export const metadataSchema = z.object({
	versions: z
		.union([z.array(z.string()).nonempty(), z.string()])
		.transform((versions) => [versions].flat()),
	time: z.record(z.string(), z.string()),
});

export type Metadata = z.output<typeof metadataSchema>;
const cooldownMs = 7 * 24 * 60 * 60 * 1000;

function compareVersions(a: string, b: string) {
	const bParts = b.split('.').map(BigInt);
	for (const [index, part] of a.split('.').map(BigInt).entries()) {
		const other = bParts[index];
		if (part !== other) {
			return part > other ? 1 : -1;
		}
	}
	return 0;
}

function compatible(current: string, candidate: string) {
	const [major, minor] = current.split('.');
	const [nextMajor, nextMinor] = candidate.split('.');
	return major === nextMajor && (major !== '0' || minor === nextMinor);
}

export interface Change {
	name: string;
	from: string;
	to: string;
}

export function selectUpdates(
	text: string,
	metadata: ReadonlyMap<string, Metadata>,
	now: number,
) {
	const { direct, aws, shared, baseline } = readCatalog(text);
	const edits: Array<{ start: number; end: number; value: string }> = [];
	const changes: Change[] = [];
	const unchanged: string[] = [];

	function lookup(name: string, current: string) {
		const releases = metadata.get(name);
		if (!releases) {
			throw new Error(`No npm metadata for ${name}`);
		}
		const versions = new Set(releases.versions);
		const eligible = new Set(
			releases.versions.filter((version) => {
				if (
					!exactVersion.test(version) ||
					!compatible(current, version) ||
					compareVersions(version, current) < 0
				) {
					return false;
				}
				const timestamp = Date.parse(releases.time[version] ?? '');
				if (!Number.isFinite(timestamp)) {
					throw new Error(
						`Missing or invalid publication date for ${name}@${version}`,
					);
				}
				return timestamp <= now - cooldownMs;
			}),
		);
		return { versions, eligible };
	}

	for (const [name, pin] of direct) {
		const { eligible } = lookup(name, pin.version);
		const [next] = [...eligible].sort((a, b) => compareVersions(b, a));
		if (next && next !== pin.version) {
			edits.push({ ...pin, value: next });
			changes.push({ name, from: pin.version, to: next });
		} else {
			unchanged.push(name);
		}
	}

	const releases = [...aws].map(([name, pin]) => ({
		name,
		pin,
		...lookup(name, pin.version),
	}));
	const candidates = [
		...new Set(releases.flatMap(({ eligible }) => [...eligible])),
	].sort((a, b) => compareVersions(b, a));
	const common = candidates.find((version) =>
		releases.every(({ eligible }) => eligible.has(version)),
	);
	if (common) {
		if (common !== shared.version) {
			edits.push({ ...shared, value: common });
		}
		if (baseline && releases.some(({ pin }) => pin !== shared)) {
			edits.push({ ...baseline, value: '{}' });
		}
	}
	for (const { name, pin } of releases) {
		if (common && pin.version !== common) {
			changes.push({ name, from: pin.version, to: common });
		} else {
			unchanged.push(name);
		}
	}

	const higher = candidates.find(
		(version) =>
			(!common || compareVersions(version, common) > 0) &&
			releases.some(
				({ eligible, pin }) =>
					eligible.has(version) && compareVersions(version, pin.version) > 0,
			),
	);
	const warning = higher
		? {
				version: higher,
				selected: common,
				available: releases
					.filter(({ eligible }) => eligible.has(higher))
					.map(({ name }) => name),
				blocked: releases.flatMap(({ name, pin, versions, eligible }) => {
					if (eligible.has(higher)) {
						return [];
					}
					const reason =
						compareVersions(higher, pin.version) < 0
							? `would downgrade from ${pin.version}`
							: !compatible(pin.version, higher)
								? `incompatible with ${pin.version}`
								: versions.has(higher)
									? 'still in cooldown'
									: 'not published';
					return [{ name, reason }];
				}),
			}
		: undefined;
	const updatedText = edits
		.sort((a, b) => b.start - a.start)
		.reduce(
			(output, { start, end, value }) =>
				output.slice(0, start) + value + output.slice(end),
			text,
		);
	return { changes, unchanged, warning, updatedText };
}
