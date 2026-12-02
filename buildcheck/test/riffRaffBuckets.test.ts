import * as fs from 'fs';
import * as path from 'path';
import * as yaml from 'js-yaml';

type Deployment = {
	type?: string;
	parameters?: {
		bucket?: string;
		bucketSsmLookup?: boolean;
		templatePath?: string;
	};
};

type RiffRaffConfig = {
	deployments?: Record<string, Deployment>;
};

const repoRoot = path.resolve(__dirname, '../..');
const handlersRoot = path.join(repoRoot, 'handlers');
const handlerDirectories = fs
	.readdirSync(handlersRoot, { withFileTypes: true })
	.filter((entry) => entry.isDirectory());

const lambdaDeployments = handlerDirectories.flatMap((entry) => {
	const manifestPath = path.join(handlersRoot, entry.name, 'riff-raff.yaml');
	if (!fs.existsSync(manifestPath)) {
		return [];
	}

	const config = yaml.load(
		fs.readFileSync(manifestPath, 'utf8'),
	) as RiffRaffConfig;

	return Object.entries(config.deployments ?? {})
		.filter(([, deployment]) => deployment.type === 'aws-lambda')
		.map(([deploymentName, deployment]) => ({
			deployment,
			deploymentName,
			handlerName: entry.name,
		}));
});

test.each(lambdaDeployments)(
	'ROOT $handlerName/$deploymentName looks up its artifact bucket from SSM',
	({ deployment }) => {
		expect(deployment.parameters).not.toHaveProperty('bucket');
		expect(deployment.parameters?.bucketSsmLookup).toBe(true);
	},
);

const cloudFormationTemplates = handlerDirectories.flatMap((entry) => {
	const manifestPath = path.join(handlersRoot, entry.name, 'riff-raff.yaml');
	const templatePath = path.join(handlersRoot, entry.name, 'cfn.yaml');
	if (!fs.existsSync(manifestPath) || !fs.existsSync(templatePath)) {
		return [];
	}

	const config = yaml.load(
		fs.readFileSync(manifestPath, 'utf8'),
	) as RiffRaffConfig;
	const usesHandlerTemplate = Object.values(config.deployments ?? {}).some(
		(deployment) =>
			deployment.type === 'cloud-formation' &&
			deployment.parameters?.templatePath === 'cfn.yaml',
	);

	return usesHandlerTemplate ? [{ handlerName: entry.name, templatePath }] : [];
});

test.each(cloudFormationTemplates)(
	'ROOT $handlerName CloudFormation artifact bucket comes from SSM',
	({ templatePath }) => {
		const template = fs.readFileSync(templatePath, 'utf8');
		const inlineDeployBucketReferences =
			template.match(/^\s+(?:S3Bucket|Bucket):\s+!Ref DeployBucket\s*$/gm) ??
			[];
		const expandedDeployBucketReferences =
			template.match(
				/^\s+(?:S3Bucket|Bucket):\s*\n\s+Ref:\s+DeployBucket\s*$/gm,
			) ?? [];
		const hardCodedBucket = /^\s+(?:S3Bucket|Bucket):\s+['"]?[\w.-]+['"]?\s*$/m;
		const hardCodedDeployBucketDefault =
			/^\s+Default:\s+['"]?[\w.-]+-dist['"]?\s*$/m;

		expect(template).toMatch(/^\s+DeployBucket:\s*$/m);
		expect(template).toMatch(
			/^\s+Type:\s+AWS::SSM::Parameter::Value<String>\s*$/m,
		);
		expect(template).toMatch(
			/^\s+Default:\s+\/account\/services\/artifact\.bucket\s*$/m,
		);
		expect(
			inlineDeployBucketReferences.length +
				expandedDeployBucketReferences.length,
		).toBeGreaterThan(0);
		expect(template).not.toMatch(hardCodedBucket);
		expect(template).not.toMatch(hardCodedDeployBucketDefault);
	},
);
