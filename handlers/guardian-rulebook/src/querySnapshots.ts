import { basename, dirname, join, relative, sep } from 'node:path';
import { paymentFailureReportSql } from './paymentFailure/query';

const handlerDir = join(__dirname, '..');

export const querySnapshots = [
	{
		source: require.resolve('./paymentFailure/query'),
		sql: paymentFailureReportSql,
	},
].map(({ source, sql }) => {
	const sourcePath = relative(handlerDir, source).split(sep).join('/');
	return {
		path: join(
			handlerDir,
			'querySnapshots',
			`${basename(dirname(source))}.sql`,
		),
		contents: `-- Generated snapshot of ${sourcePath}. Run pnpm generate-sql to regenerate.\n${sql}`,
	};
});
