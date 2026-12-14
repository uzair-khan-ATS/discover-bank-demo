// Knowledge graph and joins, from the live Postgres database, Discover's output and the documents.
//
//   node build/graph.js     -> data/joins.json, data/graph.json
//
// Joins: the links ASCEND Discover kept (ocel/decisions.json) with their coverage measured here, plus
// joins we propose and measure; a proposed join is kept only if at least MIN_COVERAGE of rows match.
// Graph: banks (active, and failed since 2000), their states and multi-bank holding companies,
// failures and the banks that acquired them, complaint companies with their products and top issues,
// and the supervisory documents with the banks they name and the expectations they set.
const path = require("path");
const { DATA, DISCOVER_OUT, q, pool, readJson, writeJson } = require("../common");

const MIN_COVERAGE = 0.7;
// Joins to measure beyond Discover's: [child table, [columns]] -> [parent table, [columns]].
const JOINS = [
  { child: ["structure_event", ["cert"]], parent: ["institution", ["cert"]] },
  { child: ["structure_event", ["uninum"]], parent: ["branch", ["uninum"]] },
  { child: ["structure_event", ["acq_uninum"]], parent: ["branch", ["uninum"]] },
];

async function coverage({ child: [ct, cc], parent: [pt, pc] }) {
  const notNull = cc.map((c) => `c.${c} is not null and c.${c}::text <> '0'`).join(" and ");
  const on = cc.map((c, i) => `p.${pc[i]} = c.${c}`).join(" and ");
  const [r] = await q(`select count(*)::int n, count(*) filter (where exists (select 1 from ${pt} p where ${on}))::int hit from ${ct} c where ${notNull}`);
  return { from: `${ct}.${cc.length > 1 ? `(${cc.join(", ")})` : cc[0]}`, to: `${pt}.${pc.length > 1 ? `(${pc.join(", ")})` : pc[0]}`,
    rows: r.n, matched: r.hit, coverage: r.n ? r.hit / r.n : 0, origin: "measured" };
}

(async () => {
  // ------------------------------------------------------------------ joins
  const kept = ((readJson(path.join(DISCOVER_OUT, "ocel", "decisions.json"), {}).links || {}).kept || []);
  const discoverLinks = [];
  for (const k of kept) discoverLinks.push({ ...(await coverage({ child: [k.child_table, [k.child_column]], parent: [k.parent_table, [k.parent_column]] })), origin: "discover", reason: k.reason });
  const composite = ((readJson(path.join(DISCOVER_OUT, "structure", "structure.json"), {}).links) || []).filter((l) => l.evidence === "sql_composite_containment");
  for (const l of composite) discoverLinks.push({ ...(await coverage({ child: [l.child_table, l.child_columns], parent: [l.parent_table, l.parent_columns] })), origin: "discover" });
  const fromDiscover = new Set(discoverLinks.map((l) => `${l.from}>${l.to}`));
  const measured = [];
  for (const j of JOINS) { const m = await coverage(j); if (!fromDiscover.has(`${m.from}>${m.to}`)) measured.push(m); }
  const joins = [...discoverLinks, ...measured.filter((m) => m.coverage >= MIN_COVERAGE)];
  writeJson(path.join(DATA, "joins.json"), joins);
  console.log(`joins: ${discoverLinks.length} from Discover, ${measured.filter((m) => m.coverage >= MIN_COVERAGE).length} measured (${measured.map((m) => `${m.from} ${Math.round(m.coverage * 100)}%`).join(", ")})`);

  // ------------------------------------------------------------------ records
  const latest = (await q("select max(repdte) d from quarterly_financials"))[0].d;
  const banks = await q(`select i.cert, i.name, i.city, i.stalp, i.stname, i.asset, i.dep, i.offices, i.regagnt, i.rssdhcr, i.namehcr, i.estymd, i.active,
      f.depunins, f.dep fdep
    from institution i left join quarterly_financials f on f.cert = i.cert and f.repdte = $1
    where i.active = 1 or i.cert in (select cert from bank_failure where faildate >= date '2000-01-01' and cert is not null)`, [latest]);
  const failures = await q(`select failure_id, cert, name, faildate, qbfasset, cost, restype1, bidname from bank_failure where faildate >= date '2000-01-01'`);
  const companies = await q(`select company, count(*)::int n, count(*) filter (where timely_response = 'No')::int late,
      count(*) filter (where consumer_complaint_narrative is not null)::int narratives from consumer_complaint group by 1`);
  const compProduct = await q(`select company, product, count(*)::int n from consumer_complaint group by 1, 2`);
  const compIssue = await q(`select company, product, issue, n from (select company, product, issue, count(*)::int n,
      row_number() over (partition by company order by count(*) desc) r from consumer_complaint group by 1, 2, 3) x where r <= 3`);
  const docs = readJson(path.join(DATA, "documents.json")).docs.filter((d) => d.data);

  // ------------------------------------------------------------------ graph
  const nodes = new Map(), edges = [];
  const node = (id, kind, label, props = {}) => {
    if (!nodes.has(id)) nodes.set(id, { id, kind, label, props: Object.fromEntries(Object.entries(props).filter(([, v]) => v !== null && v !== undefined && v !== "")) });
    return id;
  };
  const edge = (s, t, type, via) => { if (nodes.has(s) && nodes.has(t)) edges.push({ s, t, type, via }); };
  const bn = (v) => (v == null ? null : Math.round(v / 1e4) / 100); // thousands of dollars -> $bn, 2 decimals

  const byName = new Map();
  for (const b of banks) {
    node(`bank:${b.cert}`, "bank", b.name, { cert: b.cert, city: b.city, state: b.stalp, assets_bn: bn(b.asset), deposits_bn: bn(b.dep),
      uninsured_deposit_share: b.depunins != null && b.fdep ? Math.round((1000 * b.depunins) / b.fdep) / 10 + "%" : null,
      offices: b.offices, regulator: b.regagnt, holding_company: b.namehcr, established: b.estymd, active: b.active === 1 });
    const k = b.name.toLowerCase();
    if (!byName.has(k) || (byName.get(k).asset || 0) < (b.asset || 0)) byName.set(k, b);
  }
  const states = new Map(banks.map((b) => [b.stalp, b.stname]));
  for (const [st, name] of states) if (st) node(`state:${st}`, "state", name || st, { code: st });
  for (const b of banks) if (b.stalp) edge(`bank:${b.cert}`, `state:${b.stalp}`, "HEADQUARTERED_IN", "institution.stalp");

  const hcBanks = new Map();
  for (const b of banks) if (b.active === 1 && b.rssdhcr && b.rssdhcr !== "0") (hcBanks.get(b.rssdhcr) || hcBanks.set(b.rssdhcr, []).get(b.rssdhcr)).push(b);
  for (const [id, list] of hcBanks) {
    if (list.length < 2) continue;
    node(`holding:${id}`, "holding", list[0].namehcr || `Holding company ${id}`, { rssd: id, banks: list.length, assets_bn: bn(list.reduce((a, b) => a + (b.asset || 0), 0)) });
    for (const b of list) edge(`bank:${b.cert}`, `holding:${id}`, "OWNED_BY", "institution.rssdhcr");
  }

  for (const f of failures) {
    const id = node(`failure:${f.failure_id}`, "failure", `${f.name} failure`, { date: f.faildate, assets_bn: bn(f.qbfasset), cost_to_fund_bn: bn(f.cost), resolution: f.restype1, acquirer: f.bidname });
    if (f.cert) edge(`bank:${f.cert}`, id, "FAILED", "bank_failure.cert");
    const acq = f.bidname && byName.get(String(f.bidname).toLowerCase());
    if (acq) edge(id, `bank:${acq.cert}`, "ACQUIRED_BY", "bank_failure.bidname = institution.name");
  }

  const products = new Set(compProduct.map((r) => r.product));
  for (const p of products) node(`product:${p}`, "product", p);
  for (const c of companies) {
    const id = node(`company:${c.company}`, "company", c.company, { complaints: c.n, untimely_responses: c.late, with_narrative: c.narratives });
    const bank = byName.get(c.company.toLowerCase());
    if (bank) edge(id, `bank:${bank.cert}`, "IS_BANK", "consumer_complaint.company = institution.name (case aside)");
  }
  for (const r of compProduct) if (r.n >= 25) edge(`company:${r.company}`, `product:${r.product}`, "COMPLAINTS_ABOUT", `${r.n} complaints`);
  for (const r of compIssue) {
    const iid = node(`issue:${r.product}|${r.issue}`, "issue", r.issue, { product: r.product });
    edge(iid, `product:${r.product}`, "ISSUE_OF", "consumer_complaint.issue");
    if (r.n >= 10) edge(`company:${r.company}`, iid, "TOP_ISSUE", `${r.n} complaints`);
  }

  for (const d of docs) {
    const r = d.data;
    const id = node(`doc:${d.file}`, "document", r.title, { issuer: r.issuer, published: r.published, type: r.doc_type, file: d.file });
    for (const b of d.grounded.institutions || []) edge(id, `bank:${b.cert}`, "DISCUSSES", "bank named in the document");
    for (const t of d.grounded.tables || []) { node(`table:${t}`, "table", t); edge(id, `table:${t}`, "SPEAKS_TO", "records the document concerns"); }
    r.expectations.forEach((e, i) => { const eid = node(`expect:${d.file}:${i}`, "expectation", e.requirement, { applies_to: e.applies_to, where: e.where }); edge(id, eid, "EXPECTS", "stated in the document"); });
  }
  const kindTable = { bank: "institution", failure: "bank_failure", company: "consumer_complaint", product: "consumer_complaint" };
  for (const t of new Set(Object.values(kindTable))) node(`table:${t}`, "table", t);

  const g = { nodes: [...nodes.values()], edges };
  writeJson(path.join(DATA, "graph.json"), g);
  const byKind = {};
  for (const n of g.nodes) byKind[n.kind] = (byKind[n.kind] || 0) + 1;
  console.log("graph:", g.nodes.length, "nodes", edges.length, "edges", JSON.stringify(byKind),
    `companies matched to a bank: ${edges.filter((e) => e.type === "IS_BANK").length}, failures with acquirer: ${edges.filter((e) => e.type === "ACQUIRED_BY").length}`);
  await pool.end();
})().catch((e) => { console.error(e); process.exit(1); });
