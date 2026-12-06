# Changelog

All notable changes are recorded here. The format follows [Keep a Changelog](https://keepachangelog.com/en/2.0.0/), and the project follows [Semantic Versioning](https://semver.org/). Until 1.0.0, a minor release may include breaking changes.

## [0.1.1] - 2026-12-06

### Added

- An "Add a passkey" link on the signed-in page, to managed login's `/passkeys/add`. Managed login offers a passkey only at sign-up, so an account created by an administrator had no way to register one.

## [0.1.0] - 2026-12-06

### Added

- Cognito user pool on the Essentials tier with passkey sign-in, invite-only accounts, a public PKCE client and a managed-login custom domain.
- One Cognito user per `users` key, with the email address `<handle>@<domain>`.
- Static sign-in page on S3 and CloudFront with origin access control, HSTS and a strict CSP.
- MTA-STS policy hosting and the `_mta-sts` and `_smtp._tls` records, through the `dns_records` output.
