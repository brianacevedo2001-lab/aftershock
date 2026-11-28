// Command center charts, drawn without libraries so they also work on modest laptops:
// - lineChart: reports over time (all + critical), smooth curve with glowing area, hover lens, draw-in animation.
// - bars: incidents by type (horizontal bars) under a severity mix bar.

const reduce = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Count reports per time bucket. Returns {start, step, all: number[], red: number[]}. */
export function bucketize(reports, { rangeMs, buckets = 24, now = Date.now(), severityOf }) {
  const times = reports.map((r) => Date.parse(r.timestamp)).filter(Number.isFinite);
  const first = times.length ? Math.min(...times) : now - 3600_000;
  const span = rangeMs ?? Math.max(3600_000, now - first + 60_000);
  const start = now - span;
  const step = span / buckets;
  const all = Array(buckets).fill(0), red = Array(buckets).fill(0);
  reports.forEach((r, i) => {
    const t = Date.parse(r.timestamp);
    if (!Number.isFinite(t) || t < start || t > now) return;
    const k = Math.min(buckets - 1, Math.floor((t - start) / step));
    all[k]++;
    if (severityOf(r) === "RED") red[k]++;
  });
  return { start, step, all, red };
}

export function createLineChart(canvas, lens, { fmtTime, labels }) {
  const ctx = canvas.getContext("2d");
  let data = null, progress = 1, hover = -1, raf = 0;
  const pad = { l: 40, r: 14, t: 14, b: 26 };

  function size() {
    const r = canvas.getBoundingClientRect();
    const dpr = Math.min(2, devicePixelRatio || 1);
    canvas.width = Math.round(r.width * dpr);
    canvas.height = Math.round(r.height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return r;
  }
  const geom = () => {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    const n = data.all.length;
    const max = Math.max(2, ...data.all);
    const top = Math.ceil(max / 4) * 4; // 4 grid steps, whole numbers
    const x = (i) => pad.l + (i / (n - 1)) * (w - pad.l - pad.r);
    const y = (v) => h - pad.b - (v / top) * (h - pad.t - pad.b);
    return { w, h, n, top, x, y };
  };
  // Smooth curve through the points (monotone-ish Catmull-Rom → Bézier).
  function path(vals, g) {
    const p = new Path2D();
    vals.forEach((v, i) => {
      const X = g.x(i), Y = g.y(v);
      if (!i) return p.moveTo(X, Y);
      const x0 = g.x(i - 1), y0 = g.y(vals[i - 1]);
      const cx = (x0 + X) / 2;
      p.bezierCurveTo(cx, y0, cx, Y, X, Y);
    });
    return p;
  }

  function draw() {
    if (!data) return;
    size();
    const g = geom();
    const css = getComputedStyle(canvas);
    const cyan = css.getPropertyValue("--c1").trim() || "#38bdf8";
    const rose = css.getPropertyValue("--c2").trim() || "#f43f5e";
    ctx.clearRect(0, 0, g.w, g.h);
    // grid + y labels
    ctx.font = "500 10px 'JetBrains Mono', ui-monospace, monospace";
    ctx.textBaseline = "middle";
    for (let k = 0; k <= 4; k++) {
      const v = (g.top / 4) * k, Y = g.y(v);
      ctx.strokeStyle = "rgba(148, 163, 184, .09)";
      ctx.setLineDash(k ? [3, 5] : []);
      ctx.beginPath(); ctx.moveTo(pad.l, Y); ctx.lineTo(g.w - pad.r, Y); ctx.stroke();
      ctx.fillStyle = "#64748b"; ctx.textAlign = "right";
      ctx.fillText(String(Math.round(v)), pad.l - 8, Y);
    }
    ctx.setLineDash([]);
    // x labels
    ctx.textAlign = "center"; ctx.textBaseline = "top";
    const ticks = Math.min(6, g.n);
    for (let k = 0; k < ticks; k++) {
      const i = Math.round((k / (ticks - 1)) * (g.n - 1));
      ctx.fillStyle = "#64748b";
      ctx.fillText(fmtTime(data.start + data.step * (i + 0.5)), g.x(i), g.h - pad.b + 8);
    }
    // reveal from left to right
    ctx.save();
    ctx.beginPath(); ctx.rect(0, 0, pad.l + (g.w - pad.l) * progress, g.h); ctx.clip();
    const all = path(data.all, g);
    const area = new Path2D(all);
    area.lineTo(g.x(g.n - 1), g.y(0)); area.lineTo(g.x(0), g.y(0)); area.closePath();
    const grad = ctx.createLinearGradient(0, pad.t, 0, g.h - pad.b);
    grad.addColorStop(0, "rgba(56, 189, 248, .32)"); grad.addColorStop(1, "rgba(56, 189, 248, 0)");
    ctx.fillStyle = grad; ctx.fill(area);
    ctx.lineWidth = 2.2; ctx.strokeStyle = cyan; ctx.shadowColor = cyan; ctx.shadowBlur = 12; ctx.stroke(all);
    ctx.shadowBlur = 0;
    ctx.setLineDash([5, 5]); ctx.lineWidth = 1.8; ctx.strokeStyle = rose; ctx.stroke(path(data.red, g)); ctx.setLineDash([]);
    ctx.restore();
    // hover lens
    if (hover >= 0 && progress === 1) {
      const X = g.x(hover);
      ctx.strokeStyle = "rgba(148, 163, 184, .35)"; ctx.beginPath(); ctx.moveTo(X, pad.t); ctx.lineTo(X, g.h - pad.b); ctx.stroke();
      for (const [vals, col] of [[data.all, cyan], [data.red, rose]]) {
        ctx.beginPath(); ctx.arc(X, g.y(vals[hover]), 4.5, 0, Math.PI * 2);
        ctx.fillStyle = "#03050a"; ctx.fill(); ctx.lineWidth = 2; ctx.strokeStyle = col; ctx.stroke();
      }
    }
  }

  function animate() {
    cancelAnimationFrame(raf);
    if (reduce()) { progress = 1; draw(); return; }
    const t0 = performance.now(), dur = 1100;
    const tick = (now) => {
      const k = Math.min(1, (now - t0) / dur);
      progress = 1 - (1 - k) ** 3;
      draw();
      if (k < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
  }

  canvas.addEventListener("pointermove", (e) => {
    if (!data) return;
    const r = canvas.getBoundingClientRect();
    const g = geom();
    const i = Math.max(0, Math.min(g.n - 1, Math.round(((e.clientX - r.left - pad.l) / (g.w - pad.l - pad.r)) * (g.n - 1))));
    if (i !== hover) { hover = i; draw(); }
    const from = data.start + data.step * i, to = from + data.step;
    lens.hidden = false;
    lens.innerHTML = `<b class="mono">${fmtTime(from)}–${fmtTime(to)}</b>
      <span><i class="dot c1"></i>${labels.all} <b class="mono">${data.all[i]}</b></span>
      <span><i class="dot c2"></i>${labels.red} <b class="mono">${data.red[i]}</b></span>`;
    const lx = Math.min(r.width - lens.offsetWidth - 6, Math.max(6, g.x(i) + 12));
    lens.style.transform = `translate(${lx}px, ${Math.max(4, g.y(data.all[i]) - lens.offsetHeight - 10)}px)`;
  });
  canvas.addEventListener("pointerleave", () => { hover = -1; lens.hidden = true; draw(); });
  new ResizeObserver(() => draw()).observe(canvas);

  return {
    /** @param {boolean} replay animate the draw-in (first time, range change) */
    set(next, replay) { data = next; replay ? animate() : draw(); },
    setLabels(l) { Object.assign(labels, l); },
  };
}
