# The page and the MTA-STS policy, served from a private bucket through OAC.

resource "aws_s3_bucket" "this" {
  bucket_prefix = "portal-"
}

resource "aws_s3_bucket_public_access_block" "this" {
  bucket = aws_s3_bucket.this.id

  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

# SSE-S3, not a CMK: CloudFront reads through OAC without a KMS grant, and the
# objects are public by design (see .trivyignore).
resource "aws_s3_bucket_server_side_encryption_configuration" "this" {
  bucket = aws_s3_bucket.this.id

  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "AES256"
    }
  }
}

# Scoped to the CloudFront service principal and this distribution's ARN, so
# block_public_policy accepts the policy.
data "aws_iam_policy_document" "bucket" {
  statement {
    sid       = "AllowCloudFrontRead"
    effect    = "Allow"
    actions   = ["s3:GetObject"]
    resources = ["${aws_s3_bucket.this.arn}/*"]

    principals {
      type        = "Service"
      identifiers = ["cloudfront.amazonaws.com"]
    }

    condition {
      test     = "StringEquals"
      variable = "AWS:SourceArn"
      values   = [aws_cloudfront_distribution.this.arn]
    }
  }

  statement {
    sid       = "DenyInsecureTransport"
    effect    = "Deny"
    actions   = ["s3:*"]
    resources = [aws_s3_bucket.this.arn, "${aws_s3_bucket.this.arn}/*"]

    principals {
      type        = "*"
      identifiers = ["*"]
    }

    condition {
      test     = "Bool"
      variable = "aws:SecureTransport"
      values   = ["false"]
    }
  }
}

resource "aws_s3_bucket_policy" "this" {
  bucket = aws_s3_bucket.this.id
  policy = data.aws_iam_policy_document.bucket.json

  depends_on = [aws_s3_bucket_public_access_block.this]
}

# no-cache caps edge caching at the cache policy's minimum TTL (1 second for
# Managed-CachingOptimized), so a changed file reaches visitors without an
# invalidation.
resource "aws_s3_object" "site" {
  for_each = local.site_files

  bucket        = aws_s3_bucket.this.id
  key           = each.key
  content       = lookup(local.pages, each.key, null)
  source        = contains(keys(local.pages), each.key) ? null : "${path.module}/web/${each.key}"
  etag          = contains(keys(local.pages), each.key) ? md5(local.pages[each.key]) : filemd5("${path.module}/web/${each.key}")
  content_type  = each.value
  cache_control = "no-cache"
}

resource "aws_s3_object" "brand" {
  for_each = local.brand_files

  bucket        = aws_s3_bucket.this.id
  key           = each.key
  content       = each.value.content
  content_type  = each.value.content_type
  cache_control = "no-cache"
}

resource "aws_s3_object" "font" {
  for_each = local.font_files

  bucket         = aws_s3_bucket.this.id
  key            = each.key
  content_base64 = each.value.woff2_base64
  content_type   = "font/woff2"
  cache_control  = "no-cache"
}

# Served at /logo whatever its format; the content type tells the browser.
resource "aws_s3_object" "logo" {
  bucket         = aws_s3_bucket.this.id
  key            = "logo"
  content_base64 = local.logo.content_base64
  content_type   = local.image_types[local.logo.format]
  cache_control  = "no-cache"
}

resource "aws_s3_object" "config" {
  bucket = aws_s3_bucket.this.id
  key    = "config.json"
  content = jsonencode({
    authHost = local.auth_host
    clientId = aws_cognito_user_pool_client.this.id
    apps     = [for app in values(var.apps) : { name = app.name, url = app.url, description = app.description, privacy = app.privacy }]
  })
  content_type  = "application/json"
  cache_control = "no-cache"
}

resource "aws_s3_object" "mta_sts_policy" {
  bucket        = aws_s3_bucket.this.id
  key           = ".well-known/mta-sts.txt"
  content       = local.mta_sts_policy
  content_type  = "text/plain; charset=utf-8"
  cache_control = "no-cache"
}

# Matrix clients look the homeserver up here when given the domain. The default
# behavior serves it, so it needs no CORS headers: the only web client is the
# homeserver's own.
resource "aws_s3_object" "matrix_client" {
  count = var.matrix_homeserver_url == null ? 0 : 1

  bucket        = aws_s3_bucket.this.id
  key           = ".well-known/matrix/client"
  content       = jsonencode({ "m.homeserver" = { base_url = var.matrix_homeserver_url } })
  content_type  = "application/json"
  cache_control = "no-cache"
}
