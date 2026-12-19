import { application } from "./server.mjs";
const { app } = application({
  path: ":memory:",
  origin: "http://127.0.0.1:3917",
  deliver: async (to, subject, text) => {
    if (text.includes("code is")) console.log(text.match(/\d{8}/)[0]);
  },
});
app.listen(3917, "127.0.0.1", () => console.log("ready"));
