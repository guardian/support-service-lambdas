import {
	separateDepRecords,
	withPrefix,
	withVersion,
} from '../src/util/dependencyMapper';

// these are predefined existing or recommended dependencies for use in your lambdas
export const dep = separateDepRecords({
	// base libraries for general use
	dayjs: '^1.11.13',
	nanoid: '^3.3.12',
	hono: '^4.13.18',
	'@hono/aws-lambda': '^1.0.1',
	'@hono/zod-openapi': '^1.6.3',
	// parsers
	zod: 'catalog:',
	'csv-parse': '^5.6.0',
	'fast-xml-parser': '^5.5.8',
	// signature validation
	'@peculiar/x509': '^1.12.3',
	'@okta/jwt-verifier': '^4.0.1',
	// clients
	'google-auth-library': '^9.15.0',
	'@google-cloud/bigquery': '^7.9.3',
	stripe: '^18.5.0',
	...awsClients([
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
	]),
});

// intended for use in devDependencies
export const devDeps = separateDepRecords({
	// types
	'@types/stripe': '^8.0.417',
	'@types/aws-lambda': '^8.10.147',
	'@smithy/types': '4.12.0',
	// dev - for running locally
	tsx: '^4.21.0',
	'@hono/node-server': '^2.1.8',
	'tsconfig-paths': 'catalog:',
	// for testing/mocking
	'@faker-js/faker': '^9.8.0',
	'aws-sdk-client-mock': '4.1.0',
	'fetch-mock': '^11.1.1',
	// linting
	'eslint-plugin-sort-keys-fix': '^1.1.2',
	'@redocly/cli': '2.30.5',
});

// do not use, migrate away
export const deprecatedDeps = separateDepRecords({
	'aws-sdk': '^2.1692.0',
	'@types/aws-sdk': '^2.7.4',
});

function awsClients<T extends string>(ids: T[]) {
	const awsClientVersion = '^3.940.0';
	return withVersion(awsClientVersion, withPrefix('@aws-sdk/', ids));
}

// buildcheck will refuse to accept libraries from this list
// this is useful if copilot favours problematic libraries
export const disallowedLibs: Record<string, string> = {
	'ts-node': 'it is unmaintained, consider tsx instead',
};
