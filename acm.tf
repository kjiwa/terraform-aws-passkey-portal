# One certificate serves CloudFront (apex and mta-sts.) and the Cognito custom
# domain (auth.); both require us-east-1.
resource "aws_acm_certificate" "this" {
  provider = aws.us_east_1

  domain_name               = var.domain
  subject_alternative_names = [local.auth_host, local.mta_sts_host]
  validation_method         = "DNS"

  lifecycle {
    create_before_destroy = true
  }
}

# The validation records live outside this module (see the dns_records
# output), so this waits for issuance instead of creating them.
resource "aws_acm_certificate_validation" "this" {
  provider = aws.us_east_1

  certificate_arn = aws_acm_certificate.this.arn
}
