import { existsSync } from "node:fs";
import path from "node:path";
import { config as loadEnv } from "dotenv";

for (const file of [".env.local", ".env"]) {
  const fullPath = path.resolve(process.cwd(), file);
  if (existsSync(fullPath)) {
    loadEnv({ path: fullPath, quiet: true });
  }
}
