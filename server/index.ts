import "@/server/env";
import { serve } from "@hono/node-server";
import { orcha } from "@/orcha";
import { app } from "@/server/app";

const port = Number(process.env.PORT) || (process.env.NODE_ENV === "production" ? 3000 : 3001);
const hostname = process.env.HOST || "0.0.0.0";

const server = serve({ fetch: app.fetch, hostname, port }, () => {
  console.log(`Server listening on http://${hostname}:${port}`);
});

let shuttingDown = false;
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    if (shuttingDown) return;
    shuttingDown = true;
    const forceExit = setTimeout(() => process.exit(1), 10_000);
    forceExit.unref();
    server.close(() => {
      void orcha.close().catch(() => {}).finally(() => process.exit(0));
    });
  });
}
