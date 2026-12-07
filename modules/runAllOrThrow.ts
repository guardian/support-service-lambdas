export async function runAllOrThrow(
	description: string,
	actions: Record<string, () => Promise<unknown>>,
): Promise<void> {
	const results = await Promise.all(
		Object.entries(actions).map(async ([name, run]) => {
			try {
				await run();
				return [];
			} catch (cause) {
				return [
					new Error(
						`${name} failed${cause instanceof Error ? `: ${cause.message}` : ''}`,
						{ cause },
					),
				];
			}
		}),
	);
	const errors = results.flat();
	if (errors.length > 0) {
		throw new AggregateError(
			errors,
			`${description}: ${errors.map(({ message }) => message).join('; ')}`,
		);
	}
}
