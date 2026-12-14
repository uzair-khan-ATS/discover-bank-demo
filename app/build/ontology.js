// Banking ontology from the live database, Discover's links and the structured documents.
//
//   node build/ontology.js     -> data/ontology.json, data/ontology.ttl
//
// Claude proposes classes and relations (structured outputs); the input is the real schema with row
// counts, the links ASCEND Discover kept (ocel/decisions.json), the joins measured by build/graph.js,
// and what the documents say. The Turtle is written here from that JSON, so it always parses.
const fs = require("fs");
const path = require("path");
const { DATA, DISCOVER_OUT, q, structured, readJson, writeJson, pool } = require("../common");

const BASE = "https://ascend.example/banking/ontology#";
const XSD = ["xsd:string", "xsd:integer", "xsd:decimal", "xsd:date", "xsd:boolean"];

function links() {
  const out = [];
  const dec = readJson(path.join(DISCOVER_OUT, "ocel", "decisions.json"), {});
  for (const k of (dec.links || {}).kept || []) out.push(`${k.child_table}.${k.child_column} -> ${k.parent_table}.${k.parent_column} (found by Discover)`);
  for (const j of readJson(path.join(DATA, "joins.json"), [])) if (j.origin !== "discover") out.push(`${j.from} -> ${j.to} (${Math.round(j.coverage * 100)}% of rows match)`);
  return [...new Set(out)];
}

const lit = (s) => JSON.stringify(String(s || ""));

(async () => {
  const cols = await q(`select c.table_name t, c.column_name c, c.data_type ty from information_schema.columns c where c.table_schema='public' order by 1, c.ordinal_position`);
  const tabs = await q(`select c.relname t, obj_description(c.oid) cm from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname='public' and c.relkind='r' order by 1`);
  const rows = {};
  for (const t of tabs) rows[t.t] = (await q(`select count(*)::int n from ${t.t}`))[0].n;
  const docs = readJson(path.join(DATA, "documents.json")).docs.filter((d) => d.data);
  const text = [
    "US banking database built from public FDIC and CFPB data: insured institutions, their branches, quarterly Call Report financials, structure changes, failures, and consumer complaints about financial companies. Tables and columns:",
    ...tabs.map((t) => `- ${t.t} (${rows[t.t]} rows): ${t.cm || ""} Columns: ${cols.filter((c) => c.t === t.t).map((c) => `${c.c} ${c.ty}`).join(", ")}`),
    "Links between tables, measured in the data:", ...links().map((l) => `- ${l}`),
    "Supervisory documents:",
    ...docs.map((d) => `- ${d.data.title} (${d.data.issuer}, ${d.data.published}, ${d.data.doc_type}): ${d.data.summary} Expectations: ${d.data.expectations.map((e) => e.requirement).join("; ")}`),
  ].join("\n");

  const r = await structured({
    system: "You design a business ontology (OWL) for US banking supervision and consumer finance, for executives and data teams. "
      + "Classes are business concepts, not tables, but every class that has records must map to the table that holds them. Plain names.",
    user: `${text}\n\nDesign 12 to 16 classes and their relations. Include the documents' concepts (supervisory guidance, expectations on banks, failure reviews) as classes too. `
      + "Object properties relate two classes; datatype properties give a class's key attributes. Use PascalCase class names and camelCase property names.",
    schema: {
      type: "object", additionalProperties: false, required: ["classes", "properties"],
      properties: {
        classes: { type: "array", items: { type: "object", additionalProperties: false, required: ["name", "label", "comment", "table"],
          properties: { name: { type: "string" }, label: { type: "string" }, comment: { type: "string", description: "At most 20 words" },
            table: { type: "string", enum: [...tabs.map((t) => t.t), ""], description: "Table holding its records, or empty if only documents do" } } } },
        properties: { type: "array", items: { type: "object", additionalProperties: false, required: ["name", "label", "type", "domain", "range", "comment"],
          properties: { name: { type: "string" }, label: { type: "string", description: "A short verb phrase, e.g. operates branch" },
            type: { type: "string", enum: ["object", "datatype"] }, domain: { type: "string" },
            range: { type: "string", description: "A class name for object properties, or one of " + XSD.join(", ") },
            comment: { type: "string", description: "At most 15 words" } } } },
      },
    },
    maxTokens: 16000,
  });

  const names = new Set(r.classes.map((c) => c.name));
  const classes = r.classes.map((c) => ({ ...c, uri: BASE + c.name }));
  const props = r.properties.filter((p) => names.has(p.domain) && (p.type === "object" ? names.has(p.range) : XSD.includes(p.range)));
  const ttl = [
    `@prefix : <${BASE}> .`, "@prefix owl: <http://www.w3.org/2002/07/owl#> .", "@prefix rdfs: <http://www.w3.org/2000/01/rdf-schema#> .", "@prefix xsd: <http://www.w3.org/2001/XMLSchema#> .", "",
    `<${BASE.slice(0, -1)}> a owl:Ontology ; rdfs:label "Banking operations ontology" .`, "",
    ...classes.map((c) => `:${c.name} a owl:Class ;\n  rdfs:label ${lit(c.label)} ;\n  rdfs:comment ${lit(c.comment)} .\n`),
    ...props.map((p) => `:${p.name} a ${p.type === "object" ? "owl:ObjectProperty" : "owl:DatatypeProperty"} ;\n  rdfs:label ${lit(p.label)} ;\n  rdfs:domain :${p.domain} ;\n  rdfs:range ${p.type === "object" ? ":" + p.range : p.range} ;\n  rdfs:comment ${lit(p.comment)} .\n`),
  ].join("\n");
  fs.writeFileSync(path.join(DATA, "ontology.ttl"), ttl);
  writeJson(path.join(DATA, "ontology.json"), { classes, properties: props, schema: tabs.map((t) => ({ name: t.t, rows: rows[t.t] })) });
  console.log(`ontology: ${classes.length} classes, ${props.length} properties (${props.filter((p) => p.type === "object").length} relations); ${r.properties.length - props.length} dropped for unknown classes or types`);
  await pool.end();
})().catch((e) => { console.error(e); process.exit(1); });
