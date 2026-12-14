// Download public FDIC BankFind data (api.fdic.gov) into real/raw/fdic/*.jsonl.
// Paged at 10,000 rows; each run resumes datasets already written.
//   node real/build/fetch_fdic.js
const fs = require("fs");
const path = require("path");

const OUT = path.join(__dirname, "..", "raw", "fdic");
const API = "https://api.fdic.gov/banks";
const PAGE = 10000;

const SETS = {
  institutions: {
    fields: "CERT,NAME,CITY,STALP,STNAME,ZIP,COUNTY,ADDRESS,LATITUDE,LONGITUDE,BKCLASS,CHARTER,CHRTAGNT,REGAGNT,FED_RSSD,RSSDHCR,NAMEHCR,STALPHCR,ESTYMD,INSDATE,ENDEFYMD,EFFDATE,ACTIVE,INACTIVE,ASSET,DEP,DEPDOM,EQ,NETINC,ROA,ROE,OFFICES,OFFDOM,SPECGRPN,WEBADDR,CBSA,CFPBFLAG,MDI_STATUS_DESC,LEI,REPDTE,CHANGEC1",
    sort: "CERT",
  },
  locations: {
    fields: "UNINUM,CERT,NAME,OFFNAME,OFFNUM,MAINOFF,SERVTYPE,SERVTYPE_DESC,ADDRESS,CITY,STALP,ZIP,COUNTY,STCNTY,LATITUDE,LONGITUDE,ESTYMD,ACQDATE,CBSA,CBSA_METRO_NAME,BKCLASS,FI_UNINUM",
    sort: "UNINUM",
  },
  failures: {
    fields: "FIN,CERT,NAME,CITY,PSTALP,FAILDATE,FAILYR,RESDATE,RESTYPE,RESTYPE1,CHCLASS1,QBFASSET,QBFDEP,COST,UNINSDEP,BIDNAME,BIDCITY,BIDSTATE,SAVR,FUND",
    sort: "FAILDATE",
  },
  history: {
    filters: "EFFYEAR:[2018 TO 2026]",
    fields: "ID,TRANSNUM,CERT,INSTNAME,UNINUM,FI_UNINUM,ORG_ROLE_CDE,CHANGECODE,CHANGECODE_DESC,EFFDATE,PROCDATE,ACQ_UNINUM,OUT_UNINUM,OFF_NUM,OFF_NAME,OFF_PCITY,OFF_PSTALP,OFF_CNTYNAME,OFF_LATITUDE,OFF_LONGITUDE,OFF_SERVTYPE_DESC,CLASS_TYPE_DESC,RELOCATE_FLAG",
    sort: "ID",
  },
  financials: {
    filters: "REPDTE:[20190331 TO 20261231]",
    fields: "ID,CERT,REPDTE,NAME,STALP,ASSET,DEP,DEPDOM,DEPINS,DEPUNINS,COREDEP,EQ,NETINC,ROA,ROE,NIMY,LNLSNET,LNLSDEPR,NCLNLSR,NTLNLSR,ELNATRY,SC,RBC1AAJ,NUMEMP,OFFDOM",
    sort: "ID",
  },
};

async function getJson(url, tries = 6) {
  for (let i = 1; ; i++) {
    try {
      const r = await fetch(url, { headers: { Accept: "application/json" } });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return await r.json();
    } catch (e) {
      if (i >= tries) throw e;
      await new Promise((res) => setTimeout(res, 2000 * i));
    }
  }
}

async function fetchSet(name, spec) {
  const file = path.join(OUT, `${name}.jsonl`);
  if (fs.existsSync(file) && fs.existsSync(file + ".done")) { console.log(name, "already downloaded"); return; }
  const out = fs.createWriteStream(file);
  let offset = 0, total = null, n = 0;
  do {
    const q = new URLSearchParams({ fields: spec.fields, limit: String(PAGE), offset: String(offset), sort_by: spec.sort, format: "json" });
    if (spec.filters) q.set("filters", spec.filters);
    const j = await getJson(`${API}/${name}?${q}`);
    total = j.meta.total;
    for (const row of j.data) { out.write(JSON.stringify(row.data) + "\n"); n++; }
    offset += PAGE;
    process.stdout.write(`\r${name}: ${n.toLocaleString()} / ${total.toLocaleString()}   `);
    if (!j.data.length) break;
  } while (offset < total);
  await new Promise((res) => out.end(res));
  fs.writeFileSync(file + ".done", String(n));
  console.log(`\n${name}: ${n.toLocaleString()} rows -> ${path.relative(process.cwd(), file)}`);
}

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const only = process.argv.slice(2);
  for (const [name, spec] of Object.entries(SETS)) if (!only.length || only.includes(name)) await fetchSet(name, spec);
})().catch((e) => { console.error(e); process.exit(1); });
