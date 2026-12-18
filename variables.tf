variable "domain" {
  description = "Registered domain the portal serves at its apex, with auth. for Cognito managed login and mta-sts. for the mail policy."
  type        = string

  validation {
    condition     = length(var.domain) <= 57 && can(regex("^${local.hostname_pattern}$", var.domain))
    error_message = "The domain must be a lowercase registered domain such as example.com of at most 57 characters, because it becomes the apex host, the certificate name, the mail address domain and part of CloudFront's 64-character origin access control name."
  }
}

variable "suite_name" {
  description = "Name of the suite, shown as the page header's wordmark, in the sign-in heading and at the end of every page title."
  type        = string
  default     = "Portal"

  validation {
    condition     = can(regex("^[A-Za-z0-9 ._-]{1,40}$", var.suite_name))
    error_message = "suite_name must be 1 to 40 letters, digits, spaces, dots, underscores and hyphens, because it is written into the page's HTML as given."
  }
}

variable "status_url" {
  description = "Link to a status page below the sign-in and Home cards, an https:// URL; null shows none."
  type        = string
  default     = null

  validation {
    condition     = var.status_url == null || can(regex("^https://[^/\\s]\\S*$", var.status_url))
    error_message = "status_url must be an https:// URL: a path would resolve on the portal's own host, which serves no status page."
  }
}

variable "matrix_homeserver_url" {
  description = "Matrix homeserver for the apex's client well-known, an https:// URL, so a Matrix app such as Element X signs in when given the domain as the account provider; null serves none."
  type        = string
  default     = null

  validation {
    condition     = var.matrix_homeserver_url == null || can(regex("^https://[^/\\s]\\S*$", var.matrix_homeserver_url))
    error_message = "matrix_homeserver_url must be an https:// URL, because Matrix apps connect to it and refuse a plain http one."
  }
}

variable "apps" {
  description = "Apps the page header and the signed-in tiles link to, keyed by a stable name and listed in key order; Home lists each privacy line after the app's name, under \"Who can read what\"."
  type = map(object({
    name        = string
    url         = string
    description = optional(string)
    privacy     = optional(string)
  }))
  default = {}

  validation {
    condition     = alltrue([for app in values(var.apps) : startswith(app.url, "https://")])
    error_message = "Every apps url must start with https://, because the portal links to it from a page served over HTTPS."
  }
}

variable "threat_protection" {
  description = "Block compromised passwords at sign-in and password change; puts the user pool on the Plus tier, which Cognito bills per monthly active user."
  type        = bool
  default     = false
}

variable "oidc_clients" {
  description = "Confidential OIDC clients for apps that sign people in with this pool, keyed by client name. Each app reads its secret from Cognito, so none appears here."
  type = map(object({
    callback_urls = list(string)
    logout_urls   = optional(list(string), [])
  }))
  default = {}

  validation {
    condition     = alltrue([for name in keys(var.oidc_clients) : can(regex("^[a-z][a-z0-9-]{0,30}$", name)) && name != "portal"])
    error_message = "An oidc_clients key must be lowercase letters, digits and hyphens that starts with a letter, and must not be portal, because the portal's own client already has that name."
  }

  validation {
    condition = alltrue([
      for client in values(var.oidc_clients) :
      length(client.callback_urls) > 0 && alltrue([for url in concat(client.callback_urls, client.logout_urls) : startswith(url, "https://")])
    ])
    error_message = "Every oidc_clients client needs at least one callback URL, and every callback and logout URL must start with https://, because Cognito would otherwise redirect the sign-in code over an unencrypted link."
  }
}

variable "mx_hosts" {
  description = "Mail exchanger hostnames the MTA-STS policy lists, which must match the domain's MX records."
  type        = list(string)

  validation {
    condition     = length(var.mx_hosts) > 0
    error_message = "mx_hosts needs at least one hostname, because a policy with no mx line makes every sender reject the domain's mail."
  }

  validation {
    condition     = alltrue([for host in var.mx_hosts : can(regex("^(\\*\\.)?${local.hostname_pattern}$", host))])
    error_message = "Every mx_hosts entry must be a lowercase hostname, optionally starting with *., because it is written as a line of the policy file."
  }
}

variable "mta_sts_mode" {
  description = "MTA-STS policy mode: testing reports failures without blocking delivery, enforce makes senders refuse unencrypted delivery."
  type        = string
  default     = "testing"

  validation {
    condition     = contains(["testing", "enforce", "none"], var.mta_sts_mode)
    error_message = "mta_sts_mode must be testing, enforce or none, because those are the modes RFC 8461 defines."
  }
}

variable "mta_sts_max_age" {
  description = "Seconds a sender may cache the MTA-STS policy."
  type        = number
  default     = 86400

  validation {
    condition     = var.mta_sts_max_age >= 86400 && var.mta_sts_max_age <= 31557600
    error_message = "mta_sts_max_age must be between one day and one year, because shorter values defeat caching and RFC 8461 caps the value at 31557600."
  }
}

variable "tls_rpt_address" {
  description = "Address that receives SMTP TLS reports (RFC 8460)."
  type        = string

  validation {
    condition     = can(regex("^[A-Za-z0-9._%+-]+@${local.hostname_pattern}$", var.tls_rpt_address))
    error_message = "tls_rpt_address must be a plain email address without quotes, semicolons or commas, because it is published inside a TXT record as the rua=mailto: target."
  }
}

variable "icon_svg" {
  description = "SVG markup for the favicon, the page header mark and managed login's favicon; null serves a generic mark."
  type        = string
  default     = null
}

variable "logo" {
  description = "Splash image on the sign-in page and managed login's form logo, as base64 bytes in a format a browser and Cognito both accept; null reuses the icon."
  type = object({
    content_base64 = string
    format         = string
  })
  default = null

  validation {
    condition     = var.logo == null || contains(["svg", "png", "webp", "jpeg"], try(var.logo.format, ""))
    error_message = "logo format must be one of svg, png, webp or jpeg, because those are the image types managed login accepts."
  }

  validation {
    condition     = var.logo == null || (can(regex("^([A-Za-z0-9+/]{4})*([A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$", try(var.logo.content_base64, ""))) && length(try(var.logo.content_base64, "")) > 0 && length(try(var.logo.content_base64, "")) <= 1000000)
    error_message = "logo content_base64 must be non-empty valid base64 of at most 1,000,000 characters, because Cognito rejects a larger asset after the page has already been updated."
  }
}

variable "login_header_logo" {
  description = "SVG markup for managed login's page header, one per color mode; login_settings decides whether the header shows."
  type = object({
    light_svg = string
    dark_svg  = string
  })
  default = null

  validation {
    condition     = var.login_header_logo == null || try(alltrue([for svg in values(var.login_header_logo) : !can(regex("(?i)<([\\w.-]+:)?(script|foreignObject)|javascript:|\\son\\w+\\s*=", svg))]), false)
    error_message = "login_header_logo must not contain a script, a foreignObject or an event handler attribute."
  }
}

variable "login_logo_is_icon" {
  description = "Show the icon, not the splash logo, as managed login's form logo, which is drawn too small for a wide image."
  type        = bool
  default     = false
}

variable "theme_css" {
  description = "CSS loaded after the portal's stylesheet, which overrides its design tokens (custom properties on :root); null leaves the defaults."
  type        = string
  default     = null
}

variable "fonts" {
  description = "Web fonts the page serves from /fonts/ and declares before theme_css, which names the families it uses."
  type = list(object({
    family       = string
    weight       = number
    woff2_base64 = string
  }))
  default = []

  validation {
    condition     = alltrue([for font in var.fonts : can(regex("^[A-Za-z0-9 ._-]{1,40}$", font.family))])
    error_message = "Every fonts family must be 1 to 40 letters, digits, spaces, dots, underscores and hyphens, because it is written into a stylesheet and a file name."
  }

  validation {
    condition     = alltrue([for font in var.fonts : contains([100, 200, 300, 400, 500, 600, 700, 800, 900], font.weight)])
    error_message = "Every fonts weight must be a multiple of 100 from 100 to 900, because each file declares one static weight."
  }

  validation {
    condition     = alltrue([for font in var.fonts : can(regex("^([A-Za-z0-9+/]{4})*([A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$", font.woff2_base64)) && length(font.woff2_base64) > 0])
    error_message = "Every fonts woff2_base64 must be non-empty valid base64, because it is uploaded as the file's bytes."
  }

  validation {
    condition     = length(distinct([for font in var.fonts : "${replace(lower(font.family), "/[^a-z0-9]+/", "-")}-${font.weight}"])) == length(var.fonts)
    error_message = "No two fonts entries may share a family and weight, because they would be served from the same file."
  }
}

variable "login_settings" {
  description = "Managed login style settings as a JSON document, as DescribeManagedLoginBrandingByClient returns them; null keeps Cognito's own style and ignores the icon and logo there."
  type        = string
  default     = null

  validation {
    condition     = var.login_settings == null || can(jsondecode(var.login_settings))
    error_message = "login_settings must be a JSON document, because Cognito rejects any other text."
  }
}

variable "people" {
  description = "Backend that creates and manages people from the portal or the AWS CLI; null builds none of it."
  type = object({
    migadu_username  = string
    reserved_handles = optional(list(string), [])
  })
  default = null

  validation {
    condition     = var.people == null || alltrue([for handle in try(var.people.reserved_handles, []) : can(regex("^[a-z][a-z0-9-]{0,30}$", handle))])
    error_message = "Every reserved handle must be a lowercase mailbox local part of up to 31 letters, digits and hyphens that starts with a letter, because it is compared with the handles people may take."
  }
}

variable "mail_apps" {
  description = "Let people see and replace their mail password for mail apps on the account page; false leaves webmail, and needs people."
  type        = bool
  default     = true

  validation {
    condition     = var.mail_apps || var.people != null
    error_message = "Turning mail apps off needs people, because only the people backend enforces it."
  }
}

variable "migadu_token" {
  description = "Migadu API key the people backend uses, written to SSM without entering state; required when people is set."
  type        = string
  default     = null
  sensitive   = true
  ephemeral   = true
}

variable "migadu_token_version" {
  description = "Increase to write migadu_token to SSM again, because a write-only value is not compared with what is stored."
  type        = number
  default     = 1
}

variable "alarm_topic_arn" {
  description = "SNS topic, in this module's region, that receives the people function and API alarms; null or no people creates none."
  type        = string
  default     = null
}
