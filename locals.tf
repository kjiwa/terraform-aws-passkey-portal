locals {
  # A lowercase hostname of two or more labels. The last label may carry digits
  # and hyphens so punycode TLDs match.
  hostname_pattern = "([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\\.)+[a-z][a-z0-9-]*[a-z0-9]"

  auth_host    = "auth.${var.domain}"
  mta_sts_host = "mta-sts.${var.domain}"
  portal_url   = "https://${var.domain}/"

  mta_sts_policy = join("\n", concat(
    ["version: STSv1", "mode: ${var.mta_sts_mode}"],
    [for host in var.mx_hosts : "mx: ${host}"],
    ["max_age: ${var.mta_sts_max_age}", ""],
  ))
  # The id changes with the policy, which tells senders to refetch it.
  mta_sts_id = substr(sha256(local.mta_sts_policy), 0, 16)

  # Served from web/ as written; every file needs its content type because S3
  # does not guess one.
  site_files = {
    "index.html" = "text/html; charset=utf-8"
    "404.html"   = "text/html; charset=utf-8"
    "style.css"  = "text/css; charset=utf-8"
    "app.js"     = "text/javascript; charset=utf-8"
    "pkce.js"    = "text/javascript; charset=utf-8"
    "token.js"   = "text/javascript; charset=utf-8"
  }

  csp = join("; ", [
    "default-src 'none'",
    "script-src 'self'",
    "style-src 'self'",
    "img-src 'self'",
    "connect-src 'self' https://${local.auth_host}",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ])
}
