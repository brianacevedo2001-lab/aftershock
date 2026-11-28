// Shared column sorting for AfterShock tables (same behavior as Juridica/assets/js/ordenar.js,
// but sorting the data array, because our tables are rendered from data and paginated).
//
//   <th data-sort="severity" data-type="number">…</th>
//   const sorter = createSorter(table, { value: (row, key) => …, onChange: render });
//   in render(): const ordered = sorter.apply(filtered);
//
// Each click cycles ascending ▲ → descending ▼ → original order → ascending…
// Empty values always go last in both directions. The header text lives in a <button> (keyboard, screen readers)
// and the active column gets aria-sort.

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
const isEmpty = (v) => v === "" || v === null || v === undefined || (typeof v === "number" && Number.isNaN(v));

export function compareValues(a, b, type, dir) {
  if (isEmpty(a) || isEmpty(b)) return isEmpty(a) - isEmpty(b); // empties last, both directions
  const r = type === "number" ? Number(a) - Number(b) : collator.compare(String(a), String(b));
  return r * dir;
}

/** Next state of the click cycle. Fix of a known bug: from "original" the next click goes back to ascending. */
export function nextSort(state, key) {
  if (state.key !== key || state.dir === 0) return { key, dir: 1 };
  return { key, dir: state.dir === 1 ? -1 : 0 };
}

export function createSorter(table, { value, onChange, title = (label) => `Sort by ${label}` }) {
  const heads = Array.from(table.tHead.rows[0].cells).filter((th) => th.dataset.sort);
  let state = { key: null, dir: 0 };

  function paint() {
    heads.forEach((th) => {
      const on = th.dataset.sort === state.key && state.dir !== 0;
      th.setAttribute("aria-sort", on ? (state.dir === 1 ? "ascending" : "descending") : "none");
      th.classList.toggle("sort-asc", on && state.dir === 1);
      th.classList.toggle("sort-desc", on && state.dir === -1);
    });
  }

  heads.forEach((th) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "sort-btn";
    while (th.firstChild) btn.appendChild(th.firstChild);
    btn.title = title(btn.textContent.trim().toLowerCase());
    th.appendChild(btn);
    btn.addEventListener("click", () => {
      state = nextSort(state, th.dataset.sort);
      paint();
      onChange?.(state);
    });
  });
  paint();

  return {
    get state() { return state; },
    /** Returns a sorted copy (or the original order when no column is active). */
    apply(rows) {
      if (!state.key || !state.dir) return rows;
      const th = heads.find((h) => h.dataset.sort === state.key);
      const type = th?.dataset.type ?? "text";
      return rows
        .map((row, i) => ({ row, i, v: value(row, state.key) }))
        .sort((a, b) => compareValues(a.v, b.v, type, state.dir) || a.i - b.i)
        .map((x) => x.row);
    },
    /** Re-labels the buttons after a language change. */
    retitle() { heads.forEach((th) => { const b = th.querySelector(".sort-btn"); b.title = title(b.textContent.trim().toLowerCase()); }); },
  };
}
