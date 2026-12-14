// ASCEND Discover · Banking. Every view reads the server's API: the live Postgres database (public FDIC
// and CFPB data), the structured supervisory documents, Discover's output and the knowledge graph.
{
const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];
const NS = "http://www.w3.org/2000/svg";
const el = (tag, attrs = {}, parent) => { const e = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v); if (parent) parent.appendChild(e); return e; };
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const num = (n) => (n == null || Number.isNaN(n) ? "–" : Number(n).toLocaleString("en-US"));
const get = async (u) => (await fetch(u)).json();
const yearOf = (d) => (d ? Number(String(d).slice(0, 4)) : null);
const human = (s) => String(s).replace(/_/g, " ");
const DAY = 864e5;
const dur = (ms) => { const d = ms / DAY; return d >= 730 ? `${(d / 365.25).toFixed(1)} yr` : d >= 60 ? `${Math.round(d / 30.44)} mo` : d >= 2 ? `${Math.round(d)} d` : `${Math.round(d * 24)} h`; };
const pct = (x) => `${Math.round(x * 100)}%`;
const median = (a) => { if (!a.length) return 0; const s = [...a].sort((x, y) => x - y); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const quant = (a, q) => { if (!a.length) return 0; const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(q * s.length))]; };

const loaded = {};
let OV, LB = { activities: {}, processes: {} };
const actName = (a) => LB.activities[a] || human(String(a).split(".").pop().replace(/#.*/, ""));
const procName = (t) => (LB.processes[t] || {}).name || human(t);
function go(view) {
  $$("nav button[data-view]").forEach((x) => x.classList.toggle("on", x.dataset.view === view));
  $$(".view").forEach((v) => v.classList.toggle("on", v.id === view));
  if (view !== "graph" && GX) GX.pause();
  if (!loaded[view] && INIT[view]) { loaded[view] = true; INIT[view](); }
  window.scrollTo(0, 0);
}
$$("nav button[data-view]").forEach((b) => b.addEventListener("click", () => go(b.dataset.view)));
$("#nav-search").addEventListener("click", () => { go("graph"); setTimeout(() => $("#g-q").focus(), 50); });
const figs = (list) => list.map((f) => `<div class="fg ${f.cls || ""}"><span>${esc(f.l)}</span><b>${esc(f.v)}</b></div>`).join("");

// ======================================================================= overview
async function initHome() {
  [OV, LB] = await Promise.all([get("/api/overview"), get("/api/labels")]);
  const a = OV.alerts, c = OV.counts || {};
  const big = OV.atRisk, risky = big.filter((b) => b.share > 0.6);
  const closed = OV.branchesByYear.reduce((s, r) => s + r.c, 0), opened = OV.branchesByYear.reduce((s, r) => s + r.o, 0);
  $("#h-title").textContent = `${a.length} decisions need attention across ${num(OV.banks.banks)} US banks`;
  $("#h-sub").textContent = `Every FDIC-insured bank and ${num(c.consumer_complaint)} consumer complaints, read live from the banking database and joined to ${OV.sources.pdf} supervisory documents from the Fed and the OCC.`;
  $("#h-figs").innerHTML = figs([
    { v: num(OV.banks.banks), l: "active banks" }, { v: `$${(OV.banks.asset / 1e9).toFixed(1)}T`, l: "in assets" },
    { v: risky.length, l: "over $1B, >60% uninsured", cls: "alert" }, { v: `−${num(closed - opened)}`, l: `net branches since ${OV.branchesByYear[0]?.y}`, cls: "alert" },
  ]);
  $("#inc-title").textContent = `Branch closings have outpaced openings every year since ${OV.branchesByYear[0]?.y}`;
  drawBranchChart($("#inc-fig svg"), OV.branchesByYear);
  $("#est-title").textContent = `${risky.length} of ${big.length} banks over $1B hold more than 60% of deposits uninsured`;
  drawRisk($("#est-fig svg"), big, await mapData());
  $("#alerts").innerHTML = a.map((w, i) => `<div class="al"><div><div class="v">${esc(w.value)}</div><span class="lv"><i style="background:${w.level === "critical" ? "var(--red)" : w.level === "high" ? "var(--amber)" : "var(--grey)"}"></i>${w.level === "critical" ? "Critical" : w.level === "high" ? "High" : "Watch"}</span></div>
    <div><h4>${esc(w.title)}</h4><p>${esc(w.detail)}</p><small>From ${esc(w.source)}</small></div>
    <div class="acts">${(w.banks && w.banks.length) || w.map ? `<button class="btn" data-map="${i}">Show on map</button>` : ""}<button class="btn primary" data-ask="${i}">Ask why</button></div></div>`).join("");
  $$("[data-ask]").forEach((b) => b.addEventListener("click", () => { go("ask"); askQ(a[b.dataset.ask].question); }));
  $$("[data-map]").forEach((b) => b.addEventListener("click", () => { const w = a[b.dataset.map]; showOnMap(w.map === "closings" ? { closings: true, label: w.title } : { certs: new Set(w.banks), label: w.title }); }));
  const d = OV.discover, g = OV.graph, s = OV.sources;
  $("#lineage").innerHTML = [
    ["sources", "Sources", `${s.tables} tables`, `${num(s.rows)} rows in PostgreSQL · ${s.pdf} supervisory PDFs`],
    ["process", "Discover", `${d.processes} processes`, `${d.links} links found · ${num(d.rules)} rules`],
    ["graph", "Enterprise context", `${num(g.nodes)} nodes`, `${num(g.edges)} relationships · ${g.concepts} concepts`],
    ["ask", "Agent", OV.agent.ready ? "Live" : "Off", "Claude, answering from all of it with sources"],
  ].map(([v, h, b, s2]) => `<div class="lin" data-v="${v}"><h5>${h}</h5><b>${esc(b)}</b><span>${esc(s2)}</span></div>`).join("");
  $$(".lin").forEach((e) => e.addEventListener("click", () => go(e.dataset.v)));
  $("#agent-alert").onclick = () => liveAlert(a.map((x) => x.title));
  $("#status").innerHTML = `<span class="av">US</span><div><b>US banking · public data</b><small><span class="live" style="${OV.agent.ready ? "" : "background:var(--red)"}"></span>${OV.agent.ready ? "Agent live" : "Agent off"} · FDIC · CFPB · Fed · OCC</small></div>`;
}
function sized(svg) { const r = svg.getBoundingClientRect(); return [Math.max(300, r.width), Math.max(200, r.height)]; }
function drawBranchChart(svg, rows) {
  const draw = () => {
    const [W, H] = sized(svg); svg.innerHTML = ""; svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
    const L = 40, R = 8, T = 10, B = 26, n = rows.length, bw = (W - L - R) / n;
    const max = Math.max(...rows.map((r) => Math.max(r.o, r.c))), top = Math.ceil(max / 1000) * 1000;
    const Y = (v) => H - B - (v / top) * (H - T - B);
    for (let v = 0; v <= top; v += top / 4) { el("line", { x1: L, x2: W - R, y1: Y(v), y2: Y(v), stroke: "#f1f5f9" }, svg); const t = el("text", { x: L - 6, y: Y(v) + 4, "text-anchor": "end", "font-size": 11, fill: "#64748b" }, svg); t.textContent = num(v); }
    rows.forEach((r, i) => {
      const x = L + i * bw + bw * 0.14, w = bw * 0.34;
      el("rect", { x, y: Y(r.o), width: w, height: Y(0) - Y(r.o), fill: "#2779c2" }, svg);
      el("rect", { x: x + w + 2, y: Y(r.c), width: w, height: Y(0) - Y(r.c), fill: "#d9673f" }, svg);
      const t = el("text", { x: x + w + 1, y: H - 8, "text-anchor": "middle", "font-size": 11, fill: "#64748b" }, svg); t.textContent = r.y;
    });
  };
  draw(); new ResizeObserver(draw).observe(svg.parentElement);
}
// A plain equirectangular frame for the contiguous US, scaled by the cosine of its middle latitude.
function usProjector(box, W, H, pad = 6) {
  const k = Math.cos(((box.s + box.n) / 2) * Math.PI / 180);
  const s = Math.min((W - 2 * pad) / ((box.e - box.w) * k), (H - 2 * pad) / (box.n - box.s));
  const ox = (W - (box.e - box.w) * k * s) / 2, oy = (H - (box.n - box.s) * s) / 2;
  return (lat, lon) => [ox + (lon - box.w) * k * s, oy + (box.n - lat) * s];
}
function drawRisk(svg, banks, md) {
  const draw = () => {
    const [W, H] = sized(svg); svg.innerHTML = ""; svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
    const P = usProjector(md.box, W, H);
    el("rect", { width: W, height: H, fill: "#d9ecfb", rx: 6 }, svg);
    for (const ring of md.land) el("path", { d: "M" + ring.map(([lo, la]) => P(la, lo).map((v) => v.toFixed(1)).join(",")).join("L") + "Z", fill: "#f8fafc", stroke: "#cbd5e1", "stroke-width": 0.5 }, svg);
    const inBox = (b) => b.lon >= md.box.w && b.lon <= md.box.e && b.lat >= md.box.s && b.lat <= md.box.n;
    for (const b of [...banks].filter(inBox).sort((x, y) => (x.share > 0.6) - (y.share > 0.6) || y.asset - x.asset)) {
      const [x, y] = P(b.lat, b.lon), hot = b.share > 0.6;
      const c = el("circle", { cx: x, cy: y, r: Math.max(2, Math.min(11, Math.sqrt(b.asset / 1e6) * 0.55)), fill: hot ? "#d9673f" : "#2779c2", "fill-opacity": hot ? 0.9 : 0.35, stroke: "#fff", "stroke-width": 0.8, cursor: "pointer" }, svg);
      el("title", {}, c).textContent = `${b.name} (${b.st}) · $${(b.asset / 1e6).toFixed(1)}B · ${Math.round(b.share * 100)}% uninsured`;
      c.addEventListener("click", () => { go("twin"); selectBank(b.cert); });
    }
  };
  draw(); new ResizeObserver(draw).observe(svg.parentElement);
}

// ======================================================================= data sources
const ERD_POS = { quarterly_financials: [20, 20], bank_failure: [20, 300], consumer_complaint: [20, 470],
  institution: [500, 150], branch: [980, 20], structure_event: [980, 330] };
const parseRef = (s) => { const i = s.indexOf("."); return { t: s.slice(0, i), cols: s.slice(i + 1).replace(/[()]/g, "").split(",").map((x) => x.trim()) }; };
async function initSources() {
  const [src, rr] = await Promise.all([get("/api/sources"), get("/api/rules")]);
  const rows = src.database.tables.reduce((a, t) => a + t.rows, 0);
  const disc = rr.joins.filter((j) => j.origin === "discover"), meas = rr.joins.filter((j) => j.origin !== "discover");
  const cov = meas.map((j) => Math.round(j.coverage * 100));
  $("#s-sub").textContent = `One live PostgreSQL database of public FDIC and CFPB records, and the supervisory documents that frame them. The database declares no foreign keys. Discover found ${disc.length} links on its own; we added ${meas.length} joins it did not keep${cov.length ? ` (${Math.min(...cov)}–${Math.max(...cov)}% of rows match)` : ""}.`;
  $("#s-figs").innerHTML = figs([{ v: src.database.tables.length, l: "tables" }, { v: num(rows), l: "rows" }, { v: src.documents.length, l: "supervisory documents" }, { v: "0", l: "foreign keys declared" }]);
  drawErd(src.database.tables, rr.joins);
  openTable("institution");
  const group = (type, title) => { const list = src.documents.filter((d) => d.type === type); return list.length ? `<div class="dg"><h4>${title}</h4>${list.map((d) => `<div class="doc" data-f="${esc(d.file)}"><span class="ext ${d.kind}">${d.kind.toUpperCase()}</span><b>${esc(d.title || d.file)}</b><span>${esc(d.sub || "")}</span></div>`).join("")}</div>` : ""; };
  $("#doc-list").innerHTML = group("supervisory_guidance", "Supervisory guidance") + group("failure_review", "Failure reviews") + group("risk_report", "Risk reports");
  $$(".doc").forEach((e) => e.addEventListener("click", () => openDoc(e.dataset.f)));
  $$("#s-tabs button").forEach((b) => b.addEventListener("click", () => {
    $$("#s-tabs button").forEach((x) => x.classList.toggle("on", x === b));
    $("#s-db").hidden = b.dataset.t !== "db"; $("#s-docs").hidden = b.dataset.t !== "docs";
    if (b.dataset.t === "docs" && !$(".doc.on")) openDoc(src.documents[0].file);
  }));
}
function drawErd(tables, joins) {
  const svg = $("#erd"); svg.innerHTML = "";
  const W = 240, RH = 18, HEAD = 30;
  const used = {};
  for (const j of joins) for (const r of [parseRef(j.from), parseRef(j.to)]) { (used[r.t] ||= new Set()); r.cols.forEach((c) => used[r.t].add(c)); }
  const box = {};
  tables.forEach((t, i) => { const p = ERD_POS[t.name] || [20 + (i % 4) * 300, 700]; const cols = [...new Set([...t.pk, ...(used[t.name] || [])])]; box[t.name] = { x: p[0], y: p[1], cols, t, h: HEAD + 8 + cols.length * RH + (t.columns > cols.length ? RH : 0) }; });
  const H = Math.max(...Object.values(box).map((b) => b.y + b.h)) + 16;
  svg.setAttribute("viewBox", `0 0 1240 ${H}`); svg.style.height = `${H}px`;
  const rowY = (b, c) => b.y + HEAD + 4 + Math.max(0, b.cols.indexOf(c)) * RH + RH / 2;
  const gE = el("g", {}, svg);
  joins.forEach((j, idx) => {
    const a = parseRef(j.from), b = parseRef(j.to), A = box[a.t], B = box[b.t];
    if (!A || !B) return;
    const ya = rowY(A, a.cols[0]), yb = rowY(B, b.cols[0]);
    let d;
    if (Math.abs(A.x - B.x) < 50) { const left = A.x > 620, x = left ? A.x : A.x + W, bow = (left ? -1 : 1) * (36 + (idx % 3) * 16); d = `M${x},${ya} C${x + bow},${ya} ${x + bow},${yb} ${x},${yb}`; }
    else { const right = B.x > A.x, x0 = right ? A.x + W : A.x, x1 = right ? B.x : B.x + W, m = (x0 + x1) / 2; d = `M${x0},${ya} C${m},${ya} ${m},${yb} ${x1},${yb}`; }
    const disc = j.origin === "discover";
    const p = el("path", { d, fill: "none", stroke: disc ? "#2779c2" : "#94a3b8", "stroke-width": 1.5, "stroke-dasharray": disc ? "" : "5 4" }, gE);
    el("title", {}, p).textContent = `${j.from} → ${j.to}\n${num(j.matched)} of ${num(j.rows)} rows resolve (${pct(j.coverage)})\n${disc ? "Mined by ASCEND Discover" : "Measured on the data"}`;
    const end = d.trim().split(" ").pop().split(",");
    el("circle", { cx: end[0], cy: end[1], r: 3, fill: disc ? "#2779c2" : "#94a3b8" }, gE);
  });
  for (const b of Object.values(box)) {
    const g = el("g", { class: "tb", "data-t": b.t.name }, svg);
    el("rect", { class: "bx", x: b.x, y: b.y, width: W, height: b.h, rx: 8, fill: "#fff", stroke: "#e2e8f0" }, g);
    el("path", { d: `M${b.x},${b.y + HEAD} V${b.y + 8} a8,8 0 0 1 8,-8 H${b.x + W - 8} a8,8 0 0 1 8,8 V${b.y + HEAD} Z`, fill: "#eef2ff" }, g);
    el("line", { x1: b.x, x2: b.x + W, y1: b.y + HEAD, y2: b.y + HEAD, stroke: "#e2e8f0" }, g);
    const tt = el("text", { x: b.x + 12, y: b.y + 20, "font-size": 13, "font-weight": 600, fill: "#0f172a" }, g); tt.textContent = b.t.name;
    const tr = el("text", { x: b.x + W - 12, y: b.y + 20, "font-size": 11.5, fill: "#64748b", "text-anchor": "end" }, g); tr.textContent = b.t.name.length > 18 ? num(b.t.rows) : `${num(b.t.rows)} rows`;
    b.cols.forEach((c, i) => {
      const y = b.y + HEAD + 4 + i * RH + 13, key = b.t.pk.includes(c);
      if (key) { const k = el("text", { x: b.x + 12, y, "font-size": 10, "font-weight": 700, fill: "#2779c2" }, g); k.textContent = "PK"; }
      const t = el("text", { x: b.x + 36, y, "font-size": 12, fill: key ? "#0f172a" : "#475569", "font-family": "Consolas, monospace", "font-weight": key ? 600 : 400 }, g); t.textContent = c;
    });
    if (b.t.columns > b.cols.length) { const t = el("text", { x: b.x + 36, y: b.y + HEAD + 4 + b.cols.length * RH + 13, "font-size": 11.5, fill: "#94a3b8" }, g); t.textContent = `${b.t.columns - b.cols.length} more columns`; }
    g.addEventListener("click", () => openTable(b.t.name));
  }
}
async function openTable(name) {
  $$("#erd .tb").forEach((g) => g.classList.toggle("on", g.dataset.t === name));
  const t = await get(`/api/table?name=${encodeURIComponent(name)}`);
  const cols = t.columns.map((c) => c.name);
  $("#table-view").innerHTML = `<div class="tvh"><div><h3>${esc(t.name)}</h3><p>${esc(t.comment || "")}</p></div><span class="muted">${num(t.rows)} rows · ${cols.length} columns · key ${esc(t.pk.join(" + ") || "none declared")} · latest ${t.data.length} rows, live</span></div>
    <div class="tablewrap"><table class="data"><thead><tr>${t.columns.map((c) => `<th class="${t.pk.includes(c.name) ? "k" : ""}" title="${esc(c.type)}">${esc(c.name)}</th>`).join("")}</tr></thead>
    <tbody>${t.data.map((r) => `<tr>${cols.map((c) => (r[c] == null ? `<td class="n">null</td>` : `<td title="${esc(r[c])}">${esc(r[c])}</td>`)).join("")}</tr>`).join("")}</tbody></table></div>`;
}
const DOC_TYPE = { supervisory_guidance: "Supervisory guidance", failure_review: "Failure review", risk_report: "Risk report" };
async function openDoc(file) {
  if (!loaded.sources) { loaded.sources = true; go("sources"); await initSources(); } else go("sources");
  $$("#s-tabs button").forEach((x) => x.classList.toggle("on", x.dataset.t === "docs"));
  $("#s-db").hidden = true; $("#s-docs").hidden = false;
  $$(".doc").forEach((e) => e.classList.toggle("on", e.dataset.f === file));
  const d = await get(`/api/doc?f=${encodeURIComponent(file)}`), r = d.data, gb = d.grounded.institutions || [];
  $("#doc-view").innerHTML = `<h2>${esc(r.title)}</h2><div class="muted">${esc(r.issuer)} · ${esc(r.published)} · ${esc(DOC_TYPE[d.type] || d.type)}</div>
    <div class="facts"><div><span>Pages</span><b>${d.pages || "–"}</b></div><div><span>Expectations</span><b>${r.expectations.length}</b></div><div><span>Banks named</span><b>${r.institutions_named.length}</b></div><div><span>Tables it speaks to</span><b>${d.grounded.tables.length}</b></div></div>
    <div>${d.grounded.tables.map((x) => `<span class="pill blue">${esc(x)}</span>`).join("")}${gb.map((b) => `<span class="pill green">${esc(b.name)} · cert ${esc(b.cert)} in the database</span>`).join("")}</div>
    <p>${esc(r.summary)}</p>
    ${r.ai_relevance ? `<div class="msg bot" style="box-shadow:none;margin:10px 0"><div class="action" style="margin:0"><b>For AI and models</b>${esc(r.ai_relevance)}</div></div>` : ""}
    <div class="cols2"><div><h4>What it finds</h4>${r.themes.map((t) => `<div class="row"><span><span class="pill">${esc(t.theme)}</span></span><span>${esc(t.finding)}</span></div>`).join("")}
      ${r.metrics.length ? `<h4>Figures it cites</h4>${r.metrics.map((m) => `<div class="row"><span class="muted" style="font-size:12.5px">${esc(m.metric)}</span><span><b>${esc(m.value)}</b></span></div>`).join("")}` : ""}</div>
    <div><h4>Expectations on banks</h4>${r.expectations.map((e) => `<div class="row"><span class="code">${esc(e.where || "–")}</span><span>${esc(e.requirement)} <span class="pill">${esc(e.applies_to)}</span></span></div>`).join("")}</div></div>
    <div class="acts">${gb.length ? `<button class="btn" id="d-bank">Open ${esc(gb[0].name)}</button>` : ""}<button class="btn" id="d-graph">Open in knowledge graph</button></div>
    <h4>Original document</h4><iframe src="/files/${encodeURIComponent(d.file)}#view=FitH" title="Original document"></iframe>`;
  $("#doc-view").scrollTop = 0;
  $("#d-bank")?.addEventListener("click", () => { go("twin"); selectBank(gb[0].cert); });
  $("#d-graph")?.addEventListener("click", () => openGraph(`doc:${d.file}`));
}

// ======================================================================= branch map (canvas)
let MD = null, BM = null, mapYear = 2026, mapFilter = null, selectedCert = null, playing = false;
const mapData = async () => (MD ||= await get("/api/map"));
async function initTwin() {
  const md = await mapData();
  const cv = $("#bmap"), B = md.box, k = Math.cos(((B.s + B.n) / 2) * Math.PI / 180);
  const P = (lon, lat) => [(lon - B.w) * k, B.n - lat];
  BM = { cv, ctx: cv.getContext("2d"), view: { x: 0, y: 0, s: 1 }, W: (B.e - B.w) * k, H: B.n - B.s };
  BM.land = md.land.map((ring) => { const p = new Path2D(); ring.forEach(([lo, la], i) => { const [x, y] = P(lo, la); if (i) p.lineTo(x, y); else p.moveTo(x, y); }); p.closePath(); return p; });
  BM.cur = md.branches.map(([lo, la, cert, est]) => { const [x, y] = P(lo, la); return { x, y, cert, est }; });
  BM.ev = md.events.map(([lo, la, cert, yr, open]) => { const [x, y] = P(lo, la); return { x, y, cert, yr, open }; });
  BM.fail = md.failures.map((f) => { const [x, y] = P(f.lon, f.lat); return { ...f, x, y, yr: yearOf(f.date) }; }).filter((f) => f.yr >= 2018);
  const fit = () => { const r = cv.getBoundingClientRect(); const s = Math.min(r.width / BM.W, r.height / BM.H) * 0.98; BM.view = { s, x: (r.width - BM.W * s) / 2, y: (r.height - BM.H * s) / 2 }; drawBM(); };
  BM.fit = fit;
  new ResizeObserver(fit).observe(cv);
  const at = (e) => { const r = cv.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  const zoomAt = (f, mx, my) => { const v = BM.view, ns = Math.max(v.s * 0.8, Math.min(v.s * f, 400)); BM.view = { s: ns, x: mx - (mx - v.x) * (ns / v.s), y: my - (my - v.y) * (ns / v.s) }; drawBM(); };
  cv.addEventListener("wheel", (e) => { e.preventDefault(); const [mx, my] = at(e); zoomAt(e.deltaY < 0 ? 1.25 : 0.8, mx, my); }, { passive: false });
  let drag = null, moved = false;
  cv.addEventListener("mousedown", (e) => { drag = [e.clientX, e.clientY, BM.view.x, BM.view.y]; moved = false; });
  window.addEventListener("mouseup", () => { drag = null; cv.classList.remove("panning"); });
  window.addEventListener("mousemove", (e) => { if (!drag) return; const dx = e.clientX - drag[0], dy = e.clientY - drag[1]; if (Math.abs(dx) + Math.abs(dy) > 4) moved = true; if (!moved) return; cv.classList.add("panning"); BM.view.x = drag[2] + dx; BM.view.y = drag[3] + dy; drawBM(); });
  cv.addEventListener("click", (e) => {
    if (moved) return;
    const [mx, my] = at(e), v = BM.view, wx = (mx - v.x) / v.s, wy = (my - v.y) / v.s, R = 8 / v.s;
    let best = null, bd = R * R;
    for (const f of BM.fail) { const d = (f.x - wx) ** 2 + (f.y - wy) ** 2; if (d < bd * 2) { bd = d; best = f.cert; } }
    if (!best) for (const b of BM.cur) { const d = (b.x - wx) ** 2 + (b.y - wy) ** 2; if (d < bd) { bd = d; best = b.cert; } }
    if (best) selectBank(best);
  });
  const c = () => { const r = cv.getBoundingClientRect(); return [r.width / 2, r.height / 2]; };
  $("#tz-in").addEventListener("click", () => zoomAt(1.5, ...c()));
  $("#tz-out").addEventListener("click", () => zoomAt(0.67, ...c()));
  $("#tz-reset").addEventListener("click", fit);
  cv.addEventListener("dblclick", fit);
  $("#t-year").addEventListener("input", () => setYear(Number($("#t-year").value)));
  $("#t-play").addEventListener("click", play);
  const closed = BM.ev.filter((e) => !e.open).length, opened = BM.ev.filter((e) => e.open).length;
  $("#t-sub").textContent = "Every FDIC-insured branch in the contiguous US at its real position, from the live database. Replay 2018 to 2026: openings, closings and bank failures. Click a branch to open its bank.";
  $("#t-figs").innerHTML = figs([{ v: num(BM.cur.length), l: "branches today" }, { v: num(closed), l: "closed since 2018", cls: "alert" }, { v: num(opened), l: "opened since 2018" }, { v: BM.fail.length, l: "bank failures since 2018" }]);
  setYear(mapYear);
  if (!selectedCert) selectBank(24735);
}
function drawBM() {
  if (!BM) return;
  const { cv, ctx, view: v } = BM, r = cv.getBoundingClientRect(), dpr = window.devicePixelRatio || 1;
  if (cv.width !== Math.round(r.width * dpr) || cv.height !== Math.round(r.height * dpr)) { cv.width = Math.round(r.width * dpr); cv.height = Math.round(r.height * dpr); }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, r.width, r.height);
  ctx.fillStyle = "#d9ecfb"; ctx.fillRect(0, 0, r.width, r.height);
  ctx.save(); ctx.translate(v.x, v.y); ctx.scale(v.s, v.s);
  ctx.fillStyle = "#f8fafc"; ctx.strokeStyle = "#cbd5e1"; ctx.lineWidth = 0.7 / v.s;
  for (const p of BM.land) { ctx.fill(p); ctx.stroke(p); }
  ctx.restore();
  const y = mapYear, F = mapFilter, S = (p) => [p.x * v.s + v.x, p.y * v.s + v.y];
  const dot = (p, r) => { const [x, yy] = S(p); if (x < -5 || yy < -5 || x > r0.width + 5 || yy > r0.height + 5) return; ctx.fillRect(x - r, yy - r, 2 * r, 2 * r); };
  const r0 = r, size = Math.min(2.4, 0.7 + v.s / 40);
  let standing = 0;
  ctx.fillStyle = F ? "rgba(39,121,194,0.16)" : "rgba(39,121,194,0.42)";
  for (const b of BM.cur) if (b.est == null || b.est <= y) { standing++; dot(b, size); }
  for (const e of BM.ev) if (!e.open && e.yr > y) { standing++; dot(e, size); }
  const sel = (cert) => (F && F.certs && F.certs.has(cert)) || cert === selectedCert;
  if (F?.certs || selectedCert) {
    ctx.fillStyle = "#123152";
    for (const b of BM.cur) if ((b.est == null || b.est <= y) && sel(b.cert)) dot(b, size + 1.4);
  }
  let o = 0, cl = 0;
  for (const e of BM.ev) {
    const show = F?.closings ? !e.open && e.yr <= y : e.yr === y;
    if (!show) continue;
    if (e.yr === y) e.open ? o++ : cl++;
    ctx.fillStyle = e.open ? "#1baf7a" : "#d9673f"; dot(e, size + 0.9);
  }
  if (F?.closings) cl = BM.ev.filter((e) => !e.open && e.yr <= y).length;
  let nf = 0;
  const placed = []; // label boxes already drawn, so neighbouring labels step down instead of overlapping
  for (const f of BM.fail) {
    if (f.yr > y) continue; if (f.yr === y) nf++;
    const [x, yy] = S(f), s = f.asset > 1e7 ? 7 : 4.5;
    ctx.save(); ctx.translate(x, yy); ctx.rotate(Math.PI / 4); ctx.fillStyle = "#d9673f"; ctx.strokeStyle = "#fff"; ctx.lineWidth = 1.5;
    ctx.fillRect(-s / 2, -s / 2, s, s); ctx.strokeRect(-s / 2, -s / 2, s, s); ctx.restore();
    if (f.asset > 1e7) {
      const label = f.name.replace(/\b\w+/g, (w) => w[0] + w.slice(1).toLowerCase());
      ctx.font = "600 11px Inter, sans-serif";
      const w = ctx.measureText(label).width; let ly = yy + 4;
      while (placed.some((p) => Math.abs(p.y - ly) < 13 && x + 8 < p.x + p.w && p.x < x + 8 + w)) ly += 13;
      placed.push({ x: x + 8, y: ly, w });
      ctx.lineWidth = 3; ctx.strokeStyle = "rgba(248,250,252,0.9)"; ctx.strokeText(label, x + 8, ly);
      ctx.fillStyle = "#123152"; ctx.fillText(label, x + 8, ly);
    }
  }
  $("#t-state").innerHTML = `In <b>${y}</b>: <b>${num(standing)}</b> branches standing${F?.closings ? `, <b>${num(cl)}</b> closed since 2018` : `, <b>${num(o)}</b> opened, <b>${num(cl)}</b> closed`}${nf ? `, <b>${nf}</b> bank failure${nf > 1 ? "s" : ""}` : ""}.`;
}
function setYear(y) { mapYear = y; $("#t-year").value = y; $("#t-clock").textContent = y; drawBM(); }
function play() {
  playing = !playing;
  $("#t-play").innerHTML = playing ? `<svg viewBox="0 0 24 24"><path d="M7 5h4v14H7zM13 5h4v14h-4z"/></svg>` : `<svg viewBox="0 0 24 24"><path d="M7 5l12 7-12 7z"/></svg>`;
  if (!playing) return;
  let y = mapYear >= 2026 ? 2018 : mapYear;
  const step = () => { if (!playing) return; setYear(y); if (y >= 2026) { playing = false; play(); playing = false; return; } y++; setTimeout(step, 700); };
  step();
}
function showOnMap(filter) {
  mapFilter = filter; go("twin");
  const fb = $("#t-filter"); fb.hidden = false;
  const n = filter.certs ? filter.certs.size : 0;
  fb.innerHTML = `<span>Showing <b>${esc(filter.label)}</b>${n ? `: ${num(n)} bank${n > 1 ? "s" : ""}, their branches in dark blue` : ": every closing since 2018"}</span><button>Clear</button>`;
  fb.querySelector("button").addEventListener("click", () => { mapFilter = null; fb.hidden = true; drawBM(); });
  if (filter.closings) setYear(2026); else drawBM();
}
const bnFmt = (k) => (k == null ? "–" : k >= 1e9 ? `$${(k / 1e9).toFixed(2)}T` : k >= 1e6 ? `$${(k / 1e6).toFixed(1)}B` : `$${Math.round(k / 1e3)}M`);
async function selectBank(cert) {
  selectedCert = Number(cert); drawBM();
  const a = await get(`/api/bank?cert=${encodeURIComponent(cert)}`);
  if (a.error) return;
  const last = a.fin[a.fin.length - 1] || {}, share = last.dep ? last.depunins / last.dep : null;
  const opened = a.events.reduce((s, r) => s + r.opened, 0), closed = a.events.reduce((s, r) => s + r.closed, 0);
  const title = (s) => String(s).replace(/\b\w+/g, (w) => w[0] + w.slice(1).toLowerCase());
  $("#asset").innerHTML = `<div class="ah"><h2>${esc(a.name)}</h2><p>${esc(a.city)}, ${esc(a.stalp)} · ${esc(a.regagnt)} · ${a.active ? "active" : `inactive${a.endefymd ? " since " + esc(a.endefymd) : ""}`}${a.namehcr ? ` · ${esc(title(a.namehcr))}` : ""}</p></div>
    <div class="mini"><div><span>Assets</span><b>${bnFmt(last.asset ?? a.asset)}</b></div><div><span>Deposits</span><b>${bnFmt(last.dep ?? a.dep)}</b></div><div><span>Uninsured</span><b style="color:${share > 0.6 ? "var(--red)" : "var(--ink)"}">${share == null ? "–" : pct(share)}</b></div>
      <div><span>Branches</span><b>${num(a.branches.n)}</b></div><div><span>Opened since 2018</span><b>${num(opened)}</b></div><div><span>Closed since 2018</span><b style="color:${closed > opened ? "var(--red)" : "var(--ink)"}">${num(closed)}</b></div></div>
    ${a.failure ? `<div class="filter" style="margin-top:10px"><span>Failed <b>${esc(a.failure.faildate)}</b> · ${bnFmt(a.failure.qbfasset)} in assets · cost to the insurance fund ${bnFmt(a.failure.cost)}${a.failure.bidname ? ` · acquired by ${esc(title(a.failure.bidname))}` : ""}</span></div>` : ""}
    ${a.fin.length ? `<h3>Uninsured share of deposits, by quarter</h3><div class="fin"><svg id="a-share"></svg></div><div class="muted" style="font-size:12px">${esc(String(a.fin[0].d).slice(0, 7))} to ${esc(String(last.d).slice(0, 7))} · dashed line at 60%</div>
      <h3>Total assets</h3><div class="fin"><svg id="a-asset"></svg></div>` : ""}
    ${a.complaints.length ? `<h3>Consumer complaints · ${num(a.complaints.reduce((s, r) => s + r.n, 0))}</h3>${a.complaints.slice(0, 5).map((r) => `<div class="row"><span><b>${num(r.n)}</b></span><span>${esc(r.product)}${r.late ? ` <span class="pill red">${num(r.late)} late</span>` : ""}</span></div>`).join("")}<div class="muted" style="font-size:12px">CFPB company "${esc(a.company)}", matched to this bank by name</div>` : ""}
    ${a.docs.length ? `<h3>Named in</h3>${a.docs.map((d) => `<div class="inv" data-f="${esc(d.file)}"><b>${esc(d.title)}</b><small>${esc(d.published)}</small></div>`).join("")}` : ""}
    ${a.trace.length ? `<h3>In Discover's processes</h3><div class="plist">${a.trace.map((t) => `<div data-p="${esc(t.type)}"><span>${esc(procName(t.type))}</span><span class="muted">${num(t.cases)} case${t.cases > 1 ? "s" : ""} →</span></div>`).join("")}</div>` : ""}
    <div class="acts"><button class="btn" id="a-graph">Knowledge graph</button><button class="btn primary" id="a-ask">Ask about this bank</button></div>`;
  $$("#asset .inv").forEach((e) => e.addEventListener("click", () => openDoc(e.dataset.f)));
  $$("#asset [data-p]").forEach((e) => e.addEventListener("click", () => openProcessView(e.dataset.p)));
  $("#a-graph").addEventListener("click", () => openGraph(`bank:${a.cert}`));
  $("#a-ask").addEventListener("click", () => { go("ask"); askQ(`Give me the risk picture of ${a.name} (FDIC cert ${a.cert}): deposit base, uninsured share and its trend, branch network changes, and anything the supervisory documents or complaints say about it.`); });
  if (a.fin.length) {
    line($("#a-share"), a.fin.map((f) => (f.dep ? f.depunins / f.dep : null)), { ref: 0.6, max: 1, color: "#d9673f" });
    line($("#a-asset"), a.fin.map((f) => f.asset), { color: "#2779c2" });
  }
}
function line(svg, vals, { ref = null, max = null, color }) {
  const W = 340, H = 70, n = vals.length; svg.setAttribute("viewBox", `0 0 ${W} ${H}`); svg.innerHTML = "";
  const m = max ?? Math.max(...vals.filter((v) => v != null)) ?? 1, Y = (v) => H - 6 - (v / (m || 1)) * (H - 12), X = (i) => (i / Math.max(1, n - 1)) * (W - 4) + 2;
  if (ref != null) el("line", { x1: 0, x2: W, y1: Y(ref), y2: Y(ref), stroke: "#d9673f", "stroke-dasharray": "4 4", "stroke-width": 1 }, svg);
  let d = "", pen = false;
  vals.forEach((v, i) => { if (v == null) { pen = false; return; } d += `${pen ? "L" : "M"}${X(i).toFixed(1)},${Y(v).toFixed(1)}`; pen = true; });
  el("path", { d, fill: "none", stroke: color, "stroke-width": 1.8 }, svg);
}

// ======================================================================= process & what-if
let PR = null, PS = null, SIM = { from: null, to: null, cut: 50 }, PM = null, mode = "freq";
async function initProcess() {
  if (!LB.activities || !Object.keys(LB.activities).length) LB = await get("/api/labels");
  const r = await get("/api/processes"); PR = r.processes;
  $("#p-list").innerHTML = PR.map((p) => `<button data-t="${esc(p.type)}">${esc(procName(p.type))}<small>${num(p.cases)}</small></button>`).join("");
  $$("#p-list button").forEach((b) => b.addEventListener("click", () => openProcess(b.dataset.t)));
  $$("#p-mode button").forEach((b) => b.addEventListener("click", () => { mode = b.dataset.m; $$("#p-mode button").forEach((x) => x.classList.toggle("on", x === b)); drawMap(); }));
  $("#p-var").addEventListener("input", () => { buildModel(); drawMap(); renderSim(); });
  $("#p-play").addEventListener("click", toggleReplay);
  initMapZoom();
  if (PR.length) await openProcess((PR.find((p) => p.type === LB.default_process) || PR[0]).type);
}
async function openProcessView(type) { if (!loaded.process) { loaded.process = true; go("process"); await initProcess(); } else go("process"); openProcess(type); }
async function openProcess(type) {
  stopReplay();
  $$("#p-list button").forEach((b) => b.classList.toggle("on", b.dataset.t === type));
  PS = await get(`/api/process?type=${encodeURIComponent(type)}`);
  // Variants from Discover's cases: the order of activities, repeats of one step collapsed.
  const byVar = new Map();
  for (const c of PS.cases_list) {
    const seq = []; for (const [a] of c.ev) if (seq[seq.length - 1] !== a) seq.push(a);
    const k = seq.join("›"); (byVar.get(k) || byVar.set(k, { seq, cases: [] }).get(k)).cases.push(c);
  }
  PS.vars = [...byVar.values()].sort((a, b) => b.cases.length - a.cases.length);
  const slider = $("#p-var"); slider.max = PS.vars.length; slider.value = PS.vars.length; // every path by default
  SIM = { from: null, to: null, cut: 50 };
  buildModel();
  // Default selection: of the steps most cases go through, the one that holds the most waiting.
  // (A step only a minority takes, such as a cancellation years later, is not the workflow.)
  // A repeat of one activity (a monthly report after the last) is not a step between two activities.
  const steps = [...PM.edges.values()].filter((e) => e.from !== "▶" && e.to !== "■" && e.from !== e.to);
  const worst = steps.filter((e) => e.cases >= PM.cases.length / 2).sort((a, b) => b.totalWait - a.totalWait)[0]
    || steps.sort((a, b) => b.cases - a.cases)[0];
  if (worst) { SIM.from = worst.from; SIM.to = worst.to; }
  const cyc = PS.cases_list.map((c) => c.ev[c.ev.length - 1][1] - c.ev[0][1]).filter((x) => x > 0);
  const p = LB.processes[type] || {};
  $("#p-title").textContent = procName(type);
  $("#p-sub").textContent = `${p.purpose ? p.purpose.replace(/\.$/, "") + ". " : ""}${PS.by === "built" ? `Built from the database's own event dates, one case per ${PS.grain || "record"}.` : "Mined by Discover from the database's own timestamps, with no process model given to it."}${PS.sampled ? ` Map and what-if drawn from a sample of ${num(PS.cases_list.length)} of ${num(PS.sampled)} cases.` : ""}`;
  $("#p-figs").innerHTML = figs([{ v: num(PS.cases), l: "cases" }, { v: dur(median(cyc)), l: "median cycle" }, { v: dur(quant(cyc, 0.9)), l: "slowest 10% take" }]);
  drawMap(); renderSim();
}
function buildModel() {
  const k = Number($("#p-var").value);
  const vars = PS.vars.slice(0, k);
  const cases = vars.flatMap((v) => v.cases);
  $("#p-var-l").textContent = `${k} of ${PS.vars.length} · ${pct(cases.length / PS.cases_list.length)} of cases`;
  const acts = new Map(), edges = new Map();
  const edge = (f, t) => { const key = `${f}|${t}`; return edges.get(key) || edges.set(key, { from: f, to: t, n: 0, cases: 0, waits: [], totalWait: 0 }).get(key); };
  for (const c of cases) {
    const ev = c.ev;
    edge("▶", ev[0][0]).n++;
    const seen = new Set();
    ev.forEach(([a], i) => { acts.set(a, (acts.get(a) || 0) + 1); if (i) { const e = edge(ev[i - 1][0], a); e.n++; if (!seen.has(e)) { seen.add(e); e.cases++; } const w = ev[i][1] - ev[i - 1][1]; e.waits.push(w); e.totalWait += w; } });
    edge(ev[ev.length - 1][0], "■").n++;
  }
  for (const e of edges.values()) e.med = median(e.waits);
  PM = { cases, acts, edges };
}
function drawMap() {
  const svg = $("#pmap"); svg.innerHTML = "";
  const g = new dagre.graphlib.Graph(); g.setGraph({ rankdir: "TB", nodesep: 46, ranksep: 58, marginx: 30, marginy: 24 }); g.setDefaultEdgeLabel(() => ({}));
  g.setNode("▶", { width: 22, height: 22 }); g.setNode("■", { width: 22, height: 22 });
  for (const a of PM.acts.keys()) g.setNode(a, { width: 214, height: 46 });
  for (const e of PM.edges.values()) if (e.from !== e.to) g.setEdge(e.from, e.to);
  dagre.layout(g);
  const W = g.graph().width, H = g.graph().height;
  // Keep the view while only the selection changes; fit again for a new process, path count or mode.
  const key = `${PS.type}|${$("#p-var").value}|${mode}`;
  PZ.W = W; PZ.H = H; PZ.start = g.node("▶"); PZ.focus = (SIM.from && g.node(SIM.from)) || PZ.start;
  if (PZ.key !== key) { PZ.key = key; openView(); } else setVB();
  const defs = el("defs", {}, svg);
  for (const [id, c] of [["ah", "#94a3b8"], ["ahr", "#d9673f"], ["ahb", "#2779c2"]]) { const m = el("marker", { id, viewBox: "0 0 10 10", refX: 9, refY: 5, markerWidth: 10, markerHeight: 10, markerUnits: "userSpaceOnUse", orient: "auto" }, defs); el("path", { d: "M0,0 L10,5 L0,10 z", fill: c }, m); }
  const maxN = Math.max(...[...PM.edges.values()].map((e) => e.n)), maxW = Math.max(1, ...[...PM.edges.values()].map((e) => e.med || 0));
  PM.paths = new Map();
  const gE = el("g", {}, svg), gL = el("g", {}, svg);
  for (const e of PM.edges.values()) {
    if (e.from === e.to) continue;
    const pts = g.edge(e.from, e.to)?.points; if (!pts) continue;
    let d = `M${pts[0].x},${pts[0].y}`;
    for (let i = 1; i < pts.length - 1; i++) { const m = { x: (pts[i].x + pts[i + 1].x) / 2, y: (pts[i].y + pts[i + 1].y) / 2 }; d += ` Q${pts[i].x},${pts[i].y} ${m.x},${m.y}`; }
    d += ` L${pts[pts.length - 1].x},${pts[pts.length - 1].y}`;
    const sel = e.from === SIM.from && e.to === SIM.to, heat = (e.med || 0) / maxW;
    const color = sel ? "#2779c2" : mode === "wait" && e.from !== "▶" && e.to !== "■" ? `rgb(${Math.round(190 + 39 * heat)},${Math.round(196 - 144 * heat)},${Math.round(208 - 177 * heat)})` : "#94a3b8";
    const p = el("path", { class: "tr", d, fill: "none", stroke: color, "stroke-width": 1.4 + (9 * e.n) / maxN, "stroke-linecap": "round", "marker-end": `url(#${sel ? "ahb" : mode === "wait" && heat > 0.5 ? "ahr" : "ah"})`, opacity: sel ? 1 : e.n >= maxN * 0.02 ? 0.85 : 0.3 }, gE);
    el("title", {}, p).textContent = `${actName(e.from)} → ${actName(e.to)}\n${num(e.n)} times · median wait ${e.waits.length ? dur(e.med) : "–"}\nClick for a what-if on this step`;
    if (e.from !== "▶" && e.to !== "■") p.addEventListener("click", () => { SIM.from = e.from; SIM.to = e.to; drawMap(); renderSim(); });
    PM.paths.set(`${e.from}|${e.to}`, p);
    if (e.from !== "▶" && e.to !== "■" && e.n >= maxN * 0.03) {
      const L = p.getTotalLength(), pt = p.getPointAtLength(L / 2);
      const t = el("text", { x: pt.x + 8, y: pt.y + 4, "font-size": 12, "font-weight": sel ? 700 : 500, fill: sel ? "#2779c2" : mode === "wait" && heat > 0.5 ? "#b5502c" : "#475569", "paint-order": "stroke", stroke: "#f8fafc", "stroke-width": 4 }, gL);
      t.textContent = mode === "wait" ? dur(e.med) : num(e.n);
    }
  }
  for (const id of ["▶", "■"]) { const n = g.node(id); el("circle", { cx: n.x, cy: n.y, r: 10, fill: id === "▶" ? "#0f172a" : "#fff", stroke: "#0f172a", "stroke-width": 2 }, svg); }
  const maxA = Math.max(...PM.acts.values());
  for (const [a, n] of PM.acts) {
    const p = g.node(a), x = p.x - 107, y = p.y - 23;
    const grp = el("g", { class: "act" }, svg);
    el("rect", { x, y, width: 214, height: 46, rx: 8, fill: "#fff", stroke: a === SIM.from || a === SIM.to ? "#2779c2" : "#cbd5e1", "stroke-width": a === SIM.from || a === SIM.to ? 1.8 : 1 }, grp);
    el("rect", { x, y: y + 42, width: Math.max(4, (214 * n) / maxA), height: 4, fill: "#2779c2", opacity: 0.85, rx: 2 }, grp);
    const t = el("text", { x: x + 12, y: y + 19, "font-size": 13, "font-weight": 600, fill: "#0f172a" }, grp); const nm = actName(a); t.textContent = nm.length > 28 ? nm.slice(0, 27) + "…" : nm;
    const s = el("text", { x: x + 12, y: y + 35, "font-size": 11.5, fill: "#64748b" }, grp); s.textContent = `${num(n)} events`;
    el("title", {}, grp).textContent = `${nm}\n${a}\nClick to see these assets on the estate map`;
    grp.addEventListener("click", () => twinFor((c) => c.ev.some(([x2]) => x2 === a), nm));
  }
  PM.tokens = el("g", {}, svg);
}
// Zoom and pan for the process map: the SVG fills its panel and the viewBox moves.
const PZ = { key: null, W: 1, H: 1, vb: [0, 0, 1, 1], drag: null, moved: false };
function setVB() { $("#pmap").setAttribute("viewBox", PZ.vb.map((v) => v.toFixed(1)).join(" ")); }
function fitMap() {
  const r = $(".pmap").getBoundingClientRect();
  if (!r.width || !r.height) return; // hidden view: refit when it is shown again
  const ar = r.width / r.height;
  let w = PZ.W, h = PZ.H;
  if (w / h > ar) h = w / ar; else w = h * ar; // the whole map, centred, at the panel's shape
  PZ.vb = [(PZ.W - w) / 2, (PZ.H - h) / 2, w, h]; setVB();
}
// A large map opens readable, on the step the what-if has selected; Fit shows all of it.
const FIT_IF_SCALE = 0.55, OPEN_SCALE = 0.75; // fit when the whole map reads at 55% or more
function openView() {
  const r = $(".pmap").getBoundingClientRect();
  if (!r.width || !r.height) return;
  if (Math.min(r.width / PZ.W, r.height / PZ.H) >= FIT_IF_SCALE || !PZ.focus) return fitMap();
  const w = r.width / OPEN_SCALE, h = r.height / OPEN_SCALE;
  const f = PZ.focus;
  PZ.vb = [Math.max(0, Math.min(PZ.W - w, f.x - w / 2)), Math.max(-20, Math.min(PZ.H - h, f.y - h / 3)), w, h]; setVB();
}
function zoomMap(f, cx, cy) {
  const [x, y, w, h] = PZ.vb, r = $(".pmap").getBoundingClientRect();
  const max = Math.max(PZ.W, PZ.H) * 1.6, min = Math.min(max, r.width / 2.2);
  const nw = Math.min(max, Math.max(min, w * f)), k = nw / w;
  cx ??= x + w / 2; cy ??= y + h / 2;
  PZ.vb = [cx - (cx - x) * k, cy - (cy - y) * k, nw, h * k]; setVB();
}
function initMapZoom() {
  const svg = $("#pmap");
  svg.setAttribute("preserveAspectRatio", "xMidYMid meet");
  const toMap = (e) => { const r = svg.getBoundingClientRect(), [x, y, w, h] = PZ.vb; return [x + ((e.clientX - r.left) / r.width) * w, y + ((e.clientY - r.top) / r.height) * h]; };
  svg.addEventListener("wheel", (e) => { e.preventDefault(); const [cx, cy] = toMap(e); zoomMap(e.deltaY < 0 ? 0.82 : 1.22, cx, cy); }, { passive: false });
  svg.addEventListener("mousedown", (e) => { PZ.drag = [e.clientX, e.clientY, ...PZ.vb]; PZ.moved = false; });
  window.addEventListener("mousemove", (e) => {
    if (!PZ.drag) return;
    const [sx, sy, x, y, w, h] = PZ.drag, r = svg.getBoundingClientRect(), dx = e.clientX - sx, dy = e.clientY - sy;
    if (Math.abs(dx) + Math.abs(dy) > 4) PZ.moved = true;
    if (!PZ.moved) return;
    const s = Math.max(w / r.width, h / r.height); // meet: one screen pixel is this many map units
    PZ.vb = [x - dx * s, y - dy * s, w, h]; setVB(); svg.classList.add("panning");
  });
  window.addEventListener("mouseup", () => { PZ.drag = null; svg.classList.remove("panning"); });
  svg.addEventListener("click", (e) => { if (PZ.moved) { e.stopPropagation(); e.preventDefault(); PZ.moved = false; } }, true); // a drag is not a click
  $("#pz-in").addEventListener("click", () => zoomMap(0.75));
  $("#pz-out").addEventListener("click", () => zoomMap(1.33));
  $("#pz-fit").addEventListener("click", fitMap);
  new ResizeObserver(() => { if (PZ.key) fitMap(); }).observe($(".pmap"));
}
// What-if: shorten the wait on one step for every case that takes it, recompute cycle times.
function simulate() {
  const before = [], after = [];
  let affected = 0, saved = 0;
  for (const c of PM.cases) {
    const ev = c.ev, span = ev[ev.length - 1][1] - ev[0][1];
    let cut = 0;
    for (let i = 1; i < ev.length; i++) if (ev[i - 1][0] === SIM.from && ev[i][0] === SIM.to) cut += (ev[i][1] - ev[i - 1][1]) * SIM.cut / 100;
    if (cut > 0) affected++;
    saved += cut; before.push(span); after.push(span - cut);
  }
  return { before, after, affected, saved };
}
function renderSim() {
  const box = $("#sim");
  if (!SIM.from) { box.innerHTML = `<h3>What-if</h3><p class="muted">Click a step on the map to see what shortening it would do.</p>`; return; }
  const e = PM.edges.get(`${SIM.from}|${SIM.to}`);
  const s = simulate();
  const mb = median(s.before), ma = median(s.after), pb = quant(s.before, 0.9), pa = quant(s.after, 0.9);
  const totalWait = [...PM.edges.values()].reduce((a, x) => a + x.totalWait, 0);
  box.innerHTML = `<h3>What-if</h3>
    <div class="simsel"><b>${esc(actName(SIM.from))} → ${esc(actName(SIM.to))}</b><span>${num(e?.n || 0)} times · median wait ${dur(e?.med || 0)} · ${pct((e?.totalWait || 0) / Math.max(1, totalWait))} of all waiting</span></div>
    <div class="slider"><label for="sim-cut"><span>Shorten this wait by</span><b>${SIM.cut}%</b></label><input type="range" id="sim-cut" min="0" max="90" step="5" value="${SIM.cut}"></div>
    <div class="big">${mb > ma ? "−" : ""}${dur(Math.abs(mb - ma))}</div><div class="muted">off the median ${esc(procName(PS.type).toLowerCase())} cycle</div>
    <div class="cmp"><span></span><span class="muted" style="font-size:12px">now</span><span class="muted" style="font-size:12px">with change</span>
      <span>Median cycle</span><b>${dur(mb)}</b><b class="after">${dur(ma)}</b>
      <span>Slowest 10% take</span><b>${dur(pb)}</b><b class="after">${dur(pa)}</b>
      <span>Cases affected</span><b>${num(s.affected)}</b><b class="after">${pct(s.affected / Math.max(1, s.before.length))}</b>
      <span>Waiting removed</span><b></b><b class="after">${num(Math.round(s.saved / (365.25 * DAY)))} yr</b></div>
    <h3>Cycle time distribution</h3><div class="hist"><svg id="sim-hist"></svg></div>
    <div class="key" style="margin-top:4px"><i class="sw" style="background:#cbd5e1"></i>now<i class="sw" style="background:#2779c2"></i>with change</div>
    ${PS.cases_list.some((c) => c.banks.length) ? `<div class="acts"><button class="btn" id="sim-twin">Show the banks behind these cases on the map</button></div>` : ""}`;
  $("#sim-cut").addEventListener("input", (ev) => { SIM.cut = Number(ev.target.value); renderSim(); });
  $("#sim-twin")?.addEventListener("click", () => twinFor((c) => c.ev.some(([a], i) => i && c.ev[i - 1][0] === SIM.from && a === SIM.to), `${actName(SIM.from)} → ${actName(SIM.to)}`));
  hist($("#sim-hist"), s.before, s.after);
}
function hist(svg, b, a) {
  const W = 340, H = 130, B = 18, bins = 24;
  svg.setAttribute("viewBox", `0 0 ${W} ${H}`); svg.innerHTML = "";
  const lo = Math.log10(Math.max(DAY, Math.min(...b, ...a.filter((x) => x > 0)))), hi = Math.log10(Math.max(...b));
  const count = (arr) => { const c = new Array(bins).fill(0); for (const x of arr) { if (x <= 0) continue; const i = Math.min(bins - 1, Math.max(0, Math.floor(((Math.log10(x) - lo) / (hi - lo || 1)) * bins))); c[i]++; } return c; };
  const cb = count(b), ca = count(a), max = Math.max(...cb, ...ca), bw = W / bins;
  cb.forEach((n, i) => el("rect", { x: i * bw + 1, y: H - B - (n / max) * (H - B - 4), width: bw - 2, height: (n / max) * (H - B - 4), fill: "#cbd5e1" }, svg));
  el("path", { d: ca.map((n, i) => `${i ? "L" : "M"}${i * bw + bw / 2},${H - B - (n / max) * (H - B - 4)}`).join(""), fill: "none", stroke: "#2779c2", "stroke-width": 2 }, svg);
  for (const f of [0, 0.5, 1]) { const t = el("text", { x: Math.min(W - 2, Math.max(2, f * W)), y: H - 4, "font-size": 10.5, fill: "#64748b", "text-anchor": f === 0 ? "start" : f === 1 ? "end" : "middle" }, svg); t.textContent = dur(10 ** (lo + f * (hi - lo))); }
}
function twinFor(pred, label) {
  const set = { certs: new Set(), label: `${procName(PS.type)}: ${label}` };
  for (const c of PS.cases_list) if (pred(c)) c.banks.forEach((x) => set.certs.add(x));
  showOnMap(set);
}
// Replay: every case moves along the map in real time order; with a change, the shortened step plays faster.
let RP = null;
function stopReplay() { if (RP) { RP.on = false; RP = null; } $("#p-play").innerHTML = `<svg viewBox="0 0 24 24"><path d="M7 5l12 7-12 7z"/></svg>`; if (PM?.tokens) PM.tokens.innerHTML = ""; }
function toggleReplay() {
  if (RP) return stopReplay();
  const cases = PM.cases.map((c) => { let cut = 0; return c.ev.map(([a, t], i) => { if (i && c.ev[i - 1][0] === SIM.from && a === SIM.to) cut += (t - c.ev[i - 1][1]) * SIM.cut / 100; return [a, t - cut]; }); });
  const t0 = Math.min(...cases.map((e) => e[0][1])), t1 = Math.max(...cases.map((e) => e[e.length - 1][1]));
  RP = { on: true, t: t0, last: performance.now() };
  $("#p-play").innerHTML = `<svg viewBox="0 0 24 24"><path d="M7 5h4v14H7zM13 5h4v14h-4z"/></svg>`;
  const lens = new Map([...PM.paths].map(([k, p]) => [k, p.getTotalLength()]));
  const frame = (now) => {
    if (!RP || !RP.on) return;
    RP.t += ((now - RP.last) / 1000) * ((t1 - t0) / 40); RP.last = now;
    if (RP.t >= t1) { stopReplay(); return; }
    const g = PM.tokens; g.innerHTML = ""; let open = 0, done = 0;
    for (const ev of cases) {
      if (RP.t < ev[0][1]) continue;
      if (RP.t >= ev[ev.length - 1][1]) { done++; continue; }
      open++;
      let i = 0; while (i < ev.length - 1 && ev[i + 1][1] <= RP.t) i++;
      const key = `${ev[i][0]}|${ev[i + 1][0]}`, p = PM.paths.get(key); if (!p) continue;
      const f = Math.min(1, (RP.t - ev[i][1]) / Math.max(1, ev[i + 1][1] - ev[i][1])), pt = p.getPointAtLength(f * lens.get(key));
      el("circle", { cx: pt.x, cy: pt.y, r: 4, fill: ev[i][0] === SIM.from && ev[i + 1][0] === SIM.to ? "#2779c2" : "#0f172a", "fill-opacity": 0.55 }, g);
    }
    $("#p-prog").style.width = `${((RP.t - t0) / (t1 - t0)) * 100}%`;
    $("#p-clock").textContent = new Date(RP.t).toISOString().slice(0, 7);
    $("#p-wip").textContent = `${num(open)} in progress · ${num(done)} complete${SIM.cut ? ` · with ${SIM.cut}% shorter wait` : ""}`;
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}

// ======================================================================= rules
async function initRules() {
  const r = await get("/api/rules");
  // Business rules (the order and course of events) lead; column-level dependencies are folded away.
  let showAll = false;
  const all = r.rules, business = all.filter((x) => x.level === "business");
  const dq = business.filter((x) => x.violations > 0).sort((a, b) => b.violations - a.violations);
  $("#dq").innerHTML = dq.length ? `<div class="ph"><h3>Data quality: ${num(dq.reduce((a, x) => a + x.violations, 0))} records break a rule the rest of the data follows</h3></div>
    ${dq.map((x) => `<div class="rule dqr"><div class="t">${esc(x.text)}</div><div class="n"><b>${num(x.violations)}</b> record${x.violations > 1 ? "s" : ""} · <span class="code">${esc((x.tables || [])[0] || "")}</span></div></div>`).join("")}` : "";
  $("#dq").hidden = !dq.length;
  $("#r-sub").textContent = `Rules that hold in the data. None of them is declared in the database.`;
  $("#r-figs").innerHTML = figs([{ v: business.length, l: "business rules" }, { v: all.length - business.length, l: "column-level rules" }]);
  const draw = () => {
    const f = $("#r-q").value.toLowerCase();
    const groups = {};
    for (const x of showAll ? all : business) { const t = (x.tables || [])[0] || "other"; (groups[t] ||= []).push(x); }
    $("#r-list").innerHTML = Object.entries(groups).sort((a, b) => b[1].length - a[1].length).map(([t, list]) => {
      const vis = list.filter((x) => !f || `${x.text} ${t} ${(x.columns || []).join(" ")}`.toLowerCase().includes(f));
      if (!vis.length) return "";
      return `<div class="rg"><h3>${esc(t)}<small>${vis.length} rule${vis.length > 1 ? "s" : ""}</small></h3>${vis.map((x) =>
        `<div class="rule"><div class="t">${esc(x.text)}</div><div class="c">${(x.columns || []).map((c) => `<span class="code">${esc(c)}</span>`).join(" ")}${x.violations ? ` <span class="m">· ${num(x.violations)} ${x.violations > 1 ? "records break" : "record breaks"} it</span>` : ""}</div></div>`).join("")}</div>`;
    }).join("") + `<button class="btn" id="r-all">${showAll ? "Show business rules only" : `Show the ${all.length - business.length} column-level rules too`}</button>`;
    $("#r-all").onclick = () => { showAll = !showAll; draw(); };
  };
  $("#r-q").addEventListener("input", draw);
  draw();
}

// ======================================================================= context graph (live, WebGL)
const KIND = { bank: ["#4ea3e6", "Bank"], holding: ["#b7dbf7", "Holding company"], state: ["#94a3b8", "State"], failure: ["#eb6834", "Failure"],
  company: ["#9085e9", "Complaint company"], product: ["#eda100", "Product"], issue: ["#e87ba4", "Complaint issue"], document: ["#1baf7a", "Document"], expectation: ["#7ed957", "Expectation"], table: ["#7a93ad", "Table"] };
let GX = null;
// Hover label on the navy stage: a navy chip with white text (sigma draws a white one by default).
function drawHover(ctx, d, st) {
  const size = st.labelSize, label = d.label; if (!label) return;
  ctx.font = `600 ${size}px Inter, Segoe UI, sans-serif`;
  const w = ctx.measureText(label).width, x = d.x + d.size + 6, y = d.y;
  ctx.fillStyle = "rgba(12,32,56,0.95)"; ctx.strokeStyle = "rgba(134,194,241,0.6)"; ctx.lineWidth = 1;
  ctx.beginPath(); ctx.roundRect(x - 6, y - size / 2 - 6, w + 12, size + 12, 6); ctx.fill(); ctx.stroke();
  ctx.fillStyle = "#ffffff"; ctx.fillText(label, x, y + size / 3);
  ctx.beginPath(); ctx.arc(d.x, d.y, d.size + 2, 0, Math.PI * 2); ctx.strokeStyle = "#86c2f1"; ctx.lineWidth = 2; ctx.stroke();
}
async function initGraph() {
  const data = await get("/api/graph/full");
  const { Graph, Sigma, FA2Layout, forceAtlas2 } = window.GraphStack;
  const G = new Graph({ type: "undirected" });
  // Start from the settled layout as built (build/layout.js). The live layout is off until someone turns it on or drags a node.
  for (const n of data.nodes) G.addNode(n.id, { x: n.x, y: n.y, size: Math.min(16, 2.2 + Math.sqrt(n.d) * 1.15), color: (KIND[n.k] || ["#888"])[0], label: n.l, kind: n.k, props: n.p || {} });
  for (const [s, t, type, via] of data.edges) { const a = data.nodes[s].id, b = data.nodes[t].id; if (!G.hasEdge(a, b)) G.addEdge(a, b, { type: "line", rel: type, via, size: 0.7, color: "rgba(134,194,241,0.26)" }); }
  const counts = {}; G.forEachNode((_, a) => (counts[a.kind] = (counts[a.kind] || 0) + 1));
  $("#g-sub").textContent = `${num(G.order)} nodes and ${num(G.size)} relationships: every active bank and every failure since 2000, their states and holding companies, the companies consumers complain about with their products and issues, and the supervisory documents with the banks they name and what they expect. Drag a node, hover to trace its links, search to fly to it.`;
  const hiddenKinds = new Set();
  $("#g-kinds").innerHTML = Object.entries(KIND).filter(([k]) => counts[k]).map(([k, [c, n]]) => `<button data-k="${k}"><i style="background:${c}"></i>${n}<span>${num(counts[k])}</span></button>`).join("") + `<button id="g-live"><i style="background:#4ea3e6"></i>Live layout<span>off</span></button>`;
  const st = { hover: null, sel: null, nb: new Set() };
  const R = new Sigma(G, $("#gcanvas"), {
    labelColor: { color: "#e8f2fc" }, labelSize: 12, labelFont: "Inter, Segoe UI, sans-serif", labelWeight: "500", labelRenderedSizeThreshold: 9,
    defaultEdgeColor: "rgba(134,194,241,0.26)", zIndex: true, allowInvalidContainer: true, hoverRenderer: drawHover, minCameraRatio: 0.03, maxCameraRatio: 4,
    nodeReducer: (n, a) => {
      const r = { ...a };
      if (hiddenKinds.has(a.kind)) { r.hidden = true; return r; }
      const focus = st.hover || st.sel;
      if (focus) {
        if (n === focus) { r.highlighted = true; r.zIndex = 2; r.size = a.size * 1.5; r.forceLabel = true; }
        else if (st.nb.has(n)) { r.zIndex = 1; r.forceLabel = st.nb.size < 40; }
        else { r.color = "#24527f"; r.size = Math.max(1.5, a.size * 0.55); r.label = ""; r.zIndex = 0; } // background: small and faint
      }
      return r;
    },
    edgeReducer: (e, a) => {
      const r = { ...a }, focus = st.hover || st.sel;
      const [s, t] = G.extremities(e);
      if (hiddenKinds.has(G.getNodeAttribute(s, "kind")) || hiddenKinds.has(G.getNodeAttribute(t, "kind"))) { r.hidden = true; return r; }
      if (focus) { if (s === focus || t === focus) { r.color = "#b7dbf7"; r.size = 1.4; r.zIndex = 1; } else r.hidden = true; } // the renderer ignores alpha, so unrelated links are hidden, not faded
      return r;
    },
  });
  const setFocus = (n) => { st.nb = n ? new Set(G.neighbors(n)) : new Set(); R.refresh(); };
  R.on("enterNode", ({ node }) => { st.hover = node; setFocus(node); });
  R.on("leaveNode", () => { st.hover = null; setFocus(st.sel); });
  R.on("clickNode", ({ node }) => selectNode(node));
  R.on("clickStage", () => { st.sel = null; $("#g-node").hidden = true; setFocus(null); });
  // Live layout in a web worker, and node dragging that re-flows the graph.
  const settings = { ...forceAtlas2.inferSettings(G), barnesHutOptimize: true, linLogMode: false, gravity: 1, scalingRatio: 10, slowDown: 4 };
  const layout = new FA2Layout(G, { settings });
  let stopT = null;
  const run = (ms) => { layout.start(); $("#g-live span").textContent = "on"; clearTimeout(stopT); stopT = setTimeout(() => { layout.stop(); $("#g-live span").textContent = "off"; }, ms); };
  let dragged = null;
  R.on("downNode", (e) => { dragged = e.node; G.setNodeAttribute(dragged, "fixed", true); if (!layout.isRunning()) run(4000); });
  R.getMouseCaptor().on("mousemovebody", (e) => { if (!dragged) return; const p = R.viewportToGraph(e); G.setNodeAttribute(dragged, "x", p.x); G.setNodeAttribute(dragged, "y", p.y); e.preventSigmaDefault(); e.original.preventDefault(); e.original.stopPropagation(); });
  R.getMouseCaptor().on("mouseup", () => { if (dragged) G.removeNodeAttribute(dragged, "fixed"); dragged = null; });
  $$("#g-kinds button[data-k]").forEach((b) => b.addEventListener("click", () => { const k = b.dataset.k; hiddenKinds.has(k) ? hiddenKinds.delete(k) : hiddenKinds.add(k); b.classList.toggle("off", hiddenKinds.has(k)); R.refresh(); }));
  $("#g-live").addEventListener("click", () => { if (layout.isRunning()) { layout.stop(); clearTimeout(stopT); $("#g-live span").textContent = "off"; } else run(8000); });
  const cam = R.getCamera();
  $("#g-in").addEventListener("click", () => cam.animatedZoom({ duration: 300 }));
  $("#g-out").addEventListener("click", () => cam.animatedUnzoom({ duration: 300 }));
  $("#g-fit").addEventListener("click", () => cam.animatedReset({ duration: 500 }));
  $("#g-q").addEventListener("input", () => {
    const s = $("#g-q").value.trim().toLowerCase();
    if (!s) { $("#g-hits").innerHTML = ""; return; }
    const hits = []; G.forEachNode((n, a) => { if (hits.length < 40 && String(a.label).toLowerCase().includes(s)) hits.push([n, a]); });
    const rank = ["bank", "failure", "document", "holding", "company", "product", "issue", "state", "expectation", "table"];
    hits.sort((x, y) => rank.indexOf(x[1].kind) - rank.indexOf(y[1].kind) || x[1].label.length - y[1].label.length);
    $("#g-hits").innerHTML = hits.slice(0, 8).map(([n, a]) => `<div data-n="${esc(n)}"><span>${esc(a.label)}</span><small>${esc((KIND[a.kind] || [0, a.kind])[1])}</small></div>`).join("");
    $$("#g-hits div").forEach((d) => d.addEventListener("click", () => { $("#g-hits").innerHTML = ""; selectNode(d.dataset.n); }));
  });
  function selectNode(n) {
    st.sel = n; setFocus(n);
    const d = R.getNodeDisplayData(n); if (d) cam.animate({ x: d.x, y: d.y, ratio: 0.3 }, { duration: 650 });
    const a = G.getNodeAttributes(n), k = KIND[a.kind] || ["#888", a.kind];
    const rels = G.edges(n).map((e) => { const o = G.opposite(n, e); return { o, rel: G.getEdgeAttribute(e, "rel"), via: G.getEdgeAttribute(e, "via"), a: G.getNodeAttributes(o) }; });
    const byKind = {}; for (const r of rels) (byKind[r.a.kind] ||= []).push(r);
    const props = Object.entries(a.props || {}).filter(([, v]) => v !== "" && v != null && typeof v !== "object");
    const box = $("#g-node"); box.hidden = false;
    box.innerHTML = `<div class="kind"><i style="background:${k[0]}"></i>${esc(k[1])} · ${rels.length} connection${rels.length === 1 ? "" : "s"}</div><h2>${esc(a.label)}</h2>
      ${props.length ? `<dl>${props.slice(0, 10).map(([p, v]) => `<dt>${esc(human(p))}</dt><dd>${esc(typeof v === "boolean" ? (v ? "yes" : "no") : typeof v === "number" ? num(v) : v)}</dd>`).join("")}</dl>` : ""}
      <div class="acts" style="margin:0 0 6px">${a.kind === "bank" ? `<button class="btn" id="gn-twin">Show on branch map</button>` : ""}${a.props?.file ? `<button class="btn" id="gn-doc">Open document</button>` : ""}</div>
      ${Object.entries(byKind).map(([kk, list]) => `<h4>${esc((KIND[kk] || [0, kk])[1])} · ${list.length}</h4>${list.slice(0, 12).map((r) => `<div class="grel" data-n="${esc(r.o)}"><span>${esc(r.a.label)}</span><em>${esc(human(r.rel || "").toLowerCase())}</em></div>`).join("")}${list.length > 12 ? `<div class="muted" style="font-size:12px;padding:6px 0">and ${list.length - 12} more</div>` : ""}`).join("")}`;
    $$("#g-node .grel").forEach((e) => e.addEventListener("click", () => selectNode(e.dataset.n)));
    $("#gn-twin")?.addEventListener("click", () => { go("twin"); selectBank(a.props.cert); });
    $("#gn-doc")?.addEventListener("click", () => openDoc(a.props.file));
  }
  GX = { selectNode, G, pause: () => { if (layout.isRunning()) { layout.stop(); clearTimeout(stopT); $("#g-live span").textContent = "off"; } } };
}
async function openGraph(id) {
  if (!loaded.graph) { loaded.graph = true; go("graph"); await initGraph(); } else go("graph");
  if (GX && GX.G.hasNode(id)) setTimeout(() => GX.selectNode(id), 400);
}

// ======================================================================= glossary
async function initGlossary() {
  const g = await get("/api/glossary"), terms = g.terms || [];
  const cat = { Party: "blue", Financial: "green", Event: "red", Regulatory: "amber", Document: "blue" };
  const draw = () => {
    const f = $("#o-q").value.toLowerCase();
    $("#terms").innerHTML = terms.filter((t) => !f || JSON.stringify(t).toLowerCase().includes(f)).map((t) => `<div class="term"><div class="th"><h3>${esc(t.term)}</h3><span class="pill ${cat[t.category] || ""}">${esc(t.category)}</span></div><p>${esc(t.definition)}</p>
      <div class="kv">${t.table ? `<span>Held in</span><span><span class="code">${esc(t.table)}</span> ${num(t.rows)} rows</span>` : t.documents ? `<span>Held in</span><span>${t.documents} documents</span>` : ""}
      ${t.fields.length ? `<span>Fields</span><span>${t.fields.map((x) => `<span class="code" title="${esc(x.meaning)}">${esc(x.column.split(".")[1])}</span>`).join(" ")}</span>` : ""}
      ${t.relates.length ? `<span>Relates to</span><span>${t.relates.map((r) => `${esc(r.via)} <b>${esc(r.to.join(", "))}</b>`).join("; ")}</span>` : ""}</div></div>`).join("");
  };
  $("#o-q").addEventListener("input", draw); draw();
  // Two tabs: the vocabulary, and the relations between its concepts (drawn when first shown: SVG lengths need a visible page).
  let drawn = false;
  const tab = (t) => {
    document.querySelectorAll("#o-tabs button").forEach((b) => b.classList.toggle("on", b.dataset.t === t));
    document.getElementById("o-terms").hidden = t !== "terms"; document.getElementById("o-relv").hidden = t !== "rel";
    if (t === "rel" && !drawn) { drawn = true; drawOntology(terms, (term) => { document.getElementById("o-q").value = term; draw(); tab("terms"); }); }
  };
  document.querySelectorAll("#o-tabs button").forEach((b) => b.addEventListener("click", () => tab(b.dataset.t)));
}
// The ontology's classes and their object properties, as a class diagram.
const ONT_COLOR = { Party: "#2779c2", Financial: "#1baf7a", Event: "#d9673f", Activity: "#0f766e", Regulatory: "#c98a2b", Document: "#6250d6", Location: "#64748b" };
function drawOntology(terms, onPick) {
  const svg = $("#o-map"); svg.innerHTML = "";
  // A relation names its target by the concept's label; match it to a term, allowing the short form ("Obligation").
  const find = (name) => terms.find((t) => t.term === name) || terms.find((t) => t.term.startsWith(name)) || terms.find((t) => t.term.endsWith(" " + name));
  const NW = 172, NH = 50;
  const g = new dagre.graphlib.Graph({ multigraph: true });
  g.setGraph({ rankdir: "LR", nodesep: 22, ranksep: 150, edgesep: 12, marginx: 12, marginy: 12 });
  for (const t of terms) g.setNode(t.term, { width: NW, height: NH, t });
  const edges = [];
  for (const t of terms) for (const r of t.relates) for (const to of r.to) {
    const tgt = find(to); if (!tgt || tgt === t) continue;
    const name = `${t.term}|${r.via}|${tgt.term}`;
    g.setEdge(t.term, tgt.term, {}, name); // labels sit on the lines, so they take no layout space
    edges.push({ v: t.term, w: tgt.term, name, via: r.via });
  }
  dagre.layout(g);
  const G = g.graph(); svg.setAttribute("viewBox", `0 0 ${G.width} ${G.height}`); svg.style.aspectRatio = `${G.width} / ${G.height}`;
  const defs = el("defs", {}, svg);
  for (const [id, c] of [["oah", "#94a3b8"], ["oahb", "#2779c2"]]) el("path", { d: "M0,0 L10,5 L0,10 z", fill: c }, el("marker", { id, viewBox: "0 0 10 10", refX: 9, refY: 5, markerWidth: 8, markerHeight: 8, markerUnits: "userSpaceOnUse", orient: "auto" }, defs));
  const smooth = (p) => { let d = `M${p[0].x},${p[0].y}`; for (let i = 1; i < p.length - 1; i++) { const m = { x: (p[i].x + p[i + 1].x) / 2, y: (p[i].y + p[i + 1].y) / 2 }; d += ` Q${p[i].x},${p[i].y} ${m.x},${m.y}`; } const l = p[p.length - 1]; return d + ` L${l.x},${l.y}`; };
  const gE = el("g", {}, svg), gN = el("g", {}, svg), gL = el("g", {}, svg); // labels above the boxes
  for (const e of edges) {
    const d = g.edge(e.v, e.w, e.name);
    e.path = el("path", { d: smooth(d.points), fill: "none", stroke: "#94a3b8", "stroke-width": 1.3, "marker-end": "url(#oah)", class: "oe" }, gE);
  }
  // A relation many concepts share ("operated by company") is labelled once, near its target; the rest at their middle.
  const groups = {}; for (const e of edges) (groups[e.via + ">" + e.w] ||= []).push(e);
  for (const grp of Object.values(groups)) grp.forEach((e, i) => {
    if (grp.length > 2 && i) return;
    const L = e.path.getTotalLength(), p = e.path.getPointAtLength(L * (grp.length > 2 ? 0.82 : 0.5)), w = e.via.length * 6 + 14;
    const lb = el("g", { class: "ol" }, gL);
    el("rect", { x: p.x - w / 2, y: p.y - 9, width: w, height: 18, rx: 9, fill: "#fff", stroke: "#e2e8f0" }, lb);
    const tx = el("text", { x: p.x, y: p.y + 4, "text-anchor": "middle", "font-size": 11, fill: "#475569" }, lb); tx.textContent = e.via;
    for (const x of grp) x.label = lb;
  });
  const nodes = {};
  for (const t of terms) {
    const n = g.node(t.term), x = n.x - NW / 2, y = n.y - NH / 2, c = ONT_COLOR[t.category] || "#64748b";
    const grp = el("g", { class: "on", cursor: "pointer" }, gN);
    el("rect", { x, y, width: NW, height: NH, rx: 8, fill: "#fff", stroke: "#e2e8f0", class: "ob" }, grp);
    el("rect", { x, y: y + 8, width: 3, height: NH - 16, rx: 1.5, fill: c }, grp);
    const a = el("text", { x: x + 14, y: y + 21, "font-size": 13, "font-weight": 600, fill: "#0f172a" }, grp); a.textContent = t.term.length > 22 ? t.term.slice(0, 21) + "…" : t.term;
    const b = el("text", { x: x + 14, y: y + 38, "font-size": 11, fill: "#64748b" }, grp);
    b.textContent = t.table ? `${t.table} · ${num(t.rows)}` : t.documents ? `${t.documents} documents` : t.category.toLowerCase();
    el("title", {}, grp).textContent = t.definition;
    nodes[t.term] = grp;
    grp.addEventListener("mouseenter", () => focus(t.term)); grp.addEventListener("mouseleave", () => focus(null));
    grp.addEventListener("click", () => onPick(t.term));
  }
  function focus(term) {
    const near = new Set(term ? [term] : []);
    for (const e of edges) { const on = term && (e.v === term || e.w === term); if (on) { near.add(e.v); near.add(e.w); }
      e.path.setAttribute("stroke", on ? "#2779c2" : "#94a3b8"); e.path.setAttribute("stroke-width", on ? 2 : 1.3); e.path.setAttribute("marker-end", on ? "url(#oahb)" : "url(#oah)");
      e.path.style.opacity = !term || on ? 1 : 0.12; if (on) gE.appendChild(e.path); }
    for (const e of edges) if (e.label) e.label.style.opacity = !term || edges.some((x) => x.label === e.label && (x.v === term || x.w === term)) ? 1 : 0.1;
    for (const [k, grp] of Object.entries(nodes)) { grp.style.opacity = !term || near.has(k) ? 1 : 0.3; grp.querySelector(".ob").setAttribute("stroke", k === term ? "#2779c2" : "#e2e8f0"); }
  }
  const used = [...new Set(terms.map((t) => t.category))];
  $("#o-key").innerHTML = used.map((c) => `<i class="sw" style="background:${ONT_COLOR[c] || "#64748b"}"></i>${esc(c)}`).join("") + ` · ${terms.length} concepts · ${edges.length} relations`;
}

// ======================================================================= Ask Discover
const SUGGEST = [ // [chip label, icon, prompt]: a chip fills the prompt box, as in Forge
  ["Deposit risk", "i-shield", "Which banks over $1B look most like Silicon Valley Bank did before it failed, and what did the Fed's review say to watch?"],
  ["Complaints", "i-flame", "Why did debt-collection complaints more than double in early 2024, and which companies and issues drive it?"],
  ["Branch network", "i-map", "Which states lost the most bank branches since 2018, and which banks closed them?"],
  ["Model risk", "i-book", "What does SR 11-7 expect of a bank putting an AI model into production, and what evidence would an examiner ask for?"],
];
const history = [];
const TOOL = { query_database: "Querying PostgreSQL", documents: "Reading documents", discover_process: "Reading Discover's processes", discover_rules: "Reading Discover's rules", knowledge_graph: "Walking the knowledge graph", glossary: "Checking the vocabulary" };
$("#suggest").innerHTML = SUGGEST.map(([t, ic, q]) => `<li><button type="button" data-q="${esc(q)}" title="${esc(q)}"><svg><use href="#${ic}"/></svg>${esc(t)}</button></li>`).join("");
const askBox = $("#ask-q");
const fitBox = () => { askBox.style.height = "auto"; askBox.style.height = Math.min(200, askBox.scrollHeight) + "px"; $("#ask-send").disabled = busy || !askBox.value.trim(); };
$$("#suggest button").forEach((b) => b.addEventListener("click", () => { askBox.value = b.dataset.q; fitBox(); askBox.focus(); }));
askBox.addEventListener("input", fitBox);
askBox.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); $("#ask-form").requestSubmit(); } });
$("#ask-form").addEventListener("submit", (e) => { e.preventDefault(); const q = askBox.value.trim(); if (q) askQ(q); });
function render(text) {
  const inline = (s) => esc(s).replace(/\*\*(.+?)\*\*/g, "$1").replace(/\[([^\]]{2,80})\]/g, '<span class="src">$1</span>');
  const lines = text.split("\n").map((l) => l.trim()).filter(Boolean);
  let h = "", list = [];
  const flush = () => { if (list.length) { h += `<ul>${list.map((l) => `<li>${l}</li>`).join("")}</ul>`; list = []; } };
  lines.forEach((l, i) => {
    const b = l.match(/^[-•*]\s+(.*)/), a = l.match(/^\**action\**\s*:\**\s*(.*)/i);
    if (b) list.push(inline(b[1]));
    else if (a) { flush(); h += `<div class="action"><b>Recommended action</b>${inline(a[1])}</div>`; }
    else { flush(); h += i === 0 ? `<p class="head">${inline(l)}</p>` : `<p>${inline(l)}</p>`; }
  });
  flush(); return h;
}
let busy = false;
// One chip per kind of step, however often the agent repeats it.
function addStep(steps, label) {
  let sp = [...steps.children].find((x) => x.dataset.l === label);
  if (!sp) { sp = document.createElement("span"); sp.className = "step"; sp.dataset.l = label; sp.textContent = label; steps.appendChild(sp); }
  sp.classList.add("run");
}
// One more decision, found live by the agent from the same context (not a written query).
async function liveAlert(known) {
  if (busy) return;
  busy = true;
  const btn = $("#agent-alert"); btn.disabled = true; btn.textContent = "Agent is looking";
  const row = document.createElement("div"); row.className = "al agent";
  row.innerHTML = `<div><div class="v">Live</div><span class="lv"><i style="background:var(--cobalt)"></i>Found by the agent</span></div><div><div class="steps"></div><div class="body"><p class="muted">Reading the database and documents</p></div></div><div></div>`;
  $("#alerts-live").prepend(row);
  const steps = row.querySelector(".steps"), body = row.querySelector(".body");
  const q = `Find one more decision a US bank's leadership team should act on from this industry data, other than these, which are already known: ${known.join("; ")}. Look at the data and the documents first. Answer in your usual format.`;
  let seg = "";
  try {
    const res = await fetch("/api/ask", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ messages: [{ role: "user", content: q }] }) });
    const reader = res.body.getReader(), dec = new TextDecoder(); let buf = "";
    for (;;) {
      const { value, done } = await reader.read(); if (done) break;
      buf += dec.decode(value, { stream: true });
      let k; while ((k = buf.indexOf("\n\n")) >= 0) {
        const line = buf.slice(0, k); buf = buf.slice(k + 2);
        if (!line.startsWith("data: ")) continue;
        const ev = JSON.parse(line.slice(6));
        if (ev.type === "text") { seg += ev.text; body.innerHTML = render(seg); }
        else if (ev.type === "break") seg = "";
        else if (ev.type === "tool") addStep(steps, TOOL[ev.name] || ev.name);
        else if (ev.type === "tool_done") { const sp = [...steps.children].reverse().find((x) => x.classList.contains("run")); if (sp) sp.classList.remove("run"); }
        else if (ev.type === "error") body.innerHTML = `<p style="color:var(--red)">${esc(ev.message)}</p>`;
      }
    }
  } catch (e) { body.innerHTML = `<p style="color:var(--red)">${esc(e.message)}</p>`; }
  busy = false; btn.disabled = false; btn.textContent = "Ask the agent to find another";
}
async function askQ(q) {
  if (busy) return;
  busy = true; askBox.value = ""; fitBox(); $("#chat").classList.add("started");
  history.push({ role: "user", content: q });
  const u = document.createElement("div"); u.className = "msg user"; u.textContent = q; $("#thread").appendChild(u);
  const b = document.createElement("div"); b.className = "msg bot"; b.innerHTML = `<div class="steps"></div><div class="body"><p class="muted">Thinking</p></div>`; $("#thread").appendChild(b);
  const steps = b.querySelector(".steps"), body = b.querySelector(".body");
  let seg = "";
  try {
    const res = await fetch("/api/ask", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ messages: history }) });
    const reader = res.body.getReader(), dec = new TextDecoder(); let buf = "";
    for (;;) {
      const { value, done } = await reader.read(); if (done) break;
      buf += dec.decode(value, { stream: true });
      let k; while ((k = buf.indexOf("\n\n")) >= 0) {
        const line = buf.slice(0, k); buf = buf.slice(k + 2);
        if (!line.startsWith("data: ")) continue;
        const ev = JSON.parse(line.slice(6));
        if (ev.type === "text") { seg += ev.text; body.innerHTML = render(seg); }
        else if (ev.type === "break") { seg = ""; body.innerHTML = `<p class="muted">Working</p>`; }
        else if (ev.type === "tool") addStep(steps, TOOL[ev.name] || ev.name);
        else if (ev.type === "tool_done") { const s = [...steps.children].reverse().find((x) => x.classList.contains("run")); if (s) { s.classList.remove("run"); if (ev.rows != null) s.textContent += ` · ${ev.rows} rows`; } }
        else if (ev.type === "error") body.innerHTML = `<p style="color:var(--red)">${esc(ev.message)}</p>`;
      }
    }
  } catch (e) { body.innerHTML = `<p style="color:var(--red)">${esc(e.message)}</p>`; }
  if (seg) history.push({ role: "assistant", content: seg }); else history.pop();
  busy = false; b.scrollIntoView({ block: "end", behavior: "smooth" });
}

const INIT = { home: initHome, sources: initSources, twin: initTwin, process: initProcess, rules: initRules, graph: initGraph, glossary: initGlossary };
loaded.home = true; initHome();
}
