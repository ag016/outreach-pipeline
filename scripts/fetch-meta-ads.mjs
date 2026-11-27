#!/usr/bin/env node
/**
 * Fetch active Meta ads + destination URLs via the Marketing API.
 *
 * Two modes:
 *   --ad-account <act_XXXX>   Pull live ads from your own/known ad account(s).
 *   --search <terms>          Use the Ad Library API (ads_archive) to find ads
 *                             by advertiser keyword, restricted to Canada/India.
 *
 * Requires a Meta access token with `ads_read` (and for ads_archive, a token
 * issued to a Meta Developer app). Export it as META_ACCESS_TOKEN or pass --token.
 *
 * Output: NDJSON lines of { company, adUrl } ready for check-broken-links.mjs.
 *
 * Usage:
 *   META_ACCESS_TOKEN=... node scripts/fetch-meta-ads.mjs --search "marketing agency" --countries CA IN > ads.json
 *   node scripts/fetch-meta-ads.mjs --ad-account act_123456 --token <token>
 */

const API_VERSION = "v23.0";

function parseArgs(argv) {
  const args = { adAccount: null, search: null, token: process.env.META_ACCESS_TOKEN || null, countries: ["CA", "IN"], limit: 200 };
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--ad-account") args.adAccount = argv[++i];
    else if (a === "--search") args.search = argv[++i];
    else if (a === "--token") args.token = argv[++i];
    else if (a === "--countries") args.countries = (argv[++i] || "CA").split(/[ ,]+/).filter(Boolean);
    else if (a === "--limit") args.limit = Number(argv[++i]);
  }
  return args;
}

function endpoint(args) {
  if (args.adAccount) {
    const u = new URL(`https://graph.facebook.com/${API_VERSION}/${args.adAccount}/ads`);
    u.searchParams.set("fields", "name,status,creative{link_url,object_story_spec,asset_feed_spec}");
    u.searchParams.set("limit", String(args.limit));
    u.searchParams.set("access_token", args.token);
    return u.toString();
  }
  if (args.search) {
    const u = new URL(`https://graph.facebook.com/${API_VERSION}/ads_archive`);
    u.searchParams.set("search_terms", args.search);
    u.searchParams.set("ad_type", "ALL");
    u.searchParams.set("ad_reached_countries", JSON.stringify(args.countries));
    u.searchParams.set("ad_active_status", "ACTIVE");
    u.searchParams.set("fields", "page_name,ad_creative_link_urls,ad_creative_bodies,ad_delivery_start_time");
    u.searchParams.set("limit", String(args.limit));
    u.searchParams.set("access_token", args.token);
    return u.toString();
  }
  throw new Error("Pass --search <terms> or --ad-account <act_XXXX>");
}

function extractUrls(creative) {
  const urls = [];
  const pick = (obj) => {
    if (!obj) return;
    if (typeof obj.link_url === "string") urls.push(obj.link_url);
    if (Array.isArray(obj.carousel_card_assets)) obj.carousel_card_assets.forEach(pick);
    if (obj.child_attachments) obj.child_attachments.forEach(pick);
    if (obj.video_data && typeof obj.video_data.link_url === "string") urls.push(obj.video_data.link_url);
  };
  pick(creative);
  return urls;
}

async function main() {
  const args = parseArgs(process.argv);
  if (!args.token) throw new Error("No META_ACCESS_TOKEN. Export it or pass --token.");
  const url = endpoint(args);

  console.error(`Fetching from ${new URL(url).pathname} (token hidden)…\n`);
  const res = await fetch(url);
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`Meta API ${res.status}: ${body.slice(0, 500)}`);
  }
  const data = await res.json();
  const rows = (data.data || []).flatMap((ad) => {
    const company = ad.page_name || ad.name?.split(" ").slice(0, 3).join(" ") || "Unknown";
    const creative = ad.creative || ad;
    const urls = ad.ad_creative_link_urls?.length
      ? ad.ad_creative_link_urls
      : extractUrls(creative);
    return urls.map((u) => ({ company, adUrl: u }));
  });

  for (const row of rows) console.log(JSON.stringify(row));
  console.error(`\n${rows.length} ad URLs. Pipe to a file and run check-broken-links.mjs on it.`);
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
