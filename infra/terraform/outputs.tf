output "database_instance_id" {
  description = "Managed PostgreSQL instance ID."
  value       = scaleway_rdb_instance.production.id
}

output "private_network_id" {
  description = "Production VPC Private Network ID."
  value       = scaleway_vpc_private_network.production.id
}

output "web_endpoint" {
  description = "Provider-assigned HTTPS endpoint for the production web container."
  value       = scaleway_container.web.public_endpoint
}

output "api_endpoint" {
  description = "Provider-assigned HTTPS endpoint for the production API container."
  value       = scaleway_container.api.public_endpoint
}

output "migration_worker_endpoint" {
  description = "Provider-assigned endpoint for the private migration worker; invocation requires Scaleway IAM authentication."
  value       = scaleway_container.migration_worker.public_endpoint
}
