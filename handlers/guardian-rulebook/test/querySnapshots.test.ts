import { readFileSync } from 'node:fs';
import { querySnapshots } from '../src/querySnapshots';

it.each(querySnapshots)(
	'keeps $path in sync with the source query',
	({ path, contents }) => {
		expect(readFileSync(path, 'utf8')).toBe(contents);
	},
);
