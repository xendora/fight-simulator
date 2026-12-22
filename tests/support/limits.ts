/**
 * How long a test that plays whole rounds may take (milliseconds). Like the minute every other test has
 * (`vitest.config.ts`), it's there to stop one that hangs, not to judge how fast the computer is: with four files
 * running at once on a slow one, the longest of these took two and a half minutes.
 */
export const WHOLE_ROUNDS = 600_000;
