import dayjs from 'dayjs';
import { refundWorkflowInputSchema } from '../../src/refund/refundWorkflowInput';

const validInput = {
	subscriptionNumber: 'A-S00123456',
	accountNumber: 'A00123456',
	cancellationOrderNumber: 'O-00123456',
	cancellationBillingDate: '2026-11-16',
	cancellationEffectiveDate: '2026-11-10',
	refundDue: true,
};

describe('refundWorkflowInputSchema', () => {
	it('decodes the dates and encodes the original date-only payload', () => {
		const input = refundWorkflowInputSchema.decode(validInput);
		expect(input).toEqual({
			...validInput,
			cancellationBillingDate: dayjs.utc('2026-11-16'),
			cancellationEffectiveDate: dayjs.utc('2026-11-10'),
		});
		expect(refundWorkflowInputSchema.encode(input)).toEqual(validInput);
	});

	it('rejects a cancellationBillingDate that is not an ISO date', () => {
		expect(() =>
			refundWorkflowInputSchema.parse({
				...validInput,
				cancellationBillingDate: '2026-11-16T10:00:00Z',
			}),
		).toThrow();
	});

	it('requires a confirmed effective date', () => {
		expect(() =>
			refundWorkflowInputSchema.parse({
				...validInput,
				cancellationEffectiveDate: undefined,
			}),
		).toThrow(/cancellationEffectiveDate/);
	});

	it('ignores unknown fields, so newer cancellation Lambdas can add optional fields', () => {
		expect(
			refundWorkflowInputSchema.encode(
				refundWorkflowInputSchema.parse({ ...validInput, newField: 'x' }),
			),
		).toEqual(validInput);
	});
});
