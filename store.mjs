import { DatabaseSync } from "node:sqlite";
import { seed } from "./seed.mjs";
import { z } from "zod";
import {
  name,
  role,
  card,
  admin,
  projectView,
  access,
  check,
  token,
  hash,
  day,
  email,
  newProject,
  editCard,
  editProject,
} from "./domain.mjs";
export { hash, token, day, email, access, check };
export function store(path) {
  const db = new DatabaseSync(path);
  db.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=5000;
 CREATE TABLE IF NOT EXISTS projects(id INTEGER PRIMARY KEY AUTOINCREMENT, data TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS files(id TEXT PRIMARY KEY,project INTEGER,card INTEGER,bytes BLOB);
 CREATE INDEX IF NOT EXISTS files_project ON files(project);
 CREATE TABLE IF NOT EXISTS grants(project INTEGER, user TEXT, PRIMARY KEY(user,project));
 CREATE TABLE IF NOT EXISTS invites(id INTEGER PRIMARY KEY AUTOINCREMENT,project INTEGER,email TEXT,role TEXT,issuer TEXT,expires INTEGER, UNIQUE(project,email));
 CREATE TABLE IF NOT EXISTS keys(digest TEXT PRIMARY KEY,project INTEGER,user TEXT,expires INTEGER,UNIQUE(project,user));
 CREATE TABLE IF NOT EXISTS sessions(digest TEXT PRIMARY KEY,user TEXT,expires INTEGER);
 CREATE TABLE IF NOT EXISTS codes(id TEXT PRIMARY KEY,email TEXT,digest TEXT,attempts INTEGER,expires INTEGER);
 CREATE TABLE IF NOT EXISTS limits(bucket TEXT PRIMARY KEY,n INTEGER,expires INTEGER);`);
  const run = (s, ...args) => db.prepare(s).run(...args),
    all = (s, ...args) => db.prepare(s).all(...args),
    get = (s, ...args) => db.prepare(s).get(...args);
  function transaction(fn) {
    db.exec("BEGIN IMMEDIATE");
    try {
      const result = fn();
      db.exec("COMMIT");
      return result;
    } catch (e) {
      db.exec("ROLLBACK");
      throw e;
    }
  }
  function load(id) {
    const row = get(
      "SELECT data FROM projects WHERE id=?",
      z.number().int().positive().parse(id),
    );
    check(row, "Project unavailable", 404);
    return JSON.parse(row.data);
  }
  function save(p, user, action, detail = "") {
    p.history.unshift({ at: Date.now(), user, action, detail });
    p.history.length = Math.min(250, p.history.length);
    run("UPDATE projects SET data=? WHERE id=?", JSON.stringify(p), p.id);
    run("DELETE FROM grants WHERE project=?", p.id);
    for (const u of projectView(p, user).people)
      run("INSERT INTO grants VALUES(?,?)", p.id, u);
    run(
      "DELETE FROM keys WHERE project=? AND user NOT IN (SELECT user FROM grants WHERE project=?)",
      p.id,
      p.id,
    );
    for (const i of all("SELECT * FROM invites WHERE project=?", p.id))
      if (!admin(p, i.issuer)) run("DELETE FROM invites WHERE id=?", i.id);
  }
  function create(user, context, title, workspace = token(), sample) {
    const id = run("INSERT INTO projects(data) VALUES('{}')").lastInsertRowid;
    const p = newProject(id, user, context, title, workspace, sample);
    if (sample) {
      for (const u of sample.people.slice(1)) p.members[u] = "Editor";
      p.cards = sample.cards.map((c) => ({
        ...c,
        ...(c.title === "Map onboarding flow"
          ? {
              specification: {
                requirements:
                  "Let new members choose a workspace, join a team and create their first card. Save progress between visits.",
                acceptance:
                  "A returning member resumes at the last completed step. Keyboard users can finish every step without a mouse.",
                reference: "",
              },
            }
          : {}),
        assignee: c.person ? sample.people[c.person] : user,
        version: 1,
        comments: [],
      }));
    }
    save(p, user, "Created project");
    return p.id;
  }
  function provision(user, demo) {
    if (demo) {
      const ids = new Map();
      for (const s of seed().projects) {
        if (!ids.has(s.context)) ids.set(s.context, token());
        create(user, s.context, s.name, ids.get(s.context), s);
      }
    } else create(user, "Personal", "My first project");
  }
  function state(user) {
    const ids = all(
      "SELECT project FROM grants WHERE user=? ORDER BY project",
      user,
    );
    const projects = ids
      .map((x) => load(x.project))
      .filter((p) => access(p, user))
      .map((p) => projectView(p, user));
    const invites = projects
      .filter((p) => p.role === "Admin")
      .flatMap((p) =>
        all(
          "SELECT * FROM invites WHERE project=? AND expires>?",
          p.id,
          Date.now(),
        ),
      );
    const inbox = all(
      "SELECT * FROM invites WHERE email=? AND expires>?",
      user,
      Date.now(),
    ).map((i) => ({ ...i, name: load(i.project).name }));
    return {
      user,
      projects,
      invites,
      inbox,
      keys: all(
        "SELECT project FROM keys WHERE user=? AND expires>?",
        user,
        Date.now(),
      ).map((k) => k.project),
    };
  }
  function mutate(user, op, b) {
    if (op === "accept" || op === "decline") {
      const i = get(
        "SELECT * FROM invites WHERE id=? AND email=? AND expires>?",
        b.id,
        user,
        Date.now(),
      );
      check(i, "Invitation expired or unavailable", 404);
      const p = load(i.project);
      check(admin(p, i.issuer));
      run("DELETE FROM invites WHERE id=?", i.id);
      if (op === "accept") {
        check(!p.members[user]);
        p.members[user] = i.role;
        save(p, user, "Accepted invitation", i.role);
      }
      return { id: p.id };
    }
    if (op === "project" && b.newContext === true)
      return { id: create(user, b.context, b.name) };
    const p = load(b.project);
    const level = access(p, user);
    check(level);
    let result = {},
      detail = "";
    if (op === "connect" || op === "disconnect") {
      run("DELETE FROM keys WHERE user=? AND project=?", user, p.id);
      if (op === "connect") {
        const key = token();
        run(
          "INSERT INTO keys VALUES(?,?,?,?)",
          hash(key),
          p.id,
          user,
          Date.now() + 30 * day,
        );
        result = { key };
      }
    } else if (["card", "comment", "archive", "move"].includes(op)) {
      const change = editCard(p, user, op, b);
      detail = change.detail;
      result = change.result;
      for (const id of change.deleted)
        run("DELETE FROM files WHERE id=? AND project=?", id, p.id);
      for (const f of change.added)
        run("INSERT INTO files VALUES(?,?,?,?)", f.id, p.id, f.card, f.bytes);
    } else {
      check(level === "Admin");
      switch (op) {
        case "import": {
          check(p.owner === user);
          const columns = z.array(name).min(1).max(20).parse(b.columns);
          check(
            new Set(columns).size === columns.length,
            "Duplicate columns",
            400,
          );
          const cards = z.array(card).max(1000).parse(b.cards);
          check(
            cards.every(
              (c) =>
                c.status < columns.length &&
                c.assignee === "" &&
                c.team === "General",
            ),
            "Invalid import",
            400,
          );
          const id = create(user, p.context, b.name, p.workspace);
          const imported = load(id);
          imported.columns = columns;
          imported.cards = cards.map((c) => ({
            ...c,
            id: imported.next++,
            version: 1,
            comments: [],
          }));
          save(imported, user, "Imported Trello board", String(cards.length));
          return { id };
        }
        case "project":
          check(user === p.owner);
          return { id: create(user, p.context, b.name, p.workspace) };
        case "rename":
        case "column":
        case "team":
        case "group":
        case "member":
          detail = editProject(p, user, op, b);
          break;
        case "invite": {
          const u = email(b.email),
            r = role.parse(b.role);
          check(!access(p, u), "Already a member", 409);
          run(
            "DELETE FROM invites WHERE project=? AND email=? AND expires<=?",
            p.id,
            u,
            Date.now(),
          );
          check(
            !get("SELECT id FROM invites WHERE project=? AND email=?", p.id, u),
            "Invitation already pending",
            409,
          );
          const id = run(
            "INSERT INTO invites(project,email,role,issuer,expires) VALUES(?,?,?,?,?)",
            p.id,
            u,
            r,
            user,
            Date.now() + 3 * day,
          ).lastInsertRowid;
          result = { id, email: u, role: r };
          detail = u;
          break;
        }
        case "cancel":
          run("DELETE FROM invites WHERE project=? AND id=?", p.id, b.id);
          break;
        default:
          check(false, "Unknown action", 404);
      }
    }
    save(p, user, op, detail);
    return result;
  }
  function authorize(header) {
    const match = header?.match(/^Bearer ([a-f0-9]{64})$/);
    if (!match) return;
    const k = get(
      "SELECT * FROM keys WHERE digest=? AND expires>?",
      hash(match[1]),
      Date.now(),
    );
    if (!k) return;
    const p = load(k.project);
    if (!access(p, k.user)) return;
    const { id, name, columns, cards, teams, people } = projectView(p, k.user);
    return {
      id,
      name,
      columns,
      cards: cards.filter((c) => !c.archived),
      teams,
      people,
    };
  }
  return {
    db,
    run,
    get,
    all,
    transaction,
    provision,
    state,
    mutate,
    download(user, project, card, id) {
      const p = load(project);
      check(access(p, user));
      const file = p.cards
        .find((c) => c.id === card)
        ?.files?.find((f) => f.id === id);
      check(file, "File unavailable", 404);
      const row = get(
        "SELECT bytes FROM files WHERE project=? AND card=? AND id=?",
        project,
        card,
        id,
      );
      check(row, "File unavailable", 404);
      return { name: file.name, bytes: Buffer.from(row.bytes) };
    },
    authorize,
  };
}
