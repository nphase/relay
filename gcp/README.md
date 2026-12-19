# Relay on Google Cloud

This is a first-install launcher for the project specified by GCP_PROJECT_ID. It has not been run against the live project. No existing service or database is selected for replacement. It will create a fresh installation with no demo data. The launcher uses a generated resource prefix, separate service accounts for database setup and runtime, a dedicated VPC and subnet, and the Cloud Run service URL for HTTPS.

## Before running

Check existing deployments and billing. The account needs permission to inspect project billing, enable APIs, create resources, grant Cloud SQL client permissions to the two service identities, deploy Cloud Run services and jobs, and grant access to specific secrets and the bucket. The launcher expects the Secret Manager API enabled and an existing secret containing the sending-only Resend key. Verify your sender domain with Resend first. Do not put secret values in chat or the source bundle.

The default topology incurs recurring costs from provisioning, even while private. It uses Cloud SQL PostgreSQL 17 Enterprise with one vCPU, 3.75 GiB RAM, 10 GB initial storage and point-in-time recovery, single-zone Basic Memorystore Redis 7.2 with 1 GiB and AUTH, versioned Cloud Storage, Artifact Registry, Secret Manager and Cloud Run with 1–3 instances, always-allocated CPU and 1 GiB RAM each. Check regional pricing, quotas, subnet policies and data residency. This configuration is single-region. Redis is on an isolated private VPC using AUTH without TLS. Cloud SQL uses Cloud Run's managed socket with no authorized external client networks configured. Review your organization's networking, high availability and encryption requirements before provisioning.

## Cloud Shell

Run these commands from Cloud Shell.

```bash
git clone https://github.com/nphase/relay.git
cd relay
read -r -p 'GCP project ID: ' GCP_PROJECT_ID
export GCP_PROJECT_ID
bash gcp/deploy.sh check
```

The check reads project identity, billing and enabled APIs. To deploy, use your chosen region, the verified sender address and only the name of the existing Secret Manager secret.

```bash
read -r -p 'GCP region: ' REGION
read -r -p 'Verified sender email: ' MAIL_FROM
read -r -p 'Resend secret name: ' RESEND_SECRET
export REGION MAIL_FROM RESEND_SECRET
bash gcp/deploy.sh deploy
```

The launcher builds with Docker, then asks you to type the exact project ID before provisioning. It uploads the image to the project's own Artifact Registry. Database passwords are generated during setup. Cloud Storage uses runtime service identity. The runtime cannot read the database administrator secret. The admin job's database secret access is removed after successful setup.

A private health check precedes the optional PUBLISH step. Publishing gives allUsers Cloud Run invoker access. Relay requires verified email for application data. Any visitor with a verifiable email can create a personal workspace. For a closed pilot, leave the service private and configure your preferred ingress and access controls before inviting people. Default OAuth client registrations are empty. Configure OAUTH_CLIENTS with approved exact callback URLs per README.md. Personal MCP keys work independently. Verify live sign-in, invitations, file access and WebSockets before using real customer data.

## If provisioning stops

Keep the printed prefix and gcp/*.prefix file. Do not repeat the deploy command blindly. Each invocation generates a new prefix. Inventory partially created resources and review Cloud Run logs. In particular check that the bootstrap identity has lost database secret access. Partial resources continue to incur charges. Never remove an existing service or database as a retry step. The included LAUNCH.md has recovery and operational guidance.

## Verification to date

The local Docker build, fresh PostgreSQL bootstrap and repeated setup, six Node tests including a mocked GCS adapter, and shell syntax checks passed. The CLI returned no active account. The GCP project, IAM, available quotas, DNS, production storage, Resend credentials and live deployment remain unverified.
