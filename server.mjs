import express from "express";
import { randomInt, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { web, mcp } from "./web.mjs";
import { store, hash, token, check, email, day } from "./store.mjs";
export function application({ path, demo = false, origin, deliver }) {
  const app = express(),
    s = store(path);
  const { run, get, transaction, authorize } = s;
  web(app, origin, demo);
  app.get("/healthz", (req, res) => res.json({ ok: !!get("SELECT 1") }));
  const secure = origin?.startsWith("https://"),
    cookieName = secure ? "__Host-relay" : "relay_v1";
  const options = {
    httpOnly: true,
    sameSite: "lax",
    secure: !!secure,
    path: "/",
  };
  function limit(bucket, max, ms) {
    const now = Date.now();
    const row = get("SELECT * FROM limits WHERE bucket=?", bucket);
    if (!row || row.expires <= now)
      run("INSERT OR REPLACE INTO limits VALUES(?,1,?)", bucket, now + ms);
    else {
      check(row.n < max, "Too many requests. Try again later.", 429);
      run("UPDATE limits SET n=n+1 WHERE bucket=?", bucket);
    }
  }
  function login(res, user) {
    const session = token();
    transaction(() => {
      if (!get("SELECT 1 FROM grants WHERE user=?", user))
        s.provision(user, demo);
      run(
        "INSERT INTO sessions VALUES(?,?,?)",
        hash(session),
        user,
        Date.now() + 7 * day,
      );
    });
    res.cookie(cookieName, session, { ...options, maxAge: 7 * day });
    return user;
  }
  app.use("/api", (req, res, next) => {
    res.set("Cache-Control", "no-store");
    if (
      req.method !== "GET" &&
      (!req.is("application/json") || !req.body || Array.isArray(req.body))
    )
      return res.sendStatus(415);
    const now = Date.now();
    for (const table of ["codes", "sessions", "limits", "invites", "keys"])
      run("DELETE FROM " + table + " WHERE expires<=?", now);
    const raw =
      req.headers.cookie
        ?.split("; ")
        .find((x) => x.startsWith(cookieName + "="))
        ?.split("=")[1] || "";
    req.session = hash(raw);
    req.user = get(
      "SELECT user FROM sessions WHERE digest=?",
      req.session,
    )?.user;
    if (demo && !req.user && req.path === "/state")
      req.user = login(res, "Demo " + token().slice(0, 12));
    next();
  });
  app.post("/api/code", async (req, res) => {
    check(!demo);
    const u = email(req.body.email);
    limit("mail:" + u, 4, 900000);
    limit("total", 200, 3600000);
    const code = String(randomInt(10000000, 100000000)),
      id = token();
    run(
      "INSERT INTO codes VALUES(?,?,?,0,?)",
      id,
      u,
      hash(id + code),
      Date.now() + 600000,
    );
    try {
      await deliver(
        u,
        "Sign in to Relay",
        "Your Relay sign-in code is " +
          code +
          ". It expires in 10 minutes. Do not share it.",
      );
    } catch {
      run("DELETE FROM codes WHERE id=?", id);
      check(false, "Email could not be sent. Please try again.", 503);
    }
    res.json({ id });
  });
  app.post("/api/verify", (req, res) => {
    check(!demo);
    const id = z.string().length(64).parse(req.body.id);
    const c = get("SELECT * FROM codes WHERE id=?", id);
    check(c && c.attempts < 5, "Request a new code.", 401);
    run("UPDATE codes SET attempts=attempts+1 WHERE id=?", id);
    check(
      timingSafeEqual(
        Buffer.from(c.digest),
        Buffer.from(hash(id + z.string().parse(req.body.code))),
      ),
      "Incorrect code.",
      401,
    );
    run("DELETE FROM codes WHERE email=?", c.email);
    login(res, c.email);
    res.json({});
  });
  app.use("/api", (req, res, next) => {
    check(req.user, "Sign in required", 401);
    next();
  });
  app.get("/api/files/:project/:card/:id", (req, res) => {
    const { project, card, id } = req.params;
    const file = s.download(req.user, Number(project), Number(card), id);
    res.attachment(file.name).type("application/octet-stream").send(file.bytes);
  });
  app.get("/api/state", (req, res) => res.json({ ...s.state(req.user), demo }));
  app.post("/api/logout", (req, res) => {
    run("DELETE FROM sessions WHERE digest=?", req.session);
    res.clearCookie(cookieName, options);
    res.json({});
  });
  app.post("/api/:op", async (req, res) => {
    const op = req.params.op;
    if (op === "invite") limit("invite:" + req.user, 30, 3600000);
    const result = transaction(() => s.mutate(req.user, op, req.body));
    if (op === "invite" && !demo) {
      try {
        await deliver(
          result.email,
          "You have a Relay project invitation",
          req.user +
            " invited you to join a project as " +
            result.role +
            ". Sign in with this email at " +
            origin +
            " and review Invitations within 72 hours. If unexpected, ignore this message.",
        );
      } catch {
        run("DELETE FROM invites WHERE id=?", result.id);
        check(
          false,
          "Delivery failed. Check your sender configuration and retry.",
          503,
        );
      }
    }
    res.json(result);
  });
  mcp(app, authorize);
  return { app, db: s.db };
}
