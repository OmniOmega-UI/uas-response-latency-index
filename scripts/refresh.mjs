// Keyless live-data refresh for the UAS Response Latency Index.
// Runs on GitHub Actions every 6 hours (see .github/workflows/refresh-live-data.yml).
// Pulls public news (GDELT, Google News RSS, trade-press RSS), finds U.S. drone programs
// with simple keyword rules and a city gazetteer, and flags possible incidents for review.
// Nothing found here enters the graded index automatically: incidents are candidates only.
// Node 20+, no dependencies.

import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT = path.join(ROOT, "data", "live");
const UA = "UAS-Response-Latency-Index/1.0 (+https://omniomega-ui.github.io/uas-response-latency-index/)";
const NOW = new Date();

const STATES = { AL:"Alabama",AK:"Alaska",AZ:"Arizona",AR:"Arkansas",CA:"California",CO:"Colorado",CT:"Connecticut",DE:"Delaware",FL:"Florida",GA:"Georgia",HI:"Hawaii",ID:"Idaho",IL:"Illinois",IN:"Indiana",IA:"Iowa",KS:"Kansas",KY:"Kentucky",LA:"Louisiana",ME:"Maine",MD:"Maryland",MA:"Massachusetts",MI:"Michigan",MN:"Minnesota",MS:"Mississippi",MO:"Missouri",MT:"Montana",NE:"Nebraska",NV:"Nevada",NH:"New Hampshire",NJ:"New Jersey",NM:"New Mexico",NY:"New York",NC:"North Carolina",ND:"North Dakota",OH:"Ohio",OK:"Oklahoma",OR:"Oregon",PA:"Pennsylvania",RI:"Rhode Island",SC:"South Carolina",SD:"South Dakota",TN:"Tennessee",TX:"Texas",UT:"Utah",VT:"Vermont",VA:"Virginia",WA:"Washington",WV:"West Virginia",WI:"Wisconsin",WY:"Wyoming",DC:"District of Columbia" };
// AP-style state abbreviations used in headlines
const AP = { AL:"Ala.",AZ:"Ariz.",AR:"Ark.",CA:"Calif.",CO:"Colo.",CT:"Conn.",DE:"Del.",FL:"Fla.",GA:"Ga.",IL:"Ill.",IN:"Ind.",KS:"Kan.",KY:"Ky.",LA:"La.",MD:"Md.",MA:"Mass.",MI:"Mich.",MN:"Minn.",MS:"Miss.",MO:"Mo.",MT:"Mont.",NE:"Neb.",NV:"Nev.",NH:"N.H.",NJ:"N.J.",NM:"N.M.",NY:"N.Y.",NC:"N.C.",ND:"N.D.",OK:"Okla.",OR:"Ore.",PA:"Pa.",RI:"R.I.",SC:"S.C.",SD:"S.D.",TN:"Tenn.",VT:"Vt.",VA:"Va.",WA:"Wash.",WV:"W.Va.",WI:"Wis.",WY:"Wyo." };

const gnews = (q) => `https://news.google.com/rss/search?q=${encodeURIComponent(q)}+when:14d&hl=en-US&gl=US&ceid=US:en`;
const gdelt = (q) => `https://api.gdeltproject.org/api/v2/doc/doc?query=${encodeURIComponent(q + " sourcelang:english")}&mode=artlist&format=json&maxrecords=75&timespan=14d&sort=datedesc`;

const SOURCES = [
  { name: "Google News", kind: "rss",   url: gnews('"drone as first responder"') },
  { name: "Google News", kind: "rss",   url: gnews('police drone program launches') },
  { name: "Google News", kind: "rss",   url: gnews('fire department drone program') },
  { name: "Google News", kind: "rss",   url: gnews('drone sightings airport closed') },
  { name: "Google News", kind: "rss",   url: gnews('counter-drone incident') },
  { name: "DroneLife",   kind: "rss",   url: "https://dronelife.com/feed/" },
  { name: "sUAS News",   kind: "rss",   url: "https://www.suasnews.com/feed/" },
  { name: "Unmanned Airspace", kind: "rss", url: "https://www.unmannedairspace.info/feed/" },
  { name: "GDELT",       kind: "gdelt", url: gdelt('("drone as first responder" OR "drone first responder" OR "police drone program")') },
  { name: "GDELT",       kind: "gdelt", url: gdelt('(drone OR drones) (airport OR airspace) (closed OR halted OR suspended OR diverted OR sightings)') },
];

// ---------------- fetch + parse ----------------
async function get(url, ms = 20000) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms);
  try {
    const r = await fetch(url, { headers: { "user-agent": UA, accept: "*/*" }, signal: ctl.signal });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return await r.text();
  } finally { clearTimeout(t); }
}
const decode = (s = "") => s
  .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
  .replace(/<[^>]+>/g, " ")
  .replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"')
  .replace(/&#39;|&#8217;|&rsquo;/g, "'").replace(/&#8220;|&#8221;|&ldquo;|&rdquo;/g, '"')
  .replace(/&#8211;|&ndash;/g, "–").replace(/&#8212;|&mdash;/g, "—").replace(/&nbsp;|&#160;/g, " ")
  .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n))
  .replace(/\s+/g, " ").trim();
const tag = (xml, t) => { const m = xml.match(new RegExp(`<${t}[^>]*>([\\s\\S]*?)</${t}>`, "i")); return m ? decode(m[1]) : ""; };

function parseRSS(xml, sourceName) {
  return [...xml.matchAll(/<item[\s>][\s\S]*?<\/item>/gi)].map(m => {
    const it = m[0];
    let title = tag(it, "title");
    const outlet = tag(it, "source") || sourceName;
    if (sourceName === "Google News" && outlet && title.endsWith(" - " + outlet)) title = title.slice(0, -(outlet.length + 3));
    const d = new Date(tag(it, "pubDate") || tag(it, "dc:date"));
    return { title, summary: tag(it, "description").slice(0, 600), url: tag(it, "link"), outlet, source: sourceName,
             published: Number.isNaN(d.getTime()) ? null : d.toISOString() };
  }).filter(x => x.title && x.url);
}
function parseGDELT(text) {
  let j; try { j = JSON.parse(text); } catch { return []; }
  return (j.articles || []).map(a => {
    const s = a.seendate || ""; // 20261211T153000Z
    const iso = /^\d{8}T\d{6}Z$/.test(s) ? `${s.slice(0,4)}-${s.slice(4,6)}-${s.slice(6,8)}T${s.slice(9,11)}:${s.slice(11,13)}:${s.slice(13,15)}Z` : null;
    return { title: decode(a.title || ""), summary: "", url: a.url, outlet: a.domain || "GDELT", source: "GDELT", published: iso };
  }).filter(x => x.title && x.url);
}

// ---------------- classification (keyword rules) ----------------
const PROGRAM_RX = /\b(drones? as (a )?first responders?|drone first responders?|DFR\b|drone (program|unit|team|fleet|pilot program)|(police|sheriff'?s?|fire|public safety)[- ](department )?drones?|drones? (to|will) (respond|answer) (to )?911|launches? drones?|adds? drones?)/i;
const PROGRAM_NEG = /\b(ukraine|russia|israel|gaza|iran|china|military|army|navy|pentagon|missile|strike|attack|war|amazon|walmart|zipline|delivery|wing)\b/i;
const INCIDENT_RX = /\b(drones?|UAS|UAV)\b[\s\S]{0,80}\b(airport|airspace|runway|flights?|stadium|base|prison|power plant|nuclear)\b|\b(airport|airspace|runway|flights?|stadium|base|prison)\b[\s\S]{0,80}\b(drones?|UAS|UAV)\b/i;
const INCIDENT_NEG = /\b(wins?|awarded|contracts?|orders?|competition|tenders?|seeks?|solicits?|invites?|trials?|exercise|demonstrat\w*|unveils?|launches|showcases?|to build|plans?|funding|raises|acquires?|partners?|partnership|market|webinar|conference|expo)\b/i;
const INCIDENT_ACT = /\b(closed|closure|shut|halted|suspended|grounded|diverted|delayed|sightings?|spotted|incursions?|intercepted|shot down|jammed|disabled|arrested|charged|counter[- ]drone|C-UAS)\b/i;
const agencyOf = (t) => /\bsheriff/i.test(t) ? "Sheriff's Office" : /\bfire\b/i.test(t) ? "Fire Department" : /\b(police|PD\b|officers?)\b/i.test(t) ? "Police Department" : "Public Safety";
const typeOf = (t) => /first responder|DFR\b|911/i.test(t) ? "DFR" : "Municipal UAS";

const CITIES = JSON.parse(await fs.readFile(path.join(ROOT, "scripts", "us-cities.json"), "utf8")); // [name, ST, lat, lon, pop]
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const CITY_RX = CITIES.map(([name, st, lat, lon, pop]) => {
  const names = [STATES[st], AP[st]].filter(Boolean).map(esc).join("|");
  const full = new RegExp(`\\b${esc(name)}\\s*,?\\s*(${names})(?![A-Za-z])`, "i");
  const abbr = new RegExp(`\\b${esc(name)},\\s*${st}(?![A-Za-z])`); // two-letter codes: case-sensitive, comma required
  return { name, st, lat, lon, pop,
    withState: { test: (s) => full.test(s) || abbr.test(s) },
    withAgency: new RegExp(`\\b${esc(name)}\\s+(Police|Fire|Sheriff|PD\\b|Public Safety)`, "i") };
});
function findCity(text) {
  // a "City, State" match beats a "City Police" match; then longer names, then bigger cities
  let best = null, bestScore = -1;
  for (const c of CITY_RX) {
    const s = c.withState.test(text) ? 2 : (c.pop >= 60000 && c.withAgency.test(text)) ? 1 : 0;
    if (!s) continue;
    const score = s * 1e9 + c.name.length * 1e7 + c.pop;
    if (score > bestScore) { best = c; bestScore = score; }
  }
  return best;
}

// ---------------- main ----------------
async function readJSON(p, fallback) { try { return JSON.parse(await fs.readFile(p, "utf8")); } catch { return fallback; } }

const status = [];
const articles = [];
for (const s of SOURCES) {
  try {
    let body;
    try { body = await get(s.url); }
    catch (e) { if (!/429|abort/i.test(String(e.message || e))) throw e; await new Promise(r => setTimeout(r, 8000)); body = await get(s.url); }
    const items = s.kind === "gdelt" ? parseGDELT(body) : parseRSS(body, s.name);
    articles.push(...items);
    status.push({ source: s.name, url: s.url, ok: true, items: items.length });
  } catch (e) {
    status.push({ source: s.name, url: s.url, ok: false, error: String(e.message || e) });
  }
  await new Promise(r => setTimeout(r, s.kind === "gdelt" ? 6000 : 1200)); // GDELT allows about one request every 5 s
}

// de-duplicate by URL and by normalized title
const seen = new Set();
const uniq = articles.filter(a => {
  const k1 = a.url; const k2 = a.title.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  if (seen.has(k1) || seen.has(k2)) return false; seen.add(k1); seen.add(k2); return true;
});

// programs (accumulate across runs, keep first_seen)
const prevP = await readJSON(path.join(OUT, "programs.json"), { programs: [] });
const progMap = new Map(prevP.programs.map(p => [`${p.city}|${p.state}|${p.agency}`, p]));
let newPrograms = 0;
for (const a of uniq) {
  const text = `${a.title}. ${a.summary}`;
  if (!PROGRAM_RX.test(text) || PROGRAM_NEG.test(a.title)) continue;
  const c = findCity(text); if (!c) continue;
  const agency = agencyOf(text);
  const key = `${c.name}|${c.st}|${agency}`;
  const existing = progMap.get(key);
  const mention = { title: a.title, url: a.url, outlet: a.outlet, published: a.published };
  if (existing) {
    if (!existing.mentions.some(m => m.url === a.url)) existing.mentions = [mention, ...existing.mentions].slice(0, 5);
    existing.last_seen = NOW.toISOString();
    if (existing.program_type !== "DFR" && typeOf(text) === "DFR") existing.program_type = "DFR";
  } else {
    newPrograms++;
    progMap.set(key, { city: c.name, state: c.st, lat: c.lat, lon: c.lon, agency, program_type: typeOf(text),
      source_name: a.outlet, source_url: a.url, title: a.title, published: a.published,
      first_seen: NOW.toISOString(), last_seen: NOW.toISOString(), mentions: [mention] });
  }
}
const programs = [...progMap.values()].sort((a, b) => Date.parse(b.first_seen) - Date.parse(a.first_seen));

// incident candidates (rolling window, review required)
const prevC = await readJSON(path.join(OUT, "candidates.json"), { candidates: [] });
const candMap = new Map((prevC.raw || prevC.candidates).filter(c => !INCIDENT_NEG.test(c.title)).map(c => [c.url, (({ key, reports, related, ...rest }) => rest)(c)]));
for (const a of uniq) {
  const text = `${a.title}. ${a.summary}`;
  if (!(INCIDENT_RX.test(text) && INCIDENT_ACT.test(text))) continue;
  if (PROGRAM_RX.test(a.title) && !INCIDENT_ACT.test(a.title)) continue;
  if (INCIDENT_NEG.test(a.title)) continue;
  if (candMap.has(a.url)) continue;
  const c = findCity(text);
  candMap.set(a.url, { id: "CAND-" + Buffer.from(a.url).toString("base64url").slice(-10), title: a.title, url: a.url,
    outlet: a.outlet, source: a.source, published: a.published, first_seen: NOW.toISOString(),
    place: c ? `${c.name}, ${c.st}` : null, lat: c ? c.lat : null, lon: c ? c.lon : null, status: "pending_review" });
}
const cutoff = NOW.getTime() - 45 * 86400e3;
const placeKey = (title) => {
  const m = title.match(/([A-Z][\w'’.-]+(?:[\s\/-][A-Z][\w'’.-]+){0,2})\s+(?:International\s+)?(?:Airport|airport|Air Base|air base|Base|Prison|prison|Stadium|stadium)/);
  if (m) return m[1].replace(/['’]s$/, "").toLowerCase().split(/[\s\/-]/)[0].replace(/[^a-z]/g, "");
  const n = title.match(/\b(?:in|at|over|near)\s+([A-Z][a-z]+)/);
  return n ? n[1].toLowerCase() : null;
};
const sorted = [...candMap.values()]
  .filter(c => Date.parse(c.published || c.first_seen) >= cutoff)
  .sort((a, b) => Date.parse(b.published || b.first_seen) - Date.parse(a.published || a.first_seen));
const clusters = [];
for (const c of sorted) {
  const k = placeKey(c.title); const tc = Date.parse(c.published || c.first_seen);
  const hit = k && clusters.find(x => x.key === k && Math.abs(Date.parse(x.published || x.first_seen) - tc) <= 4 * 86400e3);
  if (hit) { hit.reports += 1; if (hit.related.length < 6) hit.related.push({ title: c.title, url: c.url, outlet: c.outlet }); }
  else clusters.push({ ...c, key: k, reports: 1, related: [] });
}
const candidates = clusters.slice(0, 60);

if (status.every(s => !s.ok)) { console.error("All sources failed; keeping previous data."); process.exit(1); }
await fs.mkdir(OUT, { recursive: true });
const meta = { updated_at: NOW.toISOString(), method: "keyword rules + U.S. city gazetteer (no AI)", sources: status, articles_scanned: uniq.length };
await fs.writeFile(path.join(OUT, "programs.json"), JSON.stringify({ ...meta, new_this_run: newPrograms, programs }, null, 2));
await fs.writeFile(path.join(OUT, "candidates.json"), JSON.stringify({ ...meta, note: "Possible incidents found in public news, grouped by event. Not part of the graded index until verified.", candidates, raw: sorted.slice(0, 200) }, null, 2));
console.log(`scanned ${uniq.length} articles · ${programs.length} programs (${newPrograms} new) · ${candidates.length} candidates`);
for (const s of status) console.log(`${s.ok ? "ok " : "ERR"} ${s.source} ${s.ok ? s.items : s.error}`);
