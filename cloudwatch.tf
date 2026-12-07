resource "aws_cloudwatch_log_group" "this" {
  count = local.people_enabled ? 1 : 0

  name              = "/aws/lambda/${local.people_function_name}"
  retention_in_days = 30
}

locals {
  people_alarm_metrics = var.alarm_topic_arn != null && local.people_enabled ? toset(["Errors", "Throttles"]) : toset([])
}

resource "aws_cloudwatch_metric_alarm" "people_function" {
  for_each = local.people_alarm_metrics

  alarm_name          = "${local.people_function_name}-${lower(each.key)}"
  alarm_description   = "The people function reported ${lower(each.key)}."
  namespace           = "AWS/Lambda"
  metric_name         = each.key
  dimensions          = { FunctionName = aws_lambda_function.this[0].function_name }
  statistic           = "Sum"
  period              = 300
  evaluation_periods  = 1
  threshold           = 0
  comparison_operator = "GreaterThanThreshold"
  treat_missing_data  = "notBreaching"
  alarm_actions       = [var.alarm_topic_arn]
}

resource "aws_cloudwatch_metric_alarm" "people_api" {
  count = var.alarm_topic_arn != null && local.people_enabled ? 1 : 0

  alarm_name          = "${aws_apigatewayv2_api.this[0].name}-5xx"
  alarm_description   = "The people API returned server errors."
  namespace           = "AWS/ApiGateway"
  metric_name         = "5xx"
  dimensions          = { ApiId = aws_apigatewayv2_api.this[0].id, Stage = aws_apigatewayv2_stage.this[0].name }
  statistic           = "Sum"
  period              = 300
  evaluation_periods  = 1
  threshold           = 0
  comparison_operator = "GreaterThanThreshold"
  treat_missing_data  = "notBreaching"
  alarm_actions       = [var.alarm_topic_arn]
}
