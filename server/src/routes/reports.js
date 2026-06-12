import { Router } from "express";
import multer from "multer";
import { parseActivityStatement } from "../services/ibkrParser.js";
import { ensureRatesLoaded, getRateBGN } from "../services/bnbRates.js";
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
    const report = buildNapReport(parsed, { taxYear, exemptSymbols, getRateBGN });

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
      getRateBGN,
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
  const lines = [
    `NAP annual tax declaration (чл. 50 ЗДДФЛ) — tax year ${r.taxYear}`,
    "",
    "Annex 5 Table 2 (code 508),BGN",
    `Sum of profits,${r.annex5.sumProfitsBGN}`,
    `Sum of losses,${r.annex5.sumLossesBGN}`,
    `Net taxable result,${r.annex5.netResultBGN}`,
    `Tax base,${r.annex5.taxBaseBGN}`,
    `Tax due (10%),${r.annex5.taxDueBGN}`,
    `Exempt result (чл. 13 EU markets),${r.annex5.exemptNetResultBGN}`,
    "",
    "Annex 8 Part IV dividends,Symbol,ISIN,Country,Gross BGN,Withheld abroad BGN,BG tax 5% BGN,Credit BGN,Due BGN",
    ...r.annex8.dividends.map(
      (d) => `,${d.symbol || ""},${d.isin || ""},${d.country || ""},${d.grossBGN},${d.withheldBGN},${d.bgTax},${d.creditBGN},${d.taxDueBGN}`,
    ),
    `Totals,,,,${r.annex8.totals.grossBGN},${r.annex8.totals.withheldBGN},${r.annex8.totals.bgTax},${r.annex8.totals.creditBGN},${r.annex8.totals.taxDueBGN}`,
    "",
    `Total tax due,${r.totalTaxDueBGN} BGN (${r.totalTaxDueEUR} EUR)`,
  ];
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="nap-${r.taxYear}.csv"`);
  res.send("\uFEFF" + lines.join("\n")); // BOM so Excel opens it as UTF-8
});
