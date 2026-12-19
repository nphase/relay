import { infra } from "./infra.mjs";
import { projects } from "./projects.mjs";
import { token } from "../domain.mjs";
import assert from "node:assert/strict";
const services = await infra(process.env);
try {
  const api = projects(services);
  const actor = token().slice(0, 20) + "@example.org";
  const { id: project } = await api.mutate(actor, "project", {
    newContext: true,
    name: "Parallel writes",
    context: "Concurrency",
  });
  const card = {
    title: "Plan",
    team: "General",
    status: 0,
    date: "",
    assignee: actor,
    items: [],
    notes: "",
  };
  await Promise.all(
    Array.from({ length: 24 }, (_, i) =>
      api.mutate(actor, "card", {
        project,
        card: { ...card, title: "Task " + i },
      }),
    ),
  );
  const board = async () => (await api.state(actor)).projects[0];
  const saved = (await board()).cards;
  assert.equal(new Set(saved.map((c) => c.id)).size, 24);
  const results = await Promise.allSettled(
    Array.from({ length: 12 }, (_, i) =>
      api.mutate(actor, "card", {
        project,
        card: { ...saved[0], title: "Edit " + i },
      }),
    ),
  );
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
  assert.equal(results.filter((r) => r.reason?.status === 409).length, 11);
  assert.equal((await board()).cards[0].version, 2);
  const limits = await Promise.allSettled(
    Array.from({ length: 12 }, () => services.limit("test:" + actor, 4, 30)),
  );
  assert.equal(limits.filter((x) => x.reason?.status === 429).length, 8);
  console.log(
    "24 concurrent creates, 12 competing edits and atomic Redis limits passed",
  );
} finally {
  await services.close();
}
