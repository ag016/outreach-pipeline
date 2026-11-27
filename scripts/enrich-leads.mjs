#!/usr/bin/env node
/**
 * enrich-leads.mjs — fill in missing emails + region by visiting each lead's website.
 *
 * Reads ../leads-enrich.json (rows with no email but a website), fetches each site
 * over HTTPS, extracts a contact email, and detects region from on-page signals.
 *
 * Outputs:
 *   ../leads-enriched.json     rows where an email was found
 *   ../leads-enrich-failed.json rows where no email could be extracted
 * and appends successful rows into ../leads-master.json.
 *
 * Then run: node scripts/prepare-leads.mjs --from-master
 */

import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { resolve, join } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = fileURLToPath(new URL(".", import.meta.url));
const ROOT = resolve(__dirname, "..");

const EMAIL_RE = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;
const JUNK = /example|\.png|\.jpe?g|\.gif|\.svg|\.webp|sentry|wixpress|schema|@2x|@3x|noreply|no-reply|yourdomain|godaddy|@email\.|@domain\.|sentry\.io|wix\.com|\.local$|@test\.|@sample\.|webmaster@|@gmail\.com$|@yahoo\.|@hotmail\.|@outlook\./i;

const REGION_SIGNALS = {
  ca: ["canada", "canadian", "toronto", "vancouver", "montreal", "montréal", "calgary", "ottawa", "winnipeg", "edmonton", "cad ", "cad$", "$cad", "ontario", "quebec", "british columbia"],
  in: ["india", "mumbai", "delhi", "bangalore", "bengaluru", "gurgaon", "gurugram", "chennai", "hyderabad", "kolkata", "pune", "noida", "₹", "maharastra", "maharashtra", "karnataka", "telangana", "gujarat"],
  us: ["united states", "usa", "new york", "san francisco", "boston", "chicago", "austin", "seattle", "california", "texas", "massachusetts"],
};

function normalizeUrl(u) {
  let s = String(u || "").trim();
  if (!s) return "";
  if (!/^https?:\/\//i.test(s)) s = "https://" + s;
  return s.replace(/\/+$/, "");
}

async function fetchHtml(url) {
  try {
    const res = await fetch(url, {
      redirect: "follow",
      signal: AbortSignal.timeout(6000),
      headers: {
        "user-agent":
          "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36",
      },
    });
    if (!res.ok) return "";
    return (await res.text()).slice(0, 2 * 1024 * 1024);
  } catch {
    return "";
  }
}

function extractEmails(html, domain) {
  const found = new Set();
  let m;
  const re = new RegExp(EMAIL_RE.source, "g");
  while ((m = re.exec(html)) !== null) {
    const e = m[0].toLowerCase().replace(/[.,;:'"]+$/, "");
    if (JUNK.test(e)) continue;
    if (e.includes("@2x") || e.includes("@3x")) continue;
    found.add(e);
  }
  const list = [...found];
  // Prefer an email matching the site's own domain, then common contact prefixes.
  const own = list.filter((e) => domain && e.endsWith("@" + domain));
  const scored = [...own, ...list].sort((a, b) => {
    const pa = pref(a), pb = pref(b);
    if (pa !== pb) return pa - pb;
    return 0;
  });
  return scored[0] || "";
}

function pref(e) {
  const p = e.split("@")[0];
  if (/^(info|hello|contact|hi|team|business|bd|sales|newbusiness|general)$/.test(p)) return 0;
  if (/^(hello|contact|info)/.test(p)) return 1;
  return 2;
}

function detectRegion(html) {
  const text = html.toLowerCase();
  for (const [region, signals] of Object.entries(REGION_SIGNALS)) {
    if (signals.some((s) => text.includes(s))) return region === "us" ? "other" : region;
  }
  return "other";
}

function classifySimple(rec) {
  // Enrich list is mostly companies (e.g., VC firms) → company decision-maker.
  return { persona: "founder", role_segment: "owner" };
}

async function main() {
  const ep = join(ROOT, "leads-enrich.json");
  if (!existsSync(ep)) { console.log("leads-enrich.json not found. Run prepare-leads.mjs first."); return; }
  const rows = JSON.parse(readFileSync(ep, "utf8"));

  const ok = [], failed = [];
  let i = 0;
  for (const rec of rows) {
    i++;
    const url = normalizeUrl(rec.website);
    if (!url) { failed.push({ ...rec, reason: "no url" }); continue; }
    let domain = "";
    try { domain = new URL(url).hostname.replace(/^www\./, ""); } catch {}

    let html = await fetchHtml(url);
    if (!html) html = await fetchHtml(url + "/contact");

    const email = extractEmails(html || "", domain);
    process.stdout.write(`  ${i}/${rows.length} ${url} → ${email || "none"}\n`);

    if (email) {
      const region = detectRegion(html || "");
      ok.push({ ...rec, email, region, website: url });
    } else {
      failed.push({ ...rec, website: url, reason: "no email found" });
    }
    await new Promise((r) => setTimeout(r, 100));
  }

  writeFileSync(join(ROOT, "leads-enriched.json"), JSON.stringify(ok, null, 2));
  writeFileSync(join(ROOT, "leads-enrich-failed.json"), JSON.stringify(failed, null, 2));

  // Append successes to master (dedupe by email).
  const mp = join(ROOT, "leads-master.json");
  const master = existsSync(mp) ? JSON.parse(readFileSync(mp, "utf8")) : [];
  const seen = new Set(master.map((r) => r.email.toLowerCase()));
  let added = 0;
  for (const r of ok) {
    const key = r.email.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const cls = classifySimple(r);
    r.persona = cls.persona;
    r.role_segment = cls.role_segment;
    r.region = r.region || "other";
    r.signals = ["website-enriched"];
    master.push(r);
    added++;
  }
  writeFileSync(mp, JSON.stringify(master, null, 2));

  console.log(`\n✓ ${ok.length} enriched, ${added} appended to master, ${failed.length} failed → leads-enrich-failed.json`);
  console.log("Next: node scripts/prepare-leads.mjs --from-master");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
