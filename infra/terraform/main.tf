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

  volume_type = "sbs_5k"
  # The provider sends decimal GB in multiples of 5; the catalog minimum is 5 GiB.
  volume_size_in_gb = 10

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
