terraform {
  required_version = ">= 1.11.0, < 2.0.0"

  required_providers {
    scaleway = {
      source  = "scaleway/scaleway"
      version = "= 2.94.1"
    }
  }
}

provider "scaleway" {
  project_id = var.project_id
  region     = var.region
}
