# Changelog

All notable changes are recorded here. The format follows [Keep a Changelog](https://keepachangelog.com/en/2.0.0/), and the project follows [Semantic Versioning](https://semver.org/). Until 1.0.0, a minor release may include breaking changes.

## [0.17.0] - 2026-12-17

### Added

- `matrix_homeserver_url` serves a Matrix client well-known at the apex, so a Matrix app that is given the domain as the account provider finds the chat server.

## [0.16.0] - 2026-12-11

### Changed

- Home puts "Who can read what" in a full-width row under the art and the apps, so the two columns are about the same height. Stacked, the art follows the content.
- The loading view is a card the size of the sign-in card, so nothing shifts when the page appears.
- Passkeys and aliases are rows like the People list, and their loading states are busy regions.
- Confirmations that delete, disable or replace something use a danger button.
- Home offers "Add a passkey" unless the person is known to have one.
- The browser's theme colour is one tag, set from the header before first paint.
- The not-found pages share one wording. Administrators are called administrators everywhere.
- The mail settings labels name what each server does before the protocol, and the copy on the passkeys, mail and aliases cards is shorter.

### Fixed

- The invitation dialog no longer promises a link to choose a password: the email carries a temporary password.
- The People delete confirmation no longer names CryptPad.

## [0.15.0] - 2026-12-08

### Added

- A Passkeys card on the account page lists and deletes the person's own passkeys, through `GET /api/me/passkeys` and `DELETE /api/me/passkeys/<id>`.

### Changed

- The portal client adds the `aws.cognito.signin.user.admin` scope. A token issued before the upgrade gets 401 from the passkey routes until the person signs in again.
- The "Add a passkey" link and the webmail security key note move from the sign-in card to the Passkeys card.

### Fixed

- Retrying a failed alias list, mail card or People view moves focus to its heading.

### Security

- App clients declared `write_attributes = []`, which Cognito treats as unrestricted, so a signed-in person's token could change the account email. Every client now allows only `zoneinfo`.

## [0.14.0] - 2026-12-08

### Added

- Input `mail_apps`: false hides the mail password from the account page and refuses `mail_password` and `rotate_mail_password` with 409 `mail_apps_off`.
- Self-service mail aliases on the account page, up to 100 per person, as identities on their Migadu mailbox.

### Changed

- `delete` also removes the person's Migadu identities.
- The webmail security key note moves from the mail apps card to the sign-in card.

## [0.13.0] - 2026-12-08

### Added

- `apps[*].privacy`: Home lists each app's line under "Who can read what".
- Input `threat_protection`: the user pool moves to the Plus tier, billed per monthly active user, and blocks compromised passwords at sign-in and password change.

### Changed

- HSTS lasts two years and sends `includeSubDomains`, so every subdomain of `domain` must serve HTTPS.

## [0.12.0] - 2026-12-08

### Added

- Kit: `.gate-footer` for links below a gate card, and `--gate-wide`, `--nav-hover`, `--nav-current` and `--nav-current-text`, with a sidebar row contract that each app applies to its own rows.

### Changed

- From 60rem the sign-in and Home cards put the art beside the body. A gate card without art is unchanged.
- The "Service status" link moves from inside the sign-in and Home cards to a footer below them.

## [0.11.0] - 2026-12-07

### Added

- Input `status_url`: a "Service status" link on the sign-in and Home cards.

### Changed

- Below 30rem the kit hides the wordmark in a bar that shows a switcher, so the bar stays the same across the apps of a suite on a phone.

## [0.10.3] - 2026-12-07

### Fixed

- A gate card's heading shows no focus ring when a view change moves focus to it. The kit's ring rule had outranked the page's own.

## [0.10.2] - 2026-12-07

### Changed

- `--menu-width` is 16rem, so an email address or a two-word label in a monospace font fits a menu row.

## [0.10.1] - 2026-12-07

### Fixed

- The kit hides the wordmark on a narrow screen only when a mark precedes it, so a bar without a mark keeps its name.

## [0.10.0] - 2026-12-07

### Added

- Output `suite_css`: the stylesheet at `/suite.css`, self-contained and versioned by its first line, for other apps in the suite to embed. The README's "Suite kit" section states the markup contract.
- Tokens `--control`, `--sidebar` and `--text-control` in the kit.
- A Chromium test (`tests/chrome`) and a `chrome` CI job that assert the rendered bar, menus, buttons and cards equal the kit's tokens.

### Changed

- The app switcher is always one menu button that names the current app; the inline link list and its 40rem fold are gone.
- The account button is a square holding the first two characters of the handle. The handle and address are the first row of its menu.
- Home is the sign-in card: the same art and width, with the apps in one column and the passkey hint below. The email line is gone.
- Buttons and menu items use `--text-control`, and the bar is one pixel taller to count its border.
- A menu item that wraps keeps space above and below its text.
- The scale tokens moved from `style.css` into `suite.css`.

## [0.9.0] - 2026-12-07

### Added

- Input `login_header_logo` (`light_svg`, `dark_svg`) puts a logo in managed login's page header.

## [0.8.1] - 2026-12-07

### Fixed

- In forced-colors mode the app switcher underlined every app, not only the current one.

## [0.8.0] - 2026-12-07

### Added

- Input `suite_name`, default `Portal`: the header wordmark, the sign-in heading and the end of every page title.
- Input `fonts`: web fonts served from `/fonts/` and declared before `theme_css`. The CSP gains `font-src 'self'`.
- `apps` entries take an optional `description`, shown on the tile.
- `#/sign-out` signs out of the portal and Cognito, so another app can link to it.
- A browser that signed in before restores the session without a prompt while Cognito's own session lasts, and keeps the page that was asked for. Signing out in one tab signs the others out.

### Changed

- The page header is a bar with the icon and wordmark and, signed in, an app switcher and an account menu holding Account, People and Sign out. The host name no longer appears in it.
- Sign-in, not found and error views are a centered card.
- Page titles are `<page> - <suite_name>` instead of `<page> - <host name>`.
- `--text-xl` is 1.5rem. The theme colour follows the header, not the page background.

### Fixed

- A new tab no longer shows the sign-in card while the Cognito session is live.

## [0.7.0] - 2026-12-07

### Added

- `login_logo_is_icon`: managed login's form logo is the icon rather than the splash logo. Changing it replaces the managed login branding.

## [0.6.1] - 2026-12-06

### Fixed

- The people function alarms use `count`, so a sensitive `people` input no longer fails the plan with "Invalid for_each argument". The alarm addresses are `people_function[0]` and `[1]`; 0.6.0 failed that plan, so none exist to move.

## [0.6.0] - 2026-12-06

### Added

- Input `alarm_topic_arn`. With `people`, it adds alarms on the function's `Errors` and `Throttles` and on the API's `5xx`, all to that topic. Null adds none.

## [0.5.2] - 2026-12-06

### Fixed

- `people.sh add` no longer says an invitation went out when it adopted an existing person; it says no new invitation was sent.

## [0.5.1] - 2026-12-06

### Added

- Output `mail_parameter_prefix`, the SSM path under which each person's mail password is stored, for an app that reads it.

## [0.5.0] - 2026-12-06

### Added

- Input `people` builds a backend for managing people: the `admins` group, an HTTP API with a JWT authorizer, a Lambda function behind `/api/*`, and the Migadu API key in SSM. Inputs `migadu_token` (ephemeral) and `migadu_token_version`.
- Each person is a Cognito user and a Migadu mailbox. The mailbox password is generated and kept in SSM.
- Account and People views in the portal. The People view is for administrators.
- `scripts/people.sh` manages people from the command line through the function. Output `people_function_name`.
- The `hashicorp/archive` provider is required.

### Changed

- Breaking: input `users` is removed. A `removed` block keeps the existing users in the pool.
- Breaking: app clients from `oidc_clients` can read no email attribute and write no attribute, so the recovery email never reaches an app.
- The invitation email says that it went to the recovery address and that the person chooses a password at the portal.

### Migration

- Set `people` and `migadu_token`, then apply. Existing Cognito users stay in the pool.
- Run `scripts/people.sh add <handle> <recovery-email>` for each existing user, with `--admin` for the first administrator. `add` updates a person who already exists and creates the mailbox if it is missing; it replaces an existing mailbox's password with a generated one.
- Apps that read `email` from an OIDC client's tokens get none; read the mailbox address from the handle instead.

## [0.4.0] - 2026-12-06

### Added

- Input `oidc_clients` creates a confidential app client per key, with a client secret, the authorization code flow and the caller's callback URLs. Every client gets the same managed login style.
- Outputs `issuer` and `oidc_client_ids`.

### Changed

- `aws_cognito_managed_login_branding.this` is keyed by client name. A `moved` block carries the existing style to `["portal"]`, so no caller changes anything.

## [0.3.1] - 2026-12-06

### Fixed

- `logo` rejected every real image: its base64 check decoded the bytes as text, which fails for binary data. It now checks the base64 alphabet and padding.

## [0.3.0] - 2026-12-06

### Changed

- Breaking: `logo_svg` becomes `logo`, an object of base64 bytes and a format (`svg`, `png`, `webp` or `jpeg`), so the splash image can be a raster picture. It is served at `/logo` and uploaded in the same format as managed login's form logo.

## [0.2.0] - 2026-12-06

### Added

- Inputs `icon_svg`, `logo_svg`, `theme_css` and `login_settings`. The icon becomes the favicon and the page header mark, the logo becomes the sign-in splash image, and the CSS overrides the design tokens. With `login_settings`, the logo and icon also style managed login. Without them the page serves a generic mark and managed login keeps Cognito's style.
- Design tokens `--font-body`, `--font-display`, `--mark` and `--hero-aspect`.

### Changed

- The `theme-color` meta tag is set from the page's background instead of two literals in the HTML, so a theme override cannot disagree with it.
- The page title is the host name.

## [0.1.1] - 2026-12-06

### Added

- An "Add a passkey" link on the signed-in page, to managed login's `/passkeys/add`. Managed login offers a passkey only at sign-up, so an account created by an administrator had no way to register one.

## [0.1.0] - 2026-12-06

### Added

- Cognito user pool on the Essentials tier with passkey sign-in, invite-only accounts, a public PKCE client and a managed-login custom domain.
- One Cognito user per `users` key, with the email address `<handle>@<domain>`.
- Static sign-in page on S3 and CloudFront with origin access control, HSTS and a strict CSP.
- MTA-STS policy hosting and the `_mta-sts` and `_smtp._tls` records, through the `dns_records` output.
