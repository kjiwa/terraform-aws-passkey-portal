# terraform-aws-passkey-portal

Terraform module and static page for a passkey sign-in portal on Amazon Cognito and CloudFront, with MTA-STS and TLS-RPT hosting.

Accounts are created through the people backend (`people`) or the AWS CLI. A person signs in at the domain's apex, with a passkey after the first password sign-in, and lands on tiles that link to the apps in `apps`. Cognito managed login serves `auth.<domain>`, and the same distribution serves the MTA-STS policy at `mta-sts.<domain>`.

## What it builds

- A Cognito user pool on the Essentials tier, or the Plus tier with `threat_protection`. Only administrators create accounts, passkeys require user verification, and the invitation goes to the person's recovery address.
- A public app client using the authorization code flow with PKCE. Managed login prompts for a passkey only at sign-up, so the signed-in page links to its passkey page for accounts an administrator created. The page keeps its tokens in `sessionStorage` and exchanges the code directly, so there is no backend. The page links to apps and gates nothing secret. The client requests `aws.cognito.signin.user.admin`, which Cognito requires to list and delete a person's own passkeys. The scope also opens Cognito's self-service API to the token, so this client and those from `oidc_clients` can write only `zoneinfo`, which no app reads. A stolen portal token could still delete its own Cognito user, leaving the mailbox behind, or register another passkey.
- Optional confidential app clients, one per `oidc_clients` key, for apps that sign people in themselves over OIDC. They share the portal's managed login style. The `issuer` and `oidc_client_ids` outputs give an app its discovery URL and client ID, and it reads the client secret from Cognito with `DescribeUserPoolClient`, so no secret passes through a repository. The secret does sit in Terraform state, so the state backend needs matching access controls.
- A private S3 bucket behind CloudFront with origin access control, HSTS, a strict CSP and TLS 1.2 or later. HSTS lasts two years with `includeSubDomains`, so every subdomain of `domain` must serve HTTPS.
- One ACM certificate in us-east-1 for the apex, `auth.` and `mta-sts.`.
- An MTA-STS policy at `https://mta-sts.<domain>/.well-known/mta-sts.txt`. Publish the `_mta-sts` and `_smtp._tls` TXT records from the `dns_records` output.
- Optionally, a Matrix client well-known at `https://<domain>/.well-known/matrix/client` (`matrix_homeserver_url`), so a person can give Element X the domain as the account provider and be sent to the chat server.

The module has no provider, backend or DNS zone. The caller passes both AWS providers and publishes `dns_records` wherever the domain's DNS lives. That host must accept a CNAME at the zone apex next to the apex MX and TXT records (CNAME flattening, as Cloudflare and Route 53 alias records provide), because the portal and the Cognito custom domain both need the apex to resolve to addresses.

## Usage

```hcl
provider "aws" {
  region = "ca-central-1"
}

provider "aws" {
  alias  = "us_east_1"
  region = "us-east-1"
}

module "portal" {
  source = "git::https://github.com/kjiwa/terraform-aws-passkey-portal.git?ref=<commit sha>" # vX.Y.Z

  providers = {
    aws           = aws
    aws.us_east_1 = aws.us_east_1
  }

  domain          = "example.com"
  mx_hosts        = ["mx1.example.net", "mx2.example.net"]
  tls_rpt_address = "postmaster@example.com"
  apps            = { mail = { name = "Mail", url = "https://mail.example.net/" } }
}
```

See [examples/minimal](examples/minimal).

## Threat protection

`threat_protection` takes no action on a sign-in that only looks risky, because the pool has no second factor to challenge with.

## Sessions

Tokens last in one tab, while Cognito's session cookie serves the whole browser. After a sign-in the page sets a `localStorage` marker, and a later tab without a token asks Cognito with `prompt=none` before it shows the sign-in card. A first visit never redirects.

`https://<domain>/#/sign-out` signs out: it clears the tab's tokens and the marker, then ends the Cognito session at `/logout`. An app that shares the pool links its Sign out there.

## People

Set `people` to build a backend that creates and manages people without Terraform: an `admins` Cognito group, an HTTP API with a JWT authorizer for the portal's client, a Lambda function behind it at `/api/*` on the apex, and the Migadu API key in SSM at `/<domain>/migadu-token`. Each person is a Cognito user and a Migadu mailbox with the same handle. The Cognito email is a recovery address, not the mailbox address. App clients from `oidc_clients` cannot read it, so it never reaches an app's tokens.

Set `alarm_topic_arn` to alarm the function's `Errors` and `Throttles` and the API's `5xx` to an SNS topic. Without it no alarms exist.

Bootstrap: after the apply, create the first administrator.

```sh
scripts/people.sh --function "$(terraform output -raw people_function_name)" add <handle> <recovery-email> --admin
```

Invitations go to the recovery address. The person chooses one portal password and may add a passkey. Every later person is added the same way, from the People view in the portal (administrators only) or with the script. The script runs `aws lambda invoke` as the caller, so it needs lambda:InvokeFunction and the caller's own `AWS_PROFILE` and `AWS_REGION`; `PEOPLE_FUNCTION` replaces `--function`. Its commands are `list`, `add`, `resend`, `reset`, `disable`, `enable`, `grant-admin`, `revoke-admin` and `delete`.

Each person gets a generated mailbox password, kept in SSM under `/<domain>/mail/<handle>`. Nobody chooses or types it. Single sign-on webmail uses it, and the account page shows it for mail apps. Only that page shows it; the console and the script never accept or print one. With `mail_apps = false` the page shows none, and `mail_password` and `rotate_mail_password` answer 409 `mail_apps_off`, which leaves webmail as the only way to read mail. A password copied into a mail app before then works until it is replaced. Disabling a person signs them out and replaces it. A disabled person's unexpired token gets 401 `account_disabled`, because every self action and administrator check asks Cognito whether the caller is enabled. The API never answers 403, because the distribution maps every 403 to the 404 page.

`add` creates or updates the Cognito user first, then the mailbox, the stored password and the group, so a failed invitation leaves no mailbox behind. Running it again after any failure converges and sends no second invitation. `disable` refuses the last administrator. The Migadu token is cached for five minutes and re-read once on a Migadu 401, so a rotated `migadu_token_version` takes effect without a redeploy.

The account page lists a person's passkeys with the date each was added, and deletes them. A deleted passkey stays in the password manager or device that holds it until it is removed there.

On the account page people make their own aliases, `<label>.<5 random characters>@<domain>`, up to 100 each. Each is a Migadu identity on their mailbox that receives and sends and cannot sign in. The page and the API list only identities of that shape, so one made by hand stays out of reach. Which address a reply goes out from is up to the mail client.

`delete` removes the person's identities, the Cognito user, the mailbox and the stored password, and refuses while a Migadu domain alias delivers to the mailbox or when the person is the last administrator. It does not cover CryptPad team membership: remove the person from teams in CryptPad.

`migadu_token` is ephemeral and written with a write-only argument, so it never enters state. Raise `migadu_token_version` to rotate it.

## First apply

The certificate, the distribution and the Cognito domain each wait on a DNS record that only exists after the step before it, so the first apply runs in stages. Publish the records from `dns_records` between them.

1. Apply `aws_acm_certificate.this`, then publish the validation records. A targeted apply does not write outputs, so read them with `aws acm describe-certificate --region us-east-1`.
2. Apply `aws_acm_certificate_validation.this`, `aws_cloudfront_distribution.this`, `aws_s3_bucket_policy.this`, `aws_s3_object.site` and `aws_s3_object.mta_sts_policy`, then publish the apex and `mta-sts` CNAMEs and the two TXT records. Cognito requires the parent domain to resolve before it accepts a custom domain.
3. Apply everything, then publish the `auth` CNAME.

Later applies need no staging.

## Branding

`suite_name` is the wordmark in the page header, the sign-in heading and the end of every page title. Signed in, the header switches between Home and each of `apps`, in key order, and the tiles show each app's `description`. With no `privacy` line on any app, Home has no "Who can read what" section.

`fonts` takes a `family`, a `weight` and `woff2_base64` per file. The page serves them from `/fonts/` and declares them before `theme_css`, which puts a family to use through `--font-body` and `--font-display`.

`icon_svg`, `logo` and `theme_css` replace the generic mark, the splash image and the design tokens, all served from the apex with `no-cache`. `theme_css` loads after `style.css` and `suite.css`, so it overrides custom properties on `:root`, including `--font-display` and `--hero-aspect`. The browser's theme colour is read from the header background, so it follows the override.

Managed login accepts a logo only with explicit settings, so it keeps Cognito's own style until `login_settings` is set. Start from `aws cognito-idp describe-managed-login-branding-by-client` and pass its settings document. The module then uploads the logo as the form logo and the icon as the SVG favicon. Managed login draws the form logo small, so `login_logo_is_icon` uses the icon there instead. `login_header_logo` takes a light and a dark SVG for the page header, shown when the settings enable that header. `logo` takes base64 bytes and a format (`svg`, `png`, `webp` or `jpeg`), so a raster image works, served at `/logo`.

## Suite kit

`web/suite.css` is the stylesheet every app in the suite shares, and the `suite_css` output returns it as a string. It is self-contained: its first line is `/* suite-kit 1 */`, the scale tokens sit under `:root, :host`, and it uses only `max-width` and `min-width` media queries and no CSS nesting, so a LESS build or a shadow root accepts it unchanged. A consumer checks the first line before it embeds the file. The version line changes only with a change to the contract below.

The kit reads colours and fonts from the host: `--bg`, `--surface`, `--text`, `--muted`, `--border`, `--accent`, `--on-accent`, `--focus`, `--danger` and `--font-display`. It declares the scale: `--space-1` to `--space-5`, `--text-sm` to `--text-xl`, `--text-control`, `--radius`, `--mark`, `--bar`, `--target`, `--control`, `--sidebar`, `--menu-width`, `--gate-width`, `--gate-wide`, the focus ring as `--ring` and `--ring-offset`, and the sidebar row colours `--nav-hover`, `--nav-current` and `--nav-current-text`. Its rules match only the classes below, except that a gate page's `main` becomes a column that centers the card.

Markup contract:

- `.suite-bar` is `calc(var(--bar) + 1px)` tall, border included, with `--space-3` inline padding. Its children, in order: `.suite-home` (a `.suite-mark` image and a `.suite-name` wordmark), a switcher menu whose trigger is `.suite-switch` and names the current app, `.suite-slot` for the app's own navigation (`.navlink` links), and an account menu whose trigger is `.suite-avatar`, a square holding the first two characters of the handle. The wordmark is hidden from sight below 24rem, and below 30rem when the switcher sits in a `nav` that is not `hidden`.
- A menu is `.menu` holding a trigger and a `.menu-list` of `.menu-item` rows. A `.menu-identity` row, which is not interactive, comes first in the account menu, and Sign out comes last.
- A gate page (signed out, Home, not found, error) has a bar with the home link only, and a `.gate` card: optional `.gate-art`, then `.gate-body` and `.gate-note`. From 60rem a card with art is `--gate-wide` wide, with the art beside the body. A `.gate-footer`, after the card and outside it, holds quiet links; the two center as one.
- A sidebar row is drawn by each app's own markup: transparent, `--text`, weight 400, with a `--muted` icon; `min-height: var(--target)`, `--space-2` inline padding and gap, `--radius` corners and `--text-control` type; rows `--space-1` apart, with no card or shadow. Hover is `--nav-hover`. The current row is `--nav-current` with `--nav-current-text` at weight 600. A list of checkboxes takes the box and the hover only.
- `.button` and `.button.primary` are the buttons.

## MTA-STS

`mta_sts_mode` defaults to `testing`, which reports failures through TLS-RPT without blocking delivery. Move it to `enforce` after the reports show no failures. The policy id derives from the policy text, so changing the mode or MX hosts makes senders fetch it again.

## Testing

```sh
terraform init -backend=false && terraform test
node --test 'web/tests/*.test.js'
node --test 'lambda/tests/*.test.mjs'
sh scripts/tests/run.sh
npm --prefix tests/chrome ci && npx --prefix tests/chrome playwright install chromium
node --test tests/chrome/chrome.test.mjs
```

The last test renders the page in Chromium at 393 and 1280 pixels, light and dark, and compares the bar, menus, buttons and cards with the kit's own tokens.

<!-- BEGIN_TF_DOCS -->
## Requirements

| Name | Version |
| ---- | ------- |
| terraform | >= 1.15 |
| archive | >= 2.7 |
| aws | >= 6.75 |

## Resources

| Name | Type |
| ---- | ---- |
| [aws_acm_certificate.this](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/acm_certificate) | resource |
| [aws_acm_certificate_validation.this](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/acm_certificate_validation) | resource |
| [aws_apigatewayv2_api.this](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/apigatewayv2_api) | resource |
| [aws_apigatewayv2_authorizer.this](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/apigatewayv2_authorizer) | resource |
| [aws_apigatewayv2_integration.this](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/apigatewayv2_integration) | resource |
| [aws_apigatewayv2_route.this](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/apigatewayv2_route) | resource |
| [aws_apigatewayv2_stage.this](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/apigatewayv2_stage) | resource |
| [aws_cloudfront_distribution.this](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/cloudfront_distribution) | resource |
| [aws_cloudfront_origin_access_control.this](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/cloudfront_origin_access_control) | resource |
| [aws_cloudfront_response_headers_policy.this](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/cloudfront_response_headers_policy) | resource |
| [aws_cloudwatch_log_group.this](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/cloudwatch_log_group) | resource |
| [aws_cloudwatch_metric_alarm.people_api](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/cloudwatch_metric_alarm) | resource |
| [aws_cloudwatch_metric_alarm.people_function](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/cloudwatch_metric_alarm) | resource |
| [aws_cognito_managed_login_branding.this](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/cognito_managed_login_branding) | resource |
| [aws_cognito_risk_configuration.this](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/cognito_risk_configuration) | resource |
| [aws_cognito_user_group.admins](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/cognito_user_group) | resource |
| [aws_cognito_user_pool.this](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/cognito_user_pool) | resource |
| [aws_cognito_user_pool_client.oidc](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/cognito_user_pool_client) | resource |
| [aws_cognito_user_pool_client.this](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/cognito_user_pool_client) | resource |
| [aws_cognito_user_pool_domain.this](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/cognito_user_pool_domain) | resource |
| [aws_iam_role.this](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/iam_role) | resource |
| [aws_iam_role_policy.this](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/iam_role_policy) | resource |
| [aws_lambda_function.this](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/lambda_function) | resource |
| [aws_lambda_permission.this](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/lambda_permission) | resource |
| [aws_s3_bucket.this](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/s3_bucket) | resource |
| [aws_s3_bucket_policy.this](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/s3_bucket_policy) | resource |
| [aws_s3_bucket_public_access_block.this](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/s3_bucket_public_access_block) | resource |
| [aws_s3_bucket_server_side_encryption_configuration.this](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/s3_bucket_server_side_encryption_configuration) | resource |
| [aws_s3_object.brand](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/s3_object) | resource |
| [aws_s3_object.config](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/s3_object) | resource |
| [aws_s3_object.font](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/s3_object) | resource |
| [aws_s3_object.logo](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/s3_object) | resource |
| [aws_s3_object.matrix_client](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/s3_object) | resource |
| [aws_s3_object.mta_sts_policy](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/s3_object) | resource |
| [aws_s3_object.site](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/s3_object) | resource |
| [aws_ssm_parameter.migadu_token](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/ssm_parameter) | resource |
| [archive_file.people](https://registry.terraform.io/providers/hashicorp/archive/latest/docs/data-sources/file) | data source |
| [aws_caller_identity.current](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/data-sources/caller_identity) | data source |
| [aws_cloudfront_cache_policy.disabled](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/data-sources/cloudfront_cache_policy) | data source |
| [aws_cloudfront_cache_policy.optimized](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/data-sources/cloudfront_cache_policy) | data source |
| [aws_cloudfront_origin_request_policy.all_viewer_except_host](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/data-sources/cloudfront_origin_request_policy) | data source |
| [aws_iam_policy_document.bucket](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/data-sources/iam_policy_document) | data source |
| [aws_iam_policy_document.people](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/data-sources/iam_policy_document) | data source |
| [aws_iam_policy_document.people_assume](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/data-sources/iam_policy_document) | data source |
| [aws_partition.current](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/data-sources/partition) | data source |
| [aws_region.current](https://registry.terraform.io/providers/hashicorp/aws/latest/docs/data-sources/region) | data source |

## Inputs

| Name | Description | Type | Default | Required |
| ---- | ----------- | ---- | ------- | :------: |
| domain | Registered domain the portal serves at its apex, with auth. for Cognito managed login and mta-sts. for the mail policy. | `string` | n/a | yes |
| mx\_hosts | Mail exchanger hostnames the MTA-STS policy lists, which must match the domain's MX records. | `list(string)` | n/a | yes |
| tls\_rpt\_address | Address that receives SMTP TLS reports (RFC 8460). | `string` | n/a | yes |
| alarm\_topic\_arn | SNS topic, in this module's region, that receives the people function and API alarms; null or no people creates none. | `string` | `null` | no |
| apps | Apps the page header and the signed-in tiles link to, keyed by a stable name and listed in key order; Home lists each privacy line after the app's name, under "Who can read what". | ```map(object({ name = string url = string description = optional(string) privacy = optional(string) }))``` | `{}` | no |
| fonts | Web fonts the page serves from /fonts/ and declares before theme\_css, which names the families it uses. | ```list(object({ family = string weight = number woff2_base64 = string }))``` | `[]` | no |
| icon\_svg | SVG markup for the favicon, the page header mark and managed login's favicon; null serves a generic mark. | `string` | `null` | no |
| login\_header\_logo | SVG markup for managed login's page header, one per color mode; login\_settings decides whether the header shows. | ```object({ light_svg = string dark_svg = string })``` | `null` | no |
| login\_logo\_is\_icon | Show the icon, not the splash logo, as managed login's form logo, which is drawn too small for a wide image. | `bool` | `false` | no |
| login\_settings | Managed login style settings as a JSON document, as DescribeManagedLoginBrandingByClient returns them; null keeps Cognito's own style and ignores the icon and logo there. | `string` | `null` | no |
| logo | Splash image on the sign-in page and managed login's form logo, as base64 bytes in a format a browser and Cognito both accept; null reuses the icon. | ```object({ content_base64 = string format = string })``` | `null` | no |
| mail\_apps | Let people see and replace their mail password for mail apps on the account page; false leaves webmail, and needs people. | `bool` | `true` | no |
| matrix\_homeserver\_url | Matrix homeserver for the apex's client well-known, an https:// URL, so a Matrix app such as Element X signs in when given the domain as the account provider; null serves none. | `string` | `null` | no |
| migadu\_token | Migadu API key the people backend uses, written to SSM without entering state; required when people is set. | `string` | `null` | no |
| migadu\_token\_version | Increase to write migadu\_token to SSM again, because a write-only value is not compared with what is stored. | `number` | `1` | no |
| mta\_sts\_max\_age | Seconds a sender may cache the MTA-STS policy. | `number` | `86400` | no |
| mta\_sts\_mode | MTA-STS policy mode: testing reports failures without blocking delivery, enforce makes senders refuse unencrypted delivery. | `string` | `"testing"` | no |
| oidc\_clients | Confidential OIDC clients for apps that sign people in with this pool, keyed by client name. Each app reads its secret from Cognito, so none appears here. | ```map(object({ callback_urls = list(string) logout_urls = optional(list(string), []) }))``` | `{}` | no |
| people | Backend that creates and manages people from the portal or the AWS CLI; null builds none of it. | ```object({ migadu_username = string reserved_handles = optional(list(string), []) })``` | `null` | no |
| status\_url | Link to a status page below the sign-in and Home cards, an https:// URL; null shows none. | `string` | `null` | no |
| suite\_name | Name of the suite, shown as the page header's wordmark, in the sign-in heading and at the end of every page title. | `string` | `"Portal"` | no |
| theme\_css | CSS loaded after the portal's stylesheet, which overrides its design tokens (custom properties on :root); null leaves the defaults. | `string` | `null` | no |
| threat\_protection | Block compromised passwords at sign-in and password change; puts the user pool on the Plus tier, which Cognito bills per monthly active user. | `bool` | `false` | no |

## Outputs

| Name | Description |
| ---- | ----------- |
| dns\_records | DNS records to publish at the domain's DNS host, as name, type and content with fully qualified names. |
| issuer | OIDC issuer URL of the user pool, which an app's discovery request starts from. |
| mail\_parameter\_prefix | SSM path prefix under which each person's generated mail password is stored, or null without the people input. |
| oidc\_client\_ids | App client ID of each oidc\_clients key. The secret is read from Cognito with DescribeUserPoolClient. |
| people\_function\_name | Name of the people Lambda function for direct invocation, or null without the people input. |
| suite\_css | The suite kit stylesheet served at /suite.css, for apps in the suite to embed so their bar and controls match this portal. Its first line names the kit version. |
| user\_pool\_id | Cognito user pool ID, for listing and administering users with the AWS CLI. |
<!-- END_TF_DOCS -->
