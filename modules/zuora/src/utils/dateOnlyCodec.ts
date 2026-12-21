import dayjs, { type Dayjs } from 'dayjs';
import utcPlugin from 'dayjs/plugin/utc';
import { z } from 'zod';
import { zuoraDateFormat } from './common';

dayjs.extend(utcPlugin);

export const dateOnlyCodec = z.codec(
	z.iso.date(),
	z.custom<Dayjs>((date) => dayjs.isDayjs(date) && date.isValid()),
	{ decode: (date) => dayjs.utc(date), encode: zuoraDateFormat },
);
