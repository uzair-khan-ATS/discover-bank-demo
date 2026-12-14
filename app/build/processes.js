// Processes built from the database's own event dates, in the same format as Discover's mined ones.
//
//   node build/processes.js     -> data/process/model.json, data/process/event_log.csv
//
// Branch network changes: every branch with at least two structure changes since 2018 (FDIC
// structure_event): opened, purchased, acquired in a merger or failure, relocated, sold, closed.
// One case per branch (uninum), events in date order. Activity ids follow Discover's naming
// (table.column#value), so data/labels.json names them. Nothing here is mined by Discover: the
// server labels these processes as built from the event dates.
const fs = require("fs");
const path = require("path");
const { DATA, q, pool } = require("../common");

const TYPE = "branch_network";
const CODES = [711, 712, 713, 520, 722, 721];

(async () => {
  const rows = await q(`with e as (select uninum, changecode, changecode_desc, effdate, event_id, cert from structure_event
      where changecode = any($1) and uninum > 0 and effdate is not null),
    k as (select uninum from e group by 1 having count(*) >= 2)
    select e.* from e join k using (uninum) order by uninum, effdate, event_id`, [CODES]);
  const cases = new Map();
  for (const r of rows) (cases.get(r.uninum) || cases.set(r.uninum, []).get(r.uninum)).push(r);
  const act = (r) => `structure_event.effdate#${r.changecode_desc}`;
  const variants = new Map(), dfg = new Map(), start = {}, end = {};
  const csv = ["case_id,object_type,activity,timestamp,cert"];
  let events = 0;
  for (const [uninum, ev] of cases) {
    const seq = ev.map(act);
    variants.set(seq.join("\u0001"), (variants.get(seq.join("\u0001")) || 0) + 1);
    start[seq[0]] = (start[seq[0]] || 0) + 1;
    end[seq[seq.length - 1]] = (end[seq[seq.length - 1]] || 0) + 1;
    for (let i = 1; i < seq.length; i++) { const k = `${seq[i - 1]}\u0001${seq[i]}`; dfg.set(k, (dfg.get(k) || 0) + 1); }
    for (const r of ev) { csv.push(`${TYPE}:${uninum},${TYPE},${act(r)},${String(r.effdate).slice(0, 10)} 00:00:00,${r.cert}`); events++; }
  }
  const model = {
    [TYPE]: {
      grain: "branch (uninum)", num_cases: cases.size, num_events: events, built_from: "structure_event.effdate, changecode",
      start_activities: start, end_activities: end,
      dfg_edges: [...dfg.entries()].map(([k, count]) => { const [source, target] = k.split("\u0001"); return { source, target, count }; }).sort((a, b) => b.count - a.count),
      variants: [...variants.entries()].map(([k, count]) => ({ count, sequence: k.split("\u0001") })).sort((a, b) => b.count - a.count),
    },
  };
  const dir = path.join(DATA, "process");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "model.json"), JSON.stringify(model, null, 1));
  fs.writeFileSync(path.join(dir, "event_log.csv"), csv.join("\n") + "\n");
  console.log(`${TYPE}: ${cases.size} cases, ${events} events, ${variants.size} variants, ${dfg.size} transitions`);
  await pool.end();
})().catch((e) => { console.error(e); process.exit(1); });
