# Production infrastructure — Terraform preparation

This directory is a **local, unapplied configuration** for the production candidate. No Scaleway resource, HCP Terraform workspace, remote state, IAM identity, or secret has been created by this change.

## Safety and state

- Do not run `terraform apply` without a separate, explicit authorization for that action.
- The backend is intentionally not configured yet. Do not use a local plan as a substitute for the future HCP Terraform remote plan.
- Terraform state can contain sensitive values. Keep state, plans, `.tfvars`, and provider data out of Git; when HCP Terraform is configured, restrict state access and treat it as sensitive.
- The database password uses Scaleway's write-only `password_wo` argument (Terraform 1.11+). Do not pass container runtime secrets to Terraform; they belong in Scaleway Serverless Containers as runtime secrets.
- Scaleway credentials must be supplied directly through the local environment or, later, HCP Terraform sensitive variables. Never put credentials in `.tf` files.

## Local syntax checks only

After installing Terraform 1.11 or newer, the following commands initialize the provider locally and check formatting/schema syntax. `init` downloads the provider; it does not contact Scaleway or create cloud resources. `validate` does not plan or apply changes.

```sh
terraform -chdir=infra/terraform init -backend=false
terraform -chdir=infra/terraform fmt -check -recursive
terraform -chdir=infra/terraform validate
```

Do not run `plan` until the account/project inputs, IAM, and secrets handling have been reviewed. A plan must show `DB-DEV-S`, `PostgreSQL-17`, `sbs_5k` at 10 GB, `private_network.enable_ipam = true`, and no public PostgreSQL endpoint or load balancer. A plan does not prove that the creation API will accept the request.

## Prepared choices and pending verification

- Paris (`fr-par`); a single non-HA PostgreSQL instance (`DB-DEV-S`) with `sbs_5k` at 10 GB, daily backups and 7-day retention. The provider sends decimal GB in multiples of 5; 10 GB is the smallest explicit setting above the 5 GiB catalog minimum.
- The engine defaults to `PostgreSQL-17` to match the local major version. The Scaleway console offered this engine with `DB-DEV-S` and Block Storage 5K at Paris on 15 December 2026; no instance was created. See the [deployment log](../../doc/production-deployment-log.md).
- PostgreSQL has IPAM on the production Private Network. With the pinned provider v2.94.1, the resource omits the `load_balancer` block; the provider documentation says that a private-network-only endpoint does not create the default public load balancer. This must still be confirmed in the eventual real plan.
- Terraform prepares the app/API namespace and a separate migration-worker namespace, but does not manage any `scaleway_container` resource. The future GitHub Actions deployment workflow owns creation and updates of the web, API, and migration-worker containers/revisions, avoiding competing Terraform ownership. Their accepted candidates remain `min_scale = 0` / `max_scale = 1`; the worker must be private and attached to the Private Network.
- The registry namespace is private. The bucket has an explicit private ACL and no public bucket policy. Image retention (including the last validated web/API rollback pair) is not configured here and must be designed before provisioning.
- Image references/digests and container runtime variables belong to the future GitHub Actions deployment workflow, not this Terraform state. The planned web/API DNS names, custom-domain certificates, Scaleway IAM permissions, worker invocation key, and HCP Terraform remote state are not configured here.
- `DB-DEV-S` uses shared CPU and is outside the scope of the [published PostgreSQL SLA](https://www.scaleway.com/en/cloud-database-solutions/sla/) for dedicated-CPU nodes (checked on 15 December 2026).

Provider schema references consulted 13 December 2026 for pinned provider v2.94.1: [RDB instance](https://registry.terraform.io/providers/scaleway/scaleway/2.94.1/docs/resources/rdb_instance), [VPC](https://registry.terraform.io/providers/scaleway/scaleway/2.94.1/docs/resources/vpc), [Private Network](https://registry.terraform.io/providers/scaleway/scaleway/2.94.1/docs/resources/vpc_private_network), [Container](https://registry.terraform.io/providers/scaleway/scaleway/2.94.1/docs/resources/container), [Container namespace](https://registry.terraform.io/providers/scaleway/scaleway/2.94.1/docs/resources/container_namespace), [registry namespace](https://registry.terraform.io/providers/scaleway/scaleway/2.94.1/docs/resources/registry_namespace), [Object Storage bucket](https://registry.terraform.io/providers/scaleway/scaleway/2.94.1/docs/resources/object_bucket), and [bucket ACL](https://registry.terraform.io/providers/scaleway/scaleway/2.94.1/docs/resources/object_bucket_acl).

## Session checkpoint — 13 December 2026

- The user accepted the €20/month HT target excluding the domain, while several cost inputs remain uncertain. This is not a confirmed quote or permission to create resources.
- HCP Terraform was suspended on 13 December. For the confirmed restoration on 15 December, the Free organization and the workspace prerequisites, see the [architecture decisions](../../doc/architecture-decisions.md#infrastructure-as-code-et-livraison).
- The user is the sole operator. The planned delivery control is a manual run by the user, without a distinct approver; GitHub environment protections still need review before configuration.
- At the user's request, work is paused. The next proposed task is local preparation of the GitHub Actions delivery workflow, with no run, merge, secrets, or account changes. Terraform infrastructure and namespace ownership stays here; GitHub Actions owns the application container resources/revisions.
