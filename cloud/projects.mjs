import { z } from "zod";
import {
  email,
  access,
  check,
  token,
  hash,
  day,
  role,
  admin,
  card,
  name,
  newProject,
  editCard,
  editProject,
  projectView,
} from "../domain.mjs";
export const objectKey = (p, id) =>
  "workspaces/" + p.workspace + "/projects/" + p.id + "/" + id;
const pid = z.number().int().positive();
export async function locked(db, id) {
  const {
    rows: [row],
  } = await db.query("SELECT data FROM projects WHERE id=$1 FOR UPDATE", [
    pid.parse(id),
  ]);
  check(row, "Project unavailable", 404);
  return row.data;
}
async function create(db, user, context, title, workspace = token(), source) {
  const {
    rows: [{ id }],
  } = await db.query("SELECT nextval('projects_id_seq')::integer AS id");
  const p = newProject(id, user, context, title, workspace);
  if (source) {
    p.columns = z.array(name).min(1).max(20).parse(source.columns);
    check(
      new Set(p.columns).size === p.columns.length,
      "Duplicate columns",
      400,
    );
    p.cards = z
      .array(card)
      .max(1000)
      .parse(source.cards)
      .map((c) => {
        check(
          c.status < p.columns.length && !c.assignee && c.team === "General",
          "Invalid import",
          400,
        );
        return { ...c, id: p.next++, comments: [], version: 1 };
      });
  }
  p.history.push({
    at: Date.now(),
    user,
    action: source ? "Imported board" : "Created project",
    detail: "",
  });
  await db.query("INSERT INTO projects(id,workspace,data) VALUES($1,$2,$3)", [
    id,
    workspace,
    p,
  ]);
  return { id };
}
export function projects({ pool, transaction, redis, s3 }) {
  async function provision(db, user) {
    await db.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [
      user,
    ]);
    if (!(await db.query("SELECT id FROM projects LIMIT 1")).rowCount)
      await create(db, user, "Personal", "My first project");
  }
  async function state(user) {
    return transaction(
      user,
      async (db) => {
        const rows = (
          await db.query(
            "SELECT id,workspace,revision FROM projects WHERE audience ? $1 ORDER BY id",
            [user],
          )
        ).rows;
        const keys = rows.map(
          (r) => "view:" + r.workspace + ":" + r.revision + ":" + hash(user),
        );
        const cached = keys.length ? await redis.mGet(keys) : [];
        const missing = rows.filter((_, i) => !cached[i]).map((x) => x.id);
        const views = new Map();
        if (missing.length) {
          const result = await db.query(
            "SELECT data FROM projects WHERE id=ANY($1::int[])",
            [missing],
          );
          for (const { data: p } of result.rows)
            if (access(p, user)) views.set(p.id, projectView(p, user));
        }
        const projects = [];
        for (const [i, row] of rows.entries()) {
          const view = cached[i] ? JSON.parse(cached[i]) : views.get(row.id);
          if (!view) continue;
          if (!cached[i])
            await redis.set(keys[i], JSON.stringify(view), { EX: 60 });
          projects.push(view);
        }
        const invites = (
          await db.query(
            "SELECT * FROM invites WHERE project=ANY($1::int[]) AND expires>$2 ORDER BY id",
            [
              projects.filter((p) => p.role === "Admin").map((p) => p.id),
              Date.now(),
            ],
          )
        ).rows;
        const inbox = (
          await db.query(
            "SELECT * FROM invites WHERE email=$1 AND expires>$2 ORDER BY id",
            [user, Date.now()],
          )
        ).rows;
        for (const i of inbox) {
          await db.query("SELECT set_config('relay.accept',$1,true)", [
            String(i.project),
          ]);
          i.name = (
            await db.query(
              "SELECT data->>'name' AS name FROM projects WHERE id=$1",
              [i.project],
            )
          ).rows[0]?.name;
        }
        const active = (
          await db.query(
            "SELECT project,client FROM credentials WHERE actor=$1 AND expires>$2 ORDER BY project,client",
            [user, Date.now()],
          )
        ).rows;
        return {
          user,
          projects,
          invites,
          inbox,
          keys: active
            .filter((k) => k.client === "personal")
            .map((k) => k.project),
          delegated: active.filter((k) => k.client !== "personal"),
          live: true,
        };
      },
      true,
    );
  }
  async function mutate(user, op, b) {
    const targets = new Set([user]);
    const staged = [];
    // Network I/O is outside the write lock. Validate membership and card version again at commit.
    if (op === "card" && b.uploads?.length) {
      const p = await transaction(user, (db) => locked(db, b.project));
      const { added } = editCard(p, user, op, b);
      for (const f of added) {
        const path = objectKey(p, f.id);
        await pool.query(
          "INSERT INTO object_gc VALUES($1,now()+interval '1 hour')",
          [path],
        );
        await s3.put(path, f.bytes);
        staged.push(f.id);
      }
    }
    const result = await transaction(user, async (db) => {
      if (op === "project" && b.newContext === true)
        return create(db, user, b.context, b.name);
      let p,
        detail = "",
        out = {};
      if (op === "accept" || op === "decline") {
        const {
          rows: [i],
        } = await db.query(
          "SELECT * FROM invites WHERE id=$1 AND email=$2 AND expires>$3",
          [pid.parse(b.id), user, Date.now()],
        );
        check(i, "Invitation expired or unavailable", 404);
        await db.query("SELECT set_config('relay.accept',$1,true)", [
          String(i.project),
        ]);
        p = await locked(db, i.project);
        check(admin(p, i.issuer));
        check(
          (
            await db.query(
              "DELETE FROM invites WHERE id=$1 AND email=$2 AND expires>$3",
              [i.id, user, Date.now()],
            )
          ).rowCount,
        );
        targets.add(i.issuer);
        if (op === "decline") return { id: p.id };
        check(!access(p, user));
        p.members[user] = i.role;
        out = { id: p.id };
      } else {
        p = await locked(db, b.project);
        check(access(p, user));
        for (const u of Object.keys(p.members)) targets.add(u);
        if (["project", "import"].includes(op)) {
          check(p.owner === user);
          return create(
            db,
            user,
            p.context,
            b.name,
            p.workspace,
            op === "import" ? b : null,
          );
        }
        if (["connect", "disconnect", "revoke"].includes(op)) {
          const client =
            op === "revoke" ? z.string().parse(b.client) : "personal";
          await db.query(
            "DELETE FROM credentials WHERE project=$1 AND actor=$2 AND client=$3",
            [p.id, user, client],
          );
          await db.query(
            "DELETE FROM oauth_codes WHERE project=$1 AND actor=$2 AND client=$3",
            [p.id, user, client],
          );
          if (op === "connect") {
            const key = token();
            await db.query("INSERT INTO credentials VALUES($1,$2,$3,$4,$5)", [
              hash(key),
              user,
              p.id,
              client,
              Date.now() + 30 * day,
            ]);
            return { key };
          }
          return {};
        }
        if (["card", "comment", "archive", "move"].includes(op)) {
          const change = editCard(p, user, op, b, () => staged.shift());
          for (const file of change.added)
            check(
              file.id &&
                (
                  await db.query(
                    "DELETE FROM object_gc WHERE path=$1 AND due>now()",
                    [objectKey(p, file.id)],
                  )
                ).rowCount,
            );
          for (const id of change.deleted)
            await db.query("INSERT INTO object_gc VALUES($1,now())", [
              objectKey(p, id),
            ]);
          detail = change.detail;
          out = change.result;
        } else {
          check(admin(p, user));
          if (op === "invite") {
            const u = email(b.email),
              r = role.parse(b.role);
            check(!access(p, u), "Already a member", 409);
            await db.query(
              "DELETE FROM invites WHERE project=$1 AND email=$2 AND expires<=$3",
              [p.id, u, Date.now()],
            );
            const {
              rows: [row],
            } = await db.query(
              "INSERT INTO invites(project,email,role,issuer,expires) VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING RETURNING id",
              [p.id, u, r, user, Date.now() + 3 * day],
            );
            check(row, "Invitation already pending", 409);
            targets.add(u);
            detail = u;
            out = { id: row.id, email: u, role: r };
          } else if (op === "cancel") {
            const {
              rows: [i],
            } = await db.query(
              "DELETE FROM invites WHERE project=$1 AND id=$2 RETURNING email",
              [p.id, pid.parse(b.id)],
            );
            if (i) targets.add(i.email);
          } else {
            detail = editProject(p, user, op, b);
            if (op === "member" && b.role === "Remove") {
              await db.query(
                "DELETE FROM credentials WHERE actor=$1 AND project=$2",
                [b.email, p.id],
              );
              await db.query(
                "DELETE FROM oauth_codes WHERE actor=$1 AND project=$2",
                [b.email, p.id],
              );
            }
            const admins = Object.keys(p.members).filter((u) => admin(p, u));
            await db.query(
              "DELETE FROM invites WHERE project=$1 AND NOT(issuer=ANY($2::text[]))",
              [p.id, admins],
            );
          }
        }
      }
      p.history.unshift({ at: Date.now(), action: op, user, detail });
      p.history = p.history.slice(0, 250);
      await db.query(
        "UPDATE projects SET data=$1,revision=gen_random_uuid() WHERE id=$2",
        [p, p.id],
      );
      for (const u of Object.keys(p.members)) targets.add(u);
      return out;
    });
    await redis
      .publish("relay:changes", JSON.stringify([...targets].map(hash)))
      .catch(() => console.warn("Live update delayed"));
    return result;
  }
  async function download(user, project, card, id) {
    const file = await transaction(user, async (db) => {
      const p = (
        await db.query("SELECT data FROM projects WHERE id=$1", [
          pid.parse(project),
        ])
      ).rows[0]?.data;
      check(p && access(p, user));
      const f = p.cards
        .find((c) => c.id === card)
        ?.files?.find((x) => x.id === id);
      check(f, "File unavailable", 404);
      return { name: f.name, path: objectKey(p, id) };
    });
    return { name: file.name, bytes: await s3.read(file.path) };
  }
  async function authorize(header) {
    const match = header?.match(/^Bearer ([a-f0-9]{64})$/i);
    if (!match) return;
    const digest = hash(match[1]);
    const k = (
      await pool.query(
        "SELECT actor FROM credentials WHERE digest=$1 AND expires>$2",
        [digest, Date.now()],
      )
    ).rows[0];
    if (!k) return;
    return transaction(k.actor, async (db) => {
      const p = (
        await db.query(
          "SELECT data FROM projects JOIN credentials ON project=projects.id WHERE digest=$1 AND actor=$2 AND expires>$3",
          [digest, k.actor, Date.now()],
        )
      ).rows[0]?.data;
      if (!p || !access(p, k.actor)) return;
      const { id, name, columns, cards, teams, people } = projectView(
        p,
        k.actor,
      );
      return {
        id,
        name,
        columns,
        cards: cards.filter((c) => !c.archived),
        teams,
        people,
      };
    });
  }
  return { provision, state, mutate, download, authorize };
}
