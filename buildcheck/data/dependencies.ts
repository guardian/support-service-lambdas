import {
	separateDepRecords,
	withPrefix,
	withVersion,
} from '../src/util/dependencyMapper';

const awsClientVersion = '3.1058.0';

// these are predefined existing or recommended dependencies for use in your lambdas
export const dep = separateDepRecords({
	// base libraries for general use
	dayjs: '1.11.21',
	nanoid: '3.3.12',
	hono: '4.13.18',
	'@hono/aws-lambda': '1.0.1',
	'@hono/zod-openapi': '1.6.3',
	// parsers
	zod: '4.4.3',
	'csv-parse': '5.6.0',
	'fast-xml-parser': '5.8.0',
	// signature validation
	'@peculiar/x509': '1.14.3',
	'@okta/jwt-verifier': '4.0.2',
	// clients
	'google-auth-library': '9.15.1',
	'@google-cloud/bigquery': '7.9.4',
	stripe: '18.5.0',
	...awsClients(
		[
			'client-api-gateway',
			'client-cloudformation',
			'client-cloudwatch',
			'credential-providers',
			'client-sqs',
			'client-s3',
			'client-dynamodb',
			'client-ssm',
			'util-dynamodb',
			'client-secrets-manager',
			'client-sfn',
			'client-sts',
			'client-sns',
			'client-lambda',
			'client-eventbridge',
			'credential-provider-node',
			'lib-storage',
			'client-cloudwatch-logs',
			'client-ec2',
		],
		{
			'@aws-sdk/client-api-gateway': '3.1184.0',
			'@aws-sdk/client-cloudformation': '3.1184.0',
			'@aws-sdk/util-dynamodb': '3.996.2',
			'@aws-sdk/client-sts': '3.1186.0',
			'@aws-sdk/client-eventbridge': '3.1142.0',
			'@aws-sdk/credential-provider-node': '3.972.70',
			'@aws-sdk/client-ec2': '3.1091.0',
		},
	),
});

// intended for use in devDependencies
export const devDeps = separateDepRecords({
	// types
	'@types/stripe': '8.0.417',
	'@types/aws-lambda': '8.10.161',
	'@smithy/types': '4.14.3',
	// dev - for running locally
	tsx: '4.22.4',
	'@hono/node-server': '2.1.8',
	'tsconfig-paths': '4.2.0',
	// for testing/mocking
	'@faker-js/faker': '9.9.0',
	'aws-sdk-client-mock': '4.1.0',
	'fetch-mock': '11.1.5',
	// linting
	'eslint-plugin-sort-keys-fix': '1.1.2',
	'@redocly/cli': '2.30.5',
});

// do not use, migrate away
export const deprecatedDeps = separateDepRecords({
	'aws-sdk': '^2.1692.0',
	'@types/aws-sdk': '^2.7.4',
});

function awsClients<T extends string>(
	ids: T[],
	baseline: Partial<Record<`@aws-sdk/${NoInfer<T>}`, string>> = {},
) {
	const clients = withPrefix('@aws-sdk/', ids);
	const versions = withVersion(awsClientVersion, clients);
	for (const client of clients) {
		versions[client] = baseline[client] ?? awsClientVersion;
	}
	return versions;
}

// buildcheck will refuse to accept libraries from this list
// this is useful if copilot favours problematic libraries
export const disallowedLibs: Record<string, string> = {
	'ts-node': 'it is unmaintained, consider tsx instead',
};
