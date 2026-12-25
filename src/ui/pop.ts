/** Restart an element's pop-in animation (or another of its own). */
export function pop(el: HTMLElement, how = "pop"): void {
	el.classList.remove("pop", "refused");
	void el.offsetWidth;
	el.classList.add(how);
}
