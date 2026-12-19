import { randomBytes, createHash } from "node:crypto";

import { z } from "zod";
export const token = () => randomBytes(32).toString("hex");
export const hash = (s) => createHash("sha256").update(s).digest("hex");
export const day = 86400000;
export function check(value, message = "Access denied", status = 403) {
  if (!value) throw Object.assign(Error(message), { status });
}
export const email = (s) =>
  z.email().max(254).parse(String(s).trim().toLowerCase());
const name = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .regex(/^[^\x00-\x1f]+$/);
const role = z.enum(["Viewer", "Editor", "Admin"]);
const levels = ["", "Viewer", "Editor", "Admin"];
const card = z.object({
  title: name,
  status: z.number().int().nonnegative(),
  team: name,
  assignee: z.string(),
  specification: z
    .object({
      requirements: z.string().max(20000),
      acceptance: z.string().max(10000),
      reference: z.union([
        z.literal(""),
        z.url({ protocol: /^https$/ }).max(2048),
      ]),
    })
    .optional(),
  notes: z.string().max(10000),
  items: z.array(z.object({ text: name, done: z.boolean() })).max(100),
  date: z.union([z.iso.date(), z.literal("")]),
});
export const access = (p, user) =>
  levels[
    Math.max(
      levels.indexOf(Object.hasOwn(p.members, user) ? p.members[user] : ""),
      ...p.groups
        .filter((g) => g.users.includes(user))
        .map((g) => levels.indexOf(g.role)),
    )
  ];
const admin = (p, user) => access(p, user) === "Admin";
function projectView(p, user) {
  const people = [
    ...new Set([
      ...Object.keys(p.members),
      ...p.groups.flatMap((g) => g.users),
    ]),
  ];
  const cards = p.cards.map((c) => ({
    ...c,
    assignee: people.includes(c.assignee) ? c.assignee : "",
    person: people.indexOf(c.assignee),
  }));
  return {
    id: p.id,
    name: p.name,
    context: p.context,
    workspace: p.workspace,
    owner: p.owner === user,
    role: access(p, user),
    teams: p.groups.map((g) => g.name),
    columns: p.columns,
    people,
    cards,
    ...(admin(p, user)
      ? {
          members: p.members,
          groups: p.groups,
          history: p.history,
          creator: p.owner,
        }
      : {}),
  };
}
export function newProject(id, user, context, title, workspace, sample) {
  const p = {
    id,
    context: name.parse(context),
    name: name.parse(title),
    workspace,
    owner: user,
    members: { [user]: "Admin" },
    history: [],
    groups: (sample?.teams || ["General"]).map((name) => ({
      name,
      users: [],
      role: "Viewer",
    })),
    columns: ["To do", "In progress", "In review", "Done"],
    cards: [],
    next: 1000,
  };
  return p;
}
export function editCard(p, user, op, b, fileId = token) {
  let detail = "",
    result = {};
  const deleted = [],
    added = [],
    level = access(p, user);
  check(level);
  check(level !== "Viewer");
  const input = b.card;
  const c = input.id ? p.cards.find((x) => x.id === input.id) : null;
  check(c || (!input.id && op === "card"), "Card unavailable", 404);
  if (c)
    check(
      input.version === c.version,
      "Card changed. Close and reopen for the latest version.",
      409,
    );
  if (op === "card") {
    const fields = card.parse(input);
    check(
      fields.status < p.columns.length &&
        p.groups.some((g) => g.name === fields.team) &&
        (!fields.assignee || access(p, fields.assignee)),
      "Invalid column, team or assignee",
      400,
    );
    const row = c || { id: p.next++, comments: [], version: 0 };
    if (!c) p.cards.push(row);
    Object.assign(row, fields);
    const remove = z
      .array(z.string())
      .max(20)
      .parse(b.remove ?? []);
    const uploads = z
      .array(
        z.object({
          name: z
            .string()
            .trim()
            .min(1)
            .max(180)
            .regex(
              /^[^\x00-\x1f\/\\]+\.(pdf|docx|xlsx|pptx|txt|md|csv|png|jpe?g|webp)$/i,
            ),
          data: z.base64(),
        }),
      )
      .max(20)
      .parse(b.uploads ?? []);
    row.files = (row.files || []).filter((file) => {
      if (!remove.includes(file.id)) return true;
      deleted.push(file.id);
      return false;
    });
    check(
      row.files.length + uploads.length <= 20,
      "Maximum of 20 files per card",
      400,
    );
    let size = 0;
    for (const file of uploads) {
      const bytes = Buffer.from(file.data, "base64");
      size += bytes.length;
      check(
        bytes.length && size <= 5 * 1024 * 1024,
        "Select nonempty files totaling up to 5 MB per save.",
        400,
      );
      const id = fileId();
      added.push({ id, card: row.id, bytes });
      row.files.push({
        id,
        name: file.name,
        size: bytes.length,
        by: user,
        at: Date.now(),
      });
    }
    if (size)
      check(
        p.cards.reduce(
          (sum, c) => sum + (c.files || []).reduce((n, f) => n + f.size, 0),
          0,
        ) <=
          250 * 1024 * 1024,
        "Project file limit is 250 MB",
        400,
      );
    row.version++;
    result = { id: row.id };
  } else {
    if (op === "comment")
      c.comments.push({
        user,
        at: Date.now(),
        text: z.string().trim().min(1).max(4000).parse(b.text),
      });
    if (op === "archive") c.archived = z.boolean().parse(b.archived);
    if (op === "move") {
      c.status = z
        .number()
        .int()
        .min(0)
        .max(p.columns.length - 1)
        .parse(b.status);
      p.cards.splice(p.cards.indexOf(c), 1);
      const index = p.cards.findIndex(
        (x) => x.id === b.before && x.status === c.status,
      );
      p.cards.splice(index < 0 ? p.cards.length : index, 0, c);
    }
    c.version++;
  }
  detail = String(c?.id || result.id);
  return { detail, result, deleted, added };
}
export function editProject(p, user, op, b) {
  check(admin(p, user));
  let detail = "";
  switch (op) {
    case "rename":
      p.name = name.parse(b.name);
      break;
    case "column": {
      const title = name.parse(b.name);
      check(!p.columns.includes(title), "Column already exists", 409);
      if (b.index === undefined) {
        check(p.columns.length < 20);
        p.columns.push(title);
      } else
        p.columns[
          z
            .number()
            .int()
            .min(0)
            .max(p.columns.length - 1)
            .parse(b.index)
        ] = title;
      break;
    }
    case "team": {
      const title = name.parse(b.name);
      check(
        !p.groups.some((g) => g.name === title),
        "Team already exists",
        409,
      );
      p.groups.push({ name: title, users: [], role: "Viewer" });
      break;
    }
    case "group": {
      const g = p.groups.find((g) => g.name === b.name);
      check(g);
      const users = z.array(z.string()).parse(b.users);
      check(users.every((u) => projectView(p, user).people.includes(u)));
      g.users = [...new Set(users)];
      g.role = role.parse(b.role);
      detail = g.name;
      break;
    }
    case "member": {
      const u = z.string().parse(b.email);
      check(
        u !== p.owner && u !== user && projectView(p, user).people.includes(u),
      );
      if (b.role === "Remove") {
        delete p.members[u];
        for (const g of p.groups) g.users = g.users.filter((x) => x !== u);
        for (const c of p.cards)
          if (c.assignee === u) {
            c.assignee = "";
            c.version++;
          }
      } else p.members[u] = role.parse(b.role);
      detail = u + " " + b.role;
      break;
    }
    default:
      check(false, "Unknown action", 404);
  }
  return detail;
}
export { name, role, card, admin, projectView };
