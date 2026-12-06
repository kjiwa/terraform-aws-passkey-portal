moved {
  from = aws_cognito_managed_login_branding.this
  to   = aws_cognito_managed_login_branding.this["portal"]
}

# Accounts now come from the people backend. Callers that created users with
# an earlier version keep them in Cognito.
removed {
  from = aws_cognito_user.this

  lifecycle {
    destroy = false
  }
}
