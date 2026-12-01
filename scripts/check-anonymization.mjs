// Confirms no real movie title, director or franchise name from private-data/
// appears in the public site files or the build output.
// Usage: node scripts/check-anonymization.mjs
// Exits with code 1 if anything is found.
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const PRIVATE = path.join(ROOT, "private-data");
const SKIP_DIRS = new Set(["node_modules", ".git", "private-data", ".netlify"]);
const TEXT_EXT = /\.(tsx?|jsx?|mjs|cjs|css|json|html?|md|txt|rsc|body|meta|svg|xml|toml|map)$/i;

function parseCsv(text) {
  const rows = [];
  let row = [], field = "", quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") { row.push(field); field = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(field); rows.push(row); row = []; field = "";
    } else field += c;
  }
  if (field || row.length) { row.push(field); rows.push(row); }
  return rows;
}

const norm = (s) => s.replace(/\s+/g, " ").trim();
const csv = parseCsv(fs.readFileSync(path.join(PRIVATE, "watched.csv"), "utf8"));
const nameCol = csv[0].indexOf("Name");
const terms = new Map(); // term -> category
for (const r of csv.slice(1)) if (r[nameCol]) terms.set(norm(r[nameCol]), "title");
const tagsFile = path.join(PRIVATE, "movie-tags.json");
if (fs.existsSync(tagsFile)) {
  for (const m of JSON.parse(fs.readFileSync(tagsFile, "utf8"))) {
    for (const d of m.directors) if (!terms.has(d)) terms.set(d, "director");
    for (const f of m.franchises) if (!terms.has(f)) terms.set(f, "franchise");
  }
}

// Build a regex per term that also matches HTML and JSON escaped forms
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
function pattern(term) {
  let p = "";
  for (const ch of term) {
    if (ch === "'" || ch === "’") p += "(?:'|’|&#x27;|&#39;|&apos;|\\\\u0027|\\\\u2019)";
    else if (ch === "&") p += "(?:&|&amp;|\\\\u0026)";
    else if (ch === '"') p += '(?:"|&quot;|\\\\")';
    else if (ch === " ") p += "(?:\\s|&nbsp;|\\\\u00a0)+";
    else if (ch === "–" || ch === "—") p += "(?:[–—-]|\\\\u2013|\\\\u2014|&#8211;|&ndash;)";
    else p += esc(ch);
  }
  return new RegExp(`(?<![\\p{L}\\p{N}])${p}(?![\\p{L}\\p{N}])`, "u");
}
const checks = [...terms].map(([term, cat]) => {
  const re = pattern(term);
  return { term, cat, re: new RegExp(re.source, "gu") };
});

// Next.js lists its own framework files (React, the Next runtime, polyfills) in
// the build manifest. Site code and data never go in them. Inside only those
// files, titles of 2 characters or fewer are skipped, because minified framework
// code is full of unavoidable 2-letter tokens like key names and variable names.
const SHORT = 2;
const frameworkFiles = new Set();
const manifestPath = path.join(ROOT, ".next", "build-manifest.json");
if (fs.existsSync(manifestPath)) {
  const bm = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  for (const f of [...(bm.polyfillFiles || []), ...(bm.rootMainFiles || []), ...(bm.lowPriorityFiles || [])])
    frameworkFiles.add(path.join(ROOT, ".next", f));
  for (const f of fs.readdirSync(path.join(ROOT, ".next", "static", "chunks")))
    if (/^(framework|polyfills|main|webpack)-/.test(f)) frameworkFiles.add(path.join(ROOT, ".next", "static", "chunks", f));
}

function walk(dir, out) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(e.name)) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      // Skip Next's dev and build caches, which are not served
      if (p === path.join(ROOT, ".next", "cache")) continue;
      walk(p, out);
    } else if (TEXT_EXT.test(e.name) || !path.extname(e.name)) out.push(p);
  }
  return out;
}

const files = walk(ROOT, []).filter((f) => fs.statSync(f).size < 20_000_000);
const hits = [];
const allowed = [];
for (const f of files) {
  const text = fs.readFileSync(f, "utf8");
  for (const c of checks) {
    for (const m of text.matchAll(c.re)) {
      const i = m.index;
      const skip = frameworkFiles.has(f) && [...c.term].length <= SHORT;
      const hit = { file: path.relative(ROOT, f), cat: c.cat, term: c.term, context: text.slice(Math.max(0, i - 40), i + m[0].length + 40).replace(/\s+/g, " ") };
      if (skip) allowed.push(hit);
      else hits.push(hit);
    }
  }
}

const built = files.some((f) => f.startsWith(path.join(ROOT, ".next")));
console.log(`Checked ${checks.length} private terms (${[...terms.values()].filter((c) => c === "title").length} titles) against ${files.length} files${built ? ", including the build output" : " (no build output found)"}.`);
if (allowed.length) {
  const byFile = {};
  for (const a of allowed) (byFile[a.file] ||= new Set()).add(a.term);
  console.log(`Skipped ${allowed.length} match(es) of titles with ${SHORT} or fewer characters inside Next.js framework files.`);
  for (const [f, t] of Object.entries(byFile)) console.log(`  ${f} (${[...t].join(", ")})`);
}
if (hits.length) {
  console.log(`FAIL. ${hits.length} match(es) found.`);
  for (const h of hits) console.log(`  [${h.cat}] ${h.file}  ...${h.context}...`);
  process.exit(1);
}
console.log("PASS. 0 matches.");
