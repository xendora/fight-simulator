/**
 * A message over everything, for when the game can't go on: the browser
 * can't run it, it failed to start, something in it broke, or the graphics
 * device went away.
 */
export function showFatal(title: string, detail: string, reload = true): void {
	document.getElementById("loading")?.remove();
	const box = document.getElementById("error");
	if (!box) return;
	box.hidden = false;
	box.innerHTML = "";
	const panel = document.createElement("div");
	const h = document.createElement("strong");
	h.textContent = title;
	const p = document.createElement("p");
	p.textContent = detail;
	panel.append(h, p);
	box.append(panel);
	if (reload) {
		const again = document.createElement("button");
		again.textContent = "Reload";
		again.addEventListener("click", () => location.reload());
		panel.append(again);
		again.focus();
	}
}

/** The message taken down again: the game is running after all. */
export function hideFatal(): void {
	const box = document.getElementById("error");
	if (box) box.hidden = true;
}
