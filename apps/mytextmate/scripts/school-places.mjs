// Where every Canvas school is, for the park's Harbor (9th house: the world of Canvas schools, Mr. Levine, 2026-11-18).
//
//   node scripts/school-places.mjs        writes src/data/schoolPlaces.ts
//
// Every school in Canvas's public school search (the picker's list), located from Wikidata by its exact English name
// with coordinates, an educational institution, and its English Wikipedia article if it has one. A name that matches
// places far apart (many "Lincoln High School"s) is left out rather than guessed. Also a small land map of the world
// from Natural Earth (public domain), drawn as rows of bits, so the Harbor needs no outside request. Public data only:
// no student, count or lead is in the file. Run again now and then; schools join Canvas every week.

import { writeFileSync, mkdirSync } from "node:fs";

const AGENT = "MyTextMateSchoolMap/1.0"; // a generic name, no contact details
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function canvasSchools() {
  const byDomain = new Map();
  for (let page = 1; ; page++) {
    const res = await fetch(`https://canvas.instructure.com/api/v1/accounts/search?per_page=100&page=${page}`);
    const list = await res.json();
    if (!Array.isArray(list) || !list.length) break;
    for (const s of list) {
      const domain = String(s.domain || "").trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "");
      const name = String(s.name || "").trim().replace(/\s+/g, " ");
      if (domain && name && !byDomain.has(domain)) byDomain.set(domain, name);
    }
  }
  return [...byDomain].map(([domain, name]) => ({ domain, name }));
}

const km = (a, b) => {
  const r = Math.PI / 180, dLat = (b[0] - a[0]) * r, dLon = (b[1] - a[1]) * r;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a[0] * r) * Math.cos(b[0] * r) * Math.sin(dLon / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
};

async function locate(names) {
  const found = new Map(); // name -> { lat, lon, wiki }
  const unique = [...new Set(names)];
  for (let i = 0; i < unique.length; i += 120) {
    const batch = unique.slice(i, i + 120);
    const values = batch.map((n) => JSON.stringify(n) + "@en").join(" ");
    const query = `SELECT ?label ?coord ?article WHERE {
      VALUES ?label { ${values} }
      ?item rdfs:label ?label; wdt:P625 ?coord; wdt:P31/wdt:P279* wd:Q2385804.
      OPTIONAL { ?article schema:about ?item; schema:isPartOf <https://en.wikipedia.org/>. }
    }`;
    let json = null;
    for (let tries = 0; tries < 4 && !json; tries++) {
      try {
        const res = await fetch("https://query.wikidata.org/sparql", { method: "POST", headers: { "User-Agent": AGENT, Accept: "application/sparql-results+json", "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ query }) });
        if (res.ok) json = await res.json(); else await sleep(5000 * (tries + 1));
      } catch { await sleep(5000 * (tries + 1)); }
    }
    if (!json) { console.log(`batch ${i} failed`); continue; }
    const hits = new Map();
    for (const b of json.results.bindings) {
      const m = /Point\(([-\d.]+) ([-\d.]+)\)/.exec(b.coord.value);
      if (!m) continue;
      const name = b.label.value, at = [Number(m[2]), Number(m[1])];
      const wiki = b.article ? decodeURIComponent(b.article.value.replace("https://en.wikipedia.org/wiki/", "")) : null;
      if (!hits.has(name)) hits.set(name, []);
      hits.get(name).push({ at, wiki });
    }
    for (const [name, list] of hits) {
      if (list.some((h) => km(h.at, list[0].at) > 50)) continue; // places far apart: ambiguous, left out
      const best = list.find((h) => h.wiki) ?? list[0];
      found.set(name, { lat: Math.round(best.at[0] * 100) / 100, lon: Math.round(best.at[1] * 100) / 100, wiki: best.wiki });
    }
    console.log(`${Math.min(i + 120, unique.length)} of ${unique.length} names, ${found.size} located`);
    await sleep(1000);
  }
  return found;
}

// Natural Earth's land, rasterized to an equirectangular grid of 1.5 degrees (240 by 100, latitude 85 to -65).
async function land() {
  const res = await fetch("https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_110m_land.geojson");
  const geo = await res.json();
  const rings = [];
  for (const f of geo.features) {
    const g = f.geometry;
    const polys = g.type === "Polygon" ? [g.coordinates] : g.coordinates;
    for (const p of polys) rings.push(p[0]);
  }
  const inside = (lon, lat, ring) => {
    let c = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i], [xj, yj] = ring[j];
      if ((yi > lat) !== (yj > lat) && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) c = !c;
    }
    return c;
  };
  const rows = [];
  for (let r = 0; r < 100; r++) {
    let row = "";
    const lat = 85 - (r + 0.5) * 1.5;
    for (let c = 0; c < 240; c++) {
      const lon = -180 + (c + 0.5) * 1.5;
      row += rings.some((ring) => inside(lon, lat, ring)) ? "1" : "0";
    }
    rows.push(row);
  }
  return rows;
}

const schools = await canvasSchools();
console.log(`${schools.length} Canvas schools`);
const places = await locate(schools.map((s) => s.name));
const located = schools.filter((s) => places.has(s.name)).map((s) => { const p = places.get(s.name); return [s.name, s.domain, p.lat, p.lon, p.wiki]; });
const out = { made: new Date().toISOString().slice(0, 10), total: schools.length, land: await land(), schools: located };
mkdirSync(new URL("../src/data/", import.meta.url), { recursive: true });
const header = "// Made by scripts/school-places.mjs: every Canvas school Wikidata could place, and the world's land (Natural Earth).\n// Public data only. Run the script again to refresh it.\n";
writeFileSync(new URL("../src/data/schoolPlaces.ts", import.meta.url), header + "export const SCHOOL_PLACES: { made: string; total: number; land: string[]; schools: [string, string, number, number, string | null][] } = " + JSON.stringify(out) + ";\n");
console.log(`located ${located.length} of ${schools.length}; written src/data/schoolPlaces.ts`);
