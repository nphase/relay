import express from "express";
import { createServer } from "node:http";
import { randomInt } from "node:crypto";
import { z } from "zod";
import { web, mcp } from "../web.mjs";
import { check, token, hash, day, email } from "../domain.mjs";
import { projects } from "./projects.mjs";
import { live } from "./live.mjs";
import { oauth } from "./oauth.mjs";
export async function cloud(infra, { origin, deliver, clients = {} }) {
  const { pool, redis, transaction, limit, s3 } = infra;
  const store = projects(infra);
  const app = express();
  const server = createServer(app);
  web(app, origin);
  const secure = origin.startsWith("https://"),
    cookie = secure ? "__Host-relay" : "relay_dev",
    options = { secure, httpOnly: true, sameSite: "lax", path: "/" };
  async function identity(req) {
    const raw = req.headers.cookie
      ?.split(/;\s*/)
      .find((x) => x.startsWith(cookie + "="))
      ?.split("=")[1];
    if (!raw) return;
    req.session = hash(raw);
    return (
      await pool.query(
        "SELECT actor FROM sessions WHERE digest=$1 AND expires>$2",
        [req.session, Date.now()],
      )
    ).rows[0]?.actor;
  }
  async function session(req, res, next) {
    req.user = await identity(req);
    check(req.user, "Sign in required", 401);
    next();
  }
  app.get("/healthz", async (req, res) => {
    await Promise.all([pool.query("SELECT 1"), redis.ping()]);
    res.json({ ok: true });
  });
  app.use(["/api", "/mcp"], (req, res, next) => {
    res.set("Cache-Control", "no-store");
    if (
      req.method === "POST" &&
      (!req.is("application/json") || !req.body || Array.isArray(req.body))
    )
      return res.sendStatus(415);
    next();
  });
  app.post("/api/code", async (req, res) => {
    const user = email(req.body.email);
    await limit("email:" + user, 4, 900);
    await limit("total-mail", 1000, 3600);
    const code = String(randomInt(10000000, 100000000)),
      id = token(),
      key = "login:" + hash(id);
    await redis.set(key, JSON.stringify({ user, digest: hash(id + code) }), {
      EX: 600,
    });
    try {
      await deliver(
        user,
        "Sign in to Relay",
        "Your Relay sign-in code is " +
          code +
          ". It expires in 10 minutes. Do not share it.",
      );
    } catch {
      await redis.del(key);
      check(false, "Email could not be sent.", 503);
    }
    res.json({ id });
  });
  app.post("/api/verify", async (req, res) => {
    const { id, code } = z
      .object({ id: z.string().length(64), code: z.string().max(20) })
      .parse(req.body);
    const key = "login:" + hash(id);
    const user = await redis.eval(
      `local value=redis.call('GET',KEYS[1])
 if not value then return '' end
 local c=cjson.decode(value)
 if c.digest==ARGV[1] then redis.call('DEL',KEYS[1]);return c.user end
 c.attempts=(c.attempts or 0)+1
 if c.attempts>=5 then redis.call('DEL',KEYS[1]) else redis.call('SET',KEYS[1],cjson.encode(c),'KEEPTTL') end
 return ''`,
      { keys: [key], arguments: [hash(id + code)] },
    );
    check(user, "Incorrect or expired code.", 401);
    const raw = token();
    await transaction(user, async (db) => {
      await store.provision(db, user);
      await db.query("INSERT INTO sessions VALUES($1,$2,$3)", [
        hash(raw),
        user,
        Date.now() + 7 * day,
      ]);
    });
    res.cookie(cookie, raw, { ...options, maxAge: 7 * day });
    res.json({});
  });
  oauth(app, { ...infra, origin, clients, session });
  app.use("/api", session);
  app.get("/api/state", async (req, res) =>
    res.json(await store.state(req.user)),
  );
  app.post("/api/logout", async (req, res) => {
    await pool.query("DELETE FROM sessions WHERE digest=$1", [req.session]);
    res.clearCookie(cookie, options);
    res.json({});
  });
  app.get("/api/files/:project/:card/:id", async (req, res) => {
    const { project, card, id } = req.params;
    const file = await store.download(
      req.user,
      Number(project),
      Number(card),
      id,
    );
    res.attachment(file.name).type("application/octet-stream").send(file.bytes);
  });
  app.post("/api/:op", async (req, res) => {
    const { op } = req.params;
    await limit("write:" + req.user, 180, 60);
    if (op === "invite") await limit("invite:" + req.user, 30, 3600);
    const result = await store.mutate(req.user, op, req.body);
    if (op === "invite") {
      try {
        await deliver(
          result.email,
          "You have a Relay project invitation",
          req.user +
            " invited you to join a project as " +
            result.role +
            ". Sign in at " +
            origin +
            " with this email to review Invitations within 72 hours.",
        );
      } catch {
        await store.mutate(req.user, "cancel", {
          project: req.body.project,
          id: result.id,
        });
        check(false, "Invitation delivery failed.", 503);
      }
    }
    res.json(result);
  });
  mcp(app, store.authorize, origin);
  const closeSockets = await live(server, { redis, origin, identity });
  return {
    server,
    async close() {
      await closeSockets();
      await new Promise((resolve) => server.close(resolve));
      await infra.close();
    },
  };
}
