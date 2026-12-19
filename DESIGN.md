# Relay • Product and architecture proposal
> Historical design proposal. See README.md and LAUNCH.md for the implemented v1 scope, storage choice and deployment controls.

**Working name, first design.** Relay lets a person manage work for several organizations, with a clear boundary around what each colleague or AI assistant can see. A project starts with a familiar board. People can switch to a list without losing their current filter.

## A first user journey

Alex manages a Northstar launch and a separate client portal. In Northstar, Alex creates a launch project, grants Design and Engineering editing rights, and invites a freelance writer as a project viewer. The writer sees the launch board and its cards, including their notes. The writer cannot browse the company's other projects or its directory. Moving a card from Design to Engineering changes who is responsible. It leaves access unchanged.

Alex connects an assistant to the launch project and asks which cards are in review. The assistant lists those cards with links. Asking about the client portal requires an explicit switch and a separate authorization. Revoking Alex's launch membership removes the assistant's access on its next request.

## Context and navigation

- A context is a personal, company or client workspace. Identity spans contexts. Membership, teams, search and assistant access stay inside the selected one.
- A project belongs to one context. A team belongs to one context and can participate in many projects. People can join several teams. A card can have a responsible team and an individual assignee.
- Each project starts with one board and four lists. Preserve stable card IDs across moves. Add custom lists and multiple boards in the next iteration.
- Keep the active context and project visible on every screen. Deep links recheck access. For a guest, show only authorized projects and the people needed for collaboration.
- In production, My tasks should span authorized projects in the current context. An optional saved view can narrow by team, due date or label. A cross-context inbox needs a separate privacy decision.

## Access model

Use private projects by default. A workspace member has no automatic project access. Owners manage workspace configuration, membership and recovery. Audited recovery can appoint a project admin. Team leads manage team membership, a sensitive operation because it can grant project access.

| Capability | Viewer | Editor | Project admin |
| --- | --- | --- | --- |
| Read project and cards | Yes | Yes | Yes |
| Create, edit, assign and move cards | No | Yes | Yes |
| Manage lists and archive boards | No | No | Yes |
| Invite people or teams, change roles and revoke grants | No | No | Yes |

Effective role is the highest active direct or team grant within the project. Removing one grant may leave another. Show the sources and remaining rights before confirming removal. Context suspension overrides all grants. Protect the last administrator. Team assignment and filters never authorize reads. For confidential cards use a separate private project in version one.

### Email invitations

1. An admin chooses project, email and role. Show the full scope and whether an existing team grant already provides access. Check authorization server-side and rate-limit sends.
2. Store a pending invitation with a random 256-bit secret digest, intended verified email, scope, role, issuer and 72-hour expiry. Queue the transactional email through an encrypted outbox. Redact secrets from logs and analytics. Resending rotates the secret.
3. Opening the link shows a confirmation page. Email scanners cannot consume it. Require sign-in and a matching verified email. On an explicit POST, lock the record, check expiration, revocation, inviter authority and target context again, then create the grant, mark accepted and audit in one transaction. Reject replay and wrong-account acceptance.
4. Admins can cancel pending invites or revoke active access. Invalidate affected subscriptions, caches and assistant authorizations. Send no card content in an invitation.

## Cloud deployment

Start with one stateless Node application serving the web interface, HTTP API and MCP endpoint behind managed TLS. Both interfaces call the same authorization and domain services. Run a separate worker for email, file scanning and notifications. Use managed PostgreSQL with point-in-time recovery, private object storage with short-lived download links, and a managed identity provider supporting verified email and OIDC. Start in one region chosen for customer data residency. Test restores before onboarding customers.

| Domain | Primary records and invariants |
| --- | --- |
| Identity | users, verified_emails, contexts, memberships with active or suspended status |
| Access | teams, team_members, projects, project_grants, invitations, oauth_grants, audit_events |
| Work | boards, lists, cards with rank and version, checklist_items, comments, attachments |
| Delivery | outbox_events with idempotency keys and bounded retries |

Carry context_id on tenant records and enforce matching composite foreign keys. Add PostgreSQL row-level security using transaction-local identity and tenant values. Derive the context from authenticated grants and resource ownership. Reject forged IDs across both web and MCP. Perform version-checked moves in a transaction and return a conflict on stale edits. Publish committed changes to authorized subscribers using server-sent events. Recheck access after membership changes. Store only identifiers and relevant changes in audit logs.

## Model Context Protocol

Use Streamable HTTP at /mcp. Production clients use OAuth with PKCE, audience-bound tokens and short lifetimes. Limit each connection to selected projects in one context. Intersect delegated scopes with live membership on every call. Return structured data, canonical IDs, source links and pagination. Treat card text as untrusted content. Do not fetch arbitrary URLs from cards.

| Release | Tools | Guardrail |
| --- | --- | --- |
| Prototype | read_board | One revocable bearer key per project, read only |
| Pilot | list_projects, search_cards, get_card, read_board | Authorized projects only, explicit context and result limits |
| Later | create_card, update_card, move_card | Opt-in write scope, editor role, expected version and idempotency key |

Keep invitation, permission and deletion tools outside the initial MCP surface. Show assistant actions in the activity stream with the human identity and client name.

## Delivery sequence

1. **Identity and isolation.** Replace demo sessions with verified accounts and PostgreSQL. Build real teams, grants and transactional email acceptance. Test two users and two contexts, including mixed grants, expiry, cancellation, concurrent redemption and revocation.
2. **Collaborative board.** Add custom lists, reordering, comments, attachments, activity history and live updates. Test simultaneous edits, keyboard moves and reconnects. Add Trello JSON import with a dry run, user mapping, duplicate detection and an exception report. Leave imported invitations unsent.
3. **Assistant pilot.** Add OAuth and searchable read tools. Verify web and MCP see identical cards for a given user. Test hostile card content, stolen or expired tokens and removal during a session. Add writes only after the read pilot.
4. **Operations.** Verify backups, retention, tenant export and deletion, accessibility, audit review, latency and cost under representative load.

## Decisions for the first pilot

Confirm whether context means an organization boundary or a saved working view. The proposal supports both concepts separately. Decide whether external guests need narrower visibility than an entire project, whether teams must span organizations, and which identity provider, region and email sender are available. These choices affect the data model and rollout.
