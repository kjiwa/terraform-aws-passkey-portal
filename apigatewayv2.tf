resource "aws_apigatewayv2_api" "this" {
  count = local.people_enabled ? 1 : 0

  name          = "people-${replace(var.domain, ".", "-")}"
  protocol_type = "HTTP"
}

# API Gateway checks aud, or client_id when aud is absent. The handler reads
# claims.username, which only an access token carries, so the page must send the
# access token.
resource "aws_apigatewayv2_authorizer" "this" {
  count = local.people_enabled ? 1 : 0

  api_id           = aws_apigatewayv2_api.this[0].id
  name             = "portal"
  authorizer_type  = "JWT"
  identity_sources = ["$request.header.Authorization"]

  jwt_configuration {
    issuer   = local.issuer
    audience = [aws_cognito_user_pool_client.this.id]
  }
}

resource "aws_apigatewayv2_integration" "this" {
  count = local.people_enabled ? 1 : 0

  api_id                 = aws_apigatewayv2_api.this[0].id
  integration_type       = "AWS_PROXY"
  integration_method     = "POST"
  integration_uri        = aws_lambda_function.this[0].invoke_arn
  payload_format_version = "2.0"
}

resource "aws_apigatewayv2_route" "this" {
  count = local.people_enabled ? 1 : 0

  api_id             = aws_apigatewayv2_api.this[0].id
  route_key          = "ANY /api/{proxy+}"
  target             = "integrations/${aws_apigatewayv2_integration.this[0].id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.this[0].id
}

resource "aws_apigatewayv2_stage" "this" {
  count = local.people_enabled ? 1 : 0

  api_id      = aws_apigatewayv2_api.this[0].id
  name        = "$default"
  auto_deploy = true

  default_route_settings {
    throttling_burst_limit = 20
    throttling_rate_limit  = 10
  }
}
