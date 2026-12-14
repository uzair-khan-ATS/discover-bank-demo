// Rules checked on the live database, in the same record format as Discover's rule set (ir.json).
//
//   node build/rules.js     -> data/rules.json
//
// Each rule is written by us and measured here: `n` rows it applies to, `bad` rows that break it.
// Support is the share that follows it; a rule that holds everywhere is hard, otherwise soft.
// Provenance says "checked", never Discover: these are not mined. When Discover's own rule set for
// this database is available, the server shows it alongside.
const path = require("path");
const { DATA, q, pool, writeJson } = require("../common");

// level: business (the order and course of events) or column (dependencies and completeness).
const RULES = [
  // ---------------------------------------------------------------- business: order of events
  { level: "business", text: "A complaint is sent to the company on or after the day the consumer files it.",
    tables: ["consumer_complaint"], columns: ["consumer_complaint.date_received", "consumer_complaint.date_sent_to_company"],
    expression: `"date_received" IS NULL OR "date_sent_to_company" IS NULL OR "date_received" <= "date_sent_to_company"`,
    sql: `select count(*) filter (where date_received is not null and date_sent_to_company is not null) n,
      count(*) filter (where date_received > date_sent_to_company) bad from consumer_complaint` },
  { level: "business", text: "A failed bank is resolved on or after the day it fails.",
    tables: ["bank_failure"], columns: ["bank_failure.faildate", "bank_failure.resdate"],
    expression: `"resdate" IS NULL OR "faildate" <= "resdate"`,
    sql: `select count(*) filter (where resdate is not null) n, count(*) filter (where resdate < faildate) bad from bank_failure` },
  { level: "business", text: "A bank stops filing quarterly Call Reports once it has failed.",
    tables: ["quarterly_financials", "bank_failure"], columns: ["quarterly_financials.repdte", "bank_failure.faildate"],
    sql: `select count(distinct f.cert) n, count(distinct f.cert) filter (where exists (select 1 from quarterly_financials q where q.cert = f.cert and q.repdte > f.faildate)) bad
      from bank_failure f where f.restype = 'FAILURE' and f.cert in (select cert from quarterly_financials)` },
  { level: "business", text: "A bank that failed is no longer active in the institution register.",
    tables: ["bank_failure", "institution"], columns: ["bank_failure.cert", "institution.active"],
    sql: `select count(distinct f.cert) n, count(distinct f.cert) filter (where i.active = 1) bad from bank_failure f join institution i on i.cert = f.cert where f.restype = 'FAILURE'` },
  { level: "business", text: "A bank's record ends within three days of its failure.",
    tables: ["bank_failure", "institution"], columns: ["bank_failure.faildate", "institution.endefymd"],
    sql: `select count(*) n, count(*) filter (where i.endefymd is null or abs(i.endefymd - f.faildate) > 3) bad from bank_failure f join institution i on i.cert = f.cert
      where f.restype = 'FAILURE' and f.faildate >= date '2000-01-01'` },
  { level: "business", text: "A branch is acquired on or after the day it was established.",
    tables: ["branch"], columns: ["branch.estymd", "branch.acqdate"],
    expression: `"acqdate" IS NULL OR "estymd" IS NULL OR "estymd" <= "acqdate"`,
    sql: `select count(*) filter (where acqdate is not null and estymd is not null) n, count(*) filter (where acqdate < estymd) bad from branch` },
  { level: "business", text: "A branch opens after its bank is established, unless the bank acquired it.",
    tables: ["branch", "institution"], columns: ["branch.estymd", "branch.acqdate", "institution.estymd"],
    sql: `select count(*) n, count(*) filter (where b.estymd < i.estymd) bad from branch b join institution i on i.cert = b.cert
      where b.acqdate is null and b.estymd is not null and i.estymd is not null` },
  { level: "business", text: "A branch closes after it opened, when both are recorded.",
    tables: ["structure_event"], columns: ["structure_event.uninum", "structure_event.changecode", "structure_event.effdate"],
    sql: `select count(*) n, count(*) filter (where c.effdate < o.effdate) bad from structure_event o join structure_event c on c.uninum = o.uninum
      where o.changecode = 711 and c.changecode = 721` },
  { level: "business", text: "A branch that has closed no longer appears among the bank's current offices.",
    tables: ["structure_event", "branch"], columns: ["structure_event.uninum", "branch.uninum"],
    sql: `select count(distinct e.uninum) n, count(distinct e.uninum) filter (where b.uninum is not null) bad from structure_event e left join branch b on b.uninum = e.uninum
      where e.changecode = 721 and e.uninum > 0` },
  { level: "business", text: "A bank files its quarterly Call Reports without gaps while it is active.",
    tables: ["quarterly_financials", "institution"], columns: ["quarterly_financials.cert", "quarterly_financials.repdte", "institution.active"],
    sql: `with s as (select cert, count(*) k, min(repdte) a, max(repdte) b from quarterly_financials group by cert)
      select count(*) n, count(*) filter (where k < ((extract(year from b) - extract(year from a)) * 4 + (extract(month from b) - extract(month from a)) / 3 + 1)) bad
      from s join institution i on i.cert = s.cert where i.active = 1` },
  // ---------------------------------------------------------------- column: dependencies and completeness
  { level: "column", text: "Insured and uninsured deposits add up to domestic deposits, within 1%.",
    tables: ["quarterly_financials"], columns: ["quarterly_financials.depdom", "quarterly_financials.depins", "quarterly_financials.depunins"],
    expression: `"depdom" IS NULL OR "depins" IS NULL OR "depunins" IS NULL OR ABS("depins" + "depunins" - "depdom") <= 0.01 * "depdom"`,
    sql: `select count(*) filter (where depdom > 0 and depins is not null and depunins is not null) n,
      count(*) filter (where depdom > 0 and depins is not null and depunins is not null and abs(depins + depunins - depdom) > 0.01 * depdom) bad from quarterly_financials` },
  { level: "column", text: "Domestic deposits never exceed total deposits.",
    tables: ["quarterly_financials"], columns: ["quarterly_financials.depdom", "quarterly_financials.dep"],
    expression: `"depdom" IS NULL OR "dep" IS NULL OR "depdom" <= "dep"`,
    sql: `select count(*) filter (where depdom is not null and dep is not null) n, count(*) filter (where depdom > dep) bad from quarterly_financials` },
  { level: "column", text: "Equity capital is smaller than total assets.",
    tables: ["quarterly_financials"], columns: ["quarterly_financials.eq", "quarterly_financials.asset"],
    expression: `"eq" IS NULL OR "asset" IS NULL OR "eq" < "asset"`,
    sql: `select count(*) filter (where eq is not null and asset > 0) n, count(*) filter (where eq >= asset and asset > 0) bad from quarterly_financials` },
  { level: "column", text: "Net loans and leases never exceed total assets.",
    tables: ["quarterly_financials"], columns: ["quarterly_financials.lnlsnet", "quarterly_financials.asset"],
    expression: `"lnlsnet" IS NULL OR "asset" IS NULL OR "lnlsnet" <= "asset"`,
    sql: `select count(*) filter (where lnlsnet is not null and asset > 0) n, count(*) filter (where lnlsnet > asset) bad from quarterly_financials` },
  { level: "column", text: "Every active bank has exactly one main office.",
    tables: ["branch", "institution"], columns: ["branch.mainoff", "branch.cert"],
    sql: `with m as (select cert, count(*) filter (where mainoff = 1) k from branch group by cert)
      select count(*) n, count(*) filter (where coalesce(m.k, 0) <> 1) bad from institution i left join m on m.cert = i.cert where i.active = 1` },
  { level: "column", text: "A bank is either active or inactive, never both.",
    tables: ["institution"], columns: ["institution.active", "institution.inactive"],
    expression: `"active" + "inactive" = 1`,
    sql: `select count(*) n, count(*) filter (where coalesce(active, 0) + coalesce(inactive, 0) <> 1) bad from institution` },
  { level: "column", text: "An active bank has no end date.",
    tables: ["institution"], columns: ["institution.active", "institution.endefymd"],
    expression: `"active" = 0 OR "endefymd" IS NULL`,
    sql: `select count(*) filter (where active = 1) n, count(*) filter (where active = 1 and endefymd is not null) bad from institution` },
  { level: "column", text: "The change code determines the change description.",
    tables: ["structure_event"], columns: ["structure_event.changecode", "structure_event.changecode_desc"],
    sql: `select count(distinct changecode) n, count(*) filter (where k > 1) bad from (select changecode, count(distinct changecode_desc) k from structure_event group by 1) x` },
  { level: "column", text: "A branch's county code determines its state.",
    tables: ["branch"], columns: ["branch.stcnty", "branch.stalp"],
    sql: `select count(*) n, count(*) filter (where k > 1) bad from (select stcnty, count(distinct stalp) k from branch where stcnty is not null group by 1) x` },
  { level: "column", text: "A complaint's narrative is published only when the consumer consented.",
    tables: ["consumer_complaint"], columns: ["consumer_complaint.consumer_complaint_narrative", "consumer_complaint.consumer_consent_provided"],
    expression: `"consumer_complaint_narrative" IS NULL OR "consumer_consent_provided" = 'Consent provided'`,
    sql: `select count(*) filter (where consumer_complaint_narrative is not null) n,
      count(*) filter (where consumer_complaint_narrative is not null and consumer_consent_provided is distinct from 'Consent provided') bad from consumer_complaint` },
  { level: "column", text: "Every complaint records whether the company responded on time.",
    tables: ["consumer_complaint"], columns: ["consumer_complaint.timely_response"],
    expression: `"timely_response" IS NOT NULL`,
    sql: `select count(*) n, count(*) filter (where timely_response is null) bad from consumer_complaint` },
  { level: "column", text: "A failure record carries the bank's certificate number from 1980 on.",
    tables: ["bank_failure"], columns: ["bank_failure.cert", "bank_failure.faildate"],
    expression: `"faildate" < DATE '1980-01-01' OR "cert" IS NOT NULL`,
    sql: `select count(*) filter (where faildate >= date '1980-01-01') n, count(*) filter (where faildate >= date '1980-01-01' and cert is null) bad from bank_failure` },
];

(async () => {
  const out = [];
  for (const [i, r] of RULES.entries()) {
    const [m] = await q(r.sql);
    const n = Number(m.n), bad = Number(m.bad);
    if (!n) { console.log(`  skipped (applies to no rows): ${r.text}`); continue; }
    const support = Math.round((1 - bad / n) * 10000) / 10000;
    out.push({
      id: String(i + 1), text: r.text, expression: r.expression || null,
      scope: { tables: r.tables, columns: r.columns }, tier: null, severity: bad ? "soft" : "hard", solver_skip_reason: null,
      form: r.expression ? "row_predicate" : null,
      provenance: { profiler: "checked", found_by: ["checked"], level: r.level, rows_checked: n, support, confidence: support, violations: bad, implied_by_ddl: false, check_sql: r.sql.replace(/\s+/g, " ").trim() },
      classification: null,
    });
    console.log(`${r.level.padEnd(8)} ${String(bad).padStart(6)} of ${String(n).padStart(7)}  ${r.text}`);
  }
  writeJson(path.join(DATA, "rules.json"), { built: new Date().toISOString(), rule_set: { rules: out } });
  console.log(`rules: ${out.length} (${out.filter((r) => r.provenance.level === "business").length} business), ${out.filter((r) => r.provenance.violations).length} with violations`);
  await pool.end();
})().catch((e) => { console.error(e); process.exit(1); });
