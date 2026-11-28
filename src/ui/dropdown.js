// Floating panel of a <details> dropdown (date range, etc.) positioned by MEASURING, never with a fixed
// left/right: on phones the filter row reflows and the button can end up on either side.
// Prefer aligning to the button's right edge; if it doesn't fit, to its left edge; then clamp to
// [8px, viewport − 8px] with max-width viewport − 16px. Closes when tapping outside.

export function dropdown(details) {
  const panel = details.querySelector(".dd-panel");
  const summary = details.querySelector("summary");
  const M = 8;

  function place() {
    if (!details.open) return;
    const vw = document.documentElement.clientWidth;
    panel.style.maxWidth = `${vw - 2 * M}px`;
    panel.style.left = "0px";
    const b = summary.getBoundingClientRect();
    const w = panel.getBoundingClientRect().width;
    let left = b.right - w; // right-aligned to the button
    if (left < M) left = b.left; // doesn't fit → left-aligned
    left = Math.max(M, Math.min(left, vw - M - w));
    const parentLeft = details.getBoundingClientRect().left;
    panel.style.left = `${left - parentLeft}px`;
  }

  details.addEventListener("toggle", place);
  addEventListener("resize", place);
  document.addEventListener("pointerdown", (e) => {
    if (details.open && !details.contains(e.target)) details.open = false;
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && details.open) { details.open = false; summary.focus(); }
  });
  return { place };
}
