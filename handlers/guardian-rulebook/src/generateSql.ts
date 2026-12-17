import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { querySnapshots } from './querySnapshots';

for (const { path, contents } of querySnapshots) {
	mkdirSync(dirname(path), { recursive: true });
	writeFileSync(path, contents, 'utf8');
}
