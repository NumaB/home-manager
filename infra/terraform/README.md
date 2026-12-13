# Production infrastructure — Terraform preparation

This directory is a **local, unapplied configuration** for the production candidate. No Scaleway resource, HCP Terraform workspace, remote state, IAM identity, or secret has been created by this change.

## Safety and state

- Do not run `terraform apply` without a separate, explicit authorization for that action.
- The backend is intentionally not configured yet. Do not use a local plan as a substitute for the future HCP Terraform remote plan.
- Terraform state can contain sensitive values. Keep state, plans, `.tfvars`, and provider data out of Git; when HCP Terraform is configured, restrict state access and treat it as sensitive.
- The database password uses Scaleway's write-only `password_wo` argument (Terraform 1.11+). Container runtime secret maps are still represented in Terraform state; supply them only through an approved secrets manager, never in committed files or chat.
- Scaleway credentials must be supplied directly through the local environment or, later, HCP Terraform sensitive variables. Never put credentials in `.tf` files.

## Local syntax checks only

After installing Terraform 1.11 or newer, the following commands initialize the provider locally and check formatting/schema syntax. `init` downloads the provider; it does not contact Scaleway or create cloud resources. `validate` does not plan or apply changes.

```sh
terraform -chdir=infra/terraform init -backend=false
terraform -chdir=infra/terraform fmt -check -recursive
terraform -chdir=infra/terraform validate
```

Do not run `plan` until a separate review confirms account/project inputs, supported database engine and volume constraints, private endpoint behavior, secrets handling, and the exact resource changes. A plan must show `DB-DEV-S`, explicit `sbs_5k`, `private_network.enable_ipam = true`, and no public PostgreSQL endpoint or load balancer.

## Prepared choices and pending verification

- Paris (`fr-par`); a single non-HA PostgreSQL candidate (`DB-DEV-S`), database volume explicitly set to `sbs_5k` / 5 GB, daily backups with 7-day retention.
- PostgreSQL engine defaults to `PostgreSQL-17` to match the local major version; confirm that this engine is available for `DB-DEV-S` before a real plan.
- PostgreSQL has IPAM on the production Private Network. With the pinned provider v2.94.1, the resource omits the `load_balancer` block; the provider documentation says that a private-network-only endpoint does not create the default public load balancer. This must still be confirmed in the eventual real plan.
- The app/API namespace and a separate migration-worker namespace are prepared. The worker is `private`, attached to the Private Network, `min_scale = 0`, and `max_scale = 1`. The web/API also use `min_scale = 0` and `max_scale = 1`.
- The registry namespace is private. The bucket has an explicit private ACL and no public bucket policy. Image retention (including the last validated web/API rollback pair) is not configured here and must be designed before provisioning.
- Image variables require immutable `@sha256:` references. The planned web/API DNS names, custom-domain certificates, Scaleway IAM permissions, worker invocation key, and HCP Terraform remote state are not configured here.
- `DB-DEV-S` POP2/SLA coverage remains unconfirmed. This configuration does not claim an SLA.

Provider schema references consulted 13 December 2026 for pinned provider v2.94.1: [RDB instance](https://registry.terraform.io/providers/scaleway/scaleway/2.94.1/docs/resources/rdb_instance), [VPC](https://registry.terraform.io/providers/scaleway/scaleway/2.94.1/docs/resources/vpc), [Private Network](https://registry.terraform.io/providers/scaleway/scaleway/2.94.1/docs/resources/vpc_private_network), [Container](https://registry.terraform.io/providers/scaleway/scaleway/2.94.1/docs/resources/container), [Container namespace](https://registry.terraform.io/providers/scaleway/scaleway/2.94.1/docs/resources/container_namespace), [registry namespace](https://registry.terraform.io/providers/scaleway/scaleway/2.94.1/docs/resources/registry_namespace), [Object Storage bucket](https://registry.terraform.io/providers/scaleway/scaleway/2.94.1/docs/resources/object_bucket), and [bucket ACL](https://registry.terraform.io/providers/scaleway/scaleway/2.94.1/docs/resources/object_bucket_acl).
