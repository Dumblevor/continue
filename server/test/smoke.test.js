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

// Fixed rates so expected values are hand-checkable: USD=1.8 BGN, EUR=peg.
const getRateBGN = (ccy) => ({ USD: 1.8, EUR: 1.95583, BGN: 1 })[ccy];

const parsed = parseActivityStatement(csv);
assert.equal(parsed.trades.length, 7, "should parse 7 Order rows (no SubTotal)");
assert.equal(parsed.dividends.length, 2, "should parse 2 dividend rows (no Total)");
assert.equal(parsed.withholdingTax.length, 2);
assert.equal(parsed.instruments.VWCE.listingExchange, "IBIS2");

const exemptSymbols = suggestExemptSymbols(parsed.instruments);
assert.deepEqual(exemptSymbols, { VWCE: true }, "VWCE (Xetra) should be pre-marked exempt");

const report = buildNapReport(parsed, { taxYear: 2025, exemptSymbols, getRateBGN });

const close = (actual, expected, label) =>
  assert.ok(Math.abs(actual - expected) < 0.011, `${label}: got ${actual}, want ~${expected}`);

// AAPL: avg cost (1801 + 2001) * 1.8 / 20 = 342.18 BGN/share;
//       sell 15 for 3298.5 USD * 1.8 = 5937.30 BGN -> profit 804.60.
// TSLA: cost 1251 * 1.8 = 2251.80; sell for 1049 * 1.8 = 1888.20 -> loss 363.60.
close(report.annex5.sumProfitsBGN, 804.6, "sum of profits");
close(report.annex5.sumLossesBGN, 363.6, "sum of losses");
close(report.annex5.netResultBGN, 441.0, "net result");
close(report.annex5.taxDueBGN, 44.1, "capital gains tax 10%");
// VWCE (exempt): buy 20 for 2203 EUR, sell 8 for 997 EUR -> +226.48 BGN.
close(report.annex5.exemptNetResultBGN, 226.48, "exempt EU-market result");

// Dividends: 10.20 USD gross = 18.36 BGN; BG tax 5% = 0.92; US withholding
// 1.02 USD = 1.84 BGN, credit capped at 0.92 -> nothing due.
close(report.annex8.totals.grossBGN, 18.36, "gross dividends");
close(report.annex8.totals.bgTax, 0.92, "dividend tax 5%");
close(report.annex8.totals.creditBGN, 0.92, "foreign tax credit (capped)");
close(report.annex8.totals.taxDueBGN, 0, "dividend tax due");

close(report.totalTaxDueBGN, 44.1, "total tax due");

const open = Object.fromEntries(report.annex8.openForeignPositions.map((p) => [p.symbol, p]));
assert.equal(open.AAPL.quantity, 5);
assert.equal(open.VWCE.quantity, 12);
close(open.AAPL.avgCostBGN, 342.18, "AAPL remaining avg cost");

console.log("✓ smoke test passed");
console.log(JSON.stringify(report, null, 2));
