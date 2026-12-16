import { runAllOrThrow } from '../runAllOrThrow';

it('starts every action without waiting for another to finish', async () => {
	const gate = Promise.withResolvers<void>();
	const first = jest.fn(() => gate.promise);
	const second = jest.fn(() => Promise.resolve('done'));
	const result = runAllOrThrow('Actions', { first, second });

	expect(first).toHaveBeenCalledTimes(1);
	expect(second).toHaveBeenCalledTimes(1);
	gate.resolve();
	await expect(result).resolves.toBeUndefined();
});

it('waits for pending actions before throwing and retains every failed action and cause', async () => {
	const gate = Promise.withResolvers<void>();
	const firstError = new Error('email unavailable');
	const secondError = new Error('event unavailable');
	const settled = jest.fn();
	const result = runAllOrThrow('Cancellation O-123', {
		email: () => Promise.reject(firstError),
		event: () =>
			gate.promise.then(() => {
				throw secondError;
			}),
	});
	const observed = result.then(settled, settled);

	await Promise.resolve();
	await Promise.resolve();
	expect(settled).not.toHaveBeenCalled();
	gate.resolve();
	await expect(result).rejects.toBeInstanceOf(AggregateError);
	await expect(result).rejects.toMatchObject({
		message:
			'Cancellation O-123: email failed: email unavailable; event failed: event unavailable',
		errors: [
			expect.objectContaining({ cause: firstError }),
			expect.objectContaining({ cause: secondError }),
		],
	});
	await observed;
});

it('captures synchronous throws without preventing other actions from running', async () => {
	const failure = new Error('Could not construct email');
	const event = jest.fn(() => Promise.resolve());
	const result = runAllOrThrow('Cancellation', {
		email: () => {
			throw failure;
		},
		event,
	});

	await expect(result).rejects.toMatchObject({
		errors: [expect.objectContaining({ cause: failure })],
		message: 'Cancellation: email failed: Could not construct email',
	});
	expect(event).toHaveBeenCalledTimes(1);
});
