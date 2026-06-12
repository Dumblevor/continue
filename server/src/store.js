/**
 * Report persistence: MongoDB when MONGODB_URI is set and reachable,
 * otherwise an in-memory map so the MVP runs with zero setup.
 */
import crypto from "node:crypto";
import mongoose from "mongoose";

const reportSchema = new mongoose.Schema(
  {
    _id: { type: String, required: true },
    taxYear: Number,
    fileName: String,
    exemptSymbols: { type: Object, default: {} },
    parsed: Object, // raw parser output, kept so we can recompute
    report: Object, // computed NAP figures
    createdAt: { type: Date, default: Date.now },
  },
  { minimize: false, versionKey: false },
);

let ReportModel = null;
const memory = new Map();

export async function initStore() {
  const uri = process.env.MONGODB_URI;
  if (!uri) {
    console.log("MONGODB_URI not set — using in-memory storage (reports are lost on restart).");
    return;
  }
  try {
    await mongoose.connect(uri, { serverSelectionTimeoutMS: 4000 });
    ReportModel = mongoose.model("Report", reportSchema);
    console.log("Connected to MongoDB.");
  } catch (err) {
    console.warn(`MongoDB unavailable (${err.message}) — falling back to in-memory storage.`);
  }
}

export async function saveReport(doc) {
  const id = doc._id || crypto.randomUUID();
  const record = { ...doc, _id: id, createdAt: doc.createdAt || new Date() };
  if (ReportModel) {
    await ReportModel.findByIdAndUpdate(id, record, { upsert: true });
  } else {
    memory.set(id, record);
  }
  return record;
}

export async function getReport(id) {
  if (ReportModel) return ReportModel.findById(id).lean();
  return memory.get(id) || null;
}

export async function listReports() {
  if (ReportModel) {
    return ReportModel.find({}, { parsed: 0, report: 0 }).sort({ createdAt: -1 }).lean();
  }
  return [...memory.values()]
    .map(({ parsed, report, ...meta }) => meta)
    .sort((a, b) => b.createdAt - a.createdAt);
}
