import type { QueryUsage } from './queryUsage';

export type ReportSection = {
	title: string;
	summary: string[];
	columns: string[];
	rowHeaderColumn: number;
	rows: string[][];
	note?: string;
	sql?: string;
};

const escapeHtml = (value: string) =>
	value
		.replaceAll('&', '&amp;')
		.replaceAll('<', '&lt;')
		.replaceAll('>', '&gt;')
		.replaceAll('"', '&quot;')
		.replaceAll("'", '&#39;');

function renderSection(section: ReportSection, bigQueryUrl: string): string {
	const headers = section.columns
		.map((heading) => `<th>${escapeHtml(heading)}</th>`)
		.join('');
	const rows = section.rows.map((row) => {
		const cells = row.map((value, index) =>
			index === section.rowHeaderColumn
				? `<th scope="row">${escapeHtml(value)}</th>`
				: `<td>${escapeHtml(value)}</td>`,
		);
		return `<tr>${cells.join('')}</tr>`;
	});
	return `<section>
<h2>${escapeHtml(section.title)}</h2>
${section.summary.map((line) => `<p>${escapeHtml(line)}</p>`).join('\n')}
<table>
<thead><tr>${headers}</tr></thead>
<tbody>${rows.join('\n')}</tbody>
</table>
${section.note ? `<p>${escapeHtml(section.note)}</p>` : ''}
${
	section.sql
		? `<p><a href="${escapeHtml(bigQueryUrl)}">Open BigQuery</a> and paste the SQL below to check the same observation window with your own warehouse access.</p>
<details><summary>Aggregate SQL to copy</summary><pre>${escapeHtml(section.sql)}</pre></details>`
		: ''
}
</section>`;
}

export function renderReport(
	sections: ReportSection[],
	bigQueryProject: string,
	queryUsage: QueryUsage | undefined,
	generatedAt: string,
): string {
	const bigQueryUrl = `https://console.cloud.google.com/bigquery?project=${encodeURIComponent(bigQueryProject)}`;
	return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'">
<title>Guardian Rulebook</title>
<style>
body { font: 1rem/1.5 system-ui, sans-serif; max-width: 70rem; margin: 2rem auto; padding: 0 1rem; }
table { border-collapse: collapse; width: 100%; margin-bottom: 1rem; }
th, td { border-bottom: 1px solid #bbb; padding: .5rem; text-align: left; }
pre { overflow: auto; padding: 1rem; background: #f2f2f2; }
</style>
</head>
<body>
<h1>Guardian Rulebook</h1>
<p>Generated at ${escapeHtml(generatedAt)}.</p>
<p>Query usage: ${queryUsage ? `${queryUsage.slotHours.toFixed(2)} slot-hours; ~$${queryUsage.estimatedCostUsd.toFixed(2)} estimated compute cost (not actual billing)` : 'Unavailable'}.</p>
${sections.map((section) => renderSection(section, bigQueryUrl)).join('\n')}
</body>
</html>`;
}
