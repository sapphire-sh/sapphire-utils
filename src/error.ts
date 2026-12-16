// Walks the cause chain and lets the caller shape each Error. A cause already on the path becomes
// '[circular]', since JSON.stringify throws on a circular structure.
export const mapErrorChain = (
	error: Error,
	toFields: (error: Error, cause: unknown) => Record<string, unknown>,
	ancestors: readonly Error[] = [],
): Record<string, unknown> => {
	const { cause } = error;
	if (!(cause instanceof Error)) {
		return toFields(error, cause);
	}
	const path = [...ancestors, error];
	return toFields(error, path.includes(cause) ? '[circular]' : mapErrorChain(cause, toFields, path));
};

const toOwnFields = (error: Error, cause: unknown): Record<string, unknown> =>
	Object.fromEntries(
		Object.getOwnPropertyNames(error).map((name) => [name, name === 'cause' ? cause : Reflect.get(error, name)]),
	);

export const serializeError = (error: Error): Record<string, unknown> =>
	JSON.parse(
		JSON.stringify(error, (_key, value: unknown) =>
			value instanceof Error ? mapErrorChain(value, toOwnFields) : value,
		),
	);
