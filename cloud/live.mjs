import { WebSocketServer } from "ws";
import { hash } from "../domain.mjs";
export async function live(server, { redis, origin, identity }) {
  const sub = redis.duplicate();
  sub.on("error", (e) => console.warn("Live subscriber unavailable", e.code));
  await sub.connect();
  const sockets = new WebSocketServer({
    noServer: true,
    maxPayload: 1024,
    perMessageDeflate: false,
  });
  await sub.subscribe("relay:changes", (message) => {
    const targets = new Set(JSON.parse(message));
    for (const socket of sockets.clients)
      if (targets.has(socket.actor) && socket.readyState === 1)
        socket.send("refresh");
  });
  server.on("upgrade", async (req, socket, head) => {
    try {
      if (req.url !== "/live" || req.headers.origin !== origin)
        return socket.destroy();
      const user = await identity(req);
      if (!user) return socket.destroy();
      sockets.handleUpgrade(req, socket, head, (ws) => {
        ws.actor = hash(user);
        ws.on("error", () => ws.terminate());
        ws.on("message", () => ws.close(1008));
        ws.on("pong", () => (ws.alive = true));
        ws.alive = true;
        ws.request = req;
        ws.send("refresh");
      });
    } catch {
      socket.destroy();
    }
  });
  const heartbeat = setInterval(() => {
    for (const ws of sockets.clients) {
      if (!ws.alive) {
        ws.terminate();
        continue;
      }
      ws.alive = false;
      ws.ping();
      identity(ws.request)
        .then((user) => {
          if (!user || hash(user) !== ws.actor) ws.close(1008);
        })
        .catch(() => ws.terminate());
    }
  }, 25000);
  return async () => {
    clearInterval(heartbeat);
    for (const ws of sockets.clients) ws.terminate();
    sockets.close();
    await sub.close();
  };
}
