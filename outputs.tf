output "dns_records" {
  description = "DNS records to publish at the domain's DNS host, as name, type and content with fully qualified names."
  value = concat(
    [
      for option in aws_acm_certificate.this.domain_validation_options : {
        name    = trimsuffix(option.resource_record_name, ".")
        type    = option.resource_record_type
        content = trimsuffix(option.resource_record_value, ".")
      }
    ],
    [
      { name = var.domain, type = "CNAME", content = aws_cloudfront_distribution.this.domain_name },
      { name = local.mta_sts_host, type = "CNAME", content = aws_cloudfront_distribution.this.domain_name },
      { name = local.auth_host, type = "CNAME", content = aws_cognito_user_pool_domain.this.cloudfront_distribution },
      { name = "_mta-sts.${var.domain}", type = "TXT", content = "\"v=STSv1; id=${local.mta_sts_id}\"" },
      { name = "_smtp._tls.${var.domain}", type = "TXT", content = "\"v=TLSRPTv1; rua=mailto:${var.tls_rpt_address}\"" },
    ],
  )
}

output "issuer" {
  description = "OIDC issuer URL of the user pool, which an app's discovery request starts from."
  value       = local.issuer
}

output "oidc_client_ids" {
  description = "App client ID of each oidc_clients key. The secret is read from Cognito with DescribeUserPoolClient."
  value       = { for name, client in aws_cognito_user_pool_client.oidc : name => client.id }
}

output "user_pool_id" {
  description = "Cognito user pool ID, for listing and administering users with the AWS CLI."
  value       = aws_cognito_user_pool.this.id
}

output "people_function_name" {
  description = "Name of the people Lambda function for direct invocation, or null without the people input."
  value       = one(aws_lambda_function.this[*].function_name)
}

output "mail_parameter_prefix" {
  description = "SSM path prefix under which each person's generated mail password is stored, or null without the people input."
  value       = var.people == null ? null : local.mail_parameter_prefix
}

output "suite_css" {
  description = "The suite kit stylesheet served at /suite.css, for apps in the suite to embed so their bar and controls match this portal. Its first line names the kit version."
  value       = file("${path.module}/web/suite.css")
}
