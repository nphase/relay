# Relay 2.0 verification

Tested with Node 24, PostgreSQL 17, Redis 7, a local Moto S3 service, Python Playwright, Chromium and a non-root Linux amd64 Docker image. The cloud tests used isolated databases, a test mailbox and generated accounts.

| Coverage | Observed result |
| --- | --- |
| Existing SQLite and MCP tests | Five suites passed, including sessions, invitations, access, files and Trello migration |
| PostgreSQL isolation | A non-member saw no protected row even on a direct SQL query under their application identity |
| Two application instances | Sign-in crossed replicas. A Redis notification reached a WebSocket on the other server. A stale card edit returned 409 |
| Parallel writes | All 24 creates persisted. Exactly one of 12 edits against one version succeeded. The other 11 returned 409 |
| Redis | The shared limit admitted four of twelve concurrent requests. The scheduled BullMQ worker removed an expired test object |
| S3 | Attachment bytes survived upload and download. A third account and a removed guest could not fetch the file |
| OAuth | Denial and approval in Chromium, project selection, S256 verification, rejection of wrong verifier and replay, token exchange and UI revocation passed |
| MCP | An actual SDK client read only the consented board, including when another project was requested. Membership removal invalidated the bearer token |
| Migration | Imported one project, an active invitation and file, compared file contents, reran safely and confirmed subsequent ID allocation |
| Browser | Owner and guest workflows, read-only view, permission promotion, file download, archiving, restoration and sign-out passed. The private preview smoke test also passed |
| Release image | Production dependencies audited with no known vulnerabilities reported. The restricted, read-only container served health, UI and metadata, and rejected an anonymous state request |

The concurrency checks are functional tests. They do not establish throughput, capacity, latency or availability guarantees. No managed provider, production customer database, live sender, DNS, production TLS proxy, external OAuth client registration or disaster recovery system was changed. Verify those in the target environment before accepting customers.

## Reproducing the checks

Use disposable services and a separate, empty bucket. Never run these fixtures against customer systems. Install dependencies with npm ci. Supply the connection settings in LAUNCH.md to the test process and create the schema first. The tests generate accounts and objects and may run cleanup jobs. The browser fixtures use loopback ports 3916–3918 and a test mailbox. Do not expose them. Browser tests require Python Playwright and /usr/bin/chromium.

```sh
npm test
npm run test:cloud
node cloud/concurrency-check.mjs
node cloud/worker-check.mjs
RELAY_FIXTURE=cloud/fixture.mjs RUN_ID=$(date +%s) python production_test.py
python cloud/consent_test.py
```

For the migration test, create a second empty PostgreSQL database with the schema, use its ADMIN_URL and DATABASE_URL, and run node cloud/migration-check.mjs. For the private demo smoke test run npm run preview and use python smoke.py in a second terminal.
