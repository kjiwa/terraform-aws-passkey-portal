mock_provider "aws" {
  mock_data "aws_iam_policy_document" {
    defaults = { json = "{\"Version\":\"2012-10-17\",\"Statement\":[]}" }
  }
}

mock_provider "aws" {
  alias = "us_east_1"
}

mock_provider "archive" {}

override_resource {
  target          = aws_acm_certificate.this
  override_during = plan
  values = {
    arn = "arn:aws:acm:us-east-1:123456789012:certificate/11111111-aaaa-bbbb-cccc-dddddddddddd"
    domain_validation_options = [
      { domain_name = "example.com", resource_record_name = "_a.example.com.", resource_record_type = "CNAME", resource_record_value = "_a.acm.example." },
      { domain_name = "auth.example.com", resource_record_name = "_b.auth.example.com.", resource_record_type = "CNAME", resource_record_value = "_b.acm.example." },
    ]
  }
}

override_resource {
  target          = aws_acm_certificate_validation.this
  override_during = plan
  values = {
    certificate_arn = "arn:aws:acm:us-east-1:123456789012:certificate/11111111-aaaa-bbbb-cccc-dddddddddddd"
  }
}

override_resource {
  target          = aws_cognito_user_pool_domain.this
  override_during = plan
  values = {
    cloudfront_distribution = "d1111111111111.cloudfront.net"
  }
}

override_resource {
  target          = aws_apigatewayv2_api.this
  override_during = plan
  values = {
    api_endpoint  = "https://abc123.execute-api.ca-central-1.amazonaws.com"
    execution_arn = "arn:aws:execute-api:ca-central-1:123456789012:abc123"
  }
}

variables {
  domain          = "example.com"
  mx_hosts        = ["mx1.example.net", "mx2.example.net"]
  tls_rpt_address = "postmaster@example.com"
  apps = {
    mail = { name = "Mail", url = "https://mail.example.net/" }
  }
}

run "pool_is_invite_only_with_passkeys" {
  command = plan
  providers = {
    aws           = aws
    aws.us_east_1 = aws.us_east_1
  }

  assert {
    condition     = aws_cognito_user_pool.this.admin_create_user_config[0].allow_admin_create_user_only
    error_message = "Only administrators may create accounts."
  }
  assert {
    condition     = aws_cognito_user_pool.this.user_pool_tier == "ESSENTIALS" && contains(aws_cognito_user_pool.this.sign_in_policy[0].allowed_first_auth_factors, "WEB_AUTHN")
    error_message = "Passkeys need the Essentials tier and WEB_AUTHN as a first factor."
  }
  assert {
    condition     = aws_cognito_user_pool.this.web_authn_configuration[0].user_verification == "required"
    error_message = "A passkey must verify the user."
  }
  assert {
    condition     = aws_cognito_user_pool_client.this.generate_secret == false && aws_cognito_user_pool_client.this.allowed_oauth_flows == toset(["code"])
    error_message = "The client is public and uses the authorization code flow."
  }
  assert {
    condition     = aws_cognito_user_pool_domain.this.domain == "auth.example.com" && aws_cognito_user_pool_domain.this.managed_login_version == 2
    error_message = "Managed login v2 serves from the auth host."
  }
  assert {
    condition     = length(aws_cognito_user_pool.this.user_pool_add_ons) == 0 && length(aws_cognito_risk_configuration.this) == 0
    error_message = "Without threat_protection the pool carries no add-on and no risk configuration."
  }
}

run "threat_protection_blocks_compromised_passwords" {
  command = plan
  providers = {
    aws           = aws
    aws.us_east_1 = aws.us_east_1
  }
  variables {
    threat_protection = true
  }

  assert {
    condition     = aws_cognito_user_pool.this.user_pool_tier == "PLUS" && aws_cognito_user_pool.this.user_pool_add_ons[0].advanced_security_mode == "ENFORCED"
    error_message = "Threat protection needs the Plus tier and enforced mode."
  }
  assert {
    condition     = aws_cognito_risk_configuration.this[0].compromised_credentials_risk_configuration[0].actions[0].event_action == "BLOCK" && aws_cognito_risk_configuration.this[0].compromised_credentials_risk_configuration[0].event_filter == toset(["SIGN_IN", "PASSWORD_CHANGE"])
    error_message = "A compromised password is blocked at sign-in and at password change."
  }
  assert {
    condition     = length(aws_cognito_risk_configuration.this[0].account_takeover_risk_configuration) == 0
    error_message = "Without a second factor, acting on a risky sign-in would lock people out."
  }
}

run "edge_serves_the_page_with_security_headers" {
  command = plan
  providers = {
    aws           = aws
    aws.us_east_1 = aws.us_east_1
  }

  assert {
    condition     = aws_cloudfront_distribution.this.aliases == toset(["example.com", "mta-sts.example.com"])
    error_message = "The distribution answers for the apex and the MTA-STS host."
  }
  assert {
    condition     = strcontains(aws_cloudfront_response_headers_policy.this.security_headers_config[0].content_security_policy[0].content_security_policy, "connect-src 'self' https://auth.example.com") && strcontains(aws_cloudfront_response_headers_policy.this.security_headers_config[0].content_security_policy[0].content_security_policy, "frame-ancestors 'none'")
    error_message = "The CSP allows only the auth host for connections and forbids framing."
  }
  assert {
    condition     = aws_cognito_user_pool_client.this.callback_urls == toset(["https://example.com/"])
    error_message = "The client redirects only to the portal."
  }
  assert {
    condition     = aws_cloudfront_response_headers_policy.this.security_headers_config[0].strict_transport_security[0].access_control_max_age_sec == 63072000 && aws_cloudfront_response_headers_policy.this.security_headers_config[0].strict_transport_security[0].include_subdomains && !coalesce(aws_cloudfront_response_headers_policy.this.security_headers_config[0].strict_transport_security[0].preload, false)
    error_message = "HSTS lasts two years, covers subdomains and does not ask to be preloaded."
  }
}

run "serves_every_page_file_with_its_content_type" {
  command = plan
  providers = {
    aws           = aws
    aws.us_east_1 = aws.us_east_1
  }

  assert {
    condition     = toset(keys(aws_s3_object.site)) == toset(["404.html", "account-view.js", "add-person.js", "api.js", "app.js", "dialogs.js", "dom.js", "index.html", "menu.js", "notices.js", "people-view.js", "pkce.js", "profile.js", "restore.js", "router.js", "style.css", "suite-bar.js", "suite.css", "theme-color.js", "token.js", "urls.js", "validate.js"])
    error_message = "Every html, js and css file in web/ is uploaded, and nothing from web/tests."
  }
  assert {
    condition     = aws_s3_object.site["app.js"].content_type == "text/javascript; charset=utf-8" && aws_s3_object.site["style.css"].content_type == "text/css; charset=utf-8"
    error_message = "Scripts and styles carry the content types a browser requires for modules."
  }
}

run "suite_kit_is_an_output_that_starts_with_its_version_line" {
  command = plan
  providers = {
    aws           = aws
    aws.us_east_1 = aws.us_east_1
  }

  assert {
    condition     = startswith(output.suite_css, "/* suite-kit 1 */\n")
    error_message = "suite_css opens with the kit version line, which other apps validate before embedding it."
  }
  assert {
    condition     = output.suite_css == file("web/suite.css")
    error_message = "suite_css is the file served at /suite.css."
  }
}

run "brand_defaults_are_generic_and_cognito_keeps_its_own_style" {
  command = plan
  providers = {
    aws           = aws
    aws.us_east_1 = aws.us_east_1
  }

  assert {
    condition     = toset(keys(aws_s3_object.brand)) == toset(["fonts.css", "icon.svg", "theme.css"])
    error_message = "The icon, the theme and the font faces are always served."
  }
  assert {
    condition     = strcontains(aws_s3_object.brand["icon.svg"].content, "<svg") && aws_s3_object.logo.content_base64 == base64encode(aws_s3_object.brand["icon.svg"].content) && aws_s3_object.logo.content_type == "image/svg+xml"
    error_message = "Without a logo the icon doubles as the logo."
  }
  assert {
    condition     = aws_s3_object.brand["icon.svg"].content_type == "image/svg+xml" && aws_s3_object.brand["theme.css"].content_type == "text/css; charset=utf-8"
    error_message = "Browsers refuse an icon or a stylesheet served with the wrong content type."
  }
  assert {
    condition     = aws_cognito_managed_login_branding.this["portal"].use_cognito_provided_values == true && length(aws_cognito_managed_login_branding.this["portal"].asset) == 0
    error_message = "Without login_settings, managed login keeps Cognito's own style and no assets."
  }
}

run "brand_overrides_reach_the_bucket_and_managed_login" {
  command = plan
  providers = {
    aws           = aws
    aws.us_east_1 = aws.us_east_1
  }
  variables {
    icon_svg       = "<svg id=\"icon\"/>"
    logo           = { content_base64 = "aGk=", format = "webp" }
    theme_css      = ":root { --accent: red; }"
    login_settings = "{\"categories\":{}}"
  }

  assert {
    condition     = aws_s3_object.brand["icon.svg"].content == "<svg id=\"icon\"/>" && aws_s3_object.brand["theme.css"].content == ":root { --accent: red; }"
    error_message = "Each override is served as given."
  }
  assert {
    condition     = aws_s3_object.logo.content_base64 == "aGk=" && aws_s3_object.logo.content_type == "image/webp"
    error_message = "A raster logo is served as the bytes given, with its own content type."
  }
  assert {
    condition     = aws_cognito_managed_login_branding.this["portal"].settings == "{\"categories\":{}}"
    error_message = "The given settings, not Cognito's provided values, style managed login."
  }
  assert {
    condition     = toset([for a in aws_cognito_managed_login_branding.this["portal"].asset : a.category]) == toset(["FORM_LOGO", "FAVICON_SVG"])
    error_message = "Managed login gets the logo and the SVG favicon."
  }
  assert {
    condition     = one([for a in aws_cognito_managed_login_branding.this["portal"].asset : a.extension if a.category == "FORM_LOGO"]) == "WEBP"
    error_message = "The form logo is uploaded in the logo's own format."
  }
}

run "login_form_logo_can_be_the_icon" {
  command = plan
  providers = {
    aws           = aws
    aws.us_east_1 = aws.us_east_1
  }
  variables {
    icon_svg           = "<svg id=\"icon\"/>"
    logo               = { content_base64 = "aGk=", format = "webp" }
    login_settings     = "{\"categories\":{}}"
    login_logo_is_icon = true
  }

  assert {
    condition     = one([for a in aws_cognito_managed_login_branding.this["portal"].asset : a.bytes if a.category == "FORM_LOGO"]) == base64encode("<svg id=\"icon\"/>") && one([for a in aws_cognito_managed_login_branding.this["portal"].asset : a.extension if a.category == "FORM_LOGO"]) == "SVG"
    error_message = "With login_logo_is_icon, the sign-in card shows the icon."
  }
  assert {
    condition     = aws_s3_object.logo.content_base64 == "aGk="
    error_message = "The portal's own splash stays the logo."
  }
}

run "rejects_a_logo_format_the_page_cannot_serve" {
  command = plan
  providers = {
    aws           = aws
    aws.us_east_1 = aws.us_east_1
  }
  variables {
    logo = { content_base64 = "aGk=", format = "gif" }
  }

  expect_failures = [var.logo]
}

run "accepts_binary_logo_bytes" {
  command = plan
  providers = {
    aws           = aws
    aws.us_east_1 = aws.us_east_1
  }
  variables {
    # Decodes to 0xFF 0xEF, which is not valid UTF-8, like a real image.
    logo = { content_base64 = "/+8=", format = "png" }
  }

  assert {
    condition     = aws_s3_object.logo.content_type == "image/png"
    error_message = "Image bytes are not text, so validation must not decode them as text."
  }
}

run "rejects_a_logo_that_is_not_base64" {
  command = plan
  providers = {
    aws           = aws
    aws.us_east_1 = aws.us_east_1
  }
  variables {
    logo = { content_base64 = "<svg/>", format = "svg" }
  }

  expect_failures = [var.logo]
}

run "rejects_login_settings_that_are_not_json" {
  command = plan
  providers = {
    aws           = aws
    aws.us_east_1 = aws.us_east_1
  }
  variables {
    login_settings = "not json"
  }

  expect_failures = [var.login_settings]
}

run "mta_sts_policy_lists_every_mx_host" {
  command = plan
  providers = {
    aws           = aws
    aws.us_east_1 = aws.us_east_1
  }

  assert {
    condition     = aws_s3_object.mta_sts_policy.content == "version: STSv1\nmode: testing\nmx: mx1.example.net\nmx: mx2.example.net\nmax_age: 86400\n"
    error_message = "The policy is the RFC 8461 key-value body in testing mode."
  }
  assert {
    condition     = aws_s3_object.mta_sts_policy.content_type == "text/plain; charset=utf-8"
    error_message = "Senders require text/plain."
  }
}

run "matrix_client_well_known_is_served_only_when_asked_for" {
  command = plan
  providers = {
    aws           = aws
    aws.us_east_1 = aws.us_east_1
  }

  assert {
    condition     = length(aws_s3_object.matrix_client) == 0
    error_message = "Without matrix_homeserver_url the apex serves no Matrix well-known."
  }
}

run "matrix_client_well_known_points_at_the_homeserver" {
  command = plan
  providers = {
    aws           = aws
    aws.us_east_1 = aws.us_east_1
  }
  variables {
    matrix_homeserver_url = "https://chat.example.com/"
  }

  assert {
    condition     = aws_s3_object.matrix_client[0].key == ".well-known/matrix/client"
    error_message = "Matrix clients read the client well-known at /.well-known/matrix/client."
  }
  assert {
    condition     = jsondecode(aws_s3_object.matrix_client[0].content) == { "m.homeserver" = { base_url = "https://chat.example.com/" } }
    error_message = "The well-known names the homeserver."
  }
  assert {
    condition     = aws_s3_object.matrix_client[0].content_type == "application/json"
    error_message = "Clients parse the well-known as JSON."
  }
}

run "rejects_a_matrix_homeserver_url_that_is_not_https" {
  command = plan
  providers = {
    aws           = aws
    aws.us_east_1 = aws.us_east_1
  }
  variables {
    matrix_homeserver_url = "http://chat.example.com/"
  }

  expect_failures = [var.matrix_homeserver_url]
}

run "dns_records_cover_validation_and_every_host" {
  command = plan
  providers = {
    aws           = aws
    aws.us_east_1 = aws.us_east_1
  }

  assert {
    condition     = length(output.dns_records) == 7
    error_message = "Expected two validation records, three CNAMEs and two TXT records."
  }
  assert {
    condition     = toset([for r in output.dns_records : r.name]) == toset(["_a.example.com", "_b.auth.example.com", "example.com", "mta-sts.example.com", "auth.example.com", "_mta-sts.example.com", "_smtp._tls.example.com"])
    error_message = "Every record name is fully qualified without a trailing dot."
  }
  assert {
    condition     = one([for r in output.dns_records : r.content if r.name == "_smtp._tls.example.com"]) == "\"v=TLSRPTv1; rua=mailto:postmaster@example.com\""
    error_message = "TLS-RPT names the report address."
  }
}

run "rejects_an_app_url_that_is_not_https" {
  command = plan
  providers = {
    aws           = aws
    aws.us_east_1 = aws.us_east_1
  }
  variables {
    apps = { mail = { name = "Mail", url = "http://mail.example.net/" } }
  }

  expect_failures = [var.apps]
}

run "rejects_an_unknown_mta_sts_mode" {
  command = plan
  providers = {
    aws           = aws
    aws.us_east_1 = aws.us_east_1
  }
  variables {
    mta_sts_mode = "strict"
  }

  expect_failures = [var.mta_sts_mode]
}

run "rejects_a_domain_too_long_for_the_origin_access_control_name" {
  command = plan
  providers = {
    aws           = aws
    aws.us_east_1 = aws.us_east_1
  }
  variables {
    domain = "a-subdomain-that-is-far-too-long-for-the-cloudfront-name.example.com"
  }

  expect_failures = [var.domain]
}

run "accepts_a_punycode_tld" {
  command = plan
  providers = {
    aws           = aws
    aws.us_east_1 = aws.us_east_1
  }
  variables {
    domain = "example.xn--p1ai"
  }
}

run "rejects_an_mx_host_that_could_break_the_policy_file" {
  command = plan
  providers = {
    aws           = aws
    aws.us_east_1 = aws.us_east_1
  }
  variables {
    mx_hosts = ["mx1.example.net\nmode: none"]
  }

  expect_failures = [var.mx_hosts]
}

run "rejects_a_report_address_that_could_break_the_txt_record" {
  command = plan
  providers = {
    aws           = aws
    aws.us_east_1 = aws.us_east_1
  }
  variables {
    tls_rpt_address = "a\"b@example.com"
  }

  expect_failures = [var.tls_rpt_address]
}

run "oidc_clients_are_confidential_and_share_the_style" {
  command = plan
  providers = {
    aws           = aws
    aws.us_east_1 = aws.us_east_1
  }
  variables {
    login_settings = "{\"categories\":{}}"
    oidc_clients = {
      docs = { callback_urls = ["https://docs.example.com/ssoauth"] }
    }
  }

  assert {
    condition     = aws_cognito_user_pool_client.oidc["docs"].generate_secret == true && aws_cognito_user_pool_client.oidc["docs"].allowed_oauth_flows == toset(["code"])
    error_message = "An app client keeps a secret and uses the authorization code flow."
  }
  assert {
    condition     = aws_cognito_user_pool_client.oidc["docs"].callback_urls == toset(["https://docs.example.com/ssoauth"]) && length(aws_cognito_user_pool_client.oidc["docs"].logout_urls) == 0
    error_message = "An app client redirects only to its own callback."
  }
  assert {
    condition     = toset(keys(aws_cognito_managed_login_branding.this)) == toset(["portal", "docs"]) && aws_cognito_managed_login_branding.this["docs"].settings == aws_cognito_managed_login_branding.this["portal"].settings
    error_message = "Every client carries the same managed login style."
  }
}

run "no_oidc_clients_by_default" {
  command = plan
  providers = {
    aws           = aws
    aws.us_east_1 = aws.us_east_1
  }

  assert {
    condition     = length(aws_cognito_user_pool_client.oidc) == 0 && toset(keys(aws_cognito_managed_login_branding.this)) == toset(["portal"])
    error_message = "Without oidc_clients only the portal's client exists."
  }
}

run "rejects_an_oidc_client_named_portal" {
  command = plan
  providers = {
    aws           = aws
    aws.us_east_1 = aws.us_east_1
  }
  variables {
    oidc_clients = { portal = { callback_urls = ["https://x.example.com/cb"] } }
  }

  expect_failures = [var.oidc_clients]
}

run "rejects_an_oidc_callback_without_https" {
  command = plan
  providers = {
    aws           = aws
    aws.us_east_1 = aws.us_east_1
  }
  variables {
    oidc_clients = { docs = { callback_urls = ["http://docs.example.com/ssoauth"] } }
  }

  expect_failures = [var.oidc_clients]
}

run "rejects_an_oidc_client_without_a_callback" {
  command = plan
  providers = {
    aws           = aws
    aws.us_east_1 = aws.us_east_1
  }
  variables {
    oidc_clients = { docs = { callback_urls = [] } }
  }

  expect_failures = [var.oidc_clients]
}

run "no_backend_without_people" {
  command = plan
  providers = {
    aws           = aws
    aws.us_east_1 = aws.us_east_1
  }

  assert {
    condition     = length(aws_lambda_function.this) == 0 && length(aws_apigatewayv2_api.this) == 0 && length(aws_ssm_parameter.migadu_token) == 0 && length(aws_iam_role.this) == 0 && length(aws_cloudwatch_log_group.this) == 0
    error_message = "Without people the module builds no backend."
  }
  assert {
    condition     = length(aws_cloudfront_distribution.this.origin) == 1 && length(aws_cloudfront_distribution.this.ordered_cache_behavior) == 0
    error_message = "Without people the distribution has only the bucket origin and no API behavior."
  }
  assert {
    condition     = output.people_function_name == null && output.mail_parameter_prefix == null
    error_message = "Without people there is no function name or parameter prefix."
  }
  assert {
    condition     = aws_cognito_user_group.admins.name == "admins"
    error_message = "The admins group exists whether or not the backend does."
  }
}

run "people_builds_the_backend_behind_the_distribution" {
  command = plan
  providers = {
    aws           = aws
    aws.us_east_1 = aws.us_east_1
  }
  variables {
    migadu_token = "token"
    people       = { migadu_username = "admin@example.net", reserved_handles = ["postmaster"] }
  }

  assert {
    condition     = aws_lambda_function.this[0].runtime == "nodejs24.x" && aws_lambda_function.this[0].architectures == tolist(["arm64"]) && aws_lambda_function.this[0].handler == "handler.handler" && aws_lambda_function.this[0].timeout == 29
    error_message = "The function runs the handler on arm64 within API Gateway's timeout."
  }
  assert {
    condition     = output.mail_parameter_prefix == "/example.com/mail"
    error_message = "The mail parameter prefix output must match the one the people function reads."
  }
  assert {
    condition     = aws_lambda_function.this[0].environment[0].variables["ADMIN_GROUP"] == "admins" && aws_lambda_function.this[0].environment[0].variables["MAIL_PARAMETER_PREFIX"] == "/example.com/mail" && aws_lambda_function.this[0].environment[0].variables["RESERVED_HANDLES"] == "[\"postmaster\"]" && aws_lambda_function.this[0].environment[0].variables["MIGADU_TOKEN_PARAMETER"] == "/example.com/migadu-token"
    error_message = "The function learns the group, the parameter locations and the reserved handles from its environment."
  }

  assert {
    condition     = aws_lambda_function.this[0].environment[0].variables["MAIL_APPS"] == "true"
    error_message = "Mail apps are on by default."
  }
  assert {
    condition     = aws_cloudwatch_log_group.this[0].retention_in_days == 30
    error_message = "Logs are kept for 30 days."
  }
  assert {
    condition     = aws_apigatewayv2_api.this[0].protocol_type == "HTTP" && aws_apigatewayv2_route.this[0].route_key == "ANY /api/{proxy+}" && aws_apigatewayv2_route.this[0].authorization_type == "JWT"
    error_message = "Every API route requires a JWT."
  }
  assert {
    condition     = aws_apigatewayv2_authorizer.this[0].identity_sources == toset(["$request.header.Authorization"]) && length(aws_apigatewayv2_authorizer.this[0].jwt_configuration[0].audience) == 1
    error_message = "The authorizer reads the Authorization header and accepts one audience, the portal client."
  }
  assert {
    condition     = aws_apigatewayv2_integration.this[0].payload_format_version == "2.0" && aws_apigatewayv2_stage.this[0].name == "$default" && aws_apigatewayv2_stage.this[0].default_route_settings[0].throttling_burst_limit == 20 && aws_apigatewayv2_stage.this[0].default_route_settings[0].throttling_rate_limit == 10
    error_message = "The stage deploys itself and throttles."
  }
  assert {
    condition     = aws_cloudfront_distribution.this.ordered_cache_behavior[0].target_origin_id == "people" && aws_cloudfront_distribution.this.ordered_cache_behavior[0].path_pattern == "/api/*" && length(aws_cloudfront_distribution.this.ordered_cache_behavior[0].allowed_methods) == 7
    error_message = "The distribution sends /api/* to the API with every method."
  }
  assert {
    condition     = aws_cloudfront_distribution.this.ordered_cache_behavior[0].compress == false
    error_message = "API responses are not compressed."
  }
}

run "the_migadu_token_is_write_only" {
  command = plan
  providers = {
    aws           = aws
    aws.us_east_1 = aws.us_east_1
  }
  variables {
    migadu_token = "token"
    people       = { migadu_username = "admin@example.net" }
  }

  assert {
    condition     = aws_ssm_parameter.migadu_token[0].type == "SecureString" && aws_ssm_parameter.migadu_token[0].name == "/example.com/migadu-token" && aws_ssm_parameter.migadu_token[0].value_wo_version == 1
    error_message = "The token is a SecureString that rotates with its version, and is written through value_wo only."
  }
}

run "mail_apps_can_be_turned_off" {
  command = plan
  providers = {
    aws           = aws
    aws.us_east_1 = aws.us_east_1
  }
  variables {
    migadu_token = "token"
    people       = { migadu_username = "admin@example.net" }
    mail_apps    = false
  }

  assert {
    condition     = aws_lambda_function.this[0].environment[0].variables["MAIL_APPS"] == "false"
    error_message = "The function learns from its environment that mail apps are off."
  }
}

run "mail_apps_off_without_people_is_rejected" {
  command = plan
  providers = {
    aws           = aws
    aws.us_east_1 = aws.us_east_1
  }
  variables {
    mail_apps = false
  }

  expect_failures = [var.mail_apps]
}

run "people_without_a_token_is_rejected" {
  command = plan
  providers = {
    aws           = aws
    aws.us_east_1 = aws.us_east_1
  }
  variables {
    people = { migadu_username = "admin@example.net" }
  }

  expect_failures = [aws_ssm_parameter.migadu_token]
}

run "rejects_a_reserved_handle_that_is_not_a_mailbox_name" {
  command = plan
  providers = {
    aws           = aws
    aws.us_east_1 = aws.us_east_1
  }
  variables {
    migadu_token = "token"
    people       = { migadu_username = "admin@example.net", reserved_handles = ["Bad Name"] }
  }

  expect_failures = [var.people]
}

run "app_clients_do_not_read_the_recovery_email" {
  command = plan
  providers = {
    aws           = aws
    aws.us_east_1 = aws.us_east_1
  }
  variables {
    oidc_clients = { docs = { callback_urls = ["https://docs.example.com/ssoauth"] } }
  }

  assert {
    condition     = !contains(aws_cognito_user_pool_client.oidc["docs"].read_attributes, "email") && !contains(aws_cognito_user_pool_client.oidc["docs"].read_attributes, "email_verified") && length(aws_cognito_user_pool_client.oidc["docs"].read_attributes) > 0
    error_message = "An app's tokens must not carry the recovery email, and an empty list would allow every attribute."
  }
  assert {
    condition = alltrue([
      for client in concat([aws_cognito_user_pool_client.this], values(aws_cognito_user_pool_client.oidc)) :
      toset(client.write_attributes) == toset(["zoneinfo"])
    ])
    error_message = "No client's token may rewrite the recovery email, and an empty list would allow every attribute."
  }
}

run "no_alarms_without_a_topic" {
  command = plan
  providers = {
    aws           = aws
    aws.us_east_1 = aws.us_east_1
  }
  variables {
    migadu_token = "token"
    people       = { migadu_username = "admin@example.net" }
  }

  assert {
    condition     = length(aws_cloudwatch_metric_alarm.people_function) == 0 && length(aws_cloudwatch_metric_alarm.people_api) == 0
    error_message = "Without alarm_topic_arn the module creates no alarms."
  }
}

run "no_alarms_without_people" {
  command = plan
  providers = {
    aws           = aws
    aws.us_east_1 = aws.us_east_1
  }
  variables {
    alarm_topic_arn = "arn:aws:sns:ca-central-1:123456789012:alarms"
  }

  assert {
    condition     = length(aws_cloudwatch_metric_alarm.people_function) == 0 && length(aws_cloudwatch_metric_alarm.people_api) == 0
    error_message = "Without people there is no function or API to alarm."
  }
}

run "alarms_notify_the_topic" {
  command = plan
  providers = {
    aws           = aws
    aws.us_east_1 = aws.us_east_1
  }
  variables {
    migadu_token    = "token"
    people          = { migadu_username = "admin@example.net" }
    alarm_topic_arn = "arn:aws:sns:ca-central-1:123456789012:alarms"
  }

  assert {
    condition     = [for a in aws_cloudwatch_metric_alarm.people_function : a.metric_name] == ["Errors", "Throttles"] && aws_cloudwatch_metric_alarm.people_function[0].namespace == "AWS/Lambda"
    error_message = "The function is alarmed on Errors and Throttles."
  }
  assert {
    condition     = aws_cloudwatch_metric_alarm.people_function[0].dimensions["FunctionName"] == "people-example-com"
    error_message = "The function alarms are scoped to the people function."
  }
  assert {
    condition     = aws_cloudwatch_metric_alarm.people_api[0].namespace == "AWS/ApiGateway" && aws_cloudwatch_metric_alarm.people_api[0].metric_name == "5xx" && aws_cloudwatch_metric_alarm.people_api[0].dimensions["Stage"] == "$default"
    error_message = "The API is alarmed on 5xx for the default stage."
  }
  assert {
    condition     = alltrue([for a in aws_cloudwatch_metric_alarm.people_function : a.treat_missing_data == "notBreaching" && a.alarm_actions == toset(["arn:aws:sns:ca-central-1:123456789012:alarms"])]) && aws_cloudwatch_metric_alarm.people_api[0].treat_missing_data == "notBreaching"
    error_message = "Quiet periods are not breaches, and every alarm notifies the topic."
  }
}

run "pages_carry_the_default_suite_name" {
  command = plan
  providers = {
    aws           = aws
    aws.us_east_1 = aws.us_east_1
  }

  assert {
    condition     = strcontains(aws_s3_object.site["index.html"].content, "<title>Portal</title>") && strcontains(aws_s3_object.site["index.html"].content, "<span class=\"suite-name\">Portal</span>")
    error_message = "Without suite_name the title and the wordmark read Portal."
  }
  assert {
    condition     = strcontains(aws_s3_object.site["404.html"].content, "<title>Page not found - Portal</title>")
    error_message = "The 404 page is titled by page, then suite."
  }
  assert {
    condition     = length(aws_s3_object.font) == 0 && !strcontains(aws_s3_object.brand["fonts.css"].content, "@font-face")
    error_message = "Without fonts no font file or face is served."
  }
}

run "suite_name_is_rendered_into_the_pages" {
  command = plan
  providers = {
    aws           = aws
    aws.us_east_1 = aws.us_east_1
  }
  variables {
    suite_name = "Example Suite"
  }

  assert {
    condition     = strcontains(aws_s3_object.site["index.html"].content, "<span class=\"suite-name\">Example Suite</span>") && strcontains(aws_s3_object.site["index.html"].content, "Sign in to Example Suite")
    error_message = "The wordmark and the sign-in heading name the suite before any script runs."
  }
  assert {
    condition     = strcontains(aws_s3_object.site["404.html"].content, "<title>Page not found - Example Suite</title>") && !strcontains(aws_s3_object.site["404.html"].content, "$${")
    error_message = "The 404 page is rendered too, with no placeholder left."
  }
  assert {
    condition     = aws_s3_object.site["index.html"].content_type == "text/html; charset=utf-8" && aws_s3_object.site["404.html"].content_type == "text/html; charset=utf-8"
    error_message = "Rendered pages are still served as HTML."
  }
}

run "rejects_a_suite_name_that_could_break_the_markup" {
  command = plan
  providers = {
    aws           = aws
    aws.us_east_1 = aws.us_east_1
  }
  variables {
    suite_name = "<script>"
  }

  expect_failures = [var.suite_name]
}

run "without_a_status_url_no_card_links_to_one" {
  command = plan
  providers = {
    aws           = aws
    aws.us_east_1 = aws.us_east_1
  }

  assert {
    condition     = !strcontains(aws_s3_object.site["index.html"].content, "status-link") && !strcontains(aws_s3_object.site["index.html"].content, "%%{")
    error_message = "A null status_url renders no link and leaves no directive."
  }
}

run "an_https_status_url_is_linked_below_the_cards" {
  command = plan
  providers = {
    aws           = aws
    aws.us_east_1 = aws.us_east_1
  }
  variables {
    status_url = "https://status.example.net/?a=1&b=\"2\""
  }

  assert {
    condition     = length(split("<p class=\"gate-footer\"><a class=\"status-link\" href=\"https://status.example.net/?a=1&amp;b=&quot;2&quot;\">Service status</a></p>", aws_s3_object.site["index.html"].content)) == 2
    error_message = "One footer links to the status page, with the URL escaped."
  }
}

run "rejects_a_path_status_url" {
  command = plan
  providers = {
    aws           = aws
    aws.us_east_1 = aws.us_east_1
  }
  variables {
    status_url = "/_status/"
  }

  expect_failures = [var.status_url]
}

run "rejects_a_script_status_url" {
  command = plan
  providers = {
    aws           = aws
    aws.us_east_1 = aws.us_east_1
  }
  variables {
    status_url = "javascript:alert(1)"
  }

  expect_failures = [var.status_url]
}

run "rejects_a_plain_text_status_url" {
  command = plan
  providers = {
    aws           = aws
    aws.us_east_1 = aws.us_east_1
  }
  variables {
    status_url = "status page"
  }

  expect_failures = [var.status_url]
}

run "fonts_are_served_with_their_faces" {
  command = plan
  providers = {
    aws           = aws
    aws.us_east_1 = aws.us_east_1
  }
  variables {
    fonts = [
      { family = "Example Mono", weight = 400, woff2_base64 = "d09GMgAB" },
      { family = "Example Mono", weight = 700, woff2_base64 = "d09GMv8=" },
    ]
  }

  assert {
    condition     = toset(keys(aws_s3_object.font)) == toset(["fonts/example-mono-400.woff2", "fonts/example-mono-700.woff2"])
    error_message = "Each face is served from /fonts/ under its family and weight."
  }
  assert {
    condition     = aws_s3_object.font["fonts/example-mono-700.woff2"].content_type == "font/woff2" && aws_s3_object.font["fonts/example-mono-700.woff2"].content_base64 == "d09GMv8="
    error_message = "The bytes are uploaded as given, as font/woff2."
  }
  assert {
    condition     = strcontains(aws_s3_object.brand["fonts.css"].content, "font-family: \"Example Mono\";") && strcontains(aws_s3_object.brand["fonts.css"].content, "url(\"/fonts/example-mono-400.woff2\") format(\"woff2\")") && strcontains(aws_s3_object.brand["fonts.css"].content, "font-display: swap;")
    error_message = "fonts.css declares a swapping face for each file."
  }
  assert {
    condition     = strcontains(aws_cloudfront_response_headers_policy.this.security_headers_config[0].content_security_policy[0].content_security_policy, "font-src 'self'")
    error_message = "The CSP allows the portal's own fonts."
  }
  assert {
    condition     = alltrue([for page in ["index.html", "404.html"] : can(regex("href=\"/fonts\\.css\">\\s*<link rel=\"stylesheet\" href=\"/theme\\.css\">", aws_s3_object.site[page].content))])
    error_message = "Every page links fonts.css before theme.css."
  }
}

run "rejects_a_font_family_that_could_break_the_stylesheet" {
  command = plan
  providers = {
    aws           = aws
    aws.us_east_1 = aws.us_east_1
  }
  variables {
    fonts = [{ family = "a\"; }", weight = 400, woff2_base64 = "d09GMgAB" }]
  }

  expect_failures = [var.fonts]
}

run "rejects_a_font_weight_css_does_not_name" {
  command = plan
  providers = {
    aws           = aws
    aws.us_east_1 = aws.us_east_1
  }
  variables {
    fonts = [{ family = "Example", weight = 450, woff2_base64 = "d09GMgAB" }]
  }

  expect_failures = [var.fonts]
}

run "rejects_a_font_that_is_not_base64" {
  command = plan
  providers = {
    aws           = aws
    aws.us_east_1 = aws.us_east_1
  }
  variables {
    fonts = [{ family = "Example", weight = 400, woff2_base64 = "not base64" }]
  }

  expect_failures = [var.fonts]
}

run "rejects_two_fonts_that_would_share_a_file" {
  command = plan
  providers = {
    aws           = aws
    aws.us_east_1 = aws.us_east_1
  }
  variables {
    fonts = [
      { family = "Example Mono", weight = 400, woff2_base64 = "d09GMgAB" },
      { family = "example-mono", weight = 400, woff2_base64 = "d09GMgAB" },
    ]
  }

  expect_failures = [var.fonts]
}

run "app_descriptions_reach_the_page_settings" {
  command = plan
  providers = {
    aws           = aws
    aws.us_east_1 = aws.us_east_1
  }
  override_resource {
    target          = aws_cognito_user_pool_client.this
    override_during = plan
    values          = { id = "client123" }
  }
  variables {
    apps = {
      docs = { name = "Docs", url = "https://docs.example.net/" }
      mail = { name = "Mail", url = "https://mail.example.net/", description = "Read and send mail." }
    }
  }

  assert {
    condition     = jsondecode(aws_s3_object.config.content).apps[1].description == "Read and send mail." && jsondecode(aws_s3_object.config.content).apps[0].description == null
    error_message = "A tile's description is passed through, and is optional."
  }
}

run "app_privacy_lines_reach_the_page_settings" {
  command = plan
  providers = {
    aws           = aws
    aws.us_east_1 = aws.us_east_1
  }
  override_resource {
    target          = aws_cognito_user_pool_client.this
    override_during = plan
    values          = { id = "client123" }
  }
  variables {
    apps = {
      docs = { name = "Docs", url = "https://docs.example.net/" }
      mail = { name = "Mail", url = "https://mail.example.net/", privacy = "The mail provider can read it." }
    }
  }

  assert {
    condition     = jsondecode(aws_s3_object.config.content).apps[1].privacy == "The mail provider can read it." && jsondecode(aws_s3_object.config.content).apps[0].privacy == null
    error_message = "An app's privacy line is passed through, and is optional."
  }
}

run "login_header_logo_is_one_asset_per_color_mode" {
  command = plan

  variables {
    login_settings    = "{}"
    login_header_logo = { light_svg = "<svg id=\"light\"/>", dark_svg = "<svg id=\"dark\"/>" }
  }

  assert {
    condition     = toset([for a in aws_cognito_managed_login_branding.this["portal"].asset : "${a.category}/${a.color_mode}"]) == toset(["FORM_LOGO/DYNAMIC", "FAVICON_SVG/DYNAMIC", "PAGE_HEADER_LOGO/LIGHT", "PAGE_HEADER_LOGO/DARK"])
    error_message = "The header logo must reach managed login once for light and once for dark."
  }

  assert {
    condition     = one([for a in aws_cognito_managed_login_branding.this["portal"].asset : a.bytes if a.category == "PAGE_HEADER_LOGO" && a.color_mode == "DARK"]) == base64encode("<svg id=\"dark\"/>")
    error_message = "The dark asset must carry the dark markup."
  }
}

run "rejects_a_login_header_logo_with_a_script" {
  command = plan

  variables {
    login_header_logo = { light_svg = "<svg><script>1</script></svg>", dark_svg = "<svg/>" }
  }

  expect_failures = [var.login_header_logo]
}
