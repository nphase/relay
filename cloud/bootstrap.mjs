// Initial Cloud SQL setup. Run only on a fresh instance with the schema job identity.
import { database } from "./infra.mjs";
import { readFile } from "node:fs/promises";
import { parse } from "pg-connection-string";
const { ADMIN_URL, DATABASE_URL } = process.env;
if (!ADMIN_URL || !DATABASE_URL) throw Error("Missing database secrets");
const runtime = parse(DATABASE_URL);
if (
  runtime.user !== "relay_app" ||
  !/^[0-9a-f]{64}$/.test(runtime.password) ||
  runtime.host !== parse(ADMIN_URL).host ||
  runtime.database !== parse(ADMIN_URL).database
)
  throw Error("Unexpected database configuration");
const admin = database(ADMIN_URL);
try {
  await admin.query("REVOKE CREATE ON SCHEMA public FROM PUBLIC");
  if (
    !(await admin.query("SELECT 1 FROM pg_roles WHERE rolname='relay_app'"))
      .rowCount
  ) {
    await admin.query(
      "CREATE ROLE relay_app LOGIN NOINHERIT PASSWORD '" +
        runtime.password +
        "'",
    );
  }
  await admin.query(
    await readFile(new URL("./schema.sql", import.meta.url), "utf8"),
  );
} finally {
  await admin.end();
}
const app = database(DATABASE_URL);
try {
  const {
    rows: [result],
  } = await app.query(
    "SELECT row_security_active('projects') AND row_security_active('invites') AS enforced",
  );
  if (!result.enforced) throw Error("Row security inactive");
} finally {
  await app.end();
}
