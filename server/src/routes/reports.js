import { Router } from "express";
import multer from "multer";
import { parseActivityStatement } from "../services/ibkrParser.js";
import { ensureRatesLoaded, getRateEUR, BGN_PER_EUR } from "../services/rates.js";
import { buildNapReport, suggestExemptSymbols } from "../services/napReport.js";
import { saveReport, getReport, listReports } from "../store.js";

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 20 * 1024 * 1024 } });
export const reportsRouter = Router();

reportsRouter.post("/", upload.single("statement"), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: "Upload the IBKR activity statement CSV as 'statement'." });
    const taxYear = Number(req.body.taxYear) || new Date().getFullYear() - 1;

    const parsed = parseActivityStatement(req.file.buffer.toString("utf8"));
    if (parsed.trades.length === 0 && parsed.dividends.length === 0) {
      return res.status(422).json({
        error:
          "No trades or dividends found. Make sure this is an IBKR Activity Statement exported as CSV.",
      });
    }

    await ensureRatesLoaded();
    const exemptSymbols = suggestExemptSymbols(parsed.instruments);
    const report = buildNapReport(parsed, { taxYear, exemptSymbols, getRateEUR });

    const record = await saveReport({
      taxYear,
      fileName: req.file.originalname,
      exemptSymbols,
      parsed,
      report,
    });
    res.json({ id: record._id, exemptSymbols, instruments: parsed.instruments, report });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

reportsRouter.get("/", async (_req, res) => {
  res.json(await listReports());
});

reportsRouter.get("/:id", async (req, res) => {
  const record = await getReport(req.params.id);
  if (!record) return res.status(404).json({ error: "Report not found" });
  res.json({
    id: record._id,
    exemptSymbols: record.exemptSymbols,
    instruments: record.parsed.instruments,
    report: record.report,
  });
});

/** Toggle the чл. 13 EU-market exemption per symbol and recompute. */
reportsRouter.patch("/:id/exemptions", async (req, res) => {
  try {
    const record = await getReport(req.params.id);
    if (!record) return res.status(404).json({ error: "Report not found" });
    const exemptSymbols = { ...record.exemptSymbols };
    for (const [symbol, value] of Object.entries(req.body || {})) {
      if (value) exemptSymbols[symbol] = true;
      else delete exemptSymbols[symbol];
    }
    await ensureRatesLoaded();
    const report = buildNapReport(record.parsed, {
      taxYear: record.taxYear,
      exemptSymbols,
      getRateEUR,
    });
    await saveReport({ ...record, exemptSymbols, report });
    res.json({ id: record._id, exemptSymbols, instruments: record.parsed.instruments, report });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/** CSV export with the numbers to copy into the NAP e-portal. */
reportsRouter.get("/:id/export.csv", async (req, res) => {
  const record = await getReport(req.params.id);
  if (!record) return res.status(404).json({ error: "Report not found" });
  const r = record.report;
  // Figures are exported in the unit the declaration is filed in: EUR for
  // income year 2025+ (filed after the euro changeover), BGN before that.
  const unit = r.reportingCurrency;
  const k = unit === "BGN" ? BGN_PER_EUR : 1;
  const cv = (n) => (Math.round(n * k * 100) / 100).toFixed(2);
  const lines = [
    `NAP annual tax declaration (чл. 50 ЗДДФЛ) — tax year ${r.taxYear} — amounts in ${unit}`,
    "",
    `Annex 5 Table 2 (code 508),${unit}`,
    `Sum of profits,${cv(r.annex5.sumProfitsEUR)}`,
    `Sum of losses,${cv(r.annex5.sumLossesEUR)}`,
    `Net taxable result,${cv(r.annex5.netResultEUR)}`,
    `Tax base,${cv(r.annex5.taxBaseEUR)}`,
    `Tax due (10%),${cv(r.annex5.taxDueEUR)}`,
    `Exempt result (чл. 13 EU markets),${cv(r.annex5.exemptNetResultEUR)}`,
    "",
    `Annex 8 Part IV dividends,Symbol,ISIN,Country,Gross ${unit},Withheld abroad ${unit},BG tax 5% ${unit},Credit ${unit},Due ${unit}`,
    ...r.annex8.dividends.map(
      (d) => `,${d.symbol || ""},${d.isin || ""},${d.country || ""},${cv(d.grossEUR)},${cv(d.withheldEUR)},${cv(d.bgTaxEUR)},${cv(d.creditEUR)},${cv(d.taxDueEUR)}`,
    ),
    `Totals,,,,${cv(r.annex8.totals.grossEUR)},${cv(r.annex8.totals.withheldEUR)},${cv(r.annex8.totals.bgTaxEUR)},${cv(r.annex8.totals.creditEUR)},${cv(r.annex8.totals.taxDueEUR)}`,
    "",
    `Total tax due,${r.totalTaxDueEUR} EUR (${r.totalTaxDueBGN} BGN at the fixed rate ${BGN_PER_EUR})`,
  ];
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="nap-${r.taxYear}.csv"`);
  res.send("\uFEFF" + lines.join("\n")); // BOM so Excel opens it as UTF-8
});
