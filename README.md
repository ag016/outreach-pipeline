# Outreach Pipeline

A small, file-based cold-outreach pipeline you can read end to end. It merges
CSV exports, classifies and scores leads, optionally enriches missing emails,
checks ad destinations for dead links, sends through Resend, and keeps a
suppression list.

No database, no CRM, no build step. Node 20+ and a Resend account are enough.

This is the pipeline behind Bifro Check's ad-destination outreach. The default
email copy is written for Bifro Check; the engine, scoring and formats are
product-independent. Replace the copy in
[`scripts/prepare-leads.mjs`](scripts/prepare-leads.mjs) for your own product.

## The flow

```text
leads/*.csv
    │  prepare-leads.mjs
    ├── leads-master.json    merged, classified, review this
    ├── emails-leads.json    send-ready emails
    ├── leads-report.csv     skipped rows and reasons
    └── leads-enrich.json    rows with a website but no email
             │  enrich-leads.mjs
             └── leads-enriched.json, leads-enrich-failed.json

leads-master.json
    │  score-leads.mjs
    └── leads-scored.csv     score, tier, reasons, best first

emails-leads.json
    │  send.mjs              dry-run by default
    └── Resend → recipients

unsubscribed.json ← unsubscribe.mjs ← replies, bounces, manual opt-outs
```

`send-state.json` records per-address send counts and Resend message ids.
`send.mjs` and `unsubscribe.mjs` both read `unsubscribed.json`.

## Quick start

```bash
cp examples/leads.csv leads/sample.csv
npm run leads
npm run score
npm run send -- --dry-run
```

That runs the full prepare → score → dry-run send against fictional
`.example` data. Generated files are gitignored.

To send, copy the environment template and fill in a verified Resend sender:

```bash
cp .env.example .env
# edit .env
node --env-file=.env scripts/send.mjs --send
```

`node --env-file` needs Node 20.6 or newer. There is no `dotenv` dependency and
no fallback to another project's `.env` file.

## Commands

| Command | What it does |
| --- | --- |
| `npm run leads` | Merge `leads/*.csv`, classify, generate `leads-master.json` and `emails-leads.json` |
| `npm run score` | Write `leads-scored.csv`, sorted best-first with tiers A–D |
| `npm run enrich` | Visit websites from `leads-enrich.json` and try to find a contact email |
| `npm run check-links -- examples/ads.json` | Follow ad destinations, report non-2xx and stripped tracking params |
| `npm run fetch-ads -- --search "marketing agency" --countries CA` | Pull ad destination URLs from the Meta Marketing API |
| `npm run unsubscribe -- someone@example.com` | Add addresses to `unsubscribed.json` |
| `npm run send -- --dry-run` | Render and print the batch without sending |
| `npm run send -- --send` | Send through Resend (load `.env` with `node --env-file=.env`) |
| `npm test` | Self-contained prepare → score → dry-run smoke test on the sample data |

### Sending options

```bash
node scripts/send.mjs --send --limit 10
node scripts/send.mjs --send --offset 10 --limit 10
node scripts/send.mjs --send --segment agency --persona founder
node scripts/send.mjs --send --top 20 --skip-sent
node scripts/send.mjs --send --bcc-first you@yourdomain.com
```

`--segment` and `--persona` filter on the classifications from
`prepare-leads.mjs`. `--top` uses the order in `leads-scored.csv` and needs that
file to exist. `--skip-sent` skips addresses with a positive count in
`send-state.json`.

## Environment

| Variable | Required | Purpose |
| --- | --- | --- |
| `RESEND_API_KEY` | to send | Resend API key, starts with `re_` |
| `EMAIL_FROM` | to send | Verified sender, e.g. `Your Name <you@yourdomain.com>` |
| `REPLY_TO` | no | Defaults to the address in `EMAIL_FROM` |
| `UNSUBSCRIBE_MAILTO` | no | Defaults to `REPLY_TO`; used for the `mailto:` fallback |
| `UNSUBSCRIBE_URL` | no | HTTPS one-click unsubscribe endpoint; must be `https://` |
| `SEND_DELAY_MS` | no | Delay between sends, default `4000` |
| `BRAND_NAME` | no | Footer brand, default `Your Company` |
| `BRAND_WEBSITE` | no | Footer website, default `example.com` |
| `SIGNER_NAME` | no | Name printed above the brand line |
| `META_ACCESS_TOKEN` | for Meta | Token with `ads_read` (and Ad Library access for `--search`) |

`send.mjs` refuses to send from an `@example.com`/`.org`/`.net` address and
requires an `https://` unsubscribe URL if one is set.

## Input format

CSV headers are normalized, so common variants work: `email`, `e-mail`,
`mail`; `company`, `business`, `organization`; `name`, `full name`, `contact`;
`role`, `title`, `persona`; and so on. See `ALIASES` in
`scripts/prepare-leads.mjs`. A row is skipped when it has neither a valid email
nor a website; rows with a website and no email go to `leads-enrich.json`.

The parser handles quoted fields, escaped quotes and embedded newlines. It is
not a full RFC 4180 implementation; check `leads-report.csv` after each import.

## Safety and compliance

- **Dry-run is the default.** `send.mjs` does nothing without `--send`.
- **Suppression is checked at send time.** `unsubscribed.json` is read on every
  run, and `unsubscribe.mjs` is the small, auditable way to add to it.
- **Every message carries `List-Unsubscribe`**, either the HTTPS endpoint or a
  `mailto:` fallback. Add a real one-click endpoint before claiming one-click.
- **No credentials in the repo.** `.env` is ignored. There is no key fallback to
  another project, and the sender is never hardcoded.
- **CASL, not just deliverability.** Canadian commercial email needs sender
  identification, a physical mailing address, a recorded consent basis, and a
  working opt-out. The message copy is yours; the legal responsibility is yours
  too. This repository is not legal advice.
- **Do not buy or scrape lists.** The scoring is a prioritization aid, not a
  permission slip. Send only to people you can identify and whose consent basis
  you can explain.

## Customizing

- **Email copy:** `PERSONAS`, `SEGMENTS`, `PRODUCT`, `REGIONS` in
  `scripts/prepare-leads.mjs`. Keep the `detect` / `roleDetect` keys you still
  want; replace the hooks, pains, offers and subjects.
- **Scoring:** `STRONG_AD`, `MODERATE_AD` and `FILE_ADJUST` in
  `scripts/score-leads.mjs`. File adjustments are intentionally generic; add
  your own list segments rather than campaign-specific filenames.
- **Enrichment:** `REGION_SIGNALS` in `scripts/enrich-leads.mjs`.
- **Brand block:** `BRAND_NAME`, `BRAND_WEBSITE`, `SIGNER_NAME` and
  `EMAIL_FROM` in the environment.
- **Meta API version:** `API_VERSION` in `scripts/fetch-meta-ads.mjs`.

## Meta ads

`fetch-meta-ads.mjs` has two modes:

```bash
# Your own/known ad account
META_ACCESS_TOKEN=... node scripts/fetch-meta-ads.mjs --ad-account act_123456

# Ad Library search (requires a token issued to a Meta developer app)
META_ACCESS_TOKEN=... node scripts/fetch-meta-ads.mjs \
  --search "marketing agency" --countries CA IN > ads.json
```

Then check the destinations:

```bash
node scripts/check-broken-links.mjs ads.json --out report.json
```

Meta's Ad Library API access is restricted and its terms apply. The tool does
not bypass permissions or scrape the public ad library.

## Tests

```bash
npm test
```

The smoke test copies the repository to a temporary directory, runs
`prepare-leads.mjs` and `score-leads.mjs` on `examples/leads.csv`, then runs
`send.mjs --dry-run`. It asserts 4 unique leads, 1 duplicate row, 1 row queued
for enrichment, 4 scored rows, and no live Bifro sender or personal signer in
the scripts. It makes no network requests and needs no API key.

## Known limitations

- **Scoring is a heuristic**, not a model. Read `leads-scored.csv` before
  sending.
- **Enrichment reads server-rendered HTML only.** Sites that render contact
  details in JavaScript will fail; the failure list is kept for review.
- **No bounce/complaint webhook.** Add unsubscribes manually, or wire your
  provider's webhook into `unsubscribed.json`.
- **Resend only.** The sender is a single file; adapt it if you use another API.
- **No scheduling, throttling by domain, or CRM sync.** It sends a reviewed
  batch and stops.
- **Meta permissions and quotas are yours.** The script reports API errors; it
  does not retry around them.

## Licence

MIT © [Bifro Tech Inc.](https://bifro.ca). See [LICENSE](LICENSE) and
[NOTICE.md](NOTICE.md). The Bifro name and logo are trademarks and are not
licensed by MIT.
