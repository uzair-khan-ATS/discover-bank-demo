// ASCEND Discover · Banking — live demo server.
//
//   node server.js            then open http://127.0.0.1:8730
//
// Sources: the live Postgres database `banking_ops` (public FDIC BankFind data and CFPB consumer
// complaints) and 7 public supervisory documents (Federal Reserve, OCC, interagency).
// Processes, rules and links are ASCEND Discover's output on that database. The knowledge graph,
// ontology, vocabulary and document records are built by build/*.js.
const http = require("http");
const fs = require("fs");
const path = require("path");
const { DATA, DOCS, DISCOVER_OUT, q, readOnly, claude, MODEL, readJson } = require("./common");
const AnthropicMod = require("@anthropic-ai/sdk");
const Anthropic = AnthropicMod.default || AnthropicMod;

const HERE = __dirname;
const PORT = Number(process.env.PORT || 8730);

// ---------------------------------------------------------------- Discover's output
const D = (...p) => path.join(DISCOVER_OUT, ...p);
// Processes: built from the database's own event dates (build/processes.js) when present, else Discover's.
// PROCS_BY says which, so the page never calls a built process mined.
const builtModel = readJson(path.join(DATA, "process", "model.json"), null);
const PROCS_BY = builtModel ? "built" : "discover";
const pm4py = builtModel || readJson(D("pm4py", "with_dedupe.json"), {});
const ir = readJson(D("ir", "ir.json"), { rule_set: { rules: [] } });
const optimization = readJson(D("_work", "process_optimization", "process_optimization.json"), { bottlenecks: [], recommendations: [], summary: "" });
const metrics = readJson(D("_work", "process_optimization", "process_metrics.json"), []);
const decisions = readJson(D("ocel", "decisions.json"), {});
const MIN_CASES = 10; // object types with fewer cases are shown in the rules, not as a process

// Discover's event log, per object type: Map(caseKey -> [[activity, ms], ...])
const traces = {};
const builtCert = {}; // built processes: case key -> FDIC cert of the bank in its latest event
{
  const p = builtModel ? path.join(DATA, "process", "event_log.csv") : D("_work", "event_log", "event_log.csv");
  if (fs.existsSync(p)) {
    const lines = fs.readFileSync(p, "utf8").split(/\r?\n/).slice(1);
    for (const line of lines) {
      if (!line) continue;
      const [caseId, type, activity, ts, cert] = line.split(",");
      const t = Date.parse(String(ts).replace(" ", "T"));
      if (Number.isNaN(t)) continue;
      const key = caseId.slice(caseId.indexOf(":") + 1);
      const m = (traces[type] ||= new Map());
      (m.get(key) || m.set(key, []).get(key)).push([activity, t]);
      if (cert) ((builtCert[type] ||= new Map())).set(key, Number(cert));
    }
    for (const m of Object.values(traces)) for (const ev of m.values()) ev.sort((a, b) => a[1] - b[1]);
  }
}
// Discover's rule set when its run has produced one; otherwise the rules we checked on the data
// (build/rules.js), in the same format. RULES_BY says which, so nothing checked is called mined.
const discoverRules = ((ir.rule_set || {}).rules || []).map((r) => ({ ...r, by: "discover" }));
const checkedRules = (readJson(path.join(DATA, "rules.json"), { rule_set: { rules: [] } }).rule_set.rules || []).map((r) => ({ ...r, id: "c" + r.id, by: "checked" }));
const RULES_BY = discoverRules.length && checkedRules.length ? "both" : discoverRules.length ? "discover" : "checked";
const rules = [...discoverRules, ...checkedRules].map((r) => ({
  id: r.id, text: r.text, expression: r.expression, severity: r.severity, scope: r.scope,
  // business: rules about the order and course of events (mined from the timestamps); column: dependencies
  // and completeness between columns. Decided by how Discover found the rule, never by its words.
  level: r.provenance?.level || ((f) => f.includes("pm4py") || (f.includes("declare4py") && r.form !== "row_predicate") ? "business" : "column")(r.provenance?.found_by || []),
  tables: r.scope?.tables || [], columns: (r.scope?.columns || []).map((c) => c.split(".").pop()), implied_by_ddl: r.provenance?.implied_by_ddl, violations: r.provenance?.violations, kind: r.form,
  rows_checked: r.provenance?.rows_checked, check_sql: r.provenance?.check_sql, by: r.by,
}));
const joins = readJson(path.join(DATA, "joins.json"), []);
// The processes the demo shows: workflows a team runs. Set in data/labels.json ("workflows") once
// Discover's run is reviewed; without it every mined process with enough cases is shown.
const labels = readJson(path.join(DATA, "labels.json"), { activities: {}, processes: {} });
const WORKFLOWS = labels.workflows ? new Set(labels.workflows) : null;
let TABLES = new Set();
const processList = () => Object.entries(pm4py).filter(([k, v]) => v && v.num_cases >= MIN_CASES && (!WORKFLOWS || WORKFLOWS.has(k)))
  .map(([k, v]) => ({ type: k, cases: v.num_cases, events: v.num_events, variants: (v.variants || []).length, activities: new Set((v.dfg_edges || []).flatMap((e) => [e.source, e.target])).size }))
  .sort((a, b) => b.cases - a.cases);
let processes = [];

// Each Discover case resolved to the banks it concerns (FDIC cert), through the database's own keys:
// a table with a cert column maps its key to the cert; complaints map through the company's name.
const caseBanks = {};
async function loadCaseBanks() {
  for (const p of processes) {
    const t = p.type;
    if (builtCert[t]) { caseBanks[t] = builtCert[t]; continue; }
    if (!TABLES.has(t)) continue;
    const s = SCHEMA.find((x) => x.name === t);
    if (s.pk.length !== 1) continue;
    const m = new Map();
    if (s.columns.some((c) => c.name === "cert")) {
      for (const r of await q(`select ${s.pk[0]}::text k, cert from ${t} where cert is not null`)) m.set(r.k, r.cert);
    } else if (t === "consumer_complaint") {
      for (const r of await q(`select c.complaint_id::text k, i.cert from consumer_complaint c join (select distinct on (lower(name)) lower(name) n, cert from institution order by lower(name), asset desc nulls last) i on i.n = c.company`)) m.set(r.k, r.cert);
    }
    caseBanks[t] = m;
  }
}
const banksOf = (type, key) => { const c = caseBanks[type]?.get(key); return c ? [c] : []; };

function processDetail(type) {
  const p = pm4py[type];
  if (!p || !processes.some((x) => x.type === type)) return null;
  const m = traces[type] || new Map();
  // Cap the cases sent to the browser: the map, replay and what-if are computed from a sample.
  const all = [...m.entries()];
  const step = Math.max(1, Math.ceil(all.length / 6000));
  return {
    type, by: PROCS_BY, built_from: p.built_from, cases: p.num_cases, events: p.num_events, grain: p.grain,
    start: p.start_activities, end: p.end_activities, edges: p.dfg_edges || [],
    variants: (p.variants || []).slice(0, 25).map((v) => ({ count: v.count, sequence: v.sequence })),
    transitions: metrics.filter((x) => x.object_type === type && x.kind === "transition"),
    sampled: step > 1 ? all.length : null,
    cases_list: all.filter((_, i) => i % step === 0).map(([id, ev]) => ({ id, ev, banks: banksOf(type, id) })),
  };
}

// ---------------------------------------------------------------- graph
const graph = readJson(path.join(DATA, "graph.json"), { nodes: [], edges: [] });
const byId = new Map(graph.nodes.map((n) => [n.id, n]));
const adj = new Map();
for (const e of graph.edges) {
  (adj.get(e.s) || adj.set(e.s, []).get(e.s)).push(e);
  (adj.get(e.t) || adj.set(e.t, []).get(e.t)).push(e);
}
function findNodes(text, limit = 20) {
  const s = String(text || "").trim().toLowerCase();
  if (!s) return [];
  const rank = { bank: 0, failure: 1, document: 2, company: 3, holding: 4, product: 5, issue: 6, state: 7, expectation: 8, table: 9 };
  return graph.nodes.filter((n) => n.label.toLowerCase().includes(s) || n.id.toLowerCase().includes(s))
    .sort((a, b) => (a.label.toLowerCase() === s ? -1 : 0) - (b.label.toLowerCase() === s ? -1 : 0) || (rank[a.kind] ?? 9) - (rank[b.kind] ?? 9) || (b.props?.assets_bn || 0) - (a.props?.assets_bn || 0) || a.label.length - b.label.length)
    .slice(0, limit);
}
function neighbourhood(id, PER = 8) {
  const start = byId.get(id);
  if (!start) return null;
  const keep = new Map([[id, start]]), edges = [], counts = {};
  for (const e of adj.get(id) || []) {
    const other = e.s === id ? e.t : e.s, on = byId.get(other);
    if (!on) continue;
    const key = `${e.type}|${on.kind}`;
    counts[key] = (counts[key] || 0) + 1;
    if (counts[key] > PER) continue;
    keep.set(other, on); edges.push(e);
  }
  const hidden = Object.entries(counts).filter(([, n]) => n > PER).map(([k, n]) => { const [rel, kind] = k.split("|"); return { rel, kind, total: n, shown: PER }; });
  return { focus: id, nodes: [...keep.values()], edges, hidden };
}

// ---------------------------------------------------------------- documents and context
const documents = readJson(path.join(DATA, "documents.json"), { docs: [] });
const docByFile = new Map(documents.docs.map((d) => [d.file, d]));
const docText = new Map(readJson(path.join(DATA, "..", "..", "real", "docs_text.json"), []).map((d) => [d.file, d.text]));
const glossary = readJson(path.join(DATA, "glossary.json"), null);
const graphLayout = readJson(path.join(DATA, "graph_layout.json"), null);
const mapData = fs.existsSync(path.join(DATA, "map.json")) ? fs.readFileSync(path.join(DATA, "map.json")) : null;

// ---------------------------------------------------------------- database facts
let SCHEMA = null; // [{name, rows, comment, pk, columns:[{name,type}]}]
async function loadSchema() {
  const cols = await q(`select c.table_name t, c.column_name c, c.data_type ty from information_schema.columns c where c.table_schema = 'public' order by c.table_name, c.ordinal_position`);
  const tabs = await q(`select c.relname t, obj_description(c.oid) cm from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'r'`);
  const pks = await q(`select tc.table_name t, string_agg(k.column_name, ',' order by k.ordinal_position) cols from information_schema.table_constraints tc
    join information_schema.key_column_usage k using (constraint_name, table_schema) where tc.constraint_type = 'PRIMARY KEY' and tc.table_schema='public' group by 1`);
  const exact = {};
  for (const t of tabs) exact[t.t] = (await q(`select count(*)::int n from ${t.t}`))[0].n;
  SCHEMA = tabs.map((t) => ({
    name: t.t, rows: exact[t.t], comment: t.cm, pk: (pks.find((p) => p.t === t.t) || {}).cols?.split(",") || [],
    columns: cols.filter((c) => c.t === t.t).map((c) => ({ name: c.c, type: c.ty })),
  })).sort((a, b) => b.rows - a.rows);
}
const schemaText = () => SCHEMA.map((t) => `- ${t.name} (${t.rows} rows${t.pk.length ? `, key ${t.pk.join("+")}` : ""}): ${t.columns.map((c) => `${c.name} ${c.type}`).join(", ")}`).join("\n");
let LATEST = null; // latest Call Report quarter

// ---------------------------------------------------------------- executive alerts
// Each alert is a question leadership asks, answered by a query on the live database.
const UNINSURED = 0.6; // share of deposits above the insurance limit; SVB 86%, Signature 90%, First Republic 68% before they failed
async function alerts() {
  const svbLike = await q(`select f.cert, f.name, f.asset, f.depunins / nullif(f.dep, 0) share from quarterly_financials f join institution i on i.cert = f.cert and i.active = 1
    where f.repdte = $1 and f.asset >= 1e6 and f.depunins / nullif(f.dep, 0) > $2 order by f.asset desc`, [LATEST, UNINSURED]);
  const failed = await q(`select i.name, f.depunins / nullif(f.dep, 0) share from quarterly_financials f join institution i on i.cert = f.cert
    where f.cert in (24735, 57053, 59017) and f.repdte = date '2022-12-31' order by f.asset desc`);
  const [br] = await q(`select count(*) filter (where changecode = 711)::int opened, count(*) filter (where changecode = 721)::int closed,
      min(extract(year from effdate))::int y0, max(extract(year from effdate))::int y1 from structure_event`);
  const byYear = await q(`select extract(year from effdate)::int y, count(*) filter (where changecode = 711)::int o, count(*) filter (where changecode = 721)::int c from structure_event group by 1 order by 1`);
  const allYears = byYear.every((r) => r.c > r.o);
  const [dc] = await q(`select count(*) filter (where date_received >= date '2023-01-01' and date_received < date '2023-05-01')::int a,
      count(*) filter (where date_received >= date '2024-01-01' and date_received < date '2024-05-01')::int b from consumer_complaint where product = 'Debt collection'`);
  // Product names that start or stop inside the period: the complaint taxonomy changed under the data.
  const renamed = await q(`select product, min(date_received) first, max(date_received) last, count(*)::int n from consumer_complaint group by 1
    having min(date_received) > (select min(date_received) + 30 from consumer_complaint) or max(date_received) < (select max(date_received) - 30 from consumer_complaint) order by first`);
  const ended = renamed.filter((r) => r.first <= "2023-01-31"), started = renamed.filter((r) => r.first > "2023-01-31");
  const fmtPct = (x) => `${Math.round(x * 100)}%`;
  const title = (s) => s.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());
  return [
    { level: "critical", title: "Banks with an SVB-style deposit base", value: `${svbLike.length} banks`,
      detail: `over $1B in assets hold more than ${fmtPct(UNINSURED)} of deposits uninsured (Call Reports, ${String(LATEST).slice(0, 7)}). Before they failed in 2023: ${failed.map((f) => `${title(f.name)} ${fmtPct(f.share)}`).join(", ")}.`,
      source: "quarterly_financials · institution · Fed review of SVB", banks: svbLike.map((b) => b.cert),
      question: `Which banks over $1B hold more than ${fmtPct(UNINSURED)} uninsured deposits today, how do they compare with SVB, Signature and First Republic before they failed, and what did the Fed's review say to watch?` },
    { level: "high", title: "Debt-collection complaints more than doubled", value: `${(dc.b / Math.max(1, dc.a)).toFixed(1)}×`,
      detail: `${dc.b.toLocaleString("en-US")} complaints in January–April 2024 against ${dc.a.toLocaleString("en-US")} a year earlier.`,
      source: "consumer_complaint", question: "Why did debt-collection complaints more than double from early 2023 to early 2024: which companies and issues drive it, and how timely are the responses?" },
    { level: "high", title: "Branch closings outpace openings", value: `−${(br.closed - br.opened).toLocaleString("en-US")}`,
      detail: `${br.closed.toLocaleString("en-US")} branches closed and ${br.opened.toLocaleString("en-US")} opened since ${br.y0}${allYears ? ", more closings than openings every year" : ""}.`,
      source: "structure_event · branch", map: "closings",
      question: `Where have the most bank branches closed since ${br.y0}, which banks closed them, and which states lost the most?` },
    { level: "medium", title: "Complaint categories were renamed mid-stream", value: `${renamed.length} products`,
      detail: `${ended.map((r) => `"${r.product}"`).join(" and ")} stop in ${String((ended[0] || {}).last || "").slice(0, 7)}; ${started.length} new names start days later. A trend across the change misreads without this context.`,
      source: "consumer_complaint · vocabulary", question: "Which complaint product categories changed name in 2023, how do the old names map to the new ones, and what does the corrected credit-card complaint trend look like?" },
  ];
}

// ---------------------------------------------------------------- one bank, live
async function bank(cert) {
  const [i] = await q(`select cert, name, city, stalp, stname, asset, dep, eq, netinc, roa, roe, offices, regagnt, namehcr, estymd, active, endefymd, specgrpn, webaddr from institution where cert = $1`, [cert]);
  if (!i) return null;
  const fin = await q(`select repdte d, asset, dep, depunins, depins, roa, nclnlsr, rbc1aaj from quarterly_financials where cert = $1 order by repdte`, [cert]);
  const [branches] = await q(`select count(*)::int n, count(distinct stalp)::int states from branch where cert = $1`, [cert]);
  const ev = await q(`select extract(year from effdate)::int y, count(*) filter (where changecode = 711)::int opened, count(*) filter (where changecode = 721)::int closed
    from structure_event where cert = $1 group by 1 order by 1`, [cert]);
  const failure = await q(`select faildate, qbfasset, cost, restype1, bidname from bank_failure where cert = $1 order by faildate desc limit 1`, [cert]);
  const company = graph.edges.find((e) => e.type === "IS_BANK" && e.t === `bank:${cert}`);
  const complaints = company ? await q(`select product, count(*)::int n, count(*) filter (where timely_response = 'No')::int late from consumer_complaint where company = $1 group by 1 order by 2 desc`, [byId.get(company.s).label]) : [];
  const docs = documents.docs.filter((d) => (d.grounded?.institutions || []).some((b) => String(b.cert) === String(cert))).map((d) => ({ file: d.file, title: d.data.title, published: d.data.published }));
  const trace = [];
  for (const p of processes) {
    let n = 0;
    for (const [key, c] of caseBanks[p.type] || []) if (String(c) === String(cert) && traces[p.type]?.has(key)) n++;
    if (n) trace.push({ type: p.type, cases: n });
  }
  return { ...i, fin, branches, events: ev, failure: failure[0] || null, company: company ? byId.get(company.s).label : null, complaints, docs, trace };
}

// ---------------------------------------------------------------- agent
const tools = [
  { name: "query_database",
    description: "Run one read-only PostgreSQL SELECT on the banking database (public FDIC data on every insured bank: institutions, branches, quarterly Call Report financials, structure changes, failures; and CFPB consumer complaints Jan 2023-Apr 2024). Returns up to 200 rows.",
    input_schema: { type: "object", properties: { sql: { type: "string", description: "A single SELECT or WITH statement." } }, required: ["sql"] } },
  { name: "documents",
    description: "The supervisory documents (Fed model risk guidance SR 11-7, interagency third-party risk guidance, the Fed's and its Inspector General's reviews of Silicon Valley Bank, the Fed Supervision and Regulation and Financial Stability reports, the OCC Semiannual Risk Perspective) as structured records: summary, themes, expectations on banks, metrics, banks named. Pass a file name to get one record and its text; pass nothing to list all.",
    input_schema: { type: "object", properties: { file: { type: "string" } } } },
  { name: "discover_process",
    description: "A process built from the database's event dates (branch network changes: opened, purchased, acquired in a merger, relocated, sold, closed, one case per branch since 2018): start and end activities, variants, transitions. Pass nothing to list the processes.",
    input_schema: { type: "object", properties: { object_type: { type: "string" } } } },
  { name: "discover_rules",
    description: "Business and column rules that hold in the database, each with how many rows it was checked on and how many break it, and the links between tables. Optional table filter.",
    input_schema: { type: "object", properties: { table: { type: "string" } } } },
  { name: "knowledge_graph",
    description: "Look up a bank, holding company, failure, complaint company, product, issue or document in the knowledge graph and return its connections.",
    input_schema: { type: "object", properties: { entity: { type: "string" } }, required: ["entity"] } },
  { name: "glossary",
    description: "The banking vocabulary: business terms with definitions and the tables and columns that hold them. Pass a term to filter.",
    input_schema: { type: "object", properties: { term: { type: "string" } } } },
].map((t) => ({ ...t, eager_input_streaming: true }));

const str = (v) => (typeof v === "string" && v.trim() ? v.trim() : null);
async function runTool(name, input) {
  switch (name) {
    case "query_database": {
      const sql = str(input?.sql);
      if (!sql) return { error: 'missing "sql"' };
      if (!/^\s*(select|with)\b/i.test(sql)) return { error: "Only SELECT or WITH queries are allowed." };
      try { const r = await readOnly(sql, 200); return { row_count: r.total, columns: r.columns, rows: r.rows, truncated: r.total > 200 }; } catch (e) { return { error: e.message }; }
    }
    case "documents": {
      const f = str(input?.file);
      if (!f) return { documents: documents.docs.map((d) => ({ file: d.file, type: d.type, title: d.data?.title, issuer: d.data?.issuer, published: d.data?.published })) };
      const d = docByFile.get(f) || documents.docs.find((x) => x.file.toLowerCase().includes(f.toLowerCase()));
      if (!d) return { error: "unknown document", available: documents.docs.map((x) => x.file) };
      return { file: d.file, type: d.type, record: d.data, grounded: d.grounded, text: (docText.get(d.file) || "").slice(0, 16000) };
    }
    case "discover_process": {
      const t = str(input?.object_type);
      if (!t) return { processes };
      const p = processDetail(t);
      if (!p) return { error: "unknown object type", known: processes.map((x) => x.type) };
      const { cases_list, ...rest } = p;
      return { ...rest, variants: rest.variants.slice(0, 8).map((v) => ({ count: v.count, path: v.sequence.join(" > ").slice(0, 800) })) };
    }
    case "discover_rules": {
      const t = str(input?.table);
      const list = t ? rules.filter((r) => JSON.stringify(r).includes(t)) : rules;
      return { rules: list.slice(0, 120), total: list.length, links: joins };
    }
    case "knowledge_graph": {
      const hit = findNodes(input?.entity, 5)[0];
      if (!hit) return { error: "no match" };
      const g = neighbourhood(hit.id, 12);
      const label = (id) => byId.get(id)?.label || id;
      return { entity: hit, connections: g.edges.map((e) => `${label(e.s)} -[${e.type}]-> ${label(e.t)}`), more: g.hidden };
    }
    case "glossary": {
      const t = (str(input?.term) || "").toLowerCase();
      return { terms: (glossary?.terms || []).filter((g) => !t || JSON.stringify(g).toLowerCase().includes(t)).slice(0, 40) };
    }
    default: return { error: `unknown tool ${name}` };
  }
}

const SYSTEM = () => `You are Ask Discover, the assistant for a banking executive team. You answer about US banks, their risk, their branch networks and consumer complaints across the industry.

Your evidence:
- The live banking database (query_database): public FDIC data on every insured bank (Call Report financials to ${String(LATEST).slice(0, 7)}, structure changes since 2018, failures since 1934) and CFPB consumer complaints January 2023 to April 2024 (credit reporting left out). Amounts in the FDIC tables are in thousands of dollars; ratios are percent.
- Supervisory documents (documents): Fed SR 11-7 model risk guidance, 2023 interagency third-party risk guidance, the Fed's and its Inspector General's reviews of Silicon Valley Bank, the Fed Supervision and Regulation and Financial Stability reports (Nov 2024), the OCC Semiannual Risk Perspective (Fall 2024).
- ASCEND Discover's mined processes and links (discover_process, discover_rules), and the rules that hold in the data, each checked on every row it applies to (discover_rules).
- The knowledge graph across banks, complaints and documents (knowledge_graph), and the vocabulary (glossary).

How to answer:
- Look before you answer. Every number comes from a tool result in this conversation.
- First line: the answer, as an outcome, in one sentence, in bold.
- Then 2 to 4 short bullets of evidence. End each bullet with its source in brackets, e.g. [quarterly_financials], [consumer_complaint], [Fed review of SVB], [Discover: consumer_complaint].
- Last line: "Action:" and one recommended next step, with who should own it if that is clear.
- At most 120 words. No headings, no tables, no preamble.
- If the data cannot answer, say what is missing.
- Attribute links, and rules whose "by" is "discover", to ASCEND Discover. Rules whose "by" is "checked" were written by the team and checked on every row: say they hold in the data, with their exception counts, never that Discover mined them. The branch process is built from the database's event dates, not mined. Never name the libraries or engines behind it, and never quote confidence or agreement percentages for rules.

Facts to use:
- Uninsured deposit share = depunins / dep in quarterly_financials. Before failing, Silicon Valley Bank (cert 24735) was at 86%, Signature Bank (57053) at 90%, First Republic Bank (59017) at 68% (Dec 2022).
- structure_event.changecode: 711 branch opening, 721 branch closing, 712 branch purchased, 722 branch sold, 713 branch acquired in a merger or failure, 223 merger.
- CFPB renamed complaint products in August 2023: "Credit card or prepaid card" became "Credit card" and "Prepaid card"; "Payday loan, title loan, or personal loan" became "Payday loan, title loan, personal loan, or advance loan"; "Debt or credit management" is new. Compare trends across the change only after mapping old names to new.
- consumer_complaint.company is lower case; institution.name is not. Compare with lower().

Database schema (PostgreSQL):
${schemaText()}

Joins between tables (Discover's links and measured joins; the database declares no foreign keys):
${joins.map((j) => `- ${j.from} -> ${j.to}`).join("\n")}`;

const client = claude();
async function ask(history, send) {
  const messages = history.map((m) => ({ role: m.role, content: String(m.content) }));
  const system = [{ type: "text", text: SYSTEM(), cache_control: { type: "ephemeral" } }];
  for (let turn = 0; turn < 14; turn++) {
    const stream = client.messages.stream({ model: MODEL, max_tokens: 16000, thinking: { type: "adaptive" }, system, tools, messages });
    stream.on("text", (delta) => send({ type: "text", text: delta }));
    const message = await stream.finalMessage();
    if (message.stop_reason === "refusal") { send({ type: "text", text: "\n\n(The model declined this request.)" }); return; }
    if (message.stop_reason === "pause_turn") { messages.push({ role: "assistant", content: message.content }); continue; }
    const uses = message.content.filter((b) => b.type === "tool_use");
    if (uses.length === 0) return;
    if (message.stop_reason === "max_tokens") { send({ type: "text", text: "\n\n(Answer cut off at the output limit.)" }); return; }
    messages.push({ role: "assistant", content: message.content });
    const results = [];
    for (const u of uses) {
      send({ type: "tool", name: u.name, input: u.input });
      let out;
      try { out = await runTool(u.name, u.input); } catch (e) { out = { error: String(e.message || e) }; }
      results.push({ type: "tool_result", tool_use_id: u.id, content: JSON.stringify(out).slice(0, 40000), is_error: Boolean(out?.error) });
      send({ type: "tool_done", name: u.name, ok: !out?.error, rows: out?.row_count });
    }
    messages.push({ role: "user", content: results });
    send({ type: "break" });
  }
  send({ type: "text", text: "\n\n(Stopped after the maximum number of steps.)" });
}

// ---------------------------------------------------------------- HTTP
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png", ".ttl": "text/turtle; charset=utf-8", ".pdf": "application/pdf", ".json": "application/json" };
const sendJson = (res, code, body) => { res.writeHead(code, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }); res.end(JSON.stringify(body)); };
const IDENT = /^[a-z_][a-z0-9_]*$/;

const routes = {
  "/api/overview": async () => {
    const totalRows = SCHEMA.reduce((a, t) => a + t.rows, 0);
    const [act] = await q(`select count(*)::int banks, sum(asset)::float asset from institution where active = 1`);
    return {
      agent: { ready: Boolean(client) },
      latest: LATEST,
      sources: { tables: SCHEMA.length, rows: totalRows, pdf: documents.docs.filter((d) => d.kind === "pdf").length },
      discover: { processes_by: PROCS_BY, processes: processes.length, cases: processes.reduce((a, p) => a + p.cases, 0), rules: rules.length, rules_by: RULES_BY, links: joins.filter((j) => j.origin === "discover").length, joins: joins.length },
      graph: { nodes: (graphLayout || graph).nodes.length, edges: (graphLayout || graph).edges.length, concepts: glossary?.terms?.length || 0 },
      banks: act,
      counts: Object.fromEntries(SCHEMA.map((t) => [t.name, t.rows])),
      alerts: await alerts(),
      branchesByYear: await q(`select extract(year from effdate)::int y, count(*) filter (where changecode = 711)::int o, count(*) filter (where changecode = 721)::int c from structure_event group by 1 order by 1`),
      atRisk: await q(`select f.cert, i.name, i.stalp st, i.latitude lat, i.longitude lon, f.asset, f.depunins / nullif(f.dep, 0) share
        from quarterly_financials f join institution i on i.cert = f.cert and i.active = 1 where f.repdte = $1 and f.asset >= 1e6 and f.dep > 0`, [LATEST]),
    };
  },
  "/api/sources": async () => ({
    database: { engine: "PostgreSQL 18", name: "banking_ops", tables: SCHEMA.map(({ name, rows, comment, pk, columns }) => ({ name, rows, comment, pk, columns: columns.length })) },
    documents: documents.docs.map((d) => ({ file: d.file, kind: d.kind, type: d.type, pages: d.pages, chars: d.chars, title: d.data?.title, sub: d.data ? `${d.data.issuer} · ${d.data.published}` : "" })),
  }),
  "/api/table": async (u) => {
    const name = u.searchParams.get("name") || "";
    const t = SCHEMA.find((x) => x.name === name);
    if (!t || !IDENT.test(name)) return [404, { error: "unknown table" }];
    const order = t.pk.length ? `order by ${t.pk.map((k) => `${k} desc`).join(", ")}` : "";
    const rows = await q(`select * from ${name} ${order} limit 200`);
    for (const r of rows) for (const [k, v] of Object.entries(r)) if (typeof v === "string" && v.length > 240) r[k] = v.slice(0, 240) + "…";
    return { ...t, data: rows };
  },
  "/api/doc": async (u) => {
    const d = docByFile.get(u.searchParams.get("f") || "");
    if (!d) return [404, { error: "unknown document" }];
    return { ...d, text: (docText.get(d.file) || "").slice(0, 80000) };
  },
  "/api/bank": async (u) => (await bank(Number(u.searchParams.get("cert")))) || [404, { error: "unknown bank" }],
  "/api/processes": async () => ({ processes, summary: optimization.summary }),
  "/api/process": async (u) => processDetail(u.searchParams.get("type") || "") || [404, { error: "unknown process" }],
  "/api/rules": async () => ({ rules, by: RULES_BY, joins, decisions: decisions.meaning?.tables || [] }),
  "/api/graph": async (u) => {
    const id = u.searchParams.get("id");
    const s = u.searchParams.get("q");
    if (s && !id) return { matches: findNodes(s, 12) };
    return neighbourhood(id || "bank:24735") || [404, { error: "unknown node" }];
  },
  "/api/glossary": async () => glossary || { terms: [] },
  "/api/labels": async () => labels,
  "/api/graph/full": async () => graphLayout || [404, { error: "layout not built" }],
};

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  try {
    if (req.method === "GET" && url.pathname === "/api/map") {
      if (!mapData) return sendJson(res, 404, { error: "map not built" });
      res.writeHead(200, { "Content-Type": TYPES[".json"], "Cache-Control": "max-age=600" });
      return res.end(mapData);
    }
    if (req.method === "GET" && routes[url.pathname]) {
      const out = await routes[url.pathname](url);
      return Array.isArray(out) ? sendJson(res, out[0], out[1]) : sendJson(res, 200, out);
    }
    if (req.method === "GET" && url.pathname.startsWith("/files/")) {
      const f = decodeURIComponent(url.pathname.slice(7));
      if (!docByFile.has(f)) { res.writeHead(404); return res.end("not found"); }
      res.writeHead(200, { "Content-Type": TYPES[path.extname(f)] || "application/octet-stream", "Content-Disposition": `inline; filename="${f}"` });
      return fs.createReadStream(path.join(DOCS, f)).pipe(res);
    }
    if (req.method === "GET" && url.pathname === "/ontology.ttl") {
      const p = path.join(DATA, "ontology.ttl");
      if (!fs.existsSync(p)) return sendJson(res, 404, { error: "ontology not built" });
      res.writeHead(200, { "Content-Type": TYPES[".ttl"], "Content-Disposition": "attachment; filename=banking_ontology.ttl" });
      return res.end(fs.readFileSync(p));
    }
    if (req.method === "POST" && url.pathname === "/api/ask") {
      let body = "";
      for await (const chunk of req) { body += chunk; if (body.length > 200000) break; }
      const { messages } = JSON.parse(body || "{}");
      if (!Array.isArray(messages) || !messages.length) return sendJson(res, 400, { error: "messages required" });
      res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive" });
      const send = (o) => res.write(`data: ${JSON.stringify(o)}\n\n`);
      if (!client) { send({ type: "error", message: "Claude is not configured: set AWS_PROFILE, AWS_REGION and BEDROCK_OPUS_MODEL in Discovery's .env." }); return res.end(); }
      try { await ask(messages.slice(-12), send); send({ type: "done" }); } catch (err) {
        const msg = err instanceof Anthropic.APIError ? `Claude error ${err.status ?? ""}: ${err.message}` : String(err.message || err);
        console.error(msg); send({ type: "error", message: msg });
      }
      return res.end();
    }
    const rel = url.pathname === "/" ? "index.html" : decodeURIComponent(url.pathname).replace(/^\/+/, "");
    const file = path.resolve(HERE, "public", rel);
    if (!file.startsWith(path.resolve(HERE, "public") + path.sep) || !fs.existsSync(file)) { res.writeHead(404); return res.end("not found"); }
    res.writeHead(200, { "Content-Type": TYPES[path.extname(file)] || "application/octet-stream" });
    fs.createReadStream(file).pipe(res);
  } catch (err) {
    console.error(err);
    if (!res.headersSent) sendJson(res, 500, { error: String(err.message || err) }); else res.end();
  }
});

loadSchema().then(async () => {
  TABLES = new Set(SCHEMA.map((t) => t.name));
  LATEST = (await q("select max(repdte) d from quarterly_financials"))[0].d;
  processes = processList();
  await loadCaseBanks();
}).then(() => server.listen(PORT, "127.0.0.1", () => {
  console.log(`ASCEND Discover · Banking  http://127.0.0.1:${PORT}`);
  console.log(`database: ${SCHEMA.length} tables · Discover: ${processes.length} processes, ${rules.length} rules · graph: ${graph.nodes.length} nodes`);
  console.log(`Ask Discover: ${client ? `Claude on Amazon Bedrock (${process.env.AWS_REGION})` : "OFF"}`);
})).catch((e) => { console.error("Postgres not reachable:", e.message); process.exit(1); });
