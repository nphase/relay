import { test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { createHash, randomBytes } from "node:crypto";
import { WebSocket } from "ws";
import { infra } from "./infra.mjs";
import { cloud } from "./app.mjs";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
const origin = "http://127.0.0.1:3916",
  replica = "http://127.0.0.1:3918";
const redirect = "https://client.example.org/oauth";
const nonce = randomBytes(8).toString("hex");
test(
  "Two replicas, tenant isolation, concurrent edits, S3, live updates and OAuth",
  { timeout: 30000 },
  async (t) => {
    const backend = await infra(process.env);
    const mailbox = new Map();
    const options = {
      origin,
      clients: { client: { name: "Example", redirect } },
      deliver: async (to, _, text) => mailbox.set(to, text),
    };
    const a = await cloud(backend, options);
    const b = await cloud(await infra(process.env), options);
    t.after(() => Promise.all([a.close(), b.close()]));
    for (const [app, port] of [
      [a, 3916],
      [b, 3918],
    ]) {
      app.server.listen(port, "127.0.0.1");
      await once(app.server, "listening");
    }
    async function login(name) {
      const email = name + nonce + "@example.org";
      let cookie = "";
      const api = async (op, body, status = 200, base = origin) => {
        const r = await fetch(base + "/api/" + op, {
          headers: { cookie, origin, "Content-Type": "application/json" },
          method: body ? "POST" : "GET",
          body: body ? JSON.stringify(body) : undefined,
        });
        if (r.headers.has("set-cookie"))
          cookie = r.headers.get("set-cookie").split(";")[0];
        const data = r.headers.get("content-type")?.includes("json")
          ? await r.json()
          : await r.text();
        assert.equal(
          r.status,
          status,
          op + " " + JSON.stringify(data).slice(0, 200),
        );
        return data;
      };
      const { id } = await api("code", { email });
      const code = mailbox.get(email).match(/\d{8}/)[0];
      await api("verify", { id, code }, 200, replica);
      await api("verify", { id, code }, 401);
      const [p] = (await api("state")).projects;
      return { email, cookie, api, p };
    }
    const alice = await login("a"),
      bob = await login("b"),
      other = await login("c");
    const project = alice.p.id;
    assert.equal(
      (
        await backend.transaction(bob.email, (db) =>
          db.query("SELECT * FROM projects WHERE id=$1", [project]),
        )
      ).rowCount,
      0,
    );
    await bob.api("rename", { project, name: "Wrong" }, 404);
    const invitation = await alice.api("invite", {
      project,
      email: bob.email,
      role: "Editor",
    });
    await other.api("accept", invitation, 404);
    assert.equal((await bob.api("state")).inbox[0].name, alice.p.name);
    await bob.api("accept", invitation);
    const ws = new WebSocket(replica.replace("http", "ws") + "/live", {
      origin,
      headers: { cookie: bob.cookie },
    });
    t.after(() => ws.terminate());
    await once(ws, "message");
    const update = once(ws, "message", { signal: AbortSignal.timeout(4000) });
    const card = {
      title: "Draft",
      assignee: bob.email,
      status: 0,
      team: "General",
      items: [],
      date: "",
      notes: "",
    };
    await alice.api("card", {
      project,
      card,
      uploads: [
        { name: "spec.txt", data: Buffer.from("private").toString("base64") },
      ],
    });
    assert.equal(String((await update)[0]), "refresh");
    const board = async () =>
      (await bob.api("state", undefined, 200, replica)).projects.find(
        (x) => x.id === project,
      );
    const saved = (await board()).cards[0];
    const file = "files/" + project + "/" + saved.id + "/" + saved.files[0].id;
    assert.equal(await bob.api(file), "private");
    await other.api(file, undefined, 403);
    await alice.api("card", { project, card: { ...saved, title: "Launch" } });
    await bob.api("card", { project, card: saved }, 409, replica);
    assert.equal((await board()).cards[0].title, "Launch");
    const verifier = randomBytes(32).toString("base64url"),
      resource = origin + "/mcp";
    const q = new URLSearchParams({
      response_type: "code",
      client_id: "client",
      redirect_uri: redirect,
      state: nonce,
      code_challenge_method: "S256",
      code_challenge: createHash("sha256").update(verifier).digest("base64url"),
      resource,
      scope: "board:read",
    });
    const start = await fetch(origin + "/oauth/authorize?" + q, {
      redirect: "manual",
    });
    assert.equal(start.status, 303);
    const ticket = start.headers.get("location").split("=")[1];
    const consent = await bob.api("consent", { ticket, allow: true, project });
    const code = new URL(consent.location).searchParams.get("code");
    assert.equal(new URL(consent.location).searchParams.get("state"), nonce);
    const exchange = async (code_verifier) =>
      fetch(origin + "/oauth/token", {
        method: "POST",
        body: new URLSearchParams({
          grant_type: "authorization_code",
          code,
          code_verifier,
          client_id: "client",
          redirect_uri: redirect,
          resource,
        }),
      });
    assert.equal((await exchange("a".repeat(43))).status, 400);
    const grant = await (await exchange(verifier)).json();
    assert.ok(grant.access_token);
    assert.equal((await exchange(verifier)).status, 400);
    const client = new Client({ name: "test", version: "1" });
    const transport = new StreamableHTTPClientTransport(
      new URL(replica + "/mcp"),
      {
        requestInit: {
          headers: { Authorization: "Bearer " + grant.access_token },
        },
      },
    );
    await client.connect(transport);
    const answer = await client.callTool({
      name: "read_board",
      arguments: { project: other.p.id },
    });
    assert.equal(JSON.parse(answer.content[0].text).id, project);
    await alice.api("member", { project, email: bob.email, role: "Remove" });
    await assert.rejects(client.listTools(), /401|Unauthorized/i);
    await client.close();
    await bob.api(file, undefined, 403);
    assert.equal(await board(), undefined);
    const row = (await alice.api("state")).projects[0].cards[0];
    await alice.api("card", { project, card: row, remove: [row.files[0].id] });
    await backend.sweep();
    await alice.api(file, undefined, 404);
  },
);
