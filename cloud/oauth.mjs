import express from "express";
import { createHash } from "node:crypto";
import { z } from "zod";
import { check, access, hash, token } from "../domain.mjs";
import { locked } from "./projects.mjs";
const clientSchema = z.record(
  z.string().regex(/^[A-Za-z0-9._-]{1,120}$/),
  z.object({
    name: z.string().min(1).max(100),
    redirect: z.url().refine((value) => {
      const u = new URL(value);
      return (
        !u.username &&
        !u.password &&
        !u.hash &&
        (u.protocol === "https:" ||
          (u.protocol === "http:" &&
            ["127.0.0.1", "[::1]"].includes(u.hostname)))
      );
    }),
  }),
);
const scope = "board:read";
export function oauth(
  app,
  { origin, clients, transaction, pool, redis, limit, session },
) {
  const registry = clientSchema.parse(clients);
  check(!Object.hasOwn(registry, "personal"));
  const resource = origin + "/mcp";
  const metadata = {
    resource,
    authorization_servers: [origin],
    scopes_supported: [scope],
    bearer_methods_supported: ["header"],
  };
  app.get(
    [
      "/.well-known/oauth-protected-resource/mcp",
      "/.well-known/oauth-protected-resource",
    ],
    (_, res) => res.json(metadata),
  );
  app.get("/.well-known/oauth-authorization-server", (_, res) =>
    res.json({
      issuer: origin,
      authorization_endpoint: origin + "/oauth/authorize",
      token_endpoint: origin + "/oauth/token",
      revocation_endpoint: origin + "/oauth/revoke",
      response_types_supported: ["code"],
      grant_types_supported: ["authorization_code"],
      code_challenge_methods_supported: ["S256"],
      token_endpoint_auth_methods_supported: ["none"],
      scopes_supported: [scope],
    }),
  );
  app.use("/oauth", (req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });
  app.get("/oauth/authorize", async (req, res) => {
    const q = z
      .object({
        response_type: z.literal("code"),
        client_id: z.string(),
        redirect_uri: z.string(),
        code_challenge_method: z.literal("S256"),
        code_challenge: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
        state: z.string().min(1).max(1024),
        resource: z.literal(resource),
        scope: z.literal(scope).default(scope),
      })
      .parse(req.query);
    check(
      Object.hasOwn(registry, q.client_id) &&
        registry[q.client_id].redirect === q.redirect_uri,
      "Unknown client or callback",
      400,
    );
    const ticket = token();
    await redis.set("consent:" + hash(ticket), JSON.stringify(q), { EX: 600 });
    res.redirect(303, "/#consent=" + ticket);
  });
  app.get("/api/consent/:ticket", session, async (req, res) => {
    const q = JSON.parse(await redis.get("consent:" + hash(req.params.ticket)));
    check(q, "Consent request expired", 400);
    res.json({ name: registry[q.client_id].name, redirect: q.redirect_uri });
  });
  app.post("/api/consent", session, async (req, res) => {
    check(req.is("application/json") && req.headers.origin === origin);
    const q = JSON.parse(
      await redis.getDel("consent:" + hash(z.string().parse(req.body.ticket))),
    );
    check(q, "Consent request expired", 400);
    const callback = new URL(q.redirect_uri);
    callback.searchParams.set("state", q.state);
    callback.searchParams.set("iss", origin);
    if (req.body.allow === true) {
      const code = token();
      await transaction(req.user, async (db) => {
        const p = await locked(db, req.body.project);
        check(access(p, req.user));
        await db.query("INSERT INTO oauth_codes VALUES($1,$2,$3,$4,$5,$6,$7)", [
          hash(code),
          req.user,
          p.id,
          q.client_id,
          q.code_challenge,
          q.redirect_uri,
          Date.now() + 60000,
        ]);
      });
      callback.searchParams.set("code", code);
    } else callback.searchParams.set("error", "access_denied");
    res.json({ location: callback.href });
  });
  app.use("/oauth", express.urlencoded({ extended: false, limit: "8kb" }));
  app.post("/oauth/token", async (req, res) => {
    const b = req.body;
    if (
      !req.is("application/x-www-form-urlencoded") ||
      !b ||
      b.grant_type !== "authorization_code" ||
      b.resource !== resource ||
      !Object.hasOwn(registry, b.client_id) ||
      registry[b.client_id].redirect !== b.redirect_uri ||
      typeof b.code !== "string" ||
      typeof b.code_verifier !== "string" ||
      !/^[a-zA-Z0-9._~-]{43,128}$/.test(b.code_verifier)
    )
      return res.status(400).json({ error: "invalid_request" });
    await limit("exchange:" + b.client_id, 300, 60);
    const challenge = createHash("sha256")
      .update(b.code_verifier)
      .digest("base64url");
    const digest = hash(b.code);
    const {
      rows: [row],
    } = await pool.query(
      "SELECT actor,project FROM oauth_codes WHERE digest=$1 AND client=$2 AND redirect=$3 AND challenge=$4 AND expires>$5",
      [digest, b.client_id, b.redirect_uri, challenge, Date.now()],
    );
    if (!row) return res.status(400).json({ error: "invalid_grant" });
    const key = token();
    const success = await transaction(row.actor, async (db) => {
      const p = await locked(db, row.project);
      if (
        !access(p, row.actor) ||
        !(
          await db.query(
            "DELETE FROM oauth_codes WHERE digest=$1 AND expires>$2",
            [digest, Date.now()],
          )
        ).rowCount
      )
        return false;
      await db.query(
        "INSERT INTO credentials VALUES($1,$2,$3,$4,$5) ON CONFLICT(actor,project,client) DO UPDATE SET digest=EXCLUDED.digest,expires=EXCLUDED.expires",
        [hash(key), row.actor, row.project, b.client_id, Date.now() + 3600000],
      );
      return true;
    });
    if (!success) return res.status(400).json({ error: "invalid_grant" });
    res.json({
      access_token: key,
      scope,
      token_type: "Bearer",
      expires_in: 3600,
    });
  });
  app.post("/oauth/revoke", async (req, res) => {
    const b = req.body;
    if (
      !req.is("application/x-www-form-urlencoded") ||
      typeof b?.token !== "string" ||
      !Object.hasOwn(registry, b.client_id)
    )
      return res.status(400).json({ error: "invalid_request" });
    await pool.query("DELETE FROM credentials WHERE digest=$1 AND client=$2", [
      hash(b.token),
      b.client_id,
    ]);
    res.status(200).end();
  });
}
