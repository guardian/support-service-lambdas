import dayjs from 'dayjs';
import { coolingOffEndDate, isWithinCoolingOff } from '../src/coolingOff';

describe('cooling-off', () => {
	const start = dayjs('2026-12-09');

	it('ends 14 days after the day it starts', () => {
		expect(coolingOffEndDate(start).format('YYYY-MM-DD')).toBe('2026-12-23');
	});

	it.each([
		['2026-12-09T00:00', true],
		['2026-12-23T23:59', true],
		['2026-12-24T00:00', false],
	])('on %s, within cooling-off is %s', (today, expected) => {
		expect(isWithinCoolingOff(start, dayjs(today))).toBe(expected);
	});
});
