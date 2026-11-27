#!/usr/bin/env node
/**
 * score-leads.mjs — clean, score, and rank leads for phased sending.
 *
 * Reads ../leads-master.json, filters junk emails, scores each lead 0-100 on
 * fit, dedupes, then writes ../leads-scored.csv sorted best-first with a tier
 * (A/B/C/D) and the reasons behind each score.
 *
 * Usage: node scripts/score-leads.mjs
 */

import { readFileSync, writeFileSync } from "node:fs";
import { resolve, join } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = fileURLToPath(new URL(".", import.meta.url));
const ROOT = resolve(__dirname, "..");

const FREE_DOMAINS = ["gmail.com", "yahoo.com", "yahoo.in", "yahoo.co.in", "hotmail.com", "outlook.com", "live.com", "icloud.com", "aol.com", "rediffmail.com", "protonmail.com", "mail.ru"];
const ROLE_PREFIXES = ["info", "hello", "contact", "sales", "bd", "business", "marketing", "growth", "team", "support", "enquiries", "enquiry", "hi", "admin", "newbusiness", "connect"];
const JUNK_EMAIL = /example\.com|test@|sample@|@test|noemail|none@|yourname|you@|@domain\.com|@email\.com/i;

const STRONG_AD = ["performance marketing", "paid media", "paid ads", "ppc", "google ads", "meta ads", "facebook ads", "media buying", "programmatic", "demand gen", "demand generation", "growth marketing", "d2c", "dtc", "ecommerce", "e-commerce", "shopify", "saas", "fintech", "edtech", "roas", "conversion", "acquisition", "ad agency", "media agency", "marketing agency", "digital agency", "performance agency"];
const MODERATE_AD = ["marketing", "digital", "advertis", "media", "branding", "seo", "content", "social", "creative", "growth", "ads", "campaign"];

const POSITIVE_STATUS = ["qualified", "qualified buyer", "intake", "prospect", "lead", "future potential", "hot", "won", "interested"];
const NEGATIVE_STATUS = ["not qualified", "unqualified", "unqualified budget", "didn't pick up", "dormant", "no response", "no show", "cold", "junk", "disqualified"];

const FILE_ADJUST = [
  { re: /investor|venture|\bvc\b/i, score: -25, label: "off-target (investor list)" },
  { re: /bulk|export|scrape/i, score: -12, label: "bulk list" },
  { re: /giveaway|quiz|contest/i, score: -6, label: "giveaway/quiz lead" },
  { re: /curated|potential|shortlist/i, score: +6, label: "curated list" },
];

function clean(v) { return (v == null ? "" : String(v)).trim(); }

function scoreLead(r) {
  const reasons = [];
  let s = 0;
  const hay = [r.what, r.role, r.summary, r.company].filter(Boolean).join(" ").toLowerCase();

  // Role segment (finer than persona): agency > founder > owner > worker > untagged
  const seg = r.role_segment || (r.persona === "agency" ? "agency" : r.persona === "founder" ? "founder" : "untagged");
  const segScore = { agency: 35, founder: 28, owner: 25, worker: 12, untagged: 6 }[seg] ?? 10;
  s += segScore;
  reasons.push(seg);

  // Ad / vertical signals
  if (STRONG_AD.some((k) => hay.includes(k))) { s += 15; reasons.push("paid/ads vertical"); }
  else if (MODERATE_AD.some((k) => hay.includes(k))) { s += 8; reasons.push("marketing vertical"); }

  // Email domain + role prefix
  const email = clean(r.email).toLowerCase();
  const domain = email.split("@")[1] || "";
  const prefix = email.split("@")[0] || "";
  const isFree = FREE_DOMAINS.includes(domain);
  if (!isFree) { s += 10; reasons.push("custom domain"); }
  if (ROLE_PREFIXES.some((p) => prefix === p || prefix.startsWith(p + ".") || prefix.startsWith(p + "-"))) { s += 8; reasons.push("role inbox"); }

  // Status / qualification (negative first — "not qualified" contains "qualified")
  const st = clean(r.status).toLowerCase();
  if (["unqualified budget", "didn't pick up", "no response", "no show", "dormant", "cold", "junk", "disqualified"].some((k) => st.includes(k))) { s -= 10; reasons.push(`-status:${st}`); }
  else if (["not qualified", "unqualified"].some((k) => st.includes(k))) { s -= 3; reasons.push(`~status:${st}`); }
  else if (["contacted", "messaged"].some((k) => st.includes(k))) { s -= 5; reasons.push(`-already:${st}`); }
  else if (POSITIVE_STATUS.some((k) => st.includes(k))) { s += 10; reasons.push(`+status:${st}`); }

  // Region
  if (r.region === "ca" || r.region === "in") { s += 8; reasons.push(`region:${r.region}`); }

  // Data completeness
  const hasCompany = !!clean(r.company);
  const hasWhat = !!clean(r.what);
  const hasRole = !!clean(r.role);
  if (hasCompany && (hasWhat || hasRole)) { s += 8; reasons.push("complete profile"); }
  else if (hasCompany || hasWhat || hasRole) { s += 4; reasons.push("partial profile"); }

  // Source-file adjustment
  const file = clean(r.file || "");
  for (const f of FILE_ADJUST) {
    if (f.re.test(file)) { s += f.score; reasons.push(f.label); break; }
  }

  const score = Math.max(0, Math.min(100, s));
  const tier = score >= 70 ? "A" : score >= 55 ? "B" : score >= 40 ? "C" : "D";
  return { ...r, score, tier, reasons: reasons.join("; ") };
}

function toCsv(rows) {
  const cols = ["score", "tier", "role_segment", "email", "company", "name", "city", "country", "region", "what", "role", "persona", "status", "source", "website", "phone", "sent_count", "reasons"];
  const esc = (v) => `"${String(v == null ? "" : v).replace(/"/g, '""')}"`;
  return [cols.join(","), ...rows.map((r) => cols.map((c) => esc(r[c])).join(","))].join("\n");
}

function main() {
  const master = JSON.parse(readFileSync(join(ROOT, "leads-master.json"), "utf8"));
  let sendState = {};
  try { sendState = JSON.parse(readFileSync(join(ROOT, "send-state.json"), "utf8")); } catch {}

  const seenEmail = new Set();
  const seenPhone = new Set();
  const cleanRows = [];
  let junk = 0, dupPhone = 0;

  for (const r of master) {
    const email = clean(r.email).toLowerCase();
    if (!email || JUNK_EMAIL.test(email)) { junk++; continue; }
    if (seenEmail.has(email)) { junk++; continue; }
    seenEmail.add(email);
    const phoneDigits = clean(r.phone).replace(/\D/g, "");
    if (phoneDigits && seenPhone.has(phoneDigits)) { dupPhone++; }
    if (phoneDigits) seenPhone.add(phoneDigits);

    const row = { ...r, email, name: clean(r.name), company: clean(r.company), city: clean(r.city), what: clean(r.what), role: clean(r.role), status: clean(r.status), source: clean(r.source), website: clean(r.website), phone: clean(r.phone), sent_count: sendState[email]?.sent ?? 0 };
    cleanRows.push(scoreLead(row));
  }

  cleanRows.sort((a, b) => b.score - a.score);
  writeFileSync(join(ROOT, "leads-scored.csv"), toCsv(cleanRows));

  const tiers = {};
  const segs = {};
  for (const r of cleanRows) { tiers[r.tier] = (tiers[r.tier] || 0) + 1; segs[r.role_segment] = (segs[r.role_segment] || 0) + 1; }
  console.log(`\n✓ ${cleanRows.length} clean, scored leads → leads-scored.csv`);
  console.log(`Tiers: ${Object.entries(tiers).map(([k, v]) => `${k}(${v})`).join(", ")}`);
  console.log(`Role segments: ${Object.entries(segs).map(([k, v]) => `${k}(${v})`).join(", ")}`);
  console.log(`D-tier by role: ${Object.entries(cleanRows.filter((r) => r.tier === "D").reduce((a, r) => (a[r.role_segment] = (a[r.role_segment] || 0) + 1, a), {})).map(([k, v]) => `${k}(${v})`).join(", ")}`);
  console.log(`Filtered: ${junk} junk/duplicate emails, ${dupPhone} shared phone numbers flagged`);
  console.log("\nTop 10 by score:");
  for (const r of cleanRows.slice(0, 10)) {
    console.log(`  ${r.score} ${r.tier}  ${r.company || "(no company)"}  <${r.email}>  [${r.reasons}]`);
  }
}

main();
