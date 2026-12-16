import {
	separateDepRecords,
	withPrefix,
	withVersion,
} from '../src/util/dependencyMapper';

const awsClientVersion = '3.1187.0';

// these are predefined existing or recommended dependencies for use in your lambdas
export const dep = separateDepRecords({
	// base libraries for general use
	dayjs: '1.11.23',
	nanoid: '3.3.20',
	hono: '4.13.24',
	'@hono/aws-lambda': '1.0.2',
	'@hono/zod-openapi': '1.6.4',
	// parsers
	zod: '4.6.7',
	'csv-parse': '5.6.0',
	'fast-xml-parser': '5.12.1',
	// signature validation
	'@peculiar/x509': '1.14.3',
	'@okta/jwt-verifier': '4.0.2',
	// clients
	'google-auth-library': '9.15.1',
	'@google-cloud/bigquery': '7.9.4',
	stripe: '18.5.0',
	'@aws-sdk/util-dynamodb': '3.996.10',
	'@aws-sdk/credential-provider-node': '3.972.101',
	...awsClients([
		'client-api-gateway',
		'client-cloudformation',
		'client-cloudwatch',
		'credential-providers',
		'client-sqs',
		'client-s3',
		'client-dynamodb',
		'client-ssm',
		'client-secrets-manager',
		'client-sfn',
		'client-sts',
		'client-sns',
		'client-lambda',
		'client-eventbridge',
		'lib-storage',
		'client-cloudwatch-logs',
		'client-ec2',
	]),
});

// intended for use in devDependencies
export const devDeps = separateDepRecords({
	// types
	'@types/stripe': '8.0.417',
	'@types/aws-lambda': '8.10.164',
	'@smithy/types': '4.21.0',
	// dev - for running locally
	tsx: '4.23.15',
	'@hono/node-server': '2.1.11',
	'tsconfig-paths': '4.2.0',
	// for testing/mocking
	'@faker-js/faker': '9.9.0',
	'aws-sdk-client-mock': '4.1.0',
	'fetch-mock': '11.1.5',
	// linting
	'eslint-plugin-sort-keys-fix': '1.1.2',
	'@redocly/cli': '2.89.0',
});

// do not use, migrate away
export const deprecatedDeps = separateDepRecords({
	'aws-sdk': '^2.1692.0',
	'@types/aws-sdk': '^2.7.4',
});

function awsClients<T extends string>(ids: T[]) {
	return withVersion(awsClientVersion, withPrefix('@aws-sdk/', ids));
}

// buildcheck will refuse to accept libraries from this list
// this is useful if copilot favours problematic libraries
export const disallowedLibs: Record<string, string> = {
	'ts-node': 'it is unmaintained, consider tsx instead',
};
