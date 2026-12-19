const {
  PORT = 3000,
  APP_ORIGIN,
  MAIL_FROM,
  RESEND_API_KEY,
  OAUTH_CLIENTS,
} = process.env;
let app;
if (process.argv.includes("--preview")) {
  if (process.env.NODE_ENV === "production")
    throw Error("Preview disabled in production");
  const { application } = await import("./server.mjs");
  const { app: demo, db } = application({ path: "preview.sqlite", demo: true });
  const server = demo.listen(Number(PORT), "0.0.0.0");
  app = { close: () => server.close(() => db.close()) };
} else {
  for (const key of [
    "DATABASE_URL",
    "APP_ORIGIN",
    "MAIL_FROM",
    "RESEND_API_KEY",
    ...(process.env.GCS_BUCKET ? [] : ["S3_BUCKET", "AWS_REGION"]),
    "REDIS_URL",
    "OAUTH_CLIENTS",
  ]) {
    if (!process.env[key]) throw Error("Missing " + key);
  }
  if (
    !APP_ORIGIN.startsWith("https://") ||
    new URL(APP_ORIGIN).origin !== APP_ORIGIN
  )
    throw Error("Canonical HTTPS APP_ORIGIN required");
  if (process.env.ADMIN_URL)
    throw Error("Do not supply migration credentials to the server");
  const { infra } = await import("./cloud/infra.mjs");
  const { cloud } = await import("./cloud/app.mjs");
  async function deliver(to, subject, text) {
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: "Bearer " + RESEND_API_KEY,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ from: MAIL_FROM, to: [to], subject, text }),
      signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) throw Error("Delivery failed");
  }
  app = await cloud(await infra(process.env), {
    origin: APP_ORIGIN,
    clients: JSON.parse(OAUTH_CLIENTS),
    deliver,
  });
  app.server.listen(Number(PORT), "0.0.0.0");
}
for (const signal of ["SIGINT", "SIGTERM"])
  process.once(signal, () => app.close());
