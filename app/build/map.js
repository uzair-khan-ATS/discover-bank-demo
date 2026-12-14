// The branch map: every FDIC-insured branch where it stands, branch openings and closings since 2018,
// and bank failures since 2000, read from the live Postgres database.
//
//   node build/map.js     -> data/map.json
//
// Land outlines are Natural Earth's 10 m land polygons (public domain), clipped to the contiguous US frame.
const path = require("path");
const fs = require("fs");
const { REAL, DATA, q, pool } = require("../common");

const BOX = { w: -125.5, e: -66, s: 24, n: 49.6 }; // contiguous United States
const inBox = (lon, lat) => lon >= BOX.w && lon <= BOX.e && lat >= BOX.s && lat <= BOX.n;
const r3 = (v) => Math.round(v * 1000) / 1000;
const yearOf = (d) => (d ? Number(String(d).slice(0, 4)) : null);

function land() {
  const g = JSON.parse(fs.readFileSync(path.join(REAL, "geo", "land_10m.geojson"), "utf8"));
  const rings = [];
  const pad = 3;
  for (const f of g.features) {
    const polys = f.geometry.type === "Polygon" ? [f.geometry.coordinates] : f.geometry.coordinates;
    for (const poly of polys) for (const ring of poly) {
      if (!ring.some(([lo, la]) => lo >= BOX.w - pad && lo <= BOX.e + pad && la >= BOX.s - pad && la <= BOX.n + pad)) continue;
      // Thin the outline: drop points closer than ~0.04 degrees to the last kept one.
      const out = [];
      for (const [lo, la] of ring) {
        const last = out[out.length - 1];
        if (!last || Math.abs(last[0] - lo) + Math.abs(last[1] - la) > 0.04) out.push([Math.round(lo * 100) / 100, Math.round(la * 100) / 100]);
      }
      if (out.length > 3) rings.push(out);
    }
  }
  return rings;
}

(async () => {
  const branches = await q(`select b.longitude lon, b.latitude lat, b.cert, b.estymd, b.servtype from branch b where b.latitude is not null and b.longitude is not null`);
  const events = await q(`select changecode code, effdate d, cert, off_longitude lon, off_latitude lat from structure_event
    where changecode in (711, 721) and off_latitude is not null and off_longitude is not null and off_latitude <> 0`);
  const failures = await q(`select f.name, f.faildate d, f.qbfasset asset, f.cost, f.cert, i.longitude lon, i.latitude lat, f.restype1 res
    from bank_failure f left join institution i on i.cert = f.cert where f.faildate >= date '2000-01-01'`);
  const banks = await q(`select i.cert, i.name, i.stalp st, i.asset, i.offices, i.namehcr hc from institution i where i.active = 1`);
  const out = {
    box: BOX,
    land: land(),
    // [lon, lat, cert, year established]
    branches: branches.filter((b) => inBox(b.lon, b.lat)).map((b) => [r3(b.lon), r3(b.lat), b.cert, yearOf(b.estymd)]),
    // [lon, lat, cert, year, 1 opened | 0 closed]
    events: events.filter((e) => inBox(e.lon, e.lat)).map((e) => [r3(e.lon), r3(e.lat), e.cert, yearOf(e.d), e.code === 711 ? 1 : 0]),
    failures: failures.filter((f) => f.lon != null && inBox(f.lon, f.lat)).map((f) => ({ name: f.name, date: f.d, asset: f.asset, cost: f.cost, cert: f.cert, lon: r3(f.lon), lat: r3(f.lat), res: f.res })),
    banks: Object.fromEntries(banks.map((b) => [b.cert, [b.name, b.st, b.asset, b.offices, b.hc]])),
  };
  fs.mkdirSync(DATA, { recursive: true }); fs.writeFileSync(path.join(DATA, "map.json"), JSON.stringify(out)); // compact: it is large
  console.log(`map: ${out.land.length} land rings, ${out.branches.length} branches, ${out.events.length} openings/closings, ${out.failures.length} failures, ${Object.keys(out.banks).length} active banks`);
  await pool.end();
})().catch((e) => { console.error(e); process.exit(1); });
