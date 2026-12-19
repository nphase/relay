import { readFile } from "node:fs/promises";
import { database } from "./infra.mjs";
if (!process.env.ADMIN_URL)
  throw Error("Set ADMIN_URL for schema migrations only");
const db = database(process.env.ADMIN_URL);
try {
  await db.query(
    await readFile(new URL("./schema.sql", import.meta.url), "utf8"),
  );
} finally {
  await db.end();
}
