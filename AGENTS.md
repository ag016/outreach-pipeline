# Outreach Pipeline — agent notes

A file-based Node 20+ pipeline. No dependencies, no database, no build step.

## Layout

| Path | Job |
| --- | --- |
| `scripts/prepare-leads.mjs` | Parse CSVs, classify persona/region, generate `emails-leads.json` |
| `scripts/score-leads.mjs` | Dedupe, score 0–100, tier A–D, write `leads-scored.csv` |
| `scripts/enrich-leads.mjs` | Fetch websites with `fetch`, extract a contact email, append to master |
| `scripts/check-broken-links.mjs` | Follow ad redirects, report status and stripped tracking params |
| `scripts/fetch-meta-ads.mjs` | Meta Marketing API → `{ company, adUrl }` NDJSON |
| `scripts/send.mjs` | Resend sender; dry-run by default; suppression + state |
| `scripts/unsubscribe.mjs` | Add addresses to `unsubscribed.json` |
| `tests/smoke.sh` | Temp-dir prepare → score → dry-run test on `examples/leads.csv` |

Generated files: `leads-master.json`, `emails-leads.json`, `leads-report.csv`,
`leads-enrich*.json`, `leads-scored.csv`, `send-state.json`,
`unsubscribed.json`. They are gitignored because they contain personal data.

## Invariants

- **Dry-run by default.** Only `--send` may call Resend. Never make a key
  optional or read one from another project's `.env`.
- **Suppression at send time.** `send.mjs` reads `unsubscribed.json` on every
  run. Do not move that check behind a flag.
- **No shell interpolation of lead data.** Use `fetch`; do not reintroduce
  `execSync` with a URL or email in the command string.
- **Escape dynamic fields in HTML.** `prepare-leads.mjs` escapes the greeting
  and source. If you add a field to the body, escape it.
- **No live sender in source.** `EMAIL_FROM`, `REPLY_TO`, the brand block and
  the unsubscribe target come from env. Placeholders use `.example`.
- **Sample data stays synthetic.** Use reserved `.example` domains and `555`
  numbers in `examples/` and tests.

## Verification

```bash
npm test
```

The test runs in a temp directory and makes no network calls. For a manual
check, run the quick start in the README; do not `--send` without a verified
sender and a reviewed batch.

## Style

Plain ESM, small functions, explicit errors, no dependencies. Prefer a clear
failure over a silent fallback.
