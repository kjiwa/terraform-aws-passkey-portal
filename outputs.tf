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

output "user_pool_id" {
  description = "Cognito user pool ID, for listing and administering users with the AWS CLI."
  value       = aws_cognito_user_pool.this.id
}
