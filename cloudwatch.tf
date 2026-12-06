resource "aws_cloudwatch_log_group" "this" {
  count = local.people_enabled ? 1 : 0

  name              = "/aws/lambda/${local.people_function_name}"
  retention_in_days = 30
}
