/**
 * How long a test that plays whole rounds may take (milliseconds). Like the minute every other test has
 * (`vitest.config.ts`), it's there to stop one that hangs, not to judge how fast the computer is: with four files
 * running at once on a slow one, the longest of these took two and a half minutes.
 */
export const WHOLE_ROUNDS = 600_000;

/**
 * And one that builds the whole city as it's drawn: the first of them in a file makes every surface there is, a few
 * seconds' work on its own and most of a minute on a computer that's busy.
 */
export const WHOLE_CITY = 300_000;
