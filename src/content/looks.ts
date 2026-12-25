/** The looks there are (what each is, is src/render/look.ts's to say), the default first. */
export type LookName = "comic" | "gritty";
export const LOOK_NAMES: readonly LookName[] = ["gritty", "comic"];

/** A look's name from a string (a URL option, a stored choice), or null if it isn't one. */
export function lookNamed(s: string | null | undefined): LookName | null {
	return LOOK_NAMES.find((n) => n === s) ?? null;
}
