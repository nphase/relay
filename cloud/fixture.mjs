import { infra } from "./infra.mjs";
import { cloud } from "./app.mjs";
const app = await cloud(await infra(process.env), {
  origin: "http://127.0.0.1:3917",
  clients: {
    client: { name: "Example", redirect: "http://127.0.0.1:3917/callback" },
  },
  deliver: async (to, subject, text) => {
    if (text.includes("code is")) console.log(text.match(/\d{8}/)[0]);
  },
});
app.server.listen(3917, "127.0.0.1", () => console.log("ready"));
process.on("SIGTERM", () => app.close());
