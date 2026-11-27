#!/usr/bin/env node
/**
 * Broken-link / dead-destination checker for the Meta Ads outreach flow.
 *
 * Given a list of ad destination URLs, it follows every redirect and reports:
 *   - final HTTP status (a non-2xx status = broken destination)
 *   - whether the submitted tracking params (utm_*, gclid, fbclid, click ids)
 *     survived the redirect chain or were stripped
 *
 * This is the same "destination reachability + parameter survival" contract a
 * link monitor uses, packaged as a one-off CLI for prospecting.
 *
 * Input: a JSON array or NDJSON file of { company, adUrl } objects.
 * Output: a JSON report you can keep or paste into your own notes.
 *
 * Usage:
 *   node scripts/check-broken-links.mjs ads.json
 *   node scripts/check-broken-links.mjs ads.json --out report.json
 */

import { readFileSync, writeFileSync } from "node:fs";

const TRACKING_KEYS = ["utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content", "gclid", "fbclid", "msclkid", "ttclid", "twclid", "li_fat_id"];

function parseArgs(argv) {
  const out = { file: null, out: null };
  for (let i = 2; i < argv.length; i++) {
    if (argv[i] === "--out") out.out = argv[++i];
    else out.file = argv[i];
  }
  return out;
}

function load(file) {
  const raw = readFileSync(file, "utf8");
  const lines = raw.split(/\r?\n/).filter((l) => l.trim());
  const isJson = lines[0].trim().startsWith("[");
  return isJson ? JSON.parse(raw) : lines.map((l) => JSON.parse(l));
}

function trackingParams(url) {
  const u = new URL(url);
  const found = {};
  for (const key of TRACKING_KEYS) {
    if (u.searchParams.has(key)) found[key] = u.searchParams.get(key);
  }
  return found;
}

async function checkOne({ company, adUrl }) {
  let submitted;
  try {
    submitted = trackingParams(adUrl);
  } catch {
    return {
      company,
      adUrl,
      status: 0,
      ok: false,
      broken: true,
      error: "invalid URL",
      submittedParams: {},
      strippedParams: [],
    };
  }
  try {
    const res = await fetch(adUrl, { redirect: "follow", method: "GET", signal: AbortSignal.timeout(15000) });
    const finalParams = trackingParams(res.url);
    const stripped = Object.keys(submitted).filter((k) => !(k in finalParams));
    return {
      company,
      adUrl,
      finalUrl: res.url,
      status: res.status,
      ok: res.ok,
      broken: !res.ok,
      submittedParams: submitted,
      strippedParams: stripped,
      paramsSurvived: Object.keys(submitted).length === 0 || stripped.length === 0,
    };
  } catch (err) {
    return { company, adUrl, status: 0, ok: false, broken: true, error: err.message, submittedParams: submitted, strippedParams: Object.keys(submitted) };
  }
}

async function main() {
  const args = parseArgs(process.argv);
  if (!args.file) {
    console.error("Usage: node scripts/check-broken-links.mjs <ads.json> [--out report.json]");
    process.exit(1);
  }
  const ads = load(args.file);
  console.log(`Checking ${ads.length} destinations…\n`);

  const report = [];
  for (const ad of ads) {
    const result = await checkOne(ad);
    const flag = result.broken ? "BROKEN" : result.strippedParams?.length ? "PARAMS STRIPPED" : "OK";
    console.log(`${flag.padEnd(16)} ${result.status} ${ad.adUrl}`);
    report.push(result);
    await new Promise((r) => setTimeout(r, 250));
  }

  if (args.out) {
    writeFileSync(args.out, JSON.stringify(report, null, 2));
    console.log(`\nReport written to ${args.out}`);
  } else {
    console.log("\n" + JSON.stringify(report, null, 2));
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
