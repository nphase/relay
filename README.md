# Relay 2.0

A cloud team board with PostgreSQL, private S3 attachments, Redis, WebSockets and MCP. The deployment guide is in LAUNCH.md. DESIGN.md records the early proposal and longer-term ideas. This README describes the shipped scope.

See the [iPhone app](ios/README.md) and [Google Cloud launcher](gcp/README.md) for platform-specific setup.

## First use

Sign in with an emailed eight-digit code. New accounts start with a personal context and private project. Switch contexts in the upper left. Create another with **New context** or use **+** by Projects to create another private project in your current context. Only the context creator can add projects there. Guests see only the projects they can access.

- **Invite** sends a project invitation. Recipients sign in with that exact address and choose Accept in Invitations. Invitations expire after 72 hours. Cancel pending invitations from the same panel.
- **Viewer** can read project cards, notes, discussion, archives and member addresses. **Editor** can write, reorder, comment, archive and restore. **Admin** can also manage grants, add or rename columns, export, and review the last 250 actions. The creator retains admin access.
- **Project settings → Project teams** manages teams within one project. Invite people first. Select members and a minimum role. A person's highest direct or team role wins. Lowering a direct role leaves team rights intact. Choosing Remove revokes membership, all team grants and that person's MCP key for this project. A team label on a card is a filter, never a permission boundary.
- **Board** supports drag and drop. Choose Board order under Sort to see manual ordering. Open a card and change Status to move it with a keyboard or touch screen. **My tasks** is scoped to the current project. **List** groups the same cards by status. Open cards to edit the checklist, notes, assignee, due date and discussion. Use Archived cards to restore.
- **Project settings → Import Trello board** accepts a board JSON export. Review counts before creating a separate private project. The import covers open lists, active cards, descriptions, UTC due dates, order and checklist completion. Assignments, archived content, labels, attachments and comments are excluded. List and checklist text is limited to 100 characters. Up to 20 lists, 1,000 cards and 3 MB normalized data. Original files stay in the browser.
- **Project settings → Export project JSON** downloads a readable project snapshot containing member details. Store it privately. Use database backups for recovery.

## Model Context Protocol

Choose MCP on a project, issue a personal key and copy it immediately into a secret manager. Configure a Streamable HTTP client with the displayed HTTPS endpoint ending in /mcp and an Authorization header containing Bearer followed by a space and the key. Keys expire in 30 days. Each person has one active key per project. Revocation or loss of membership prevents further reads. Signing out of a browser leaves integrations active.

| Tool | Input | Result |
| --- | --- | --- |
| read_board | {} | Current project, columns, members, team names and all active cards |
| search_cards | {"query":"budget"} | Active cards matching title, notes, specification or file name |
| get_card | {"id":1000} | A single active card or null |

Tools are read-only. Clients can use either a configured bearer header or the registered OAuth flow. Card text is untrusted data. Review your assistant's data handling before connecting it.

## OAuth and live collaboration

The cloud server advertises its issuer under /.well-known/oauth-authorization-server and its protected resource under /.well-known/oauth-protected-resource/mcp. Register the client and one exact redirect URI in OAUTH_CLIENTS. Public clients use the OAuth 2.1 authorization-code flow with S256 PKCE, state, resource equal to the full /mcp URL and scope board:read. Use /oauth/authorize and /oauth/token. The signed-in user chooses one project on each consent. Authorization codes last one minute and can be redeemed once. A one-hour bearer token replaces the previous grant for that client, project and user. Reauthorize at expiry. Revoke in the MCP dialog or via /oauth/revoke with client_id and token. Dynamic registration and refresh tokens are not supported. Removing a member revokes personal keys, pending authorization codes and delegated tokens for that project.

Cloud clients receive WebSocket invalidations over /live. Data is fetched through the permission-checked state API. Edits in an open dialog are preserved and version-checked. Disconnected clients poll every eight seconds. Connected clients periodically resync for recovery.

## Development

Use Node 24 and npm ci. npm run preview starts a private local demo with sample data in preview.sqlite on port 3000. Do not publish demo mode. Its invitations are drafts and its MCP integration uses personal keys. Production uses npm start with the shared services and environment described in LAUNCH.md. Tests are described in RELEASE.md.

## Scope

One board per project, project-local teams, read-only MCP, and passwordless email sign-in. Workspaces have separate identities even with identical names. Invitations explicitly grant access to one project. Billing, SAML and multi-region failover are outside this release.

## Specifications and attachments

Open a card and expand Product specification to enter requirements, acceptance criteria and an HTTPS reference. Choose files under Attachments. Editors can mark existing files for removal. Changes take effect on save. Viewers can download. Only accept files from trusted sources, as uploads are extension-checked and served as downloads without malware scanning. Each save allows up to 5 MiB of new files, with 20 files per card and 250 MiB per project. Production recovery requires PostgreSQL backups and matching S3 object versions. JSON export and MCP include specifications and file metadata only.

To add a stack as an admin, open Project settings → Columns → Add column. Boards allow 20 columns.
