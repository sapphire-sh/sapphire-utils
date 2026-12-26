export type Tail<T extends readonly unknown[]> = T extends [unknown, ...infer Rest] ? Rest : never;
export type Last<T extends readonly unknown[]> = T extends [...unknown[], infer L] ? L : never;
