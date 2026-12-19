import { DatabaseSync, backup } from "node:sqlite";
import { chmodSync, writeFileSync } from "node:fs";
const dest = process.argv[2];
if (!dest || !process.env.DB)
  throw Error("Set DB and provide a new destination file");
const source = new DatabaseSync(process.env.DB, { readOnly: true });
if (!source.prepare("SELECT count(*) FROM projects").get())
  throw Error("Unknown database");
writeFileSync(dest, "", { flag: "wx", mode: 0o600 });
await backup(source, dest);
source.close();
const verify = new DatabaseSync(dest, { readOnly: true });
if (verify.prepare("PRAGMA integrity_check").get().integrity_check !== "ok")
  throw Error("Backup integrity check failed");
console.log(
  "Verified backup with",
  verify.prepare("SELECT count(*) AS n FROM projects").get().n,
  "projects",
);
verify.close();
chmodSync(dest, 0o600);
