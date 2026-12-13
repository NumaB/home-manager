resource "scaleway_vpc" "production" {
  name = "doz-manager-production"
  tags = ["doz-manager", "production"]
}

resource "scaleway_vpc_private_network" "production" {
  name   = "doz-manager-production"
  vpc_id = scaleway_vpc.production.id
  tags   = ["doz-manager", "production"]
}

resource "scaleway_rdb_instance" "production" {
  name           = "doz-manager-production-db"
  node_type      = "DB-DEV-S"
  engine         = var.db_engine
  is_ha_cluster  = false
  disable_backup = false

  backup_schedule_frequency = 24
  backup_schedule_retention = 7

  volume_type       = "sbs_5k"
  volume_size_in_gb = 5

  user_name           = "doz_manager"
  password_wo         = var.db_initial_password
  password_wo_version = 1

  # With provider v2.94.1, only the private network block means no public
  # endpoint. Deliberately do not add a load_balancer block.
  private_network {
    pn_id       = scaleway_vpc_private_network.production.id
    enable_ipam = true
  }

  tags = ["doz-manager", "production"]
}

resource "scaleway_rdb_database" "application" {
  instance_id = scaleway_rdb_instance.production.id
  name        = "doz_manager"
}

resource "scaleway_object_bucket" "production" {
  name   = var.object_bucket_name
  region = var.region
}

resource "scaleway_object_bucket_acl" "production_private" {
  bucket = scaleway_object_bucket.production.id
  acl    = "private"
}

resource "scaleway_registry_namespace" "production" {
  name        = "doz-manager-production"
  description = "Private production images for Doz Manager."
  is_public   = false
  region      = var.region
}

resource "scaleway_container_namespace" "application" {
  name        = "doz-manager-production"
  description = "Production web and API containers."
  region      = var.region
}

resource "scaleway_container_namespace" "migration" {
  name        = "doz-manager-production-migrations"
  description = "Dedicated namespace for the private production migration worker."
  region      = var.region
}

resource "scaleway_container" "web" {
  name                   = "web"
  description            = "Doz Manager production web application."
  namespace_id           = scaleway_container_namespace.application.id
  image                  = var.web_image
  port                   = 8080
  cpu_limit              = 70
  memory_limit_bytes     = 134217728
  min_scale              = 0
  max_scale              = 1
  privacy                = "public"
  https_connections_only = true

  environment_variables = {
    NODE_ENV = "production"
    PORT     = "8080"
  }

  secret_environment_variables = var.web_runtime_secrets
}

resource "scaleway_container" "api" {
  name                   = "api"
  description            = "Doz Manager production API."
  namespace_id           = scaleway_container_namespace.application.id
  image                  = var.api_image
  port                   = 8080
  cpu_limit              = 70
  memory_limit_bytes     = 134217728
  min_scale              = 0
  max_scale              = 1
  privacy                = "public"
  https_connections_only = true
  private_network_id     = scaleway_vpc_private_network.production.id

  environment_variables = {
    CLERK_AUTHORIZED_PARTIES = var.web_origin
    NODE_ENV                 = "production"
    PORT                     = "8080"
    WEB_ORIGINS              = var.web_origin
  }

  secret_environment_variables = var.api_runtime_secrets
}

resource "scaleway_container" "migration_worker" {
  name                   = "migration-worker"
  description            = "Private, manually invoked Prisma migration worker."
  namespace_id           = scaleway_container_namespace.migration.id
  image                  = var.migration_worker_image
  port                   = 8080
  cpu_limit              = 70
  memory_limit_bytes     = 134217728
  min_scale              = 0
  max_scale              = 1
  timeout                = 900
  privacy                = "private"
  https_connections_only = true
  private_network_id     = scaleway_vpc_private_network.production.id

  environment_variables = {
    NODE_ENV = "production"
    PORT     = "8080"
  }

  secret_environment_variables = var.migration_worker_runtime_secrets
}
