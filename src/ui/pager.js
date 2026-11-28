// Shared paginator for every data table in AfterShock.
// Port of Gestionshop-RPA-Planillas/comun/web/pager.js as an ES module, with translatable labels.
//
//   const pager = createPager(table, { key: "cases", noun: ["case", "cases"], onChange: render, labels });
//   in render(): const visible = pager.slice(list);
//
// « ‹ 1 … 4 5 6 … 12 › », rows per page (10/25/50/100, remembered per table) and "Showing X–Y of Z",
// above AND below the table, always visible (arrows disabled with one page); hidden only with 0 rows.
// Adds a synced horizontal scrollbar above the table when it doesn't fit.

const SIZES = [10, 25, 50, 100];

const LABELS = {
  en: { showing: "Showing", of: "of", rows: "Rows per page", first: "First page", prev: "Previous page", next: "Next page", last: "Last page", page: "Page", nav: "Pagination", locale: "en-US" },
  es: { showing: "Mostrando", of: "de", rows: "Filas por página", first: "Primera página", prev: "Página anterior", next: "Página siguiente", last: "Última página", page: "Página", nav: "Paginación", locale: "es-CO" },
};

function read(key) {
  try { return Number(localStorage.getItem("pager." + key)) || 0; } catch { return 0; }
}
function write(key, value) {
  try { localStorage.setItem("pager." + key, String(value)); } catch { /* no storage */ }
}

// [1, '…', 4, 5, 6, '…', 12]: always first, last and the neighbors of the current page.
export function pageList(page, pages) {
  if (pages <= 7) return Array.from({ length: pages }, (_, i) => i + 1);
  const out = [1];
  const from = Math.max(2, Math.min(page - 1, pages - 4));
  const to = Math.min(pages - 1, Math.max(page + 1, 5));
  if (from > 2) out.push("…");
  for (let i = from; i <= to; i++) out.push(i);
  if (to < pages - 1) out.push("…");
  out.push(pages);
  return out;
}

// Horizontal scrollbar above the table too, synced with the container's own (below).
function doubleScroll(scroller, table) {
  const top = document.createElement("div");
  top.className = "pg-scroll-top hidden";
  top.setAttribute("aria-hidden", "true");
  const filler = document.createElement("div");
  top.appendChild(filler);
  scroller.insertAdjacentElement("beforebegin", top);
  // Copy only when different: the echo from the other side carries the same value and stops there.
  const follow = (from, to) => () => { if (to.scrollLeft !== from.scrollLeft) to.scrollLeft = from.scrollLeft; };
  top.addEventListener("scroll", follow(top, scroller), { passive: true });
  scroller.addEventListener("scroll", follow(scroller, top), { passive: true });
  function measure() {
    const overflow = scroller.scrollWidth - scroller.clientWidth > 1;
    top.classList.toggle("hidden", !overflow);
    filler.style.width = scroller.scrollWidth + "px";
    top.scrollLeft = scroller.scrollLeft;
  }
  if (window.ResizeObserver) {
    const ro = new ResizeObserver(measure);
    ro.observe(scroller);
    ro.observe(table);
  } else {
    addEventListener("resize", measure);
  }
  requestAnimationFrame(measure);
}

export function createPager(anchor, opts = {}) {
  const sizes = opts.sizes || SIZES;
  const saved = opts.key ? read(opts.key) : 0;
  const L = () => LABELS[typeof opts.lang === "function" ? opts.lang() : opts.lang || "en"] ?? LABELS.en;
  const nouns = () => (typeof opts.noun === "function" ? opts.noun() : opts.noun) || ["rows", "rows"];

  const bars = ["top", "bottom"].map((pos) => {
    const bar = document.createElement("nav");
    bar.className = "pager pager-" + pos + " hidden";
    return bar;
  });
  let scroller = anchor.closest(".pg-scroll");
  if (!scroller) {
    scroller = document.createElement("div");
    scroller.className = "pg-scroll";
    anchor.insertAdjacentElement("beforebegin", scroller);
    scroller.appendChild(anchor);
  }
  // Outside the scrolling container: the pagers don't move sideways with the table.
  scroller.insertAdjacentElement("beforebegin", bars[0]);
  scroller.insertAdjacentElement("afterend", bars[1]);
  doubleScroll(scroller, anchor);

  const pager = {
    page: 1,
    perPage: sizes.includes(saved) ? saved : opts.perPage || 25,
    total: 0,
    get pages() { return Math.max(1, Math.ceil(pager.total / pager.perPage)); },
    update(total) {
      pager.total = Math.max(0, Number(total) || 0);
      pager.page = Math.min(Math.max(1, pager.page), pager.pages); // page gone → last page
      draw();
    },
    slice(items) {
      pager.update(items.length);
      const start = (pager.page - 1) * pager.perPage;
      return items.slice(start, start + pager.perPage);
    },
    reset() { pager.page = 1; },
  };

  function go(page) {
    const next = Math.min(Math.max(1, page), pager.pages);
    if (next === pager.page) return;
    pager.page = next;
    opts.onChange?.(pager);
  }

  function draw() {
    const { page, pages, total, perPage } = pager;
    const l = L();
    const [one, many] = nouns();
    bars.forEach((bar, i) => {
      bar.classList.toggle("hidden", total === 0);
      bar.setAttribute("aria-label", l.nav + (i === 0 ? " (top)" : ""));
    });
    if (total === 0) { bars.forEach((bar) => { bar.innerHTML = ""; }); return; }
    const fmt = (n) => n.toLocaleString(l.locale);
    const from = (page - 1) * perPage + 1;
    const to = Math.min(total, page * perPage);
    const btn = (target, label, title, disabled, current) =>
      `<button type="button" class="pg-btn${current ? " on" : ""}" data-page="${target}"${title ? ` title="${title}" aria-label="${title}"` : ""}${current ? ' aria-current="page"' : ""}${disabled ? " disabled" : ""}>${label}</button>`;
    const html =
      `<span class="pg-info">${l.showing} <b>${fmt(from)}–${fmt(to)}</b> ${l.of} <b>${fmt(total)}</b> ${total === 1 ? one : many}</span>` +
      `<div class="pg-pages">` +
      btn(1, "«", l.first, page <= 1) + btn(page - 1, "‹", l.prev, page <= 1) +
      pageList(page, pages).map((p) => (p === "…" ? '<span class="pg-gap">…</span>' : btn(p, p, `${l.page} ${p}`, false, p === page))).join("") +
      btn(page + 1, "›", l.next, page >= pages) + btn(pages, "»", l.last, page >= pages) +
      `</div>` +
      `<label class="pg-size">${l.rows} <select>${sizes.map((s) => `<option value="${s}"${s === perPage ? " selected" : ""}>${s}</option>`).join("")}</select></label>`;
    bars.forEach((bar) => { bar.innerHTML = html; });
  }

  bars.forEach((el) => el.addEventListener("click", (e) => {
    const b = e.target.closest("[data-page]");
    if (b && !b.disabled) go(Number(b.dataset.page));
  }));
  bars.forEach((el) => el.addEventListener("change", (e) => {
    if (e.target.tagName !== "SELECT") return;
    const first = (pager.page - 1) * pager.perPage; // keep the first visible row
    pager.perPage = Number(e.target.value);
    pager.page = Math.floor(first / pager.perPage) + 1;
    if (opts.key) write(opts.key, pager.perPage);
    opts.onChange?.(pager);
  }));

  return pager;
}
