# The token is written with value_wo, so it never enters state or a plan.
resource "aws_ssm_parameter" "migadu_token" {
  count = local.people_enabled ? 1 : 0

  name             = "/${var.domain}/migadu-token"
  type             = "SecureString"
  value_wo         = var.migadu_token
  value_wo_version = var.migadu_token_version

  lifecycle {
    precondition {
      condition     = var.migadu_token != null
      error_message = "migadu_token must be set when people is set, because the backend cannot reach Migadu without it."
    }
  }
}
