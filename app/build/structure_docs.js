// Turn each regulator document into a structured record, then ground the banks it names in Postgres.
//
//   node build/structure_docs.js        -> data/documents.json   (FORCE=1 to redo cached records)
//
// Documents: Federal Reserve, OCC and interagency guidance, failure reviews and risk reports (PDF).
// Claude answers in JSON (structured outputs). A bank the document names is kept only if an FDIC
// institution of that name exists in the database; the tables a document speaks to must exist too.
const path = require("path");
const { REAL, DATA, q, structured, readJson, writeJson, pool } = require("../common");

const SYSTEM = "You extract facts from US banking supervisory documents into JSON. "
  + "Use only what the document states. Keep every text field short and plain: a phrase, not a paragraph. "
  + "Leave a string empty and a number null when the document does not give it.";

const str = { type: "string" };
function schema(tables) {
  return {
    type: "object", additionalProperties: false,
    required: ["title", "issuer", "published", "doc_type", "summary", "themes", "expectations", "institutions_named", "metrics", "governs_tables", "ai_relevance"],
    properties: {
      title: { type: "string", description: "The document's subject in at most 8 words" },
      issuer: { type: "string", description: "Issuing agency or agencies, e.g. Federal Reserve Board" },
      published: { type: "string", description: "YYYY-MM-DD, or YYYY-MM if no day is given" },
      doc_type: { type: "string", enum: ["supervisory_guidance", "failure_review", "risk_report"] },
      summary: { type: "string", description: "What the document says, at most 35 words" },
      themes: {
        type: "array", description: "The 4-6 most important findings or themes",
        items: { type: "object", additionalProperties: false, required: ["theme", "finding"],
          properties: { theme: { type: "string", description: "1-4 words" }, finding: { type: "string", description: "At most 20 words" } } },
      },
      expectations: {
        type: "array", description: "The 3-8 most significant expectations on banks or their boards, or lessons banks must act on",
        items: { type: "object", additionalProperties: false, required: ["requirement", "applies_to", "where"],
          properties: {
            requirement: { type: "string", description: "At most 15 words" },
            applies_to: { type: "string", description: "Who, at most 8 words, e.g. banks using models" },
            where: { type: "string", description: "Section or page reference in the document, short" },
          } },
      },
      institutions_named: { type: "array", items: str, description: "Banks the document discusses by name, using the bank's full name" },
      metrics: {
        type: "array", description: "Up to 6 figures the document cites that a banking executive would remember",
        items: { type: "object", additionalProperties: false, required: ["metric", "value"],
          properties: { metric: { type: "string", description: "At most 8 words" }, value: { type: "string", description: "At most 10 words" } } },
      },
      governs_tables: {
        type: "array", items: { type: "string", enum: tables },
        description: "Tables of the banking database whose records this document speaks to",
      },
      ai_relevance: { type: "string", description: "How the document bears on banks using AI, models or analytics, at most 25 words; empty if it does not" },
    },
  };
}

async function pool4(items, fn, n = 3) {
  const out = new Array(items.length);
  let i = 0;
  await Promise.all(Array.from({ length: n }, async () => {
    while (i < items.length) { const k = i++; out[k] = await fn(items[k], k); }
  }));
  return out;
}

// A named bank is kept when an FDIC institution has exactly that name (case aside); the largest wins.
async function ground(rec, tables) {
  const banks = [];
  for (const name of rec.institutions_named || []) {
    const r = await q(`select cert, name, active, asset from institution where lower(name) = lower($1)
      order by coalesce(asset, 0) desc limit 1`, [name.trim()]);
    if (r.length) banks.push({ named: name, cert: r[0].cert, name: r[0].name, active: r[0].active === 1 });
  }
  return { institutions: banks, tables: (rec.governs_tables || []).filter((t) => tables.includes(t)) };
}

(async () => {
  const docs = readJson(path.join(REAL, "docs_text.json"));
  const tables = (await q("select table_name from information_schema.tables where table_schema='public' order by 1")).map((r) => r.table_name);
  const prev = readJson(path.join(DATA, "documents.json"), { docs: [] });
  const cached = Object.fromEntries(prev.docs.filter((d) => d.data).map((d) => [d.file, d]));
  const out = await pool4(docs, async (d) => {
    const base = { file: d.file, kind: d.kind, pages: d.pages || null, chars: d.chars };
    if (cached[d.file] && !process.env.FORCE) return cached[d.file];
    try {
      const data = await structured({
        system: SYSTEM, schema: schema(tables), maxTokens: 12000,
        user: "This is a US bank supervisory document (guidance, a review of a bank failure, or a risk report). "
          + "Page layout was lost in text extraction.\n\n" + d.text.slice(0, 180000),
      });
      const grounded = await ground(data, tables);
      console.log(`  ${d.file}: ok  type=${data.doc_type}  banks=${grounded.institutions.map((b) => b.name).join("; ") || "none"}  tables=${grounded.tables.join(",")}`);
      return { ...base, type: data.doc_type, data, grounded };
    } catch (e) {
      console.log(`  ${d.file}: FAILED ${e.message}`);
      return { ...base, type: "document", error: e.message };
    }
  });
  writeJson(path.join(DATA, "documents.json"), { built: new Date().toISOString(), docs: out });
  console.log("wrote data/documents.json", out.filter((d) => d.data).length, "of", out.length);
  await pool.end();
})();
