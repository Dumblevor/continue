/**
 * BGN exchange rates per чл. 10, ал. 3 ЗДДФЛ (BNB rate on the income date).
 *
 * The BNB daily fixings for non-EUR currencies are derived from the ECB euro
 * reference rates, so we use the ECB historical feed and compute
 *   BGN per unit of CCY = 1.95583 / (CCY per EUR).
 * EUR itself is the fixed peg 1.95583; BGN is 1.
 *
 * Rates are cached on disk. Manual overrides can be placed in
 * server/data/manual-rates.json: { "USD": { "2025-03-14": 1.7945 } }.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.join(__dirname, "..", "..", "data");
const CACHE_FILE = path.join(DATA_DIR, "eurofxref-hist.csv");
const MANUAL_FILE = path.join(DATA_DIR, "manual-rates.json");
const ECB_URL = "https://www.ecb.europa.eu/stats/eurofxref/eurofxref-hist.csv";
const EUR_BGN = 1.95583;
const CACHE_MAX_AGE_MS = 24 * 60 * 60 * 1000;

let table = null; // currency -> Map(date -> eur rate)
let manual = null;

function parseEcbCsv(text) {
  const lines = text.split(/\r?\n/).filter((l) => l.trim() !== "");
  const header = lines[0].split(",").map((s) => s.trim());
  const result = {};
  for (let c = 1; c < header.length; c++) {
    if (header[c]) result[header[c]] = new Map();
  }
  for (let i = 1; i < lines.length; i++) {
    const cells = lines[i].split(",");
    const date = cells[0];
    for (let c = 1; c < header.length; c++) {
      const v = Number(cells[c]);
      if (header[c] && Number.isFinite(v)) result[header[c]].set(date, v);
    }
  }
  return result;
}

function loadManual() {
  if (manual) return manual;
  try {
    manual = JSON.parse(fs.readFileSync(MANUAL_FILE, "utf8"));
  } catch {
    manual = {};
  }
  return manual;
}

/** Download (or reuse cached) ECB rates. Call once before using getRateBGN. */
export async function ensureRatesLoaded() {
  if (table) return;
  let csv = null;
  try {
    const stat = fs.statSync(CACHE_FILE);
    const fresh = Date.now() - stat.mtimeMs < CACHE_MAX_AGE_MS;
    if (fresh) csv = fs.readFileSync(CACHE_FILE, "utf8");
  } catch {
    /* no cache yet */
  }
  if (!csv) {
    try {
      const res = await fetch(ECB_URL, { signal: AbortSignal.timeout(20000) });
      if (!res.ok) throw new Error(`ECB returned HTTP ${res.status}`);
      csv = await res.text();
      fs.mkdirSync(DATA_DIR, { recursive: true });
      fs.writeFileSync(CACHE_FILE, csv);
    } catch (err) {
      // Fall back to a stale cache if one exists.
      try {
        csv = fs.readFileSync(CACHE_FILE, "utf8");
      } catch {
        if (Object.keys(loadManual()).length > 0) {
          table = {}; // run on manual rates only
          return;
        }
        throw new Error(
          `Could not download ECB/BNB exchange rates (${err.message}). ` +
            `Either allow network access to ecb.europa.eu or provide rates in data/manual-rates.json.`,
        );
      }
    }
  }
  table = parseEcbCsv(csv);
}

/**
 * BGN per one unit of `currency` valid for `dateISO` (walks back up to
 * 10 calendar days to the previous BNB business day).
 */
export function getRateBGN(currency, dateISO) {
  const ccy = String(currency || "").toUpperCase();
  if (ccy === "BGN") return 1;
  if (ccy === "EUR") return EUR_BGN;

  const overrides = loadManual()[ccy];
  if (overrides && overrides[dateISO] !== undefined) return overrides[dateISO];

  if (!table) throw new Error("Rates not loaded — call ensureRatesLoaded() first");
  const series = table[ccy];

  const d = new Date(`${dateISO}T00:00:00Z`);
  for (let i = 0; i <= 10; i++) {
    const key = new Date(d.getTime() - i * 86400000).toISOString().slice(0, 10);
    if (overrides && overrides[key] !== undefined) return overrides[key];
    const eurRate = series && series.get(key);
    if (eurRate) return EUR_BGN / eurRate;
  }
  throw new Error(
    `No BGN rate for ${ccy} on or before ${dateISO} — add one to data/manual-rates.json`,
  );
}

/** Test hook: inject a fixed rate table instead of the ECB feed. */
export function _setTableForTests(t) {
  table = t;
}
