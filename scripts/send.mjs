#!/usr/bin/env node
/**
 * send.mjs — send a prepared outreach batch through Resend.
 *
 * Dry-run by default. Pass --send to actually send.
 *
 * Environment:
 *   RESEND_API_KEY       required for --send
 *   EMAIL_FROM           required for --send, e.g. "Your Name <you@yourdomain.com>"
 *   REPLY_TO             optional; defaults to the address in EMAIL_FROM
 *   UNSUBSCRIBE_MAILTO   optional; defaults to REPLY_TO
 *   UNSUBSCRIBE_URL      optional HTTPS one-click endpoint
 *   SEND_DELAY_MS        default 4000
 *   BRAND_NAME           default "Your Company"
 *   BRAND_WEBSITE        default "example.com"
 *   SIGNER_NAME          optional; printed above the brand line
 *
 * Input: a JSON array of { to, subject, bodyHtml, source?, bcc? }.
 *
 * Usage:
 *   node scripts/send.mjs                          # dry run, emails-leads.json
 *   node scripts/send.mjs --send                   # send for real
 *   node scripts/send.mjs emails.json --send
 *   node scripts/send.mjs --send --limit 10 --offset 0
 *   node scripts/send.mjs --send --segment agency --persona founder
 *   node scripts/send.mjs --send --top 20 --skip-sent
 */

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve, join } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = fileURLToPath(new URL(".", import.meta.url));
const ROOT = resolve(__dirname, "..");
const DEFAULT_FILE = "emails-leads.json";

const BRAND = {
  name: process.env.BRAND_NAME || "Your Company",
  website: process.env.BRAND_WEBSITE || "example.com",
  signer: process.env.SIGNER_NAME || "",
};

const FROM = (process.env.EMAIL_FROM || "").trim();
const REPLY_TO = (process.env.REPLY_TO || addressOf(FROM)).trim();
const UNSUB_MAILTO = (process.env.UNSUBSCRIBE_MAILTO || REPLY_TO).trim();
const UNSUB_URL = (process.env.UNSUBSCRIBE_URL || "").trim();
const DELAY_MS = Number(process.env.SEND_DELAY_MS || 4000);

function addressOf(value) {
  const m = String(value || "").match(/<([^>]+)>/);
  return (m ? m[1] : String(value || "")).trim();
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}

function getKey() {
  const key = (process.env.RESEND_API_KEY || "").trim();
  return key || null;
}

function unsubHref(email) {
  if (UNSUB_URL) {
    return `${UNSUB_URL.replace(/\/+$/, "")}?email=${encodeURIComponent(email.to)}`;
  }
  return `mailto:${UNSUB_MAILTO}?subject=unsubscribe`;
}

function unsubHeaders(email) {
  if (UNSUB_URL) {
    return {
      "List-Unsubscribe": `<${unsubHref(email)}>`,
      "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
    };
  }
  if (UNSUB_MAILTO) {
    return { "List-Unsubscribe": `<mailto:${UNSUB_MAILTO}?subject=unsubscribe>` };
  }
  return {};
}

function wrap(email) {
  const signature = BRAND.signer
    ? `<strong>${escapeHtml(BRAND.signer)}</strong><br><span style="color:#666;font-size:13px;">${escapeHtml(BRAND.name)} | ${escapeHtml(BRAND.website)}</span>`
    : `<strong>${escapeHtml(BRAND.name)}</strong><br><span style="color:#666;font-size:13px;">${escapeHtml(BRAND.website)}</span>`;

  return `<!doctype html>
<html>
<body style="margin:0;padding:28px 16px;background:#ffffff;font-family:Helvetica,Arial,sans-serif;color:#1a1a1a;">
  <div style="max-width:560px;margin:0 auto;font-size:16px;line-height:1.55;">
    ${email.bodyHtml}
    <p style="margin:26px 0 0;font-size:14px;color:#1a1a1a;">${signature}</p>
    <p style="margin:18px 0 0;font-size:11px;color:#999;">Not interested? <a href="${unsubHref(email)}" style="color:#999;text-decoration:underline;">Unsubscribe</a>. No hard feelings.</p>
  </div>
</body>
</html>`;
}

async function sendOne(email, key) {
  const payload = {
    from: FROM,
    to: [email.to],
    subject: email.subject,
    html: wrap(email),
    reply_to: REPLY_TO,
    headers: unsubHeaders(email),
    ...(email.bcc?.length ? { bcc: email.bcc } : {}),
  };

  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`Resend ${res.status}: ${text.slice(0, 500)}`);
  try {
    return JSON.parse(text);
  } catch {
    return { id: "" };
  }
}

function loadState() {
  try {
    return JSON.parse(readFileSync(join(ROOT, "send-state.json"), "utf8"));
  } catch {
    return {};
  }
}

function saveState(state) {
  writeFileSync(join(ROOT, "send-state.json"), JSON.stringify(state, null, 2));
}

function loadUnsubscribed() {
  try {
    return JSON.parse(readFileSync(join(ROOT, "unsubscribed.json"), "utf8"));
  } catch {
    return {};
  }
}

function arg(name) {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : null;
}

function numArg(name) {
  const value = arg(name);
  if (value == null) return null;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 0) throw new Error(`${name} must be a non-negative integer`);
  return n;
}

function argList(name) {
  const value = arg(name);
  return value ? value.split(",").map((s) => s.trim().toLowerCase()).filter(Boolean) : [];
}

function scoreOrder() {
  try {
    const text = readFileSync(join(ROOT, "leads-scored.csv"), "utf8");
    const order = new Map();
    text.trim().split(/\r?\n/).slice(1).forEach((line, i) => {
      const fields = line.split('","');
      const email = (fields[3] || "").replace(/^"/, "").toLowerCase();
      if (email) order.set(email, i);
    });
    return order;
  } catch {
    return new Map();
  }
}

async function main() {
  const sendFlag = process.argv.includes("--send");
  const fileArg = process.argv.slice(2).find((a) => a.endsWith(".json"));
  const file = resolve(ROOT, fileArg || DEFAULT_FILE);
  if (!existsSync(file)) {
    throw new Error(`Input not found: ${file}. Run prepare-leads.mjs first.`);
  }

  const emails = JSON.parse(readFileSync(file, "utf8"));
  if (!Array.isArray(emails)) throw new Error("Input must be a JSON array");

  if (sendFlag) {
    const key = getKey();
    if (!key) throw new Error("RESEND_API_KEY is not set");
    if (!key.startsWith("re_")) throw new Error("RESEND_API_KEY does not look like a Resend key");
    if (!FROM) throw new Error("EMAIL_FROM is not set");
    if (!addressOf(FROM).includes("@")) throw new Error("EMAIL_FROM must contain an email address");
    if (/@example\.(com|org|net)$/i.test(addressOf(FROM))) {
      throw new Error("Set EMAIL_FROM to a verified Resend sender, not an example address");
    }
    if (!REPLY_TO.includes("@")) throw new Error("REPLY_TO must contain an email address");
    if (UNSUB_URL && !UNSUB_URL.startsWith("https://")) {
      throw new Error("UNSUBSCRIBE_URL must be https://");
    }
  }

  const state = loadState();
  const unsub = loadUnsubscribed();
  const segments = argList("--segment");
  const personas = argList("--persona");
  const limit = numArg("--limit");
  const offset = numArg("--offset") ?? 0;
  const top = numArg("--top");
  const skipSent = process.argv.includes("--skip-sent");
  const bccFirst = arg("--bcc-first");

  let list = emails
    .filter((e) => e && e.to)
    .map((e) => ({
      ...e,
      to: String(e.to).trim().toLowerCase(),
      ...(e.bcc && !Array.isArray(e.bcc) ? { bcc: [e.bcc] } : {}),
    }))
    .filter((e) => !unsub[e.to]);

  const suppressed = emails.filter((e) => e && e.to && unsub[String(e.to).toLowerCase()]).length;
  if (suppressed) console.log(`⏹ ${suppressed} unsubscribed email(s) auto-skipped.`);

  if (segments.length) list = list.filter((e) => segments.includes(String(e._role_segment || "").toLowerCase()));
  if (personas.length) list = list.filter((e) => personas.includes(String(e._persona || "").toLowerCase()));
  if (skipSent) list = list.filter((e) => !(state[e.to]?.sent > 0));

  if (top != null) {
    const order = scoreOrder();
    list = list.filter((e) => order.has(e.to));
    list.sort((a, b) => order.get(a.to) - order.get(b.to));
    list = list.slice(0, top);
  } else {
    list = list.slice(offset, limit != null ? offset + limit : undefined);
  }

  if (bccFirst && list.length) list[0].bcc = [bccFirst];

  const prevSent = list.filter((e) => (state[e.to]?.sent || 0) > 0).length;
  console.log(`Selected ${list.length} email(s) from ${FROM || "(set EMAIL_FROM)"} (${prevSent} previously sent).`);

  if (!sendFlag) {
    console.log("DRY RUN — add --send to actually send.\n");
    for (const e of list) {
      const prior = state[e.to]?.sent || 0;
      console.log(`\n--- ${e.to} (sent: ${prior})${e.bcc?.length ? " (bcc: " + e.bcc.join(", ") + ")" : ""} ---`);
      console.log(`Subject: ${e.subject}`);
      console.log(wrap(e).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").slice(0, 300) + "...");
    }
    return;
  }

  const key = getKey();
  console.log(`Sending ${list.length} email(s) from ${FROM} via Resend…\n`);
  let ok = 0;
  for (const e of list) {
    const prior = state[e.to]?.sent || 0;
    try {
      const result = await sendOne(e, key);
      const rec = state[e.to] || { sent: 0, first_sent: null, last_sent: null, ids: [] };
      rec.sent += 1;
      rec.last_sent = new Date().toISOString();
      rec.first_sent = rec.first_sent || rec.last_sent;
      if (result.id) rec.ids.push(result.id);
      state[e.to] = rec;
      saveState(state);
      ok++;
      console.log(`✓ ${e.to} (${prior}→${rec.sent})${e.bcc?.length ? " (bcc " + e.bcc.join(", ") + ")" : ""} → ${result.id || "sent"}`);
    } catch (err) {
      console.error(`✗ ${e.to} → ${err.message}`);
    }
    await new Promise((r) => setTimeout(r, DELAY_MS));
  }
  console.log(`\nDone. Sent ${ok}/${list.length} this run. Counts recorded in send-state.json.`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
