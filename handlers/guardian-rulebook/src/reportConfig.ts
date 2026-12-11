export const reportApp = 'guardian-rulebook';
export const reportStack = 'support';
export const reportStage = 'PROD';
export const reportPrefix = 'reports';
export const queryCostMetricName = 'EstimatedQueryCostUsd';
export const queryCostAlarmThresholdUsd = 1;
export const slotHourRateUsd = 0.078;

export const reportBucketForStage = (stage: string) =>
	stage === reportStage
		? `gu-${reportApp}`
		: `gu-${reportApp}-${stage.toLowerCase()}`;

export const bigQueryProjectForStage = (stage: string) =>
	`datatech-platform-${stage.toLowerCase()}`;
