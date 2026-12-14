/* Reads exact dependency pins and records where to edit them in the source. */
import ts from 'typescript';

export const exactVersion = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const packageName = /^(?:@[a-z0-9_.-]+\/)?[a-z0-9][a-z0-9_.-]*$/;

export interface Pin {
	version: string;
	start: number;
	end: number;
}

function readPin(node: ts.Expression, source: ts.SourceFile): Pin {
	if (!ts.isStringLiteral(node) || !exactVersion.test(node.text)) {
		throw new Error(`Expected an exact version: ${node.getText(source)}`);
	}
	return {
		version: node.text,
		start: node.getStart(source) + 1,
		end: node.getEnd() - 1,
	};
}

export function readCatalog(text: string) {
	const source = ts.createSourceFile(
		'dependencies.ts',
		text,
		ts.ScriptTarget.Latest,
		true,
	);
	const declarations = source.statements.flatMap((statement) =>
		ts.isVariableStatement(statement)
			? [...statement.declarationList.declarations]
			: [],
	);
	function initializer(name: string) {
		const matches = declarations.filter(
			(declaration) =>
				ts.isIdentifier(declaration.name) && declaration.name.text === name,
		);
		const value = matches.length === 1 ? matches[0]?.initializer : undefined;
		if (!value) {
			throw new Error(`Expected one declaration for ${name}`);
		}
		return value;
	}

	const shared = readPin(initializer('awsClientVersion'), source);
	const direct = new Map<string, Pin>();
	const aws = new Map<string, Pin>();

	for (const name of ['dep', 'devDeps']) {
		const call = initializer(name);
		if (
			!ts.isCallExpression(call) ||
			!ts.isIdentifier(call.expression) ||
			call.expression.text !== 'separateDepRecords' ||
			call.arguments.length !== 1
		) {
			throw new Error(`Expected separateDepRecords for ${name}`);
		}
		const object = call.arguments[0];
		if (!ts.isObjectLiteralExpression(object)) {
			throw new Error(`Expected a dependency object for ${name}`);
		}
		for (const property of object.properties) {
			if (!ts.isSpreadAssignment(property)) {
				if (
					!ts.isPropertyAssignment(property) ||
					!(ts.isIdentifier(property.name) || ts.isStringLiteral(property.name))
				) {
					throw new Error(
						`Unsupported catalog entry: ${property.getText(source)}`,
					);
				}
				const key = property.name.text;
				if (!packageName.test(key) || direct.has(key)) {
					throw new Error(`Invalid or duplicate catalog package: ${key}`);
				}
				direct.set(key, readPin(property.initializer, source));
				continue;
			}
			const group = property.expression;
			if (
				name !== 'dep' ||
				aws.size > 0 ||
				!ts.isCallExpression(group) ||
				!ts.isIdentifier(group.expression) ||
				group.expression.text !== 'awsClients' ||
				group.arguments.length !== 1
			) {
				throw new Error(`Unsupported catalog group: ${group.getText(source)}`);
			}
			const ids = group.arguments[0];
			if (!ts.isArrayLiteralExpression(ids) || !ids.elements.length) {
				throw new Error('Expected a nonempty AWS client list');
			}
			for (const id of ids.elements) {
				if (!ts.isStringLiteral(id)) {
					throw new Error('Expected AWS client ID');
				}
				const fullName = `@aws-sdk/${id.text}`;
				if (!packageName.test(fullName) || aws.has(fullName)) {
					throw new Error(`Invalid or duplicate AWS client: ${fullName}`);
				}
				aws.set(fullName, shared);
			}
		}
	}
	if (!aws.size || [...aws.keys()].some((name) => direct.has(name))) {
		throw new Error('Expected one AWS group without duplicate packages');
	}
	return { direct, aws, shared };
}
