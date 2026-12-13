/**
 * A message over everything, for when the game can't go on: the browser
 * can't run it, it failed to start, or the graphics device went away.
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
	if (reload) {
		const again = document.createElement("button");
		again.textContent = "Reload";
		again.addEventListener("click", () => location.reload());
		panel.append(again);
	}
	box.append(panel);
}
