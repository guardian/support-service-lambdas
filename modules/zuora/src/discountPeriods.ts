import dayjs, { type Dayjs } from 'dayjs';
import utcPlugin from 'dayjs/plugin/utc';

dayjs.extend(utcPlugin);

export const billingPeriodMonths: Readonly<Record<string, number | undefined>> =
	{ Month: 1, Quarter: 3, Annual: 12 };

type Charge = {
	model: string;
	billingPeriod: string | null;
	effectiveStartDate: Date;
	upToPeriods: number | null;
	upToPeriodsType: string | null;
};

function discountEndDate(charge: Charge, productPeriodMonths: number) {
	const { upToPeriods, upToPeriodsType, effectiveStartDate, billingPeriod } =
		charge;
	if (upToPeriods === null) {
		return undefined;
	}

	const start = dayjs.utc(effectiveStartDate);
	switch (upToPeriodsType) {
		case 'Months':
			return start.add(upToPeriods, 'month');
		case 'Billing_Periods':
			return start.add(
				upToPeriods *
					((billingPeriod === null
						? undefined
						: billingPeriodMonths[billingPeriod]) ?? productPeriodMonths),
				'month',
			);
		case 'Years':
			return start.add(upToPeriods * 12, 'month');
		case null:
		default:
			return undefined;
	}
}

export function getDiscountPeriods<T extends Charge>(
	charges: readonly T[],
	productPeriodMonths: number,
) {
	return charges
		.filter(({ model }) => model.startsWith('Discount'))
		.map((charge) => ({
			charge,
			start: dayjs.utc(charge.effectiveStartDate),
			end: discountEndDate(charge, productPeriodMonths),
		}));
}

type DiscountPeriod = { start: Dayjs; end: Dayjs | undefined };

export function isDiscountedOn(
	periods: readonly DiscountPeriod[],
	date: Dayjs,
) {
	return periods.some(
		({ start, end }) =>
			!start.isAfter(date) && (end === undefined || end.isAfter(date)),
	);
}

export function getOfferEndDates(periods: readonly DiscountPeriod[]) {
	return periods
		.flatMap(({ end }) => (end && !isDiscountedOn(periods, end) ? [end] : []))
		.sort((a, b) => a.diff(b));
}
