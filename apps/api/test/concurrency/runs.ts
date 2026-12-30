/** Every race runs this often, each time from an empty database: `it.each(RUNS)('... (run %d)', ...)`. */
export const RUNS = Array.from({ length: 10 }, (_, i) => i + 1);
