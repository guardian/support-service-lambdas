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
		const result = selectUpdates(catalog, fixture(), now);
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
		expect(selectUpdates(result.updatedText, fixture(), now).changes).toEqual(
			[],
		);
	});

	it('keeps mismatched AWS baselines until a common release can converge without downgrading', () => {
		const mixed = catalog.replace(
			"['one', 'two']",
			"['one', 'two'], { '@aws-sdk/two': '3.4.0' }",
		);
		const metadata = fixture();
		const blocked = selectUpdates(mixed, metadata, now);
		expect(blocked.changes.map(({ name }) => name)).toEqual([
			'@example/lib',
			'tool',
		]);
		expect(blocked.warning?.blocked).toEqual([
			{ name: '@aws-sdk/two', reason: 'would downgrade from 3.4.0' },
		]);

		metadata.set(
			'@aws-sdk/two',
			registry({ '3.4.0': mature, '3.5.0': mature }),
		);
		metadata.set(
			'@aws-sdk/one',
			registry({ '3.1.0': mature, '3.5.0': mature }),
		);
		const updated = selectUpdates(mixed, metadata, now);
		expect(
			[...readCatalog(updated.updatedText).aws.values()].map(
				({ version }) => version,
			),
		).toEqual(['3.5.0', '3.5.0']);
		expect(updated.warning).toBeUndefined();
	});

	it('reports a client that has not published the later release even if the group stays put', () => {
		const metadata = fixture();
		metadata.set('@aws-sdk/two', registry({ '3.1.0': mature }));
		const result = selectUpdates(catalog, metadata, now);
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
		expect(() => selectUpdates(catalog, metadata, now)).toThrow(
			'No npm metadata for @aws-sdk/two',
		);
		metadata.set('@aws-sdk/two', { versions: ['3.2.0'], time: {} });
		expect(() => selectUpdates(catalog, metadata, now)).toThrow(
			'Missing or invalid publication date',
		);
	});
});
