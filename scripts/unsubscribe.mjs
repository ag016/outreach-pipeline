#!/usr/bin/env node
/**
 * unsubscribe.mjs — add emails to the suppression list so future sends skip them.
 *
 * Usage:
 *   node scripts/unsubscribe.mjs a@b.com c@d.com          # add specific addresses
 *   node scripts/unsubscribe.mjs --file unsubs.txt        # add one-email-per-line
 *
 * The send script (send.mjs) reads unsubscribed.json on every run and
 * automatically excludes anyone in it, so a suppressed address is never emailed again.
 */

import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { resolve, join } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = fileURLToPath(new URL(".", import.meta.url));
const ROOT = resolve(__dirname, "..");
const FILE = join(ROOT, "unsubscribed.json");
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/i;

function load() {
  if (!existsSync(FILE)) return {};
  try { return JSON.parse(readFileSync(FILE, "utf8")); } catch { return {}; }
}

function main() {
  const args = process.argv.slice(2);
  const emails = new Set();

  if (args.includes("--file")) {
    const i = args.indexOf("--file");
    const path = args[i + 1];
    if (!path) { console.log("Usage: node scripts/unsubscribe.mjs --file <path>"); return; }
    const text = readFileSync(resolve(ROOT, path), "utf8");
    for (const line of text.split(/\r?\n/)) {
      const e = line.trim().toLowerCase();
      if (EMAIL_RE.test(e)) emails.add(e);
    }
  } else {
    for (const a of args) {
      const e = a.trim().toLowerCase();
      if (EMAIL_RE.test(e)) emails.add(e);
    }
  }

  if (!emails.size) {
    console.log("No valid emails given.\nUsage:\n  node scripts/unsubscribe.mjs a@b.com c@d.com\n  node scripts/unsubscribe.mjs --file unsubs.txt");
    return;
  }

  const list = load();
  const now = new Date().toISOString();
  let added = 0;
  for (const e of emails) {
    if (!list[e]) { list[e] = { reason: "unsubscribe", added_at: now }; added++; }
  }

  writeFileSync(FILE, JSON.stringify(list, null, 2));
  console.log(`✓ ${added} added (${emails.size - added} already present). Total suppressed: ${Object.keys(list).length}.`);
}

main();
