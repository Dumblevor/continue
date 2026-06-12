import path from "node:path";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import express from "express";
import cors from "cors";
import { reportsRouter } from "./routes/reports.js";
import { initStore } from "./store.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
app.use(cors());
app.use(express.json());

app.use("/api/reports", reportsRouter);
app.get("/api/health", (_req, res) => res.json({ ok: true }));

// Serve the built React client when present (production mode).
const clientDist = path.join(__dirname, "..", "..", "client", "dist");
if (fs.existsSync(clientDist)) {
  app.use(express.static(clientDist));
  app.get(/^(?!\/api\/).*/, (_req, res) => res.sendFile(path.join(clientDist, "index.html")));
}

const port = process.env.PORT || 4000;
await initStore();
app.listen(port, () => console.log(`ib-nap-tax server listening on http://localhost:${port}`));
