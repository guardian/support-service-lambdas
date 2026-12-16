# Slot Spend State Machine

## Description

This State Machine provides a method for tracking how much is spent on Inline1 tests. As an extension of that it will also turn off tests that have spent more than their budget. The tests are configured in the Reader Revenue Control Panel.

The State Machine is composed of three lambdas:

### 1. slotSpendGetTests

This lambda queries the `support-admin-console-channel-tests` DynamoDB table to find the names of all `live` tests. Those names are then passed to the `slotSpendQuery` lambda.

### 2. slotSpendQuery

This lambda queries the BigQuery table datatech-platform.intermediate.slot_spend_hourly to find the total amount spent on each of those live tests. The names and amounts spent are then passed to the `slotSpendUpdate` lambda. Due to BigQuery occasionally timing out and returning errors this step of the State Machine will retry three times.

### 3. slotSpendUpdate

This lambda updates the `slot-spend` DynamoDB table with the latest amounts spent on each test. Then it queries the `support-admin-console-channel-tests` DynamoDB table for the budget of each test. Then it checks if the amount spent is greater than the budget, and if it is it changes the test status from `live` to `draft`. Finally, the `support-admin-console-channel-tests-audit` table is updated, and `userEmail` in the new row is set to `Budget system`.

## Health

Any failure, timeout or aborted execution of the State Machine will trigger an Alarm which will send a notification to the MarTech Alarms Chat Channel.

If the State Machine does ever fail, the next time it runs successfully should bring all spend data up to date assuming the tests are still live.


