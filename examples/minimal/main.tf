terraform {
  required_version = "~> 1.15"

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "6.75.0"
    }
  }
}

provider "aws" {
  region = "ca-central-1"
}

provider "aws" {
  alias  = "us_east_1"
  region = "us-east-1"
}

module "portal" {
  source = "../.."

  providers = {
    aws           = aws
    aws.us_east_1 = aws.us_east_1
  }

  domain          = "example.com"
  mx_hosts        = ["mx1.example.net", "mx2.example.net"]
  tls_rpt_address = "postmaster@example.com"

  apps = {
    mail = { name = "Mail", url = "https://mail.example.net/", privacy = "The mail provider can read it." }
  }

  oidc_clients = {
    docs = { callback_urls = ["https://docs.example.com/ssoauth"] }
  }
}

output "dns_records" {
  description = "Records to publish at the DNS host."
  value       = module.portal.dns_records
}
