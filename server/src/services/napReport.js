/**
 * Builds the figures for the NAP annual tax declaration (декларация по
 * чл. 50 ЗДДФЛ) from parsed IBKR data:
 *
 *  - Приложение № 5, Таблица 2, код 508: net result from disposal of
 *    financial assets — sum of per-transaction profits minus sum of
 *    per-transaction losses (чл. 33, ал. 3), taxed at 10%.
 *  - чл. 13, ал. 1, т. 3 exemption: disposals on EU/EEA regulated markets
 *    are tax-free and reported separately (informative).
 *  - Приложение № 8, Част IV: foreign dividends — 5% final tax (чл. 38,
 *    ал. 1) with ordinary foreign tax credit capped at the Bulgarian tax.
 *  - Приложение № 8 also lists open foreign securities positions
 *    (held through the foreign broker) for the disclosure part.
 *
 * Currency: Bulgaria adopted the euro on 1 January 2026. Declarations
 * filed from 2026 onwards (i.e. for income year 2025 and later) are in
 * EUR; earlier tax years were declared in BGN. The engine computes in
 * EUR and the report states which unit to file in.
 */
import { computeRealized, round2 } from "./costBasis.js";
import { BGN_PER_EUR } from "./rates.js";

/**
 * IBKR "Listing Exch" codes that are EU/EEA regulated markets, used only to
 * PRE-SELECT the чл. 13 exemption; the user confirms per symbol in the UI.
 */
export const EU_EEA_EXCHANGES = new Set([
  "IBIS", "IBIS2", "FWB", "FWB2", "SWB", "GETTEX", "GETTEX2", // Germany
  "SBF", // Euronext Paris
  "AEB", // Euronext Amsterdam
  "ENEXT.BE", "BVME", "BVME.ETF", "BM", "MEFF", // Brussels, Milan, Madrid
  "LISSE", "WSE", "PRA", "BUX", "ATH", "VSE", "OMXNO",
  "SFB", "HEX", "CPH", "OSE", // Nordics (incl. EEA Norway)
]);

export function suggestExemptSymbols(instruments) {
  const exempt = {};
  for (const [symbol, info] of Object.entries(instruments)) {
    if (info.listingExchange && EU_EEA_EXCHANGES.has(info.listingExchange)) {
      exempt[symbol] = true;
    }
  }
  return exempt;
}

/**
 * @param {object} parsed output of parseActivityStatement()
 * @param {object} options { taxYear, exemptSymbols: {SYM: true}, getRateEUR }
 */
export function buildNapReport(parsed, { taxYear, exemptSymbols = {}, getRateEUR }) {
  const inYear = (d) => d.startsWith(String(taxYear));
  const warnings = [...parsed.warnings];

  // Declarations for income year 2025 are filed in 2026, after the euro
  // changeover, so they are already in EUR; 2024 and earlier were in BGN.
  const reportingCurrency = taxYear >= 2025 ? "EUR" : "BGN";

  // --- Приложение 5: realized gains/losses --------------------------------
  // The average cost must be built from ALL trades (also prior years if the
  // statement covers them), but only disposals inside the tax year count.
  const { realized, openPositions } = computeRealized(parsed.trades, getRateEUR);
  const realizedInYear = realized.filter((r) => inYear(r.date));

  const taxable = realizedInYear.filter((r) => !exemptSymbols[r.symbol]);
  const exempt = realizedInYear.filter((r) => exemptSymbols[r.symbol]);

  const sumProfits = round2(taxable.filter((r) => r.resultEUR > 0).reduce((s, r) => s + r.resultEUR, 0));
  const sumLosses = round2(taxable.filter((r) => r.resultEUR < 0).reduce((s, r) => s - r.resultEUR, 0));
  const netResult = round2(sumProfits - sumLosses);
  const taxBase = Math.max(0, netResult); // a net loss is not carried forward under ЗДДФЛ
  const capitalGainsTax = round2(taxBase * 0.1);
  if (netResult < 0) {
    warnings.push(
      "Net result from taxable disposals is a loss — the tax base is 0 and the loss cannot be carried forward (ЗДДФЛ).",
    );
  }

  // --- Приложение 8: dividends --------------------------------------------
  const dividendsInYear = parsed.dividends.filter((d) => inYear(d.date));
  const whtInYear = parsed.withholdingTax.filter((d) => inYear(d.date));

  // Aggregate per ISIN (fallback: description) and attach withholding tax.
  const byKey = new Map();
  for (const d of dividendsInYear) {
    const key = d.isin || d.description;
    const rate = getRateEUR(d.currency, d.date);
    const cur = byKey.get(key) || {
      symbol: d.symbol,
      isin: d.isin,
      country: d.country,
      grossEUR: 0,
      withheldEUR: 0,
    };
    cur.grossEUR += d.amount * rate;
    byKey.set(key, cur);
  }
  for (const w of whtInYear) {
    const key = w.isin || w.description;
    const rate = getRateEUR(w.currency, w.date);
    const cur = byKey.get(key);
    if (cur) {
      cur.withheldEUR += Math.abs(w.amount) * rate; // IBKR reports it negative
    } else {
      warnings.push(`Withholding tax row without a matching dividend: ${w.description}`);
    }
  }

  const dividendRows = [...byKey.values()].map((d) => {
    const grossEUR = round2(d.grossEUR);
    const withheldEUR = round2(d.withheldEUR);
    const bgTax = round2(grossEUR * 0.05);
    const credit = Math.min(withheldEUR, bgTax); // ordinary credit, capped (чл. 76)
    return {
      ...d,
      grossEUR,
      withheldEUR,
      bgTaxEUR: bgTax,
      creditEUR: round2(credit),
      taxDueEUR: round2(bgTax - credit),
    };
  });
  const dividendTotals = {
    grossEUR: round2(dividendRows.reduce((s, r) => s + r.grossEUR, 0)),
    withheldEUR: round2(dividendRows.reduce((s, r) => s + r.withheldEUR, 0)),
    bgTaxEUR: round2(dividendRows.reduce((s, r) => s + r.bgTaxEUR, 0)),
    creditEUR: round2(dividendRows.reduce((s, r) => s + r.creditEUR, 0)),
    taxDueEUR: round2(dividendRows.reduce((s, r) => s + r.taxDueEUR, 0)),
  };

  const totalTaxDue = round2(capitalGainsTax + dividendTotals.taxDueEUR);

  return {
    taxYear,
    reportingCurrency,
    currencyNote:
      reportingCurrency === "EUR"
        ? `Bulgaria adopted the euro on 1 January 2026 — the declaration for income year ${taxYear} is filed after the changeover, so declare these amounts in EUR.`
        : `Tax year ${taxYear} was declared in BGN — multiply the EUR figures by the fixed rate ${BGN_PER_EUR} (shown converted in the export).`,
    annex5: {
      code: 508,
      description:
        "Приложение № 5, Таблица 2, код 508 — доходи от продажба на финансови активи",
      sumProfitsEUR: sumProfits,
      sumLossesEUR: sumLosses,
      netResultEUR: netResult,
      taxBaseEUR: taxBase,
      taxDueEUR: capitalGainsTax,
      taxableDisposals: realizedInYear.map((r) => ({ ...r, exempt: !!exemptSymbols[r.symbol] })),
      exemptNetResultEUR: round2(exempt.reduce((s, r) => s + r.resultEUR, 0)),
    },
    annex8: {
      description:
        "Приложение № 8, Част IV — дивиденти от чуждестранни лица (5% окончателен данък, чл. 38)",
      dividends: dividendRows,
      totals: dividendTotals,
      openForeignPositions: openPositions,
    },
    totalTaxDueEUR: totalTaxDue,
    totalTaxDueBGN: round2(totalTaxDue * BGN_PER_EUR),
    warnings,
  };
}
