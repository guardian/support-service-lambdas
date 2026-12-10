export const reportApp = 'guardian-rulebook';
export const reportBucketName = `gu-${reportApp}`;
export const reportStack = 'support';
export const reportStage = 'PROD';
export const reportPrefix = 'reports';
export const queryCostMetricName = 'EstimatedQueryCostUsd';
export const queryCostAlarmThresholdUsd = 1;
export const slotHourRateUsd = 0.078;

export const bigQueryProjectForStage = (stage: string) =>
	`datatech-platform-${stage.toLowerCase()}`;
