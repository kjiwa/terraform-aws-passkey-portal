data "aws_caller_identity" "current" {}

data "aws_partition" "current" {}

data "aws_region" "current" {}

data "aws_iam_policy_document" "people_assume" {
  statement {
    actions = ["sts:AssumeRole"]

    principals {
      type        = "Service"
      identifiers = ["lambda.amazonaws.com"]
    }
  }
}

# The parameters use the default aws/ssm key, whose key policy lets any
# principal allowed on the parameter decrypt, so no kms grant is needed.
data "aws_iam_policy_document" "people" {
  count = local.people_enabled ? 1 : 0

  statement {
    actions   = ["logs:CreateLogStream", "logs:PutLogEvents"]
    resources = ["${aws_cloudwatch_log_group.this[0].arn}:*"]
  }

  statement {
    actions = [
      "cognito-idp:AdminAddUserToGroup",
      "cognito-idp:AdminCreateUser",
      "cognito-idp:AdminDeleteUser",
      "cognito-idp:AdminDisableUser",
      "cognito-idp:AdminEnableUser",
      "cognito-idp:AdminGetUser",
      "cognito-idp:AdminListGroupsForUser",
      "cognito-idp:AdminRemoveUserFromGroup",
      "cognito-idp:AdminResetUserPassword",
      "cognito-idp:AdminUpdateUserAttributes",
      "cognito-idp:AdminUserGlobalSignOut",
      "cognito-idp:ListUsers",
      "cognito-idp:ListUsersInGroup",
    ]
    resources = [aws_cognito_user_pool.this.arn]
  }

  statement {
    actions = ["ssm:DeleteParameter", "ssm:GetParameter", "ssm:PutParameter"]
    resources = [
      "arn:${data.aws_partition.current.partition}:ssm:${data.aws_region.current.region}:${data.aws_caller_identity.current.account_id}:parameter${local.mail_parameter_prefix}/*",
    ]
  }

  statement {
    actions   = ["ssm:GetParameter"]
    resources = [aws_ssm_parameter.migadu_token[0].arn]
  }
}

resource "aws_iam_role" "this" {
  count = local.people_enabled ? 1 : 0

  name_prefix        = "people-"
  assume_role_policy = data.aws_iam_policy_document.people_assume.json
}

resource "aws_iam_role_policy" "this" {
  count = local.people_enabled ? 1 : 0

  name   = "people"
  role   = aws_iam_role.this[0].id
  policy = data.aws_iam_policy_document.people[0].json
}
