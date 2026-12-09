resource "aws_cognito_user_pool" "this" {
  name                = var.domain
  user_pool_tier      = var.threat_protection ? "PLUS" : "ESSENTIALS"
  deletion_protection = "ACTIVE"

  auto_verified_attributes = ["email"]

  username_configuration {
    case_sensitive = false
  }

  # Passkeys need choice-based sign-in, and WEB_AUTHN needs another first
  # factor beside it. Managed login v2 offers passkey registration.
  sign_in_policy {
    allowed_first_auth_factors = ["PASSWORD", "WEB_AUTHN"]
  }

  web_authn_configuration {
    relying_party_id  = var.domain
    user_verification = "required"
  }

  dynamic "user_pool_add_ons" {
    for_each = var.threat_protection ? ["ENFORCED"] : []

    content {
      advanced_security_mode = user_pool_add_ons.value
    }
  }

  password_policy {
    minimum_length                   = 14
    require_lowercase                = true
    require_uppercase                = true
    require_numbers                  = true
    require_symbols                  = true
    temporary_password_validity_days = 7
  }

  account_recovery_setting {
    recovery_mechanism {
      name     = "verified_email"
      priority = 1
    }
  }

  # Accounts exist only through the people backend or the AWS CLI.
  admin_create_user_config {
    allow_admin_create_user_only = true

    invite_message_template {
      email_subject = "Your sign-in for ${var.domain}"
      email_message = "This email went to the recovery address kept for your account. Your username is your handle, {username}. Sign in at ${local.portal_url} with the temporary password {####}, then choose your own password at the portal and register a passkey."
      sms_message   = "Username {username}, temporary password {####}"
    }
  }

  email_configuration {
    email_sending_account = "COGNITO_DEFAULT"
  }
}

# No account takeover block: the pool has no second factor to challenge with, so
# acting on a risky sign-in would lock the person out.
resource "aws_cognito_risk_configuration" "this" {
  count = var.threat_protection ? 1 : 0

  user_pool_id = aws_cognito_user_pool.this.id

  compromised_credentials_risk_configuration {
    event_filter = ["SIGN_IN", "PASSWORD_CHANGE"]

    actions {
      event_action = "BLOCK"
    }
  }
}

# A public client: the page runs in a browser, so it holds no secret and
# proves the code exchange with PKCE.
resource "aws_cognito_user_pool_client" "this" {
  name         = "portal"
  user_pool_id = aws_cognito_user_pool.this.id

  generate_secret                      = false
  explicit_auth_flows                  = ["ALLOW_USER_AUTH", "ALLOW_REFRESH_TOKEN_AUTH"]
  allowed_oauth_flows                  = ["code"]
  allowed_oauth_flows_user_pool_client = true
  allowed_oauth_scopes                 = ["openid", "email", "profile", "aws.cognito.signin.user.admin"]
  supported_identity_providers         = ["COGNITO"]
  callback_urls                        = [local.portal_url]
  logout_urls                          = [local.portal_url]
  prevent_user_existence_errors        = "ENABLED"
  write_attributes                     = local.client_write_attributes
  enable_token_revocation              = true

  id_token_validity      = local.token_validity.id
  access_token_validity  = local.token_validity.access
  refresh_token_validity = local.token_validity.refresh

  token_validity_units {
    id_token      = "minutes"
    access_token  = "minutes"
    refresh_token = "hours"
  }
}

# Confidential clients for apps that sign people in themselves over OIDC. The
# secret stays in Cognito and in state; the app reads it with
# DescribeUserPoolClient.
resource "aws_cognito_user_pool_client" "oidc" {
  for_each = var.oidc_clients

  name         = each.key
  user_pool_id = aws_cognito_user_pool.this.id

  generate_secret                      = true
  explicit_auth_flows                  = ["ALLOW_USER_AUTH", "ALLOW_REFRESH_TOKEN_AUTH"]
  allowed_oauth_flows                  = ["code"]
  allowed_oauth_flows_user_pool_client = true
  allowed_oauth_scopes                 = ["openid", "email", "profile"]
  supported_identity_providers         = ["COGNITO"]
  callback_urls                        = each.value.callback_urls
  logout_urls                          = each.value.logout_urls
  prevent_user_existence_errors        = "ENABLED"
  read_attributes                      = local.oidc_read_attributes
  write_attributes                     = local.client_write_attributes
  enable_token_revocation              = true

  id_token_validity      = local.token_validity.id
  access_token_validity  = local.token_validity.access
  refresh_token_validity = local.token_validity.refresh

  token_validity_units {
    id_token      = "minutes"
    access_token  = "minutes"
    refresh_token = "hours"
  }
}

resource "aws_cognito_user_pool_domain" "this" {
  domain                = local.auth_host
  user_pool_id          = aws_cognito_user_pool.this.id
  certificate_arn       = aws_acm_certificate_validation.this.certificate_arn
  managed_login_version = 2
}

# Every client shares one style, so the sign-in page looks the same whichever
# app sent the person there.
resource "aws_cognito_managed_login_branding" "this" {
  for_each = local.client_ids

  user_pool_id = aws_cognito_user_pool.this.id
  client_id    = each.value

  # The provider requires exactly one of the two.
  use_cognito_provided_values = var.login_settings == null ? true : null
  settings                    = var.login_settings

  dynamic "asset" {
    for_each = local.login_assets

    content {
      bytes      = asset.value.bytes
      category   = asset.value.category
      color_mode = asset.value.color_mode
      extension  = asset.value.extension
    }
  }

  depends_on = [aws_cognito_user_pool_domain.this]
}

resource "aws_cognito_user_group" "admins" {
  name         = "admins"
  user_pool_id = aws_cognito_user_pool.this.id
  description  = "May manage people through the portal."
}
