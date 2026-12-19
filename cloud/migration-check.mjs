import { store } from "../store.mjs";
import { migrate } from "./migrate.mjs";
import { infra } from "./infra.mjs";
import { projects } from "./projects.mjs";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import assert from "node:assert/strict";
const path = mkdtempSync(tmpdir() + "/relay-") + "/snapshot.sqlite";
const s = store(path),
  user = "owner@example.org";
s.provision(user, false);
s.mutate(user, "invite", {
  project: 1,
  email: "guest@example.org",
  role: "Viewer",
});
s.mutate(user, "card", {
  project: 1,
  card: {
    title: "Migrated",
    team: "General",
    status: 0,
    assignee: user,
    date: "",
    items: [],
    notes: "example",
  },
  uploads: [{ name: "file.txt", data: "YWJj" }],
});
s.db.close();
assert.deepEqual(await migrate(path, process.env), {
  projects: 1,
  files: 1,
  invites: 1,
});
assert.equal((await migrate(path, process.env)).alreadyImported, true);
const services = await infra(process.env);
try {
  const target = projects(services);
  const state = await target.state(user);
  const c = state.projects[0].cards[0];
  assert.equal(c.title, "Migrated");
  assert.equal(state.invites.length, 1);
  assert.equal(
    (await target.download(user, 1, c.id, c.files[0].id)).bytes.toString(),
    "abc",
  );
  assert.equal(
    (await target.mutate(user, "project", { project: 1, name: "Next" })).id,
    2,
  );
  console.log(
    "Verified migration, file bytes, invitation, idempotency and sequence",
  );
} finally {
  await services.close();
}
