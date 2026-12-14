// Load public banking data into Postgres for the Discover demo.
//
//   node real/build/load_pg.js            (reads real/raw, connection from real/.env)
//
// Sources, all public:
//   FDIC BankFind (api.fdic.gov): institutions, branch offices, failures, structure-change
//     events 2018 on, and quarterly Call Report financials 2019 on.
//   CFPB Consumer Complaint Database (via a public mirror of the CFPB data): complaints received
//     January 2023 to April 2024, all products except credit reporting, every company except
//     Wells Fargo.
// Tables keep the sources' own field names (lower-cased). Primary keys are declared; foreign keys
// are not, as in most operational databases: finding the links is Discover's job.
const fs = require("fs");
const path = require("path");
const readline = require("readline");
const { Client } = require("pg");

const RAW = path.resolve(__dirname, "../raw");
const env = Object.fromEntries(fs.readFileSync(path.resolve(__dirname, "../.env"), "utf8").split(/\r?\n/).filter(Boolean).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));

// "04/18/1916", "4/19/1934", "20190331", "2023-06-16T00:00:00" -> "YYYY-MM-DD"; open-ended 9999 dates -> null.
function date(v) {
  if (v === null || v === undefined) return null;
  v = String(v).trim();
  let m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(v);
  let out = m ? `${m[3]}-${m[1].padStart(2, "0")}-${m[2].padStart(2, "0")}` : null;
  if (!out && (m = /^(\d{4})(\d{2})(\d{2})$/.exec(v))) out = `${m[1]}-${m[2]}-${m[3]}`;
  if (!out && (m = /^(\d{4}-\d{2}-\d{2})/.exec(v))) out = m[1];
  return out && !out.startsWith("9999") ? out : null;
}
const number = (v) => (v === null || v === undefined || v === "" || isNaN(Number(v)) ? null : Number(v));
const text = (v) => (v === null || v === undefined || v === "" ? null : String(v));

// name -> { file, cols: [[column, type, sourceField?]], pk, comment, keep?(row) }
const TABLES = {
  institution: {
    file: "fdic/institutions.jsonl", pk: ["cert"],
    comment: "FDIC-insured institutions, active and inactive, with the latest reported totals (FDIC BankFind Institutions). Amounts in thousands of dollars.",
    cols: [
      ["cert", "bigint"], ["name", "text"], ["city", "text"], ["stalp", "text"], ["stname", "text"], ["zip", "text"], ["county", "text"], ["address", "text"],
      ["latitude", "double precision"], ["longitude", "double precision"], ["bkclass", "text"], ["charter", "text"], ["chrtagnt", "text"], ["regagnt", "text"],
      ["fed_rssd", "text"], ["rssdhcr", "text"], ["namehcr", "text"], ["stalphcr", "text"], ["estymd", "date"], ["insdate", "date"], ["endefymd", "date"], ["effdate", "date"],
      ["active", "integer"], ["inactive", "integer"], ["asset", "double precision"], ["dep", "double precision"], ["depdom", "double precision"], ["eq", "double precision"],
      ["netinc", "double precision"], ["roa", "double precision"], ["roe", "double precision"], ["offices", "integer"], ["offdom", "integer"], ["specgrpn", "text"],
      ["webaddr", "text"], ["cbsa", "text"], ["cfpbflag", "integer"], ["mdi_status_desc", "text"], ["lei", "text"], ["repdte", "date"], ["changec1", "integer"],
    ],
  },
  branch: {
    file: "fdic/locations.jsonl", pk: ["uninum"],
    comment: "Branch and office locations of FDIC-insured institutions (FDIC BankFind Locations).",
    cols: [
      ["uninum", "bigint"], ["cert", "bigint"], ["name", "text"], ["offname", "text"], ["offnum", "integer"], ["mainoff", "integer"], ["servtype", "integer"], ["servtype_desc", "text"],
      ["address", "text"], ["city", "text"], ["stalp", "text"], ["zip", "text"], ["county", "text"], ["stcnty", "text"], ["latitude", "double precision"], ["longitude", "double precision"],
      ["estymd", "date"], ["acqdate", "date"], ["cbsa", "text"], ["cbsa_metro_name", "text"], ["bkclass", "text"], ["fi_uninum", "bigint"],
    ],
  },
  bank_failure: {
    file: "fdic/failures.jsonl", pk: ["failure_id"],
    comment: "Failures and assistance transactions of FDIC-insured institutions since 1934 (FDIC BankFind Failures). Amounts in thousands of dollars; cost is the estimated loss to the Deposit Insurance Fund.",
    cols: [
      ["failure_id", "bigint", "ID"], ["fin", "text"], ["cert", "bigint"], ["name", "text"], ["city", "text"], ["pstalp", "text"], ["faildate", "date"], ["failyr", "integer"],
      ["resdate", "date"], ["restype", "text"], ["restype1", "text"], ["chclass1", "text"], ["qbfasset", "double precision"], ["qbfdep", "double precision"],
      ["cost", "double precision"], ["uninsdep", "double precision"], ["bidname", "text"], ["bidcity", "text"], ["bidstate", "text"], ["savr", "text"], ["fund", "text"],
    ],
  },
  structure_event: {
    file: "fdic/history.jsonl", pk: ["event_id"],
    comment: "Structure changes of FDIC-insured institutions and their branches since 2018: branch openings, closings, relocations, sales, mergers and failures (FDIC BankFind History).",
    cols: [
      ["event_id", "text", "ID"], ["transnum", "bigint"], ["cert", "bigint"], ["instname", "text"], ["uninum", "bigint"], ["fi_uninum", "bigint"], ["org_role_cde", "text"],
      ["changecode", "integer"], ["changecode_desc", "text"], ["effdate", "date"], ["procdate", "date"], ["acq_uninum", "bigint"], ["out_uninum", "bigint"],
      ["off_num", "integer"], ["off_name", "text"], ["off_pcity", "text"], ["off_pstalp", "text"], ["off_cntyname", "text"], ["off_latitude", "double precision"],
      ["off_longitude", "double precision"], ["off_servtype_desc", "text"], ["class_type_desc", "text"], ["relocate_flag", "integer"],
    ],
  },
  quarterly_financials: {
    file: "fdic/financials.jsonl", pk: ["cert", "repdte"],
    comment: "Quarterly Call Report financials per institution since 2019 (FDIC BankFind Financials). Amounts in thousands of dollars; ratios in percent.",
    cols: [
      ["cert", "bigint"], ["repdte", "date"], ["name", "text"], ["stalp", "text"], ["asset", "double precision"], ["dep", "double precision"], ["depdom", "double precision"],
      ["depins", "double precision"], ["depunins", "double precision"], ["coredep", "double precision"], ["eq", "double precision"], ["netinc", "double precision"],
      ["roa", "double precision"], ["roe", "double precision"], ["nimy", "double precision"], ["lnlsnet", "double precision"], ["lnlsdepr", "double precision"],
      ["nclnlsr", "double precision"], ["ntlnlsr", "double precision"], ["elnatry", "double precision"], ["sc", "double precision"], ["rbc1aaj", "double precision"],
      ["numemp", "double precision"], ["offdom", "integer"],
    ],
  },
  consumer_complaint: {
    file: "cfpb/complaints_2023_2024.jsonl", pk: ["complaint_id"], lower: false,
    comment: "Consumer complaints about financial products sent to companies for response, January 2023 to April 2024 (CFPB Consumer Complaint Database). Credit-reporting complaints are left out. Narratives appear only where the consumer consented to publish them.",
    cols: [
      ["complaint_id", "bigint"], ["date_received", "date"], ["product", "text"], ["sub_product", "text"], ["issue", "text"], ["sub_issue", "text"], ["company", "text"],
      ["state", "text"], ["zip_code", "text"], ["submitted_via", "text"], ["date_sent_to_company", "date"], ["company_response_to_consumer", "text"],
      ["timely_response", "text"], ["company_public_response", "text"], ["tags", "text"], ["consumer_consent_provided", "text"], ["consumer_disputed", "text"],
      ["consumer_complaint_narrative", "text"],
    ],
  },
};

const convert = (type) => (type === "date" ? date : type === "text" ? text : number);

async function load(c, name, t) {
  const cols = t.cols.map(([col, type, src]) => ({ col, type, src: src || (t.lower === false ? col : col.toUpperCase()), conv: convert(type) }));
  await c.query(`DROP TABLE IF EXISTS "${name}" CASCADE`);
  await c.query(`CREATE TABLE "${name}" (${cols.map((x) => `"${x.col}" ${x.type}`).join(", ")}, PRIMARY KEY (${t.pk.map((k) => `"${k}"`).join(", ")}))`);
  await c.query(`COMMENT ON TABLE "${name}" IS ${c.escapeLiteral(t.comment)}`);
  const per = Math.max(50, Math.floor(30000 / cols.length));
  const seen = new Set();
  let batch = [], n = 0, dup = 0;
  const flush = async () => {
    if (!batch.length) return;
    const vals = [];
    const ph = batch.map((r, j) => `(${cols.map((x, k) => { vals.push(r[k]); return `$${j * cols.length + k + 1}`; }).join(",")})`).join(",");
    await c.query(`INSERT INTO "${name}" (${cols.map((x) => `"${x.col}"`).join(",")}) VALUES ${ph}`, vals);
    n += batch.length; batch = [];
  };
  const rl = readline.createInterface({ input: fs.createReadStream(path.join(RAW, t.file)), crlfDelay: Infinity });
  for await (const line of rl) {
    if (!line.trim()) continue;
    const o = JSON.parse(line);
    const row = cols.map((x) => x.conv(o[x.src]));
    const key = t.pk.map((k) => row[cols.findIndex((x) => x.col === k)]).join("|");
    if (seen.has(key) || t.pk.some((k) => row[cols.findIndex((x) => x.col === k)] === null)) { dup++; continue; }
    seen.add(key);
    batch.push(row);
    if (batch.length >= per) await flush();
  }
  await flush();
  console.log(`${name.padEnd(22)} ${String(n).padStart(8)} rows  ${cols.length} columns  pk(${t.pk.join(", ")})${dup ? `  (${dup} rows without a unique key dropped)` : ""}`);
}

(async () => {
  const c = new Client({ host: env.PGHOST, port: +env.PGPORT, database: env.PGDATABASE, user: env.PGUSER, password: env.PGPASSWORD });
  await c.connect();
  const only = process.argv.slice(2);
  for (const [name, t] of Object.entries(TABLES)) if (!only.length || only.includes(name)) await load(c, name, t);
  await c.query("ANALYZE");
  await c.end();
})().catch((e) => { console.error(e); process.exit(1); });
