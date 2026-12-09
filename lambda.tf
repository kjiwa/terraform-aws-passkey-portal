data "archive_file" "people" {
  count = local.people_enabled ? 1 : 0

  type        = "zip"
  source_dir  = "${path.module}/lambda/people"
  output_path = "${path.module}/.terraform/people.zip"
}

resource "aws_lambda_function" "this" {
  count = local.people_enabled ? 1 : 0

  function_name    = local.people_function_name
  role             = aws_iam_role.this[0].arn
  runtime          = "nodejs24.x"
  architectures    = ["arm64"]
  handler          = "handler.handler"
  timeout          = 29
  memory_size      = 256
  filename         = data.archive_file.people[0].output_path
  source_code_hash = data.archive_file.people[0].output_base64sha256

  environment {
    variables = {
      DOMAIN                 = var.domain
      USER_POOL_ID           = aws_cognito_user_pool.this.id
      ADMIN_GROUP            = aws_cognito_user_group.admins.name
      MIGADU_USERNAME        = var.people.migadu_username
      MIGADU_TOKEN_PARAMETER = aws_ssm_parameter.migadu_token[0].name
      MAIL_PARAMETER_PREFIX  = local.mail_parameter_prefix
      RESERVED_HANDLES       = jsonencode(var.people.reserved_handles)
      MAIL_APPS              = tostring(var.mail_apps)
    }
  }

  depends_on = [aws_cloudwatch_log_group.this, aws_iam_role_policy.this]
}

resource "aws_lambda_permission" "this" {
  count = local.people_enabled ? 1 : 0

  statement_id  = "AllowApiGateway"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.this[0].function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.this[0].execution_arn}/*/*"
}
