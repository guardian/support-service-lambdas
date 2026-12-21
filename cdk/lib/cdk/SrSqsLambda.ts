import { Duration } from 'aws-cdk-lib';
import { ComparisonOperator } from 'aws-cdk-lib/aws-cloudwatch';
import { SqsEventSource } from 'aws-cdk-lib/aws-lambda-event-sources';
import { Queue } from 'aws-cdk-lib/aws-sqs';
import type { Construct } from 'constructs';
import type { SrLambdaProps } from './SrLambda';
import { getNameWithStage, SrLambda } from './SrLambda';
import type { SrMonitoring } from './SrLambdaAlarm';
import { SrLambdaAlarm } from './SrLambdaAlarm';
import type { SrStack } from './SrStack';

export type SrSqsLambdaProps = SrLambdaProps & {
	/**
	 * Optional name insert for the queue, defaults to the lambda's namePrefix, if any.
	 *
	 * The resulting name will be e.g. $app-$queueNameSuffix-queue-CODE or $app-$queueNameSuffix-dlq-CODE.
	 */
	queueNameSuffix?: string;
	/**
	 * do we want to disable standard SrCDK alarm or override any properties?
	 */
	monitoring: SrMonitoring;
	/** Only the input queue can designate this queue as its dead-letter queue. */
	dedicatedDeadLetterQueue?: boolean;
	/**
	 * The number of times a message can be unsuccessfully dequeued before being moved to the dead-letter queue.
	 */
	readonly maxReceiveCount: number;
	/**
	 * Timeout of processing a single message.
	 *
	 * After dequeuing, the processor has this much time to handle the message
	 * and delete it from the queue before it becomes visible again for dequeueing
	 * by another processor.
	 *
	 * Values must be from 0 to 43200 seconds (12 hours). If you don't specify
	 * a value, AWS CloudFormation uses the default value of 30 seconds.
	 *
	 * @default Duration.seconds(30)
	 */
	readonly visibilityTimeout?: Duration;
	/**
	 * Limits the number of concurrent instances of the lambda that the SQS
	 * event source can invoke.
	 */
	readonly maxConcurrency?: number;
	/**
	 * legacy IDs, to avoid having to drop and recreate an existing stack
	 */
	legacyQueueIds?: { queue: string; dlq: string; dlqNameOverride?: string };
};

/**
 * This creates a lambda triggered by new SQS queue, according to SR standards.
 *
 * It comes with a default queue, dlq and alarm.
 */
export class SrSqsLambda extends SrLambda implements Construct {
	readonly inputQueue: Queue;
	readonly inputDeadLetterQueue: Queue;
	constructor(scope: SrStack, id: string, props: SrSqsLambdaProps) {
		const finalProps = {
			nameSuffix: props.nameSuffix,
			lambdaOverrides: props.lambdaOverrides,
			legacyId: props.legacyId,
		};

		super(scope, id, finalProps);

		const queueName = getNameWithStage(
			scope,
			props.queueNameSuffix ?? props.nameSuffix,
			'queue',
		);
		const dlqName =
			props.legacyQueueIds?.dlqNameOverride ??
			getNameWithStage(scope, props.queueNameSuffix ?? props.nameSuffix, 'dlq');
		this.inputDeadLetterQueue = new Queue(
			scope,
			props.legacyQueueIds?.dlq ?? 'DLQ',
			{
				queueName: dlqName,
				retentionPeriod: Duration.days(14),
				...(props.dedicatedDeadLetterQueue && {
					redriveAllowPolicy: {
						sourceQueues: [
							// Use the queue name to avoid a dependency cycle with the DLQ.
							Queue.fromQueueArn(
								this,
								'DeadLetterSource',
								scope.formatArn({ service: 'sqs', resource: queueName }),
							),
						],
					},
				}),
			},
		);

		this.inputQueue = new Queue(scope, props.legacyQueueIds?.queue ?? 'Queue', {
			queueName,
			deadLetterQueue: {
				queue: this.inputDeadLetterQueue,
				maxReceiveCount: props.maxReceiveCount,
			},
			visibilityTimeout: props.visibilityTimeout,
		});

		super.addEventSource(
			new SqsEventSource(this.inputQueue, {
				batchSize: 1,
				maxConcurrency: props.maxConcurrency,
			}),
		);

		if (scope.stage === 'PROD' && !props.monitoring.noMonitoring) {
			new SrLambdaAlarm(scope, 'Alarm', {
				lambdaFunctionNames: this.functionName,
				app: scope.app,
				alarmName: this.inputDeadLetterQueue.queueName + ' has messages',
				alarmDescription:
					scope.app +
					' could not process a message and it ended up on the DLQ. Search the logs below for "error" for more information. Impact: ' +
					props.monitoring.errorImpact +
					`\nDLQ: https://${scope.region}.console.aws.amazon.com/sqs/v2/home?region=${scope.region}#/queues/https%3A%2F%2Fsqs.${scope.region}.amazonaws.com%2F${scope.account}%2F${this.inputDeadLetterQueue.queueName}`,

				metric: this.inputDeadLetterQueue
					.metric('ApproximateNumberOfMessagesVisible')
					.with({ statistic: 'Sum', period: Duration.minutes(1) }),
				comparisonOperator: ComparisonOperator.GREATER_THAN_THRESHOLD,
				threshold: 0,
				evaluationPeriods: 1,
				...props.monitoring,
			});
		}
	}
}
