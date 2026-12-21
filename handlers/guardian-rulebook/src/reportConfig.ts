export const reportApp = 'guardian-rulebook';
export const reportBucketName = `gu-${reportApp}`;
export const reportStack = 'support';
export const reportStage = 'PROD';
export const queryCostMetricName = 'EstimatedQueryCostUsd';
export const queryCostAlarmThresholdUsd = 1;
export const slotHourRateUsd = 0.078;

export const reportPrefixForStage = (stage: string) => `${stage}/reports`;

export const bigQueryProjectForStage = (stage: string) =>
	`datatech-platform-${stage.toLowerCase()}`;
