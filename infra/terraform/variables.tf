variable "project_id" {
  description = "Scaleway project ID that owns the production resources."
  type        = string
  nullable    = false
}

variable "region" {
  description = "Scaleway region for production resources."
  type        = string
  default     = "fr-par"
  nullable    = false
}

variable "db_engine" {
  description = "Managed PostgreSQL engine version; confirm availability for DB-DEV-S before any real plan."
  type        = string
  default     = "PostgreSQL-17"
  nullable    = false
}

variable "db_initial_password" {
  description = "Initial PostgreSQL user password. Supply through a secrets manager, never a committed tfvars file."
  type        = string
  sensitive   = true
  nullable    = false
}

variable "object_bucket_name" {
  description = "Globally unique name for the private production Object Storage bucket."
  type        = string
  nullable    = false
}

variable "web_image" {
  description = "Private registry image reference for the web, pinned to an immutable sha256 digest."
  type        = string
  nullable    = false

  validation {
    condition     = can(regex("@sha256:[0-9a-f]{64}$", var.web_image))
    error_message = "web_image must be pinned to an immutable @sha256 digest."
  }
}

variable "api_image" {
  description = "Private registry image reference for the API, pinned to an immutable sha256 digest."
  type        = string
  nullable    = false

  validation {
    condition     = can(regex("@sha256:[0-9a-f]{64}$", var.api_image))
    error_message = "api_image must be pinned to an immutable @sha256 digest."
  }
}

variable "migration_worker_image" {
  description = "Private registry image reference for the migration worker, pinned to an immutable sha256 digest."
  type        = string
  nullable    = false

  validation {
    condition     = can(regex("@sha256:[0-9a-f]{64}$", var.migration_worker_image))
    error_message = "migration_worker_image must be pinned to an immutable @sha256 digest."
  }
}

variable "web_origin" {
  description = "HTTPS origin authorized for the production web application."
  type        = string
  default     = "https://app.doz-manager.fr"
  nullable    = false
}

variable "web_runtime_secrets" {
  description = "Runtime-only web secrets, including CLERK_SECRET_KEY. Terraform state remains sensitive even for sensitive variables."
  type        = map(string)
  sensitive   = true
  nullable    = false
}

variable "api_runtime_secrets" {
  description = "Runtime-only API secrets, including DATABASE_URL and CLERK_SECRET_KEY. Terraform state remains sensitive."
  type        = map(string)
  sensitive   = true
  nullable    = false
}

variable "migration_worker_runtime_secrets" {
  description = "Runtime-only migration worker secrets, including DATABASE_URL. Terraform state remains sensitive."
  type        = map(string)
  sensitive   = true
  nullable    = false
}
