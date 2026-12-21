import {
	ApiKeySourceType,
	AwsIntegration,
	PassthroughBehavior,
	RestApi,
} from 'aws-cdk-lib/aws-apigateway';
import {
	AnyPrincipal,
	Effect,
	type IRole,
	PolicyStatement,
	Role,
	ServicePrincipal,
} from 'aws-cdk-lib/aws-iam';
import type { Queue } from 'aws-cdk-lib/aws-sqs';
import { Construct } from 'constructs';
import { SrApiGateway5xxAlarm } from './SrApiGateway5xxAlarm';
import type { SrMonitoring } from './SrLambdaAlarm';
import { SrRestDomain } from './SrRestDomain';
import { type SrRestDomainProps } from './SrRestDomain';
import type { SrStack } from './SrStack';

type ApiGatewayToSqsProps = {
	queue: Queue;
	/**
	 * do we want to disable standard SrCDK 5xx alarm or override any properties?
	 */
	monitoring: SrMonitoring;
	/**
	 * By default, you get a ssl enabled url e.g. https://discount-api.support.guardianapis.com/, but you can override aspects
	 * of it here or add a public facing fastly enabled domain.
	 */
	srRestDomainProps?: SrRestDomainProps;
	apiKeyCallout?: {
		path: string;
		legacyRootQueryToken?: string;
		redriveRole: IRole;
	};
};

function iterateParam(targetName: string, sourceName: string) {
	return `#set($json = $json + """${targetName}"":{")
#set($allHeaders = $${sourceName})
#foreach($header in $allHeaders.keySet())
#set($json = $json + """$header"":""$util.escapeJavaScript($allHeaders.get($header)).replaceAll(""\\\\'"",""'"")""")
#if($foreach.hasNext)
#set($json = $json + ",")
#end
#end
#set($json = $json + "},")`;
}

function insertSingleProp(targetName: string, sourceName: string) {
	return `#set($json = $json + """${targetName}"":""$util.escapeJavaScript($${sourceName}).replaceAll(""\\\\'"",""'"")"",")`;
}

/**
 * this takes incoming http requests and puts them on a queue, responding with a 200 OK
 *
 * Useful for webhooks etc.
 */
export class ApiGatewayToSqs extends Construct {
	readonly domain: SrRestDomain;

	constructor(scope: SrStack, id: string, props: ApiGatewayToSqsProps) {
		super(scope, id);

		const { apiKeyCallout } = props;
		const apiRole = new Role(this, 'Role', {
			assumedBy: new ServicePrincipal('apigateway.amazonaws.com'),
		});
		props.queue.grantSendMessages(apiRole);

		const sendMessage = (
			requestTemplate: string,
			passthroughBehavior?: PassthroughBehavior,
		) =>
			new AwsIntegration({
				service: 'sqs',
				path: `${scope.account}/${props.queue.queueName}`,
				integrationHttpMethod: 'POST',
				options: {
					credentialsRole: apiRole,
					passthroughBehavior,
					requestParameters: {
						'integration.request.header.Content-Type':
							"'application/x-www-form-urlencoded'",
					},
					requestTemplates: {
						'application/json': requestTemplate,
					},
					integrationResponses: [
						{
							selectionPattern: '2\\d{2}',
							statusCode: '200',
							responseTemplates: {
								'application/json': '{ "status": "accepted" }',
							},
						},
						{
							statusCode: '500',
							responseTemplates: {
								'application/json':
									'{ "message": "Internal Server Error - could not queue message" }',
							},
						},
					],
				},
			});

		const apiGateway = new RestApi(scope, 'RestApi', {
			restApiName: `${scope.stack}-${scope.stage}-${scope.app}`,
			...(apiKeyCallout ? { apiKeySourceType: ApiKeySourceType.HEADER } : {}),
		});

		if (scope.stage === 'PROD' && !props.monitoring.noMonitoring) {
			new SrApiGateway5xxAlarm(scope, {
				errorImpact: props.monitoring.errorImpact,
				restApi: apiGateway,
				lambdaFunctionNames: [],
			});
		}

		const methodResponses = [{ statusCode: '200' }, { statusCode: '500' }];
		const requestTemplate = [
			'#set($json = "{")',
			iterateParam('pathParameters', 'input.params().path'),
			iterateParam('headers', 'input.params().header'),
			iterateParam('queryStringParameters', 'input.params().querystring'),
			insertSingleProp('body', 'input.body'),
			insertSingleProp('httpMethod', 'context.httpMethod'),
			insertSingleProp('path', 'context.path'),
			`#set($json = $json + """mappingSource"": ""SrCDK""}")`,
			'Action=SendMessage&MessageBody=$util.urlEncode($json)',
		].join('\n');
		if (apiKeyCallout) {
			const { path, legacyRootQueryToken, redriveRole } = apiKeyCallout;
			props.queue.addToResourcePolicy(
				new PolicyStatement({
					effect: Effect.DENY,
					principals: [new AnyPrincipal()],
					actions: ['sqs:SendMessage'],
					resources: [props.queue.queueArn],
					conditions: {
						ArnNotEquals: {
							'aws:PrincipalArn': [apiRole.roleArn, redriveRole.roleArn],
						},
					},
				}),
			);
			props.queue.addToResourcePolicy(
				new PolicyStatement({
					effect: Effect.DENY,
					principals: [new AnyPrincipal()],
					actions: ['sqs:SendMessage'],
					resources: [props.queue.queueArn],
					conditions: {
						ArnEquals: { 'aws:PrincipalArn': redriveRole.roleArn },
						StringNotEqualsIfExists: {
							'aws:CalledViaLast': 'sqs.amazonaws.com',
						},
					},
				}),
			);
			if (!path.startsWith('/') || path === '/') {
				throw new Error(
					'The API key callout path must start with / and cannot be the root path',
				);
			}
			if (legacyRootQueryToken) {
				const legacyCalloutTemplate = [
					'#set($json = "{")',
					insertSingleProp('body', 'input.body'),
					'#set($apiToken = "")',
					`#set($apiToken = $input.params().querystring.get("${legacyRootQueryToken}"))`,
					`#set($json = $json + """queryStringParameters"":{""${legacyRootQueryToken}"":""$util.escapeJavaScript($apiToken).replaceAll(""\\\\'"",""'"")""}}")`,
					'Action=SendMessage&MessageBody=$util.urlEncode($json)',
				].join('\n');
				apiGateway.root.addMethod(
					'POST',
					sendMessage(legacyCalloutTemplate, PassthroughBehavior.NEVER),
					{ methodResponses },
				);
			}
			const usagePlan = apiGateway.addUsagePlan('UsagePlan', {
				name: `${scope.app}-${scope.stage}`,
				description: 'API key usage plan for the callout route',
				apiStages: [{ api: apiGateway, stage: apiGateway.deploymentStage }],
			});
			usagePlan.addApiKey(
				apiGateway.addApiKey('ApiKey', {
					apiKeyName: `${scope.app}-key-${scope.stage}`,
				}),
			);
			// Only the key-protected method can mark a message as checked by the gateway.
			const calloutTemplate = [
				'#set($json = "{")',
				insertSingleProp('body', 'input.body'),
				`#set($json = $json + """authenticatedByApiGateway"": true}")`,
				'Action=SendMessage&MessageBody=$util.urlEncode($json)',
			].join('\n');
			apiGateway.root
				.resourceForPath(path)
				.addMethod(
					'POST',
					sendMessage(calloutTemplate, PassthroughBehavior.NEVER),
					{
						apiKeyRequired: true,
						methodResponses,
					},
				);
		} else {
			apiGateway.root.addMethod('POST', sendMessage(requestTemplate), {
				methodResponses,
			});
		}

		this.domain = new SrRestDomain(scope, apiGateway, props.srRestDomainProps);
	}
}
