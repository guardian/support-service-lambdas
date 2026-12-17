import {
	chunkArray,
	groupBy,
	groupMap,
	intersection,
	mapValues,
	maxBy,
	minBy,
	partition,
	partitionByType,
	sortBy,
	zip,
} from '../arrayFunctions';

test('sortBy should sort by the relevant field', () => {
	const data = [
		{ l: 1, d: 102 },
		{ l: 3, d: 103 },
		{ l: 2, d: 101 },
	];
	const actual = sortBy(data, (item) => `${item.d}`);
	expect(actual).toEqual([
		{ l: 2, d: 101 },
		{ l: 1, d: 102 },
		{ l: 3, d: 103 },
	]);
});

test('maxBy should return the first item with the highest value', () => {
	const data = [
		{ l: 1, d: 102 },
		{ l: 2, d: 103 },
		{ l: 3, d: 103 },
	];
	expect(maxBy(data, (item) => item.d)).toEqual({ l: 2, d: 103 });
});

test('maxBy should return undefined for an empty array', () => {
	expect(maxBy([], () => 0)).toBeUndefined();
});

test('minBy returns the first item with the lowest value', () => {
	const first = { id: 'first', score: 1 };
	expect(
		minBy(
			[{ id: 'higher', score: 2 }, first, { id: 'second', score: 1 }],
			(item) => item.score,
		),
	).toBe(first);
});

test('minBy returns undefined for an empty array', () => {
	expect(minBy([], () => 0)).toBeUndefined();
});

test('zip pairs elements by index and stops at the shorter input', () => {
	expect(zip([1, 2, 3], ['a', 'b'])).toEqual([
		[1, 'a'],
		[2, 'b'],
	]);
	expect(zip([1], ['a', 'b'])).toEqual([[1, 'a']]);
	expect(zip([], ['a'])).toEqual([]);
});

test('groupBy should group correctly', () => {
	const data = [
		{ k: 1, d: 101 },
		{ k: 2, d: 201 },
		{ k: 1, d: 102 },
		{ k: 2, d: 202 },
	];
	const actual = groupBy(data, (item) => `${item.k}`);
	expect(actual).toEqual({
		1: [
			{ k: 1, d: 101 },
			{ k: 1, d: 102 },
		],
		2: [
			{ k: 2, d: 201 },
			{ k: 2, d: 202 },
		],
	});
});

test('groupMap should map correctly after grouping', () => {
	const data = [
		{ k: 1, d: 101 },
		{ k: 2, d: 201 },
		{ k: 1, d: 102 },
		{ k: 2, d: 201 },
	];
	const actual = groupMap(
		data,
		(item) => `${item.k}`,
		(item) => item.d,
	);
	expect(actual).toEqual({
		1: [101, 102],
		2: [201, 201],
	});
});

test('mapValues should map correctly', () => {
	const data = { a: 0, b: 10, c: 0 };
	const actual = mapValues(data, (n) => n + 1);
	expect(actual).toEqual({ a: 1, b: 11, c: 1 });
});

test('partition should separate accordingly', () => {
	const data = [1, 2, 3, 4, 5, 6];
	const actual = partition(data, (item) => item < 4);
	expect(actual).toEqual([
		[1, 2, 3],
		[4, 5, 6],
	]);
});

test('partitionByType should separate accordingly', () => {
	const data = ['hello', 12, 23, 'hello', 'world', 12];
	const actual = partitionByType(data, (item) => typeof item == 'number');
	expect(actual).toEqual([
		[12, 23, 12],
		['hello', 'hello', 'world'],
	]);
});

describe('intersection', () => {
	test('returns common elements', () => {
		expect(intersection([1, 2, 3], [2, 3, 4])).toEqual([2, 3]);
	});

	test('returns empty array if no intersection', () => {
		expect(intersection([1, 2], [3, 4])).toEqual([]);
	});

	test('handles empty arrays', () => {
		expect(intersection([], [1, 2])).toEqual([]);
		expect(intersection([1, 2], [])).toEqual([]);
		expect(intersection([], [])).toEqual([]);
	});

	test('removes duplicates', () => {
		expect(intersection([1, 2, 2, 3], [2, 3, 3])).toEqual([2, 3]);
		expect(intersection([2, 3, 3], [1, 2, 2, 3])).toEqual([2, 3]);
	});
});

describe('chunkArray', () => {
	test('splits array into chunks of given size', () => {
		expect(chunkArray([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
	});

	test('returns empty array for empty input', () => {
		expect(chunkArray([], 3)).toEqual([]);
	});

	test('returns single chunk if size >= array length', () => {
		expect(chunkArray([1, 2], 5)).toEqual([[1, 2]]);
	});

	test('throws error if size is zero', () => {
		expect(() => chunkArray([1, 2, 3], 0)).toThrow(
			'Chunk size must be greater than 0',
		);
	});

	test('throws error if size is negative', () => {
		expect(() => chunkArray([1, 2, 3], -1)).toThrow(
			'Chunk size must be greater than 0',
		);
	});

	test('works with non-number types', () => {
		expect(chunkArray(['a', 'b', 'c', 'd'], 2)).toEqual([
			['a', 'b'],
			['c', 'd'],
		]);
	});
});
