import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { application } from "./server.mjs";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
async function setup(t) {
  const mail = [];
  const { app, db } = application({
    path: ":memory:",
    origin: "http://localhost",
    deliver: async (to, subject, text) => {
      if (to === "bounce@example.com") throw Error();
      mail.push({ to, subject, text });
    },
  });
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => {
    server.close();
    db.close();
  });
  const url = "http://127.0.0.1:" + server.address().port;
  function browser() {
    let cookie = "";
    return async (op, data, status = 200) => {
      const r = await fetch(url + "/api/" + op, {
        method: data ? "POST" : "GET",
        headers: { cookie, "content-type": "application/json" },
        body: data ? JSON.stringify(data) : undefined,
      });
      if (r.headers.has("set-cookie"))
        cookie = r.headers.get("set-cookie").split(";")[0];
      const body = await r.json();
      assert.equal(
        r.status,
        status,
        op + ": " + JSON.stringify(body).slice(0, 200),
      );
      return body;
    };
  }
  async function signin(email) {
    const b = browser();
    const { id } = await b("code", { email });
    const code = mail.at(-1).text.match(/\d{8}/)[0];
    await b("verify", { id, code });
    return b;
  }
  return { browser, signin, db, url, mail };
}
test("Authentication, single use codes, attempt limit, expiry and logout", async (t) => {
  const { browser, mail, db } = await setup(t),
    b = browser();
  await b("state", null, 401);
  const email = "alice@example.org";
  let { id } = await b("code", { email });
  const code = mail.at(-1).text.match(/\d{8}/)[0];
  for (let i = 0; i < 5; i++) await b("verify", { id, code: "bad" }, 401);
  await b("verify", { id, code }, 401);
  id = (await b("code", { email })).id;
  db.exec("UPDATE codes SET expires=0");
  await b("verify", { id, code }, 401);
  id = (await b("code", { email })).id;
  const args = { id, code: mail.at(-1).text.match(/\d{8}/)[0] };
  await b("verify", args);
  await b("verify", args, 401);
  await b("logout", {});
  await b("state", null, 401);
  await b("code", { email });
  await b("code", { email }, 429);
});
test("Invitations bind to verified identity and reject duplicates, cancellation, expiry and failed delivery", async (t) => {
  const { signin, mail, db } = await setup(t);
  const a = await signin("a@example.org"),
    b = await signin("b@example.org");
  const i = { project: 1, email: "B@example.org", role: "Viewer" };
  const { id } = await a("invite", i);
  assert.equal(mail.at(-1).to, "b@example.org");
  await a("invite", i, 409);
  await a("accept", { id }, 404);
  await a("cancel", { project: 1, id });
  await b("accept", { id }, 404);
  const exp = await a("invite", i);
  db.exec("UPDATE invites SET expires=0");
  await b("accept", { id: exp.id }, 404);
  await a("invite", { ...i, email: "bounce@example.com" }, 503);
  assert.equal((await a("state")).invites.length, 0);
});
test("Two accounts, private contexts, role enforcement, optimistic edits, MCP scope and immediate revocation", async (t) => {
  const { signin, url } = await setup(t);
  const a = await signin("owner@example.org"),
    email = "guest@example.org",
    b = await signin(email);
  const project = 1;
  await a("project", { project, name: "Restricted" });
  await a("project", {
    newContext: true,
    context: "Personal",
    name: "Also private",
  });
  const own = await a("state");
  assert.notEqual(own.projects[0].workspace, own.projects[2].workspace);
  const { id } = await a("invite", { project, email, role: "Viewer" });
  await b("accept", { id });
  await b("accept", { id }, 404);
  const guest = await b("state");
  assert.equal(guest.projects.length, 2);
  assert.equal(guest.projects[0].role, "Viewer");
  assert.equal(guest.projects[0].history, undefined);
  const card = {
    title: "Plan release",
    status: 0,
    team: "General",
    assignee: email,
    date: "",
    notes: "",
    items: [],
  };
  await b("card", { project, card }, 403);
  await b("team", { project, name: "Test" }, 403);
  await b("invite", { project, email, role: "Admin" }, 403);
  await b("connect", { project: 3 }, 403);
  await a("group", {
    project,
    name: "General",
    users: [email],
    role: "Editor",
  });
  await b("card", { project, card });
  const row = (await a("state")).projects[0].cards[0];
  await a("comment", { project, card: row, text: "Approved" });
  await b("card", { project, card: row }, 409);
  await b("member", { project, email, role: "Admin" }, 403);
  const { key } = await b("connect", { project });
  const client = new Client({ name: "relay-test", version: "1" });
  const transport = new StreamableHTTPClientTransport(new URL(url + "/mcp"), {
    requestInit: { headers: { Authorization: "Bearer " + key } },
  });
  await client.connect(transport);
  assert.equal((await client.listTools()).tools.length, 3);
  const call = async (name, args) =>
    JSON.parse(
      (await client.callTool({ name, arguments: args })).content[0].text,
    );
  const board = await call("read_board", { project: 3 });
  assert.equal(board.id, 1);
  assert.equal(board.history, undefined);
  assert.equal(
    (await call("get_card", { id: row.id })).comments[0].text,
    "Approved",
  );
  assert.equal((await call("search_cards", { query: "release" })).length, 1);
  await a("member", { project, email, role: "Remove" });
  await b("card", { project, card: row }, 403);
  await assert.rejects(client.listTools(), /401|Unauthorized/i);
  await client.close();
  assert.equal((await b("state")).projects.length, 1);
});
import trelloBoard from "./public/import.js";
test("Trello migration creates a new private board with ordered active cards only", async (t) => {
  const { signin } = await setup(t),
    a = await signin("admin@example.org");
  const board = trelloBoard({
    name: "Existing",
    lists: [{ id: "one", name: "Open" }],
    cards: [
      {
        id: "a",
        idList: "one",
        name: "Work",
        desc: "Text",
        due: "2026-03-04T00:00:00Z",
      },
      { idList: "one", closed: true },
    ],
    checklists: [
      { idCard: "a", checkItems: [{ name: "Review", state: "complete" }] },
    ],
  });
  const { id } = await a("import", { project: 1, ...board });
  const p = (await a("state")).projects.find((x) => x.id === id);
  assert.equal(p.cards.length, 1);
  assert.equal(p.cards[0].items[0].done, true);
  assert.equal(p.cards[0].date, "2026-03-04");
  assert.deepEqual(p.people, ["admin@example.org"]);
});
test("Specifications and files are versioned and restricted to members", async (t) => {
  const { signin, db } = await setup(t),
    a = await signin("a@example.org"),
    b = await signin("b@example.org");
  const project = 1,
    card = {
      title: "New board",
      status: 0,
      team: "General",
      assignee: "",
      date: "",
      notes: "",
      items: [],
      specification: {
        requirements: "Offline",
        acceptance: "Reopens",
        reference: "https://example.org/",
      },
    };
  const uploads = [
    { name: "board.md", data: Buffer.from("abc").toString("base64") },
  ];
  await a("card", { project, card, uploads });
  const stored = (await a("state")).projects[0].cards[0];
  assert.deepEqual(stored.specification, card.specification);
  const file = stored.files[0],
    url = "files/1/" + stored.id + "/" + file.id;
  await b(url, null, 403);
  await a(
    "card",
    {
      project,
      card: stored,
      remove: [file.id],
      uploads: [{ name: "bad.exe", data: "YWJj" }],
    },
    400,
  );
  assert.equal(db.prepare("SELECT count(*) n FROM files").get().n, 1);
  await a("card", { project, card: stored, remove: [file.id] });
  await a(url, null, 404);
  assert.equal(db.prepare("SELECT count(*) n FROM files").get().n, 0);
});
