// Glossary from the ontology: each class and property placed on the table and column that holds it,
// with real example values. Claude proposes the placement (JSON, from a closed list of real
// tables and columns); a placement is kept only if that column exists.
//
//   node build/glossary.js     -> data/glossary.json
const path = require("path");
const { DATA, q, structured, readJson, writeJson, pool } = require("../common");

(async () => {
  const onto = readJson(path.join(DATA, "ontology.json"));
  const cols = await q(`select table_name t, column_name c from information_schema.columns where table_schema='public' order by 1, ordinal_position`);
  const colSet = new Set(cols.map((r) => `${r.t}.${r.c}`));
  const tables = [...new Set(cols.map((r) => r.t))];
  const docs = readJson(path.join(DATA, "documents.json")).docs;
  const r = await structured({
    system: "You write a business glossary for US banking and consumer finance, for executives and data teams. Plain words, no jargon left unexplained.",
    user: `Ontology classes:\n${onto.classes.map((c) => `- ${c.name}: ${c.comment || ""}`).join("\n")}\n\nProperties:\n${onto.properties.map((p) => `- ${p.name} (${p.type}) domain ${[].concat(p.domain || []).join("/")} range ${[].concat(p.range || []).join("/")}: ${p.comment || ""}`).join("\n")}\n\nDatabase columns:\n${[...colSet].join(", ")}\n\nDocuments: ${docs.length} supervisory documents (guidance, failure reviews, risk reports).\n\nFor every class give a definition of at most 25 words, its category, the table that holds it (or "" if only documents do), and up to 8 properties placed on real columns. Use only the columns listed.`,
    schema: {
      type: "object", additionalProperties: false, required: ["terms"],
      properties: {
        terms: {
          type: "array", items: {
            type: "object", additionalProperties: false, required: ["class", "term", "definition", "category", "table", "fields"],
            properties: {
              class: { type: "string", enum: onto.classes.map((c) => c.name) },
              term: { type: "string" },
              definition: { type: "string" },
              category: { type: "string", enum: ["Party", "Financial", "Event", "Activity", "Regulatory", "Location", "Document"] },
              table: { type: "string", enum: [...tables, ""] },
              fields: { type: "array", items: { type: "object", additionalProperties: false, required: ["property", "column", "meaning"], properties: { property: { type: "string" }, column: { type: "string" }, meaning: { type: "string", description: "At most 8 words" } } } },
            },
          },
        },
      },
    },
    maxTokens: 16000,
  });
  const out = [];
  for (const t of r.terms) {
    const cls = onto.classes.find((c) => c.name === t.class);
    if (!cls) continue;
    const table = tables.includes(t.table) ? t.table : null;
    const fields = [];
    for (const f of t.fields) {
      const full = f.column.includes(".") ? f.column : `${table}.${f.column}`;
      if (!colSet.has(full)) continue;
      const [ft, fc] = full.split(".");
      const ex = await q(`select ${fc}::text v, count(*)::int n from ${ft} where ${fc} is not null group by 1 order by 2 desc limit 3`);
      fields.push({ property: f.property, column: full, meaning: f.meaning, examples: ex.map((e) => e.v) });
    }
    const rows = table ? (await q(`select count(*)::int n from ${table}`))[0].n : null;
    const relates = onto.properties.filter((p) => p.type === "object" && [].concat(p.domain || []).includes(cls.name))
      .map((p) => ({ via: p.label || p.name, to: [].concat(p.range || []).map((x) => (onto.classes.find((c) => c.name === x) || {}).label || x) }));
    // A class held only in documents: count the documents (the ontology records no table for it).
    const docsFor = !table && cls.table === "" ? docs.filter((d) => d.data).length : null;
    out.push({ class: cls.name, term: t.term || cls.label, definition: t.definition, category: t.category, table, rows, documents: docsFor, fields, relates, uri: cls.uri });
  }
  writeJson(path.join(DATA, "glossary.json"), { built: new Date().toISOString(), terms: out });
  console.log(`glossary: ${out.length} terms, ${out.reduce((a, t) => a + t.fields.length, 0)} fields placed on real columns`);
  await pool.end();
})();
