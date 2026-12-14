// Business names for Discover's activities and processes, for display only. Discover names an
// activity by the column that timestamps it (e.g. consumer_complaint.date_sent_to_company);
// Claude proposes the name a banking executive would use, from the table's and column's
// definitions. Only names for activities that exist are kept.
//
//   node build/labels.js     -> data/labels.json
const path = require("path");
const { DATA, DISCOVER_OUT, q, structured, readJson, writeJson, pool } = require("../common");

(async () => {
  const pm = readJson(path.join(DISCOVER_OUT, "pm4py", "with_dedupe.json"));
  const tables = new Set((await q("select table_name t from information_schema.tables where table_schema='public'")).map((r) => r.t));
  const types = Object.keys(pm).filter((k) => tables.has(k));
  const acts = [...new Set(types.flatMap((k) => (pm[k].dfg_edges || []).flatMap((e) => [e.source, e.target])))].sort();
  const comments = await q(`select c.table_name t, c.column_name c, col_description(format('%I', c.table_name)::regclass, c.ordinal_position) d
    from information_schema.columns c where c.table_schema='public'`);
  const desc = Object.fromEntries(comments.map((r) => [`${r.t}.${r.c}`, r.d || ""]));
  const r = await structured({
    system: "You name steps of banking and consumer-finance processes for executives. Names are 2 to 5 words, sentence case, past events (e.g. 'Complaint sent to company'), no table or column names.",
    user: `Processes (object types): ${types.join(", ")}\n\nActivities (table.column, optionally #value where the value is a code such as INITIAL or MODIFICATION):\n${acts.map((a) => `- ${a} :: ${desc[a.split("#")[0]] || ""}`).join("\n")}\n\nName every activity and every process.`,
    schema: {
      type: "object", additionalProperties: false, required: ["activities", "processes"],
      properties: {
        activities: { type: "array", items: { type: "object", additionalProperties: false, required: ["id", "name"], properties: { id: { type: "string", enum: acts }, name: { type: "string" } } } },
        processes: { type: "array", items: { type: "object", additionalProperties: false, required: ["id", "name", "purpose"], properties: { id: { type: "string", enum: types }, name: { type: "string", description: "2-4 words" }, purpose: { type: "string", description: "At most 14 words: what this lifecycle covers" } } } },
      },
    },
    maxTokens: 12000,
  });
  // Keep the hand-set choices (which processes the demo shows, which opens first) across re-runs.
  const prev = readJson(path.join(DATA, "labels.json"), {});
  const out = { activities: {}, processes: {}, ...(prev.workflows ? { workflows: prev.workflows } : {}), ...(prev.default_process ? { default_process: prev.default_process } : {}) };
  for (const a of r.activities) if (acts.includes(a.id)) out.activities[a.id] = a.name;
  for (const p of r.processes) if (types.includes(p.id)) out.processes[p.id] = { name: p.name, purpose: p.purpose };
  writeJson(path.join(DATA, "labels.json"), out);
  console.log(`labels: ${Object.keys(out.activities).length}/${acts.length} activities, ${Object.keys(out.processes).length}/${types.length} processes`);
  console.log(Object.entries(out.processes).map(([k, v]) => `${k}: ${v.name}`).join("\n"));
  await pool.end();
})();
