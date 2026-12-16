export const isNonNullable = <T>(value?: T | null): value is NonNullable<T> => value !== null && value !== undefined;
