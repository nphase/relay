import { infra } from "./infra.mjs";
import { token } from "../domain.mjs";
import { setTimeout as wait } from "node:timers/promises";
import assert from "node:assert/strict";
const { pool, s3, close } = await infra(process.env);
try {
  const path = "workspaces/test-" + token() + "/cleanup";
  await s3.put(path, Buffer.from("temporary"));
  await pool.query("INSERT INTO object_gc VALUES($1,now())", [path]);
  const until = Date.now() + 85000;
  while (
    (await pool.query("SELECT path FROM object_gc WHERE path=$1", [path]))
      .rowCount
  ) {
    if (Date.now() > until) throw Error("Queue did not collect the object");
    await wait(1000);
  }
  await assert.rejects(
    s3.read(path),
    (e) => e.$metadata?.httpStatusCode === 404,
  );
  console.log("Scheduled BullMQ worker removed test object");
} finally {
  await close();
}
