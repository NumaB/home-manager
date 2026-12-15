output "database_instance_id" {
  description = "Managed PostgreSQL instance ID."
  value       = scaleway_rdb_instance.production.id
}

output "private_network_id" {
  description = "Production VPC Private Network ID."
  value       = scaleway_vpc_private_network.production.id
}
