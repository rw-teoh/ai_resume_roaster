import "dotenv/config";
import app, { database } from "./app.js";
import { purgeExpiredGuestData } from "./src/services/retention.js";

const port = Number(process.env.PORT || 3001);
const server = app.listen(port, "0.0.0.0", () => {
  console.log(`Backend listening on port ${port}`);
});
const retentionTimer = setInterval(() => {
  purgeExpiredGuestData(database).catch((error) => {
    console.error("Guest data retention cleanup failed", { name: error?.name || "Error" });
  });
}, 60 * 60 * 1000);
retentionTimer.unref();
purgeExpiredGuestData(database).catch((error) => {
  console.error("Guest data retention cleanup failed", { name: error?.name || "Error" });
});

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.once(signal, () => {
    server.close(async () => {
      clearInterval(retentionTimer);
      await database?.sequelize.close();
      process.exit(0);
    });
  });
}