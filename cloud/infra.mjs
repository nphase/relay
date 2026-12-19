import {googleObjects} from "./gcs.mjs";
import pg from "pg";
import { createClient } from "redis";
import { Queue, Worker } from "bullmq";
import {
  S3Client,
  GetObjectCommand,
  PutObjectCommand,
  DeleteObjectCommand,
  HeadBucketCommand,
} from "@aws-sdk/client-s3";
import { NodeHttpHandler } from "@smithy/node-http-handler";
import { check, hash } from "../domain.mjs";

export function database(url) {
  const pool = new pg.Pool({
    connectionString: url,
    max: 12,
    connectionTimeoutMillis: 5000,
    statement_timeout: 15000,
    idle_in_transaction_session_timeout: 60000,
  });
  pool.on("error", (e) => console.error("PostgreSQL connection error", e.code));
  return pool;
}
export function objects(env) {
  if (env.GCS_BUCKET) return googleObjects(env.GCS_BUCKET);
  const Bucket = env.S3_BUCKET;
  const client = new S3Client({
    region: env.AWS_REGION,
    endpoint: env.S3_ENDPOINT || undefined,
    forcePathStyle: !!env.S3_ENDPOINT,
    requestHandler: new NodeHttpHandler({
      connectionTimeout: 3000,
      requestTimeout: 12000,
    }),
    maxAttempts: 2,
  });
  return {
    client,
    ready: () => client.send(new HeadBucketCommand({ Bucket })),
    put: (Key, Body) =>
      client.send(
        new PutObjectCommand({
          Bucket,
          Key,
          Body,
          ContentType: "application/octet-stream",
          IfNoneMatch: "*",
        }),
      ),
    async read(Key) {
      const r = await client.send(new GetObjectCommand({ Bucket, Key }));
      return Buffer.from(await r.Body.transformToByteArray());
    },
    remove: (Key) => client.send(new DeleteObjectCommand({ Bucket, Key })),
  };
}
export async function infra(env) {
  const pool = database(env.DATABASE_URL),
    s3 = objects(env);
  const redis = createClient({ url: env.REDIS_URL, disableOfflineQueue: true });
  redis.on("error", (e) => console.error("Redis connection error", e.code));
  await redis.connect();
  const {
    rows: [account],
  } = await pool.query(
    "SELECT current_user AS role,rolsuper,rolbypassrls FROM pg_roles WHERE rolname=current_user",
  );
  check(
    account.role === "relay_app" && !account.rolsuper && !account.rolbypassrls,
    "Use a restricted relay_app database role",
  );
  const {
    rows: [policy],
  } = await pool.query(
    "SELECT row_security_active('projects') AS projects,row_security_active('invites') AS invites",
  );
  check(policy.projects && policy.invites, "Row security must be enabled");
  await pool.query("SELECT id,audience FROM projects LIMIT 0");
  await s3.ready();
  const connection = { url: env.REDIS_URL, maxRetriesPerRequest: null };
  const queue = new Queue("relay-maintenance", { connection });
  // The database retains cleanup work until S3 confirms deletion. Retries are safe.
  async function sweep() {
    const { rows } = await pool.query(
      "SELECT path FROM object_gc WHERE due<now() ORDER BY due LIMIT 100",
    );
    for (const { path } of rows) {
      await s3.remove(path);
      await pool.query("DELETE FROM object_gc WHERE path=$1", [path]);
    }
    await pool.query("DELETE FROM sessions WHERE expires<$1", [Date.now()]);
    await pool.query("DELETE FROM credentials WHERE expires<$1", [Date.now()]);
    await pool.query("DELETE FROM oauth_codes WHERE expires<$1", [Date.now()]);
  }
  const worker = new Worker("relay-maintenance", sweep, { connection });
  for (const service of [worker, queue])
    service.on("error", (e) => console.error("Queue error", e.code));
  worker.on("failed", (_, e) => console.error("Maintenance failed", e.name));
  await queue.upsertJobScheduler(
    "gc",
    { every: 60000 },
    {
      name: "cleanup",
      opts: {
        removeOnComplete: 20,
        removeOnFail: 50,
        attempts: 3,
        backoff: { type: "exponential", delay: 2000 },
      },
    },
  );
  async function transaction(actor, fn, snapshot = false) {
    const client = await pool.connect();
    try {
      await client.query(
        snapshot ? "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY" : "BEGIN",
      );
      await client.query("SELECT set_config('relay.actor',$1,true)", [actor]);
      const value = await fn(client);
      await client.query("COMMIT");
      return value;
    } catch (e) {
      await client.query("ROLLBACK").catch(() => {});
      throw e;
    } finally {
      client.release();
    }
  }
  async function limit(key, max, seconds) {
    const count = await redis.eval(
      "local n=redis.call('INCR',KEYS[1]); if n==1 then redis.call('EXPIRE',KEYS[1],ARGV[1]) end; return n",
      { keys: ["limit:" + hash(key)], arguments: [String(seconds)] },
    );
    check(count <= max, "Too many requests. Try again later.", 429);
  }
  return {
    pool,
    redis,
    s3,
    transaction,
    limit,
    sweep,
    async close() {
      await worker.close();
      await queue.close();
      await redis.close();
      s3.client.destroy();
      await pool.end();
    },
  };
}
