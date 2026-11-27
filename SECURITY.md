# Security Policy

## Reporting a vulnerability

Please email **info@bifro.ca** with the subject line `Security — Outreach Pipeline`.

Do not open a public issue, pull request, or discussion for a vulnerability.

Include, as far as you can:

- the affected version or commit
- what the issue allows an attacker to do
- reproduction steps or a proof of concept
- any suggested fix

We will acknowledge your report within three business days and keep you
informed until it is resolved. Please give us a reasonable window to ship a fix
before disclosing publicly.

## Scope

In scope:

- reading or exfiltrating `RESEND_API_KEY` or another credential
- bypassing the dry-run default or the `--send` gate
- sending to an address present in `unsubscribed.json`
- HTML injection through lead fields into the generated email
- path traversal or arbitrary file reads through the CLI file arguments
- command injection through a lead-supplied URL or field

Out of scope:

- Resend, Meta or Google service behaviour, quotas or filtering
- deliverability, spam scoring or inbox placement
- findings that require a compromised host or browser
- reports generated only by an automated scanner, without a demonstrated impact

## Baseline expectations for deployments

This project is a starting point, not a managed service. If you run it, you are
responsible for:

- keeping `.env` out of version control and backups you do not control
- using a Resend key scoped to sending only, and rotating it if exposed
- verifying the sending domain (SPF, DKIM, DMARC) before a real campaign
- reviewing `emails-leads.json` before `--send`
- honouring opt-outs promptly and keeping `unsubscribed.json` backed up
- following CASL and the privacy law that applies to your recipients

## Supported versions

The `main` branch is supported. There are no versioned releases yet.
