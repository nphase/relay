import { DatabaseSync } from "node:sqlite";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { database, objects } from "./infra.mjs";
import { objectKey } from "./projects.mjs";
import { admin, check, email } from "../domain.mjs";

// Offline only. Use a completed, standalone backup (no live WAL files).
export async function migrate(path, env) {
  if (!env.ADMIN_URL || !path || (!env.S3_BUCKET && !env.GCS_BUCKET))
    throw Error(
      "Provide ADMIN_URL, bucket configuration and a SQLite snapshot path",
    );
  const source = new DatabaseSync(path, { readOnly: true }),
    pool = database(env.ADMIN_URL),
    s3 = objects(env);
  const db = await pool.connect();
  try {
    check(
      source.prepare("PRAGMA integrity_check").get().integrity_check === "ok",
      "Damaged snapshot",
    );
    const digest = createHash("sha256");
    for await (const chunk of createReadStream(path)) digest.update(chunk);
    const fingerprint = digest.digest("hex");
    await db.query("BEGIN");
    await db.query("LOCK TABLE projects,invites IN ACCESS EXCLUSIVE MODE");
    if (
      (
        await db.query("SELECT 1 FROM imports WHERE fingerprint=$1", [
          fingerprint,
        ])
      ).rowCount
    ) {
      await db.query("ROLLBACK");
      return { alreadyImported: true };
    }
    await db.query("SET LOCAL row_security=off");
    check(
      !(await db.query("SELECT 1 FROM projects LIMIT 1")).rowCount,
      "Destination must be empty",
    );
    const projects = source
      .prepare("SELECT id,data FROM projects ORDER BY id")
      .all();
    check(projects.length, "Empty source");
    let files = 0,
      invites = 0;
    for (const row of projects) {
      const p = JSON.parse(row.data);
      check(
        p.id === row.id &&
          /^[a-f0-9]{64}$/.test(p.workspace) &&
          p.members[p.owner] === "Admin",
        "Unexpected project format",
      );
      for (const user of Object.keys(p.members))
        check(
          email(user) === user,
          "Only verified production users can migrate",
        );
      for (const group of p.groups)
        check(
          group.users.every((user) => Object.hasOwn(p.members, user)),
          "Unknown team member",
        );
      for (const c of p.cards)
        for (const file of c.files || []) {
          check(/^[a-f0-9]{64}$/.test(file.id), "Unexpected file identifier");
          const blob = source
            .prepare(
              "SELECT bytes FROM files WHERE id=? AND project=? AND card=?",
            )
            .get(file.id, p.id, c.id);
          check(blob && blob.bytes.length === file.size, "Missing attachment");
          const key = objectKey(p, file.id);
          try {
            await s3.put(key, Buffer.from(blob.bytes));
          } catch (e) {
            if (e.$metadata?.httpStatusCode !== 412) throw e;
          }
          check(
            (await s3.read(key)).equals(Buffer.from(blob.bytes)),
            "Object did not match source",
          );
          files++;
          await db.query("SELECT 1");
        }
      await db.query(
        "INSERT INTO projects(id,workspace,data) VALUES($1,$2,$3)",
        [p.id, p.workspace, p],
      );
      for (const invite of source
        .prepare("SELECT * FROM invites WHERE project=? AND expires>?")
        .all(p.id, Date.now())) {
        check(admin(p, invite.issuer), "Unexpected invitation issuer");
        await db.query(
          "INSERT INTO invites(id,project,email,role,issuer,expires) VALUES($1,$2,$3,$4,$5,$6)",
          [
            invite.id,
            p.id,
            invite.email,
            invite.role,
            invite.issuer,
            invite.expires,
          ],
        );
        invites++;
      }
    }
    check(
      files === source.prepare("SELECT count(*) n FROM files").get().n,
      "Unreferenced files found",
    );
    await db.query(
      "SELECT setval('projects_id_seq',max(id),true) FROM projects",
    );
    await db.query(
      "SELECT setval('invites_id_seq',coalesce(max(id),1),count(*)>0) FROM invites",
    );
    await db.query("INSERT INTO imports(fingerprint) VALUES($1)", [
      fingerprint,
    ]);
    await db.query("COMMIT");
    return { projects: projects.length, files, invites };
  } catch (e) {
    await db.query("ROLLBACK");
    throw e;
  } finally {
    db.release();
    await pool.end();
    source.close();
    s3.client.destroy();
  }
}
if (import.meta.main) console.log(await migrate(process.argv[2], process.env));
