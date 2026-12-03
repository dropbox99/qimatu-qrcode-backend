import { createApp } from "./app";
import { env } from "./config/env";
import { seedDatabase } from "./db/seed";

async function start() {
  try {
    await seedDatabase();
  } catch (err) {
    console.warn("[Startup] Auto-seed skipped (run db:push first if tables do not exist):", err);
  }

  const app = createApp();
  app.listen(env.PORT, () => {
    console.log(`Qimatu QR-Code Backend running on http://localhost:${env.PORT}`);
    console.log(`Frontend origin: ${env.FRONTEND_URL}`);
  });
}

start();
