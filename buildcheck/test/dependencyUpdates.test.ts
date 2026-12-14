/* Tests catalog parsing and release selection with offline npm fixtures. */
import { describe, expect, it } from '@jest/globals';
import { readCatalog } from '../src/dependencyUpdates/catalog';
import {
	type Metadata,
	metadataSchema,
	selectUpdates,
} from '../src/dependencyUpdates/select';

const catalog = `const awsClientVersion = '3.1.0';
export const dep = separateDepRecords({
	'@example/lib': '1.2.0', // keep this comment
	...awsClients(['one', 'two']),
});
export const devDeps = separateDepRecords({ tool: '0.2.3' });
export const deprecatedDeps = separateDepRecords({ legacy: '^1.2.3' });`;

const now = Date.parse('2026-12-11T00:00:00Z');
const cooldownDays = 7;
const mature = '2026-12-04T00:00:00Z';
const recent = '2026-12-04T00:00:01Z';
function registry(versions: Record<string, string>): Metadata {
	return metadataSchema.parse({
		versions: Object.keys(versions),
		time: versions,
	});
}

function fixture() {
	return new Map([
		[
			'@example/lib',
			registry({
				'1.2.0': mature,
				'1.1.9': mature,
				'1.2.9': mature,
				'1.2.10': mature,
				'1.2.11': recent,
				'1.3.0-rc.1': mature,
				'2.0.0': mature,
			}),
		],
		['tool', registry({ '0.2.3': mature, '0.2.4': mature, '0.3.0': mature })],
		[
			'@aws-sdk/one',
			registry({ '3.1.0': mature, '3.2.0': mature, '3.3.0': mature }),
		],
		[
			'@aws-sdk/two',
			registry({ '3.1.0': mature, '3.2.0': mature, '3.3.0': recent }),
		],
	]);
}

describe('Buildcheck dependency updates', () => {
	it('writes exact compatible pins and reports later AWS versions blocked by cooldown', () => {
		const result = selectUpdates(catalog, fixture(), now, cooldownDays);
		expect(result.updatedText).toBe(
			catalog
				.replace('1.2.0', '1.2.10')
				.replace('0.2.3', '0.2.4')
				.replace('3.1.0', '3.2.0'),
		);
		expect(result.warning).toEqual({
			version: '3.3.0',
			selected: '3.2.0',
			available: ['@aws-sdk/one'],
			blocked: [{ name: '@aws-sdk/two', reason: 'still in cooldown' }],
		});
		expect(
			selectUpdates(result.updatedText, fixture(), now, cooldownDays).changes,
		).toEqual([]);
	});

	it('allows a shorter configured cooldown for direct pins and the AWS group', () => {
		const { changes, warning } = selectUpdates(catalog, fixture(), now, 6);
		expect(changes).toContainEqual({
			name: '@example/lib',
			from: '1.2.0',
			to: '1.2.11',
		});
		expect(changes).toContainEqual({
			name: '@aws-sdk/two',
			from: '3.1.0',
			to: '3.3.0',
		});
		expect(warning).toBeUndefined();
	});

	it('updates AWS packages on independent release lines without holding back the shared pin', () => {
		const withUtility = catalog.replace(
			"...awsClients(['one', 'two'])",
			"...awsClients(['one', 'two']),\n\t'@aws-sdk/utility': '3.0.0'",
		);
		const metadata = fixture();
		metadata.set(
			'@aws-sdk/utility',
			registry({ '3.0.0': mature, '3.0.1': mature }),
		);
		const result = selectUpdates(withUtility, metadata, now, cooldownDays);
		const updated = readCatalog(result.updatedText);
		expect(updated.shared.version).toBe('3.2.0');
		expect(updated.direct.get('@aws-sdk/utility')?.version).toBe('3.0.1');
		expect(result.warning?.blocked).toEqual([
			{ name: '@aws-sdk/two', reason: 'still in cooldown' },
		]);
	});

	it('reports a client that has not published the later release even if the group stays put', () => {
		const metadata = fixture();
		metadata.set('@aws-sdk/two', registry({ '3.1.0': mature }));
		const result = selectUpdates(catalog, metadata, now, cooldownDays);
		expect(result.warning?.blocked).toEqual([
			{ name: '@aws-sdk/two', reason: 'not published' },
		]);
		expect(result.changes.map(({ name }) => name)).toEqual([
			'@example/lib',
			'tool',
		]);
	});

	it('rejects ranges, partial discovery and missing dates rather than publishing a partial update', () => {
		expect(() => readCatalog(catalog.replace('0.2.3', '^0.2.3'))).toThrow(
			'Expected an exact version',
		);
		const metadata = fixture();
		metadata.delete('@aws-sdk/two');
		expect(() => selectUpdates(catalog, metadata, now, cooldownDays)).toThrow(
			'No npm metadata for @aws-sdk/two',
		);
		metadata.set('@aws-sdk/two', { versions: ['3.2.0'], time: {} });
		expect(() => selectUpdates(catalog, metadata, now, cooldownDays)).toThrow(
			'Missing or invalid publication date',
		);
	});
});
