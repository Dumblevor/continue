/**
 * End-to-end smoke test: parse the sample IBKR statement, compute the NAP
 * report with stubbed exchange rates, and check the figures by hand.
 * Run with: npm test
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseActivityStatement } from "../src/services/ibkrParser.js";
import { buildNapReport, suggestExemptSymbols } from "../src/services/napReport.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const csv = fs.readFileSync(
  path.join(__dirname, "..", "..", "sample-data", "ibkr-activity-sample.csv"),
  "utf8",
);

// Fixed rates so expected values are hand-checkable: 1 USD = 0.90 EUR.
const getRateEUR = (ccy) => ({ USD: 0.9, EUR: 1, BGN: 1 / 1.95583 })[ccy];

const parsed = parseActivityStatement(csv);
assert.equal(parsed.trades.length, 7, "should parse 7 Order rows (no SubTotal)");
assert.equal(parsed.dividends.length, 2, "should parse 2 dividend rows (no Total)");
assert.equal(parsed.withholdingTax.length, 2);
assert.equal(parsed.instruments.VWCE.listingExchange, "IBIS2");

const exemptSymbols = suggestExemptSymbols(parsed.instruments);
assert.deepEqual(exemptSymbols, { VWCE: true }, "VWCE (Xetra) should be pre-marked exempt");

const report = buildNapReport(parsed, { taxYear: 2025, exemptSymbols, getRateEUR });

const close = (actual, expected, label) =>
  assert.ok(Math.abs(actual - expected) < 0.011, `${label}: got ${actual}, want ~${expected}`);

assert.equal(report.reportingCurrency, "EUR", "2025 is declared in EUR (filed after changeover)");

// AAPL: avg cost (1801 + 2001) * 0.9 / 20 = 171.09 EUR/share;
//       sell 15 for 3298.5 USD * 0.9 = 2968.65 EUR -> profit 402.30.
// TSLA: cost 1251 * 0.9 = 1125.90; sell for 1049 * 0.9 = 944.10 -> loss 181.80.
close(report.annex5.sumProfitsEUR, 402.3, "sum of profits");
close(report.annex5.sumLossesEUR, 181.8, "sum of losses");
close(report.annex5.netResultEUR, 220.5, "net result");
close(report.annex5.taxDueEUR, 22.05, "capital gains tax 10%");
// VWCE (exempt): buy 20 for 2203 EUR, sell 8 for 997 EUR -> +115.80 EUR.
close(report.annex5.exemptNetResultEUR, 115.8, "exempt EU-market result");

// Dividends: 10.20 USD gross = 9.18 EUR; BG tax 5% = 0.46; US withholding
// 1.02 USD = 0.92 EUR, credit capped at 0.46 -> nothing due.
close(report.annex8.totals.grossEUR, 9.18, "gross dividends");
close(report.annex8.totals.bgTaxEUR, 0.46, "dividend tax 5%");
close(report.annex8.totals.creditEUR, 0.46, "foreign tax credit (capped)");
close(report.annex8.totals.taxDueEUR, 0, "dividend tax due");

close(report.totalTaxDueEUR, 22.05, "total tax due (EUR)");
close(report.totalTaxDueBGN, 43.13, "total tax due converted at the fixed 1.95583");

const open = Object.fromEntries(report.annex8.openForeignPositions.map((p) => [p.symbol, p]));
assert.equal(open.AAPL.quantity, 5);
assert.equal(open.VWCE.quantity, 12);
close(open.AAPL.avgCostEUR, 171.09, "AAPL remaining avg cost");

// Pre-changeover tax years are declared in BGN.
const oldReport = buildNapReport(parsed, { taxYear: 2024, exemptSymbols, getRateEUR });
assert.equal(oldReport.reportingCurrency, "BGN");

console.log("✓ smoke test passed");
