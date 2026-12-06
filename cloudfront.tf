locals {
  origin_id = "portal"
}

resource "aws_cloudfront_origin_access_control" "this" {
  name                              = "portal-${replace(var.domain, ".", "-")}"
  description                       = "Reads the portal bucket for ${var.domain}."
  origin_access_control_origin_type = "s3"
  signing_behavior                  = "always"
  signing_protocol                  = "sigv4"
}

# HSTS omits includeSubdomains and preload: they bind every subdomain of the
# apex, which this module does not own. The policy applies to the portal and
# mta-sts. hosts; Cognito serves auth. with its own headers.
resource "aws_cloudfront_response_headers_policy" "this" {
  name    = "portal-${replace(var.domain, ".", "-")}"
  comment = "HSTS, CSP, nosniff, referrer and frame policy for ${var.domain}."

  security_headers_config {
    strict_transport_security {
      access_control_max_age_sec = 31536000
      include_subdomains         = false
      preload                    = false
      override                   = true
    }

    content_type_options {
      override = true
    }

    referrer_policy {
      referrer_policy = "no-referrer"
      override        = true
    }

    frame_options {
      frame_option = "DENY"
      override     = true
    }

    content_security_policy {
      content_security_policy = local.csp
      override                = true
    }
  }
}

data "aws_cloudfront_cache_policy" "optimized" {
  name = "Managed-CachingOptimized"
}

data "aws_cloudfront_cache_policy" "disabled" {
  count = local.people_enabled ? 1 : 0

  name = "Managed-CachingDisabled"
}

# Forwards every viewer header except Host, including Authorization, and API
# Gateway rejects a request whose Host is not its own.
data "aws_cloudfront_origin_request_policy" "all_viewer_except_host" {
  count = local.people_enabled ? 1 : 0

  name = "Managed-AllViewerExceptHostHeader"
}

resource "aws_cloudfront_distribution" "this" {
  enabled             = true
  is_ipv6_enabled     = true
  http_version        = "http2and3"
  price_class         = "PriceClass_100"
  comment             = "Portal for ${var.domain}"
  default_root_object = "index.html"
  aliases             = [var.domain, local.mta_sts_host]

  origin {
    origin_id                = local.origin_id
    domain_name              = aws_s3_bucket.this.bucket_regional_domain_name
    origin_access_control_id = aws_cloudfront_origin_access_control.this.id
  }

  dynamic "origin" {
    for_each = local.people_enabled ? [local.people_api_domain] : []

    content {
      origin_id   = local.people_origin
      domain_name = origin.value

      custom_origin_config {
        http_port              = 80
        https_port             = 443
        origin_protocol_policy = "https-only"
        origin_ssl_protocols   = ["TLSv1.2"]
      }
    }
  }

  dynamic "ordered_cache_behavior" {
    for_each = local.people_enabled ? [1] : []

    content {
      path_pattern               = "/api/*"
      target_origin_id           = local.people_origin
      viewer_protocol_policy     = "redirect-to-https"
      allowed_methods            = ["DELETE", "GET", "HEAD", "OPTIONS", "PATCH", "POST", "PUT"]
      cached_methods             = ["GET", "HEAD"]
      compress                   = false
      cache_policy_id            = data.aws_cloudfront_cache_policy.disabled[0].id
      origin_request_policy_id   = data.aws_cloudfront_origin_request_policy.all_viewer_except_host[0].id
      response_headers_policy_id = aws_cloudfront_response_headers_policy.this.id
    }
  }

  default_cache_behavior {
    target_origin_id           = local.origin_id
    viewer_protocol_policy     = "redirect-to-https"
    allowed_methods            = ["GET", "HEAD"]
    cached_methods             = ["GET", "HEAD"]
    compress                   = true
    cache_policy_id            = data.aws_cloudfront_cache_policy.optimized.id
    response_headers_policy_id = aws_cloudfront_response_headers_policy.this.id
  }

  # Without s3:ListBucket, S3 answers 403 for a missing key. The mapping also
  # applies to the /api/* origin, so the people API must never return 403.
  custom_error_response {
    error_code            = 403
    response_code         = 404
    response_page_path    = "/404.html"
    error_caching_min_ttl = 60
  }

  viewer_certificate {
    acm_certificate_arn      = aws_acm_certificate_validation.this.certificate_arn
    ssl_support_method       = "sni-only"
    minimum_protocol_version = "TLSv1.2_2021"
  }

  restrictions {
    geo_restriction {
      restriction_type = "none"
    }
  }
}
