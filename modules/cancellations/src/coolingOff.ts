import type { Dayjs } from 'dayjs';

// A cooling-off period lasts 14 days after the day it starts, so a period starting on 9 December ends on 23 December
const coolingOffDays = 14;

// The last day a subscriber can cancel for a full refund, inclusive, as emails show it to customers
export const coolingOffEndDate = (start: Dayjs): Dayjs =>
	start.add(coolingOffDays, 'day');

export const isWithinCoolingOff = (start: Dayjs, today: Dayjs): boolean =>
	!today.isAfter(coolingOffEndDate(start), 'day');
