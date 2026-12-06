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

  # S3 does not guess content types. Every html, js and css file at the top of
  # web/ is served as written; tests/ and package.json are not.
  content_types = {
    html = "text/html; charset=utf-8"
    css  = "text/css; charset=utf-8"
    js   = "text/javascript; charset=utf-8"
  }
  site_files = {
    for file in fileset("${path.module}/web", "*.{${join(",", keys(local.content_types))}}") :
    file => local.content_types[reverse(split(".", file))[0]]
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
