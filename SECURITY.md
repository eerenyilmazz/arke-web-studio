# Security Policy

## Supported versions

Only the latest version on `main` is supported.

## Reporting a vulnerability

- **Do not open a public issue, pull request or discussion** for a security problem.
- Email **<eerenyilmazz1@gmail.com>** with the subject `[Security] Arke Web Studio`.
- Include what is affected (component, version or commit), the impact you expect, and steps to reproduce or a proof of concept. Suggested fixes are welcome.

## What to expect

- Acknowledgement within 7 days. This is a small project; later steps are best effort.
- An assessment of the report and, if it is confirmed, a fix plan. You are kept informed until it is resolved.
- Please do not disclose the issue publicly until a fix is released, or for 90 days after your report, whichever comes first.
- Credit in the release notes, unless you prefer otherwise.

## Scope

In scope:

- The panel, its approvals and its access codes.
- The `arke-web` MCP tools, their validation and the audit log.
- Publishing to Cloudflare and the storage of operators' accounts.
- The ready-made parts installed on client sites (catalogue, enquiry inbox, admin screen).
- Secrets or personal data committed to this repository.

Out of scope:

- Client sites' own content, and hosting accounts that clients manage themselves.
- Vulnerabilities in third-party dependencies or services; report them to their maintainers.
- Findings that need an already compromised device or operating-system account.
- Denial of service by volume, social engineering and physical attacks.

## Security design

The design is described in the README under [*Security model*](README.md#security-model) and [*Personal data (KVKK / GDPR)*](README.md#personal-data-kvkk--gdpr).
