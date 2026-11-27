#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

mkdir -p "$tmp/repo"
cp -R ./. "$tmp/repo/"
rm -rf "$tmp/repo/.git" "$tmp/repo/node_modules"
cd "$tmp/repo"

mkdir -p leads
cp examples/leads.csv leads/sample.csv

node scripts/prepare-leads.mjs
node scripts/score-leads.mjs
node scripts/send.mjs --dry-run > dry-run.txt
grep -q "DRY RUN" dry-run.txt

node - <<'NODE'
const fs = require("fs");

function readJson(name) {
  return JSON.parse(fs.readFileSync(name, "utf8"));
}

const master = readJson("leads-master.json");
if (master.length !== 4) throw new Error(`expected 4 unique leads, got ${master.length}`);

const emails = readJson("emails-leads.json");
if (emails.length !== 4) throw new Error(`expected 4 emails, got ${emails.length}`);

const enrich = readJson("leads-enrich.json");
if (enrich.length !== 1) throw new Error(`expected 1 row queued for enrichment, got ${enrich.length}`);

const report = fs.readFileSync("leads-report.csv", "utf8").trim().split(/\r?\n/);
if (report.length !== 2) throw new Error(`expected 1 duplicate row in the report, got ${report.length - 1}`);

const scored = fs.readFileSync("leads-scored.csv", "utf8").trim().split(/\r?\n/);
if (scored.length !== 5) throw new Error(`expected 4 scored rows, got ${scored.length - 1}`);

if (!emails.every((e) => e.to.endsWith(".example"))) {
  throw new Error("sample output contains a non-.example address");
}

console.log("smoke assertions passed");
NODE

if grep -RqiE 'bifro\.ca|Bifro Pass|akhil' scripts; then
  echo "live domain or personal token found in scripts" >&2
  exit 1
fi
if grep -RqiE 'bifro\.ca|akhil' leads-master.json emails-leads.json leads-scored.csv; then
  echo "live domain or personal token found in generated output" >&2
  exit 1
fi

echo "smoke ok"
