#!/usr/bin/env node
/**
 * prepare-leads.mjs — the full lead pipeline.
 *
 * 1. Merge every .csv in ../leads into one canonical data file.
 * 2. Classify each lead by PERSONA (agency / founder / individual) and REGION (ca / in / other).
 * 3. Generate a persona × region email for each lead (Alex Hormozi method).
 *
 * Outputs:
 *   ../leads-master.json   canonical merged + classified file (review/edit this)
 *   ../emails-leads.json   send-ready emails (input for send.mjs)
 *   ../leads-report.csv    skipped rows + reasons
 *
 * Usage:
 *   node scripts/prepare-leads.mjs                # full: CSV merge → classify → generate
 *   node scripts/prepare-leads.mjs --from-master  # regenerate emails from a hand-edited leads-master.json
 *
 * The copy in PERSONAS / SEGMENTS / PRODUCT / REGIONS is the default Bifro
 * Check campaign. Replace it with your own product's copy; the parsing,
 * classification and output formats do not depend on it.
 */

import { readFileSync, readdirSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { resolve, join } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = fileURLToPath(new URL(".", import.meta.url));
const ROOT = resolve(__dirname, "..");
const LEADS_DIR = join(ROOT, "leads");

const ALIASES = {
  email: ["email", "email address", "emailaddress", "e-mail", "e mail", "mail", "mail id", "email id", "emailid"],
  company: ["company", "company name", "companyname", "business", "business name", "businessname", "organization", "organisation", "account", "client", "lead"],
  name: ["name", "first name", "first_name", "firstname", "full name", "full_name", "contact", "contact name", "contact person", "person", "personnel", "personelle", "founder name"],
  lastname: ["last name", "last_name", "lastname", "surname", "second name"],
  city: ["city", "location", "geo location name", "geolocationname", "location name", "locationname"],
  country: ["country", "region", "country/region"],
  what: ["what they do", "what does it do?", "what does it do", "focus", "category", "industry", "industry name", "industryname", "services", "description", "vertical", "type", "niche", "about", "about business", "aboutbusiness", "about the business", "bio", "labels", "tags", "sector"],
  role: ["role", "title", "job title", "position", "persona", "designation", "headline", "headline title"],
  summary: ["summary", "notes", "about me", "extra", "extras", "comment", "comments", "note"],
  source: ["source", "where found", "lead source", "origin"],
  status: ["status", "stage", "qualification", "qualified"],
  phone: ["phone", "phone number", "phone no", "phone no.", "mobile", "mobile number", "phone number "],
  website: ["website", "website url", "websiteurl", "site", "url", "domain", "web", "web address"],
  linkedin: ["linkedin", "linkedin url", "linkedin profile", "linkedin profile url", "profile url", "instagram", "instagram id", "instagram handle", "social"],
};

// ---------------------------------------------------------------------------
// Personas — detection + copy. Each persona has its own hook, pain, offer.
// The detect lists drive classification; the copy blocks are the default
// campaign. Replace the copy, keep the detection keys you still want.
// ---------------------------------------------------------------------------
const PERSONAS = {
  agency: {
    label: "agency",
    detect: ["agency", "media", "ppc", "seo agency", "digital agency", "marketing agency", "ad agency", "advertising", "creative studio", "consultancy", "media buying", "performance marketing", "growth marketing", "demand gen", "media house", "marketing company", "marketing firm", "ads agency"],
    roleDetect: ["agency", "partner", "account director", "client services", "business development"],
    hook: "One of your client's ads could be pointing at a dead page right now. You'll hear about it from the client, not the page.",
    pain: "When a landing page dies mid-campaign, the spend keeps running and the campaign gets blamed for the site. A dead link shouldn't cost you the retainer.",
    good: "you catch it first, tell the client with proof, and look like the pro who saved the campaign",
    bad: "the client finds it first, and the campaign eats the blame",
    offer: "I'll check one of your client's live links free. No signup, no card. Reply with a link and I'll send the report back in 60 seconds.",
  },
  founder: {
    label: "founder",
    roleDetect: ["founder", "co-founder", "cofounder", "ceo", "owner", "managing director", "director", "president", "cmo", "coo", "vp marketing", "head of growth", "chief marketing"],
    hook: "Your ads are running right now. If one of those links has died, you're paying real money to send people to a page that doesn't load.",
    pain: "Dead links don't make a sound. They just quietly turn ad spend into bounces, and you find out from your revenue instead of your page.",
    good: "you catch it in seconds and save a sale that would've just disappeared",
    bad: "the ads keep spending, people keep bouncing, and you hear about it last",
    offer: "I'll check one of your live links free. No signup, no card. Reply with a link and I'll send the report back in 60 seconds.",
  },
  individual: {
    label: "individual",
    roleDetect: ["freelanc", "consultant", "media buyer", "buyer", "specialist", "manager", "marketer", "analyst", "strategist", "growth", "performance", "ads", "ppc", "executive", "associate"],
    hook: "If you run ads, or know someone who does, you already know the feeling. A link dies and you find out from someone else.",
    pain: "Dead links don't make a sound. They just keep spending your budget until a customer finally points it out.",
    good: "you catch the break first, with proof",
    bad: "someone else catches it first, and you're the one being told",
    offer: "I'll check one of your links free. No signup, no card. Reply with a link and I'll send the report back in 60 seconds.",
  },
};

// Finer role-segment hooks for the D-tier split (founder / owner / worker / untagged).
// These override the persona-level copy when a segment is known.
const SEGMENTS = {
  founder: {
    hook: "Your ads are running right now. If one of those links has died, you're paying real money to send people to a page that doesn't load.",
    pain: "Dead links don't make a sound. They just quietly turn ad spend into bounces, and you find out from your revenue instead of your page.",
    good: "you catch it in seconds and save a sale that would've just disappeared",
    bad: "the ads keep spending, people keep bouncing, and you hear about it last",
    offer: "I'll check one of your live links free. No signup, no card. Reply with a link and I'll send the report back in 60 seconds.",
  },
  owner: {
    hook: "Your business is running ads right now. If one link has died, the sale walks out before you even see it.",
    pain: "A dead page doesn't complain. It just turns your ad budget into bounces and your customers into 'I'll come back later.' They won't.",
    good: "you catch the break and save the sale before it slips away",
    bad: "the spend keeps running and the lost revenue comes straight out of your pocket",
    offer: "I'll check one of your business links free. No signup, no card. Reply with a link and I'll send the report back in 60 seconds.",
  },
  worker: {
    hook: "If a link dies in one of your campaigns, the report and the blame land on your desk first.",
    pain: "Dead links don't announce themselves. They just run the spend up and the conversions down, and you're the one explaining why.",
    good: "you catch it early, with proof, and forward it before anyone has to ask",
    bad: "your manager or the client finds it first, and you're the one explaining after the damage",
    offer: "I'll check one of your campaign links free. No signup, no card. Reply with a link and I'll send the report back in 60 seconds.",
  },
  untagged: {
    hook: "If you run ads, or know someone who does, you already know the feeling. A link dies and you find out from someone else.",
    pain: "Dead links don't make a sound. They just keep spending your budget until a customer finally points it out.",
    good: "you catch the break first, with proof",
    bad: "someone else catches it first, and you're the one being told",
    offer: "I'll check one of your links free. No signup, no card. Reply with a link and I'll send the report back in 60 seconds.",
  },
};

// Shared product line (region-specific trust sentence appended below).
const PRODUCT = "Bifro Check watches your live links and tells you the moment one breaks, with proof. So it's a quick fix instead of a slow leak.";

const REGIONS = {
  ca: {
    trust: "Built in Canada. First link free.",
    subjects: {
      agency: "a dead link on a client campaign",
      founder: "your ads may be paying for a dead page",
      individual: "your links are your reputation",
    },
  },
  in: {
    trust: "First link free. Pricing that fits a lean team.",
    subjects: {
      agency: "before the client blames the campaign",
      founder: "your ads are paying for a dead page",
      individual: "quick one about your links",
    },
  },
  other: {
    trust: "First link free. Pricing that fits a lean team.",
    subjects: {
      agency: "before the client finds it first",
      founder: "your ads are paying for a dead page",
      individual: "quick one about your links",
    },
  },
};

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// ---------------------------------------------------------------------------
// CSV parsing + header normalization
// ---------------------------------------------------------------------------
function parseCsv(text) {
  text = text.replace(/^\uFEFF/, "");
  const rows = [];
  let row = [], field = "", inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; } else inQuotes = false;
      } else field += c;
    } else {
      if (c === '"') inQuotes = true;
      else if (c === ",") { row.push(field); field = ""; }
      else if (c === "\n") { row.push(field); rows.push(row); row = []; field = ""; }
      else if (c !== "\r") field += c;
    }
  }
  if (field.length || row.length) { row.push(field); rows.push(row); }
  return rows;
}

function normalizeHeader(h) {
  const key = h.trim().toLowerCase().replace(/[\s_]+/g, " ");
  for (const [canonical, aliases] of Object.entries(ALIASES)) {
    if (aliases.includes(key)) return canonical;
  }
  return null;
}

function headerMap(headerRow) {
  const map = {};
  headerRow.forEach((h, i) => {
    const canonical = normalizeHeader(h);
    if (canonical && !(canonical in map)) map[canonical] = i;
  });
  return map;
}

function clean(v) {
  return (v == null ? "" : String(v)).trim();
}

function escapeHtml(v) {
  return String(v).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}

// ---------------------------------------------------------------------------
// Region + persona classification
// ---------------------------------------------------------------------------
const CA_CITIES = ["toronto", "vancouver", "montreal", "montréal", "calgary", "ottawa", "winnipeg", "edmonton", "halifax", "mississauga", "brampton", "surrey", "burnaby", "kitchener", "london", "vaughan", "pickering", "langley", "victoria", "quebec", "regina", "saskatoon", "kelowna"];
const IN_CITIES = ["mumbai", "delhi", "new delhi", "bangalore", "bengaluru", "gurgaon", "gurugram", "chennai", "hyderabad", "kolkata", "pune", "noida", "greater noida", "ahmedabad", "jaipur", "chandigarh", "kochi", "indore", "surat", "nagpur", "thane", "navi", "jammu", "ghaziabad", "faridabad", "coimbatore", "jodhpur", "zirakpur", "gautam buddha nagar", "lucknow", "kanpur", "bhopal", "patna", "mohali", "delhi ncr"];

function normalizeRegion(country, city, phone) {
  const c = clean(country).toLowerCase();
  const ci = clean(city).toLowerCase();
  if (c === "ca" || c.includes("canada") || c === "can") return "ca";
  if (c === "in" || c.includes("india") || c === "ind") return "in";
  if (CA_CITIES.some((x) => ci.includes(x))) return "ca";
  if (IN_CITIES.some((x) => ci.includes(x))) return "in";
  if (/^\d{6}$/.test(ci)) return "in"; // Indian 6-digit postal code
  const digits = (phone || "").replace(/\D/g, "");
  if (/^91\d{10}$/.test(digits)) return "in"; // Indian mobile (91 + 10 digits)
  return "other";
}

const AGENCY_RE = /\b(agenc(y|ies)|media buying|media house|media agency|media planning|paid media|ppc agency|seo agency|digital agency|marketing agency|ad agency|ads agency|advertising agency|creative studio|performance marketing|growth marketing|demand gen(eration)?|branding agency|marketing firm|marketing company|marketing consultancy|digital consultancy|media consultancy)\b/;

function classifyRole(record) {
  const role = clean(record.role).toLowerCase();
  const summary = clean(record.summary).toLowerCase();
  const what = clean(record.what).toLowerCase();
  const company = clean(record.company).toLowerCase();
  const linkedin = clean(record.linkedin).toLowerCase();
  const hay = [what, role, summary, company, linkedin].join(" ");
  const roleHay = [role, summary, linkedin].join(" "); // title-ish text (designation / headline / notes)

  // 1) Marketing/media agency.
  if (AGENCY_RE.test(hay) || /\b(account director|client services|business development)\b/.test(roleHay)) {
    return { role_segment: "agency", persona: "agency", signals: ["agency"] };
  }
  // 2) Explicit founder / co-founder / CEO.
  if (/\b(founder|co-founder|cofounder|founder's|ceo|chief executive|co\s*founder)\b/.test(roleHay) && !/\bnot a founder\b|\bnot the founder\b/.test(roleHay)) {
    return { role_segment: "founder", persona: "founder", signals: ["founder-title"] };
  }
  // 3) Owner / decision-maker title, or ownership language in notes.
  if (/\b(owner|proprietor|managing director|chairman|chairperson|president|partner|executive director|director & co\s*-?\s*founder|founder's office)\b/.test(roleHay) ||
      /\b(own business|owns? the business|self[- ]employed|self employed|my (own )?(brand|company|business|agency|firm|startup)|sole propriet)\b/.test(roleHay)) {
    return { role_segment: "owner", persona: "founder", signals: ["owner-title"] };
  }
  // 4) Works at a company (has a role, or a company name but no founder/owner title).
  if (role || company) {
    return { role_segment: "worker", persona: "individual", signals: ["worker"] };
  }
  // 5) No role, no company — nothing to go on.
  return { role_segment: "untagged", persona: "individual", signals: ["untagged"] };
}

// Pull qualification/status out of free-text notes when no dedicated status column exists.
function inferStatus(summary, role) {
  const s = clean(summary).toLowerCase();
  const r = clean(role).toLowerCase();
  const text = [s, r].join(" ");
  if (!text) return "";
  if (/\b(not qualified|unqualified|not ready|disqualified|no budget|didn'?t pick up|no response|no show|dormant|cold|junk)\b/.test(text)) return "not qualified";
  if (/\b(qualified|intake|hot|won|interested|prospect|lead|paid|active|customer|client)\b/.test(text)) return "qualified";
  if (/\b(called|call|messaged|contacted|emailed|reached out)\b/.test(text)) return "contacted";
  return "";
}

// ---------------------------------------------------------------------------
// Email generation
// ---------------------------------------------------------------------------
function firstName(record) {
  const n = clean(record.name);
  if (!n) return "";
  return n.split(/[\s,]+/)[0].replace(/[^a-zA-Z0-9'’-]/g, "");
}

function buildEmail(record) {
  const p = SEGMENTS[record.role_segment] || PERSONAS[record.persona] || PERSONAS.individual;
  const region = REGIONS[record.region] || REGIONS.other;
  const first = firstName(record);
  const company = record.company || "your team";

  const greeting = first ? `Hi ${first},` : (record.persona === "individual" ? "Hi there," : `Hi ${company} team,`);
  const subjectTail = region.subjects[record.persona] || region.subjects.individual;
  const subject = record.persona === "individual" && first
    ? `${first}, ${subjectTail}`
    : (record.company ? `${record.company} - ${subjectTail}` : subjectTail);
  const source = record.source || "your website / LinkedIn";

  const bodyHtml =
    `<p>${escapeHtml(greeting)}</p>` +
    `<p style="font-size:17px;font-weight:700;">${p.hook}</p>` +
    `<p>${p.pain}</p>` +
    `<p>${PRODUCT}</p>` +
    `<p style="margin:8px 0 2px;font-size:15px;">&#10003; <strong>Do it</strong>: ${p.good}.</p>` +
    `<p style="margin:2px 0 12px;font-size:15px;">&#10007; <strong>Don't</strong>: ${p.bad}.</p>` +
    `<p>${p.offer}</p>` +
    `<p style="color:#666;font-size:13px;font-style:italic;">${region.trust} Where I found you: ${escapeHtml(source)}.</p>`;

  return { to: record.email, subject, source, bodyHtml, _persona: record.persona, _role_segment: record.role_segment, _region: record.region };
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------
function main() {
  const fromMaster = process.argv.includes("--from-master");

  let master;
  let skipped = [];
  let enrich = [];

  if (fromMaster) {
    const mp = join(ROOT, "leads-master.json");
    if (!existsSync(mp)) { console.error("leads-master.json not found. Run without --from-master first."); process.exit(1); }
    master = JSON.parse(readFileSync(mp, "utf8"));
  } else {
    if (!existsSync(LEADS_DIR)) mkdirSync(LEADS_DIR, { recursive: true });
    const files = readdirSync(LEADS_DIR).filter((f) => f.toLowerCase().endsWith(".csv"));
    if (!files.length) { console.log("No CSVs in leads/. Drop your Google Sheets exports there first."); return; }

    master = [];
    const seen = new Set();
    for (const file of files) {
      const rows = parseCsv(readFileSync(join(LEADS_DIR, file), "utf8"));
      if (rows.length < 2) continue;
      const map = headerMap(rows[0]);
      const hasEmail = "email" in map;
      const hasWebsite = "website" in map;
      if (!hasEmail && !hasWebsite) { console.log(`⚠ ${file}: no email or website column. Skipping.`); continue; }
      for (const row of rows.slice(1)) {
        if (!row.length || row.every((c) => !clean(c))) continue;
        const get = (key) => (key in map ? clean(row[map[key]]) : "");
        const first = get("name");
        const last = get("lastname");
        const fullName = (first && last) ? `${first} ${last}`.trim() : (first || last);
        const linkedin = get("linkedin");
        const rec = { email: get("email"), company: get("company"), name: fullName, city: get("city"), country: get("country"), what: get("what"), role: get("role"), summary: get("summary"), source: get("source"), status: get("status"), phone: get("phone"), website: get("website"), linkedin };
        const key = rec.email.toLowerCase();
        if (!rec.email || !EMAIL_RE.test(rec.email)) {
          if (rec.website) { enrich.push(rec); }
          else { skipped.push({ email: rec.email || "(missing)", company: rec.company, website: rec.website || "", file, reason: "no email" }); }
          continue;
        }
        if (seen.has(key)) { skipped.push({ email: rec.email, company: rec.company, file, reason: "duplicate" }); continue; }
        seen.add(key);
        const { persona, role_segment, signals } = classifyRole(rec);
        rec.persona = persona;
        rec.role_segment = role_segment;
        if (!rec.status) rec.status = inferStatus(rec.summary, rec.role);
        if (!rec.source && linkedin) rec.source = "LinkedIn";
        rec.region = normalizeRegion(rec.country, rec.city, rec.phone);
        if (rec.region === "other") {
          const fn = file.toLowerCase();
          if (fn.includes("india") || fn.includes("insta") || fn.includes("in leads")) rec.region = "in";
          else if (fn.includes("canada") || fn.includes(" can ")) rec.region = "ca";
        }
        rec.signals = signals;
        rec.file = file;
        master.push(rec);
      }
    }
    writeFileSync(join(ROOT, "leads-master.json"), JSON.stringify(master, null, 2));
    writeFileSync(join(ROOT, "leads-enrich.json"), JSON.stringify(enrich, null, 2));
  }

  // Generate send-ready emails from master.
  const emails = master.map(buildEmail);
  writeFileSync(join(ROOT, "emails-leads.json"), JSON.stringify(emails, null, 2));

  if (!fromMaster) {
    const csvRows = [["email", "company", "file", "reason"], ...skipped.map((s) => [s.email, s.company, s.file, s.reason])];
    writeFileSync(join(ROOT, "leads-report.csv"), csvRows.map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(",")).join("\n"));
  }

  // Summary
  const byPersona = {}, byRegion = {};
  for (const r of master) { byPersona[r.persona] = (byPersona[r.persona] || 0) + 1; byRegion[r.region] = (byRegion[r.region] || 0) + 1; }
  console.log(`\n✓ ${master.length} leads → leads-master.json (review/edit this) and emails-leads.json`);
  console.log("Personas: " + Object.entries(byPersona).map(([k, v]) => `${k}(${v})`).join(", "));
  console.log("Regions:  " + Object.entries(byRegion).map(([k, v]) => `${k}(${v})`).join(", "));
  if (!fromMaster) console.log(`⚠ ${skipped.length} rows skipped (no email + no website) → leads-report.csv`);
  if (!fromMaster) console.log(`↻ ${enrich.length} rows to enrich via website → leads-enrich.json`);
  console.log("\nNext: node scripts/enrich-leads.mjs  (then)  node scripts/send.mjs --dry-run");
  console.log("Send for real with: node --env-file=.env scripts/send.mjs --send");
}

main();
