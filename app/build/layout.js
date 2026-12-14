// Positions for the full knowledge graph, computed once with ForceAtlas2 (the layout the
// browser view uses), so the page opens on a settled picture.
//
//   node build/layout.js     -> data/graph_layout.json
//
// The glossary's concepts join the graph here, each tied to the table that holds it.
const path = require("path");
const Graph = require("graphology");
const forceAtlas2 = require("graphology-layout-forceatlas2");
const noverlap = require("graphology-layout-noverlap");
const { DATA, readJson, writeJson } = require("../common");

const g0 = readJson(path.join(DATA, "graph.json"));
const glossary = readJson(path.join(DATA, "glossary.json"), { terms: [] });
const G = new Graph({ multi: false, type: "undirected" });
let seed = 7;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const add = (id, kind, label, props) => { if (!G.hasNode(id)) G.addNode(id, { kind, label, props: props || {}, x: rnd() * 1000, y: rnd() * 1000 }); };
for (const n of g0.nodes) add(n.id, n.kind, n.label, n.props);
for (const e of g0.edges) if (G.hasNode(e.s) && G.hasNode(e.t) && e.s !== e.t && !G.hasEdge(e.s, e.t)) G.addEdge(e.s, e.t, { type: e.type, via: e.via });
for (const t of glossary.terms) {
  const id = `concept:${t.class}`;
  add(id, "concept", t.term, { definition: t.definition, category: t.category, table: t.table });
  if (t.table) { add(`table:${t.table}`, "table", t.table); if (!G.hasEdge(id, `table:${t.table}`)) G.addEdge(id, `table:${t.table}`, { type: "HELD_IN", via: "glossary" }); }
  for (const r of t.relates || []) for (const to of r.to) {
    const other = glossary.terms.find((x) => x.term === to || x.class === to);
    if (other && other.class !== t.class && !G.hasEdge(id, `concept:${other.class}`)) { add(`concept:${other.class}`, "concept", other.term, {}); G.addEdge(id, `concept:${other.class}`, { type: r.via.toUpperCase().replace(/ /g, "_"), via: "ontology" }); }
  }
}
const settings = { ...forceAtlas2.inferSettings(G), barnesHutOptimize: true, gravity: 1, scalingRatio: 10, slowDown: 2, linLogMode: false };
const t0 = Date.now();
forceAtlas2.assign(G, { iterations: 600, settings });
noverlap.assign(G, { maxIterations: 120, settings: { ratio: 1.15, margin: 1 } });
const ids = G.nodes();
const index = new Map(ids.map((id, i) => [id, i]));
const out = {
  nodes: ids.map((id) => { const a = G.getNodeAttributes(id); return { id, k: a.kind, l: a.label, x: +a.x.toFixed(1), y: +a.y.toFixed(1), d: G.degree(id), p: a.props }; }),
  edges: G.mapEdges((e, a, s, t) => [index.get(s), index.get(t), a.type, a.via || ""]),
};
writeJson(path.join(DATA, "graph_layout.json"), out);
console.log(`layout: ${out.nodes.length} nodes, ${out.edges.length} edges in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
