# Relay 2.0 deployment guide

This release runs multiple identical Node 24 replicas behind one HTTPS origin. It uses shared PostgreSQL, Redis and S3. The web app and MCP service listen on the same port. Browser sign-in and invitations use Resend. The private preview is a separate SQLite sandbox.

## Infrastructure

1. Provision PostgreSQL 17 in a private network. Use a dedicated database and a restricted login named relay_app. Create the login with your provider, or run the following in psql as the administrator. The password prompt keeps secrets out of command history. Restrict database and schema creation rights. Do not make relay_app the table owner or a member of an elevated role.

```sql
CREATE ROLE relay_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS;
\password relay_app
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
```

2. Provision a dedicated non-clustered Redis 7 instance for *one deployment*. Use private networking, authentication, TLS, persistence, noeviction and memory alerts. Do not share the Redis database or Pub/Sub namespace across staging and production. Login challenges, short-lived view caches, limits, WebSocket events and the BullMQ cleanup schedule use Redis.
3. Create a private, versioned S3 bucket with public access blocked and default encryption. Use a workload role with GetObject, PutObject, and DeleteObject on workspaces/* and ListBucket on the bucket for HeadBucket. Require TLS. For an alternate provider verify conditional PUT with If-None-Match, checksum handling, and path-style access. Preserve noncurrent versions through your recovery window. Uploads are forced downloads. Add malware scanning before accepting untrusted public files.
4. Verify the Resend sender and SPF/DKIM. Configure DNS, certificates and a reverse proxy forwarding Host, Origin and Authorization unchanged. Support WebSocket upgrades at /live with an idle timeout over 60 seconds. Disable caching of /api, /mcp, /oauth and /.well-known endpoints. Allow 8 MiB request bodies. Redact cookies, authorization headers, OAuth codes, query strings and request bodies. Apply edge limits to email, OAuth, WebSocket connections, MCP and upload routes. Anybody who can verify an email can create a personal workspace. For a closed beta, restrict ingress while preserving registered client access.

## Environment

Use your platform's secret manager. Values below are names only. Do not bundle credentials in images or client code.

| Variable | Use |
| --- | --- |
| ADMIN_URL | Schema and migration commands only. An independent PostgreSQL administrator URI. Never pass to the running server. |
| DATABASE_URL | PostgreSQL URI for relay_app. Use verified TLS and the provider CA. |
| REDIS_URL | Dedicated rediss URI with credentials. |
| AWS_REGION, S3_BUCKET | Region and private bucket. Set S3_ENDPOINT only for alternate providers. |
| AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY, AWS_SESSION_TOKEN | Optional when using workload identity. |
| APP_ORIGIN | Canonical HTTPS origin without trailing slash. |
| MAIL_FROM, RESEND_API_KEY | Verified sender and sending-only API key. |
| OAUTH_CLIENTS | JSON map of approved public clients. Set to {} to disable client registrations. |
| PORT | Defaults to 3000. |

Example registration using an exact HTTPS callback

```json
{"acme-desktop":{"name":"Acme desktop","redirect":"https://client.example.org/oauth/relay"}}
```

## Bootstrap and deploy

Use Node 24 from the source directory. Connect the migration runner to the new database as administrator. The schema command applies the idempotent DDL in cloud/schema.sql. Use a fresh database for the first deployment.

```sh
npm ci
npm run schema
```

For a new installation skip the import. For an existing installation use the offline procedure below **before starting the web servers**. In the runtime environment supply only runtime variables. Compose starts one non-root replica on host loopback and expects external managed services. For multiple replicas use the same image behind a load balancer. Budget up to 12 PostgreSQL connections per replica plus migration and operational headroom.

```sh
docker compose config --quiet
docker compose up --build --detach
curl --fail http://127.0.0.1:3000/healthz
```

For the prebuilt Linux amd64 image use docker load --input relay-2.0.0-linux-amd64.tar.gz and docker compose up --no-build --detach instead. Validate the archive checksums first. A platform deployment may run the image directly. Startup checks the restricted role, table visibility, Redis queue and bucket access. /healthz checks PostgreSQL and Redis. Monitor S3 and mail separately.

## Upgrade from 1.1

- Stop writes on the old instance. Preserve the original volume. Use DB=/path/to/old.sqlite node backup.mjs /protected/snapshot.sqlite for an integrity-checked standalone backup. Use a real production database. Demo users cannot migrate.
- With a **new empty database** and dedicated bucket, run the schema step and then npm run migrate -- /protected/snapshot.sqlite. The migration account needs access that bypasses row security for the offline import. Supply the S3 variables as well. The command preserves workspace and project identifiers, cards, roles, teams, activity and active invitations. It verifies all file bytes and resets identity sequences. It does not import sessions, codes or MCP credentials. Users sign in and reconnect clients.
- A successful rerun of an identical snapshot is a no-op. On failure the SQL transaction rolls back. Previously copied objects can remain. Retrying verifies them before reuse. Keep the bucket private and account for any orphaned objects before discarding a failed target.
- Compare counts and sample attachments. Before opening traffic, test the target without losing the source. To roll back before traffic, route to the paused 1.1 instance and resume writes. After new writes, reconcile or restore the new system separately. Do not point 1.1 at PostgreSQL.

## Go-live checks and operations

- Verify public TLS, 401 for anonymous /api/state and /mcp, setting of Secure HttpOnly cookies, OAuth metadata and log redaction. Verify delivery to two controlled mailboxes and test accepting and canceling an invitation. Confirm an unrelated tenant cannot read their card or file.
- Exercise the intended external MCP client and revoke its project access. Test WebSocket updates across two replicas and terminate one to test recovery. Validate attachment size and storage limits, object deletion, email failure reporting and recovery using the actual providers.
- Configure database point-in-time recovery and encrypted object version retention. Test restoration into an isolated environment with a separate bucket and Redis. Match file versions to the restored database. Before reopening, review membership and invalidate sessions, credentials, oauth_codes and pending invites. Review object_gc before restarting workers. A fresh Redis resets login and consent challenges and all cached state.
- Alert on non-2xx error rates, mail delivery failures, database pool saturation, object_gc backlog, Redis memory and worker failures. Measure response size, memory and latency with representative project counts. A project is one JSONB aggregate and edits serialize within it. The state API returns every accessible board. No load or availability SLO has been established.
- Agree on data region, deletion and retention policies, support, incident response, abuse handling and security review before a public launch. No production service or DNS has been provisioned by this package.
