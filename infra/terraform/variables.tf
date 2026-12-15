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
