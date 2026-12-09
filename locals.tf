locals {
  # A lowercase hostname of two or more labels. The last label may carry digits
  # and hyphens so punycode TLDs match.
  hostname_pattern = "([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\\.)+[a-z][a-z0-9-]*[a-z0-9]"

  auth_host    = "auth.${var.domain}"
  mta_sts_host = "mta-sts.${var.domain}"
  portal_url   = "https://${var.domain}/"

  token_validity = { id = 60, access = 60, refresh = 12 }

  # The portal's own client first, then one per oidc_clients key.
  client_ids = merge(
    { portal = aws_cognito_user_pool_client.this.id },
    { for name, client in aws_cognito_user_pool_client.oidc : name => client.id },
  )

  issuer = "https://${aws_cognito_user_pool.this.endpoint}"

  # The recovery email stays out of an app's tokens; the portal's own client
  # reads every attribute. An empty list would mean all of them.
  oidc_read_attributes = ["preferred_username", "name"]

  # No app reads zoneinfo, so no token can rewrite the recovery email. Cognito
  # stores an empty list as unset, which allows every attribute.
  client_write_attributes = ["zoneinfo"]

  mta_sts_policy = join("\n", concat(
    ["version: STSv1", "mode: ${var.mta_sts_mode}"],
    [for host in var.mx_hosts : "mx: ${host}"],
    ["max_age: ${var.mta_sts_max_age}", ""],
  ))
  # The id changes with the policy, which tells senders to refetch it.
  mta_sts_id = substr(sha256(local.mta_sts_policy), 0, 16)

  # S3 does not guess content types. Every html, js and css file at the top of
  # web/ is served, the HTML as a template; tests/ and package.json are not.
  content_types = {
    html = "text/html; charset=utf-8"
    css  = "text/css; charset=utf-8"
    js   = "text/javascript; charset=utf-8"
    svg  = "image/svg+xml"
  }
  site_files = {
    for file in fileset("${path.module}/web", "*.{${join(",", keys(local.content_types))}}") :
    file => local.content_types[reverse(split(".", file))[0]]
  }

  # Terraform has no HTML escaper; "&" goes first so the later entity survives.
  status_href = var.status_url == null ? null : replace(replace(var.status_url, "&", "&amp;"), "\"", "&quot;")

  # Rendered here, not by script, so the suite name never flashes in.
  pages = {
    for file in keys(local.site_files) :
    file => templatefile("${path.module}/web/${file}", { suite_name = var.suite_name, status_url = local.status_href })
    if endswith(file, ".html")
  }

  font_files = {
    for font in var.fonts :
    "fonts/${replace(lower(font.family), "/[^a-z0-9]+/", "-")}-${font.weight}.woff2" => font
  }
  # The comment keeps the object non-empty without fonts.
  fonts_css = join("\n", concat(
    ["/* One face per entry of the fonts input. */"],
    [
      for file, font in local.font_files :
      "@font-face { font-family: \"${font.family}\"; font-weight: ${font.weight}; font-display: swap; src: url(\"/${file}\") format(\"woff2\"); }"
    ],
    [""],
  ))

  icon_svg  = coalesce(var.icon_svg, file("${path.module}/web/brand/icon.svg"))
  theme_css = coalesce(var.theme_css, file("${path.module}/web/brand/theme.css"))

  brand_files = {
    "fonts.css" = { content = local.fonts_css, content_type = local.content_types.css }
    "icon.svg"  = { content = local.icon_svg, content_type = local.content_types.svg }
    "theme.css" = { content = local.theme_css, content_type = local.content_types.css }
  }

  image_types = {
    svg  = "image/svg+xml"
    png  = "image/png"
    webp = "image/webp"
    jpeg = "image/jpeg"
  }
  logo = coalesce(var.logo, { content_base64 = base64encode(local.icon_svg), format = "svg" })

  form_logo = var.login_logo_is_icon ? { content_base64 = base64encode(local.icon_svg), format = "svg" } : local.logo

  # Managed login accepts a logo only together with explicit settings.
  header_logo_assets = var.login_header_logo == null ? {} : {
    for mode, svg in { LIGHT = var.login_header_logo.light_svg, DARK = var.login_header_logo.dark_svg } :
    "PAGE_HEADER_LOGO/${mode}" => { category = "PAGE_HEADER_LOGO", color_mode = mode, bytes = base64encode(svg), extension = "SVG" }
  }
  login_assets = var.login_settings == null ? {} : merge(local.header_logo_assets, {
    "FORM_LOGO/DYNAMIC"   = { category = "FORM_LOGO", color_mode = "DYNAMIC", bytes = local.form_logo.content_base64, extension = upper(local.form_logo.format) }
    "FAVICON_SVG/DYNAMIC" = { category = "FAVICON_SVG", color_mode = "DYNAMIC", bytes = base64encode(local.icon_svg), extension = "SVG" }
  })

  people_enabled = var.people != null
  people_origin  = "people"

  people_function_name  = "people-${replace(var.domain, ".", "-")}"
  mail_parameter_prefix = "/${var.domain}/mail"
  people_api_domain     = local.people_enabled ? trimprefix(aws_apigatewayv2_api.this[0].api_endpoint, "https://") : null

  csp = join("; ", [
    "default-src 'none'",
    "script-src 'self'",
    "style-src 'self'",
    "img-src 'self'",
    "font-src 'self'",
    "connect-src 'self' https://${local.auth_host}",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ])
}
