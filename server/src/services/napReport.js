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
 */
import { computeRealized, round2 } from "./costBasis.js";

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
 * @param {object} options { taxYear, exemptSymbols: {SYM: true}, getRateBGN }
 */
export function buildNapReport(parsed, { taxYear, exemptSymbols = {}, getRateBGN }) {
  const inYear = (d) => d.startsWith(String(taxYear));
  const warnings = [...parsed.warnings];

  // --- Приложение 5: realized gains/losses --------------------------------
  // The average cost must be built from ALL trades (also prior years if the
  // statement covers them), but only disposals inside the tax year count.
  const { realized, openPositions } = computeRealized(parsed.trades, getRateBGN);
  const realizedInYear = realized.filter((r) => inYear(r.date));

  const taxable = realizedInYear.filter((r) => !exemptSymbols[r.symbol]);
  const exempt = realizedInYear.filter((r) => exemptSymbols[r.symbol]);

  const sumProfits = round2(taxable.filter((r) => r.resultBGN > 0).reduce((s, r) => s + r.resultBGN, 0));
  const sumLosses = round2(taxable.filter((r) => r.resultBGN < 0).reduce((s, r) => s - r.resultBGN, 0));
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
    const rate = getRateBGN(d.currency, d.date);
    const cur = byKey.get(key) || {
      symbol: d.symbol,
      isin: d.isin,
      country: d.country,
      grossBGN: 0,
      withheldBGN: 0,
    };
    cur.grossBGN += d.amount * rate;
    byKey.set(key, cur);
  }
  for (const w of whtInYear) {
    const key = w.isin || w.description;
    const rate = getRateBGN(w.currency, w.date);
    const cur = byKey.get(key);
    if (cur) {
      cur.withheldBGN += Math.abs(w.amount) * rate; // IBKR reports it negative
    } else {
      warnings.push(`Withholding tax row without a matching dividend: ${w.description}`);
    }
  }

  const dividendRows = [...byKey.values()].map((d) => {
    const grossBGN = round2(d.grossBGN);
    const withheldBGN = round2(d.withheldBGN);
    const bgTax = round2(grossBGN * 0.05);
    const credit = Math.min(withheldBGN, bgTax); // ordinary credit, capped (чл. 76)
    return {
      ...d,
      grossBGN,
      withheldBGN,
      bgTax,
      creditBGN: round2(credit),
      taxDueBGN: round2(bgTax - credit),
    };
  });
  const dividendTotals = {
    grossBGN: round2(dividendRows.reduce((s, r) => s + r.grossBGN, 0)),
    withheldBGN: round2(dividendRows.reduce((s, r) => s + r.withheldBGN, 0)),
    bgTax: round2(dividendRows.reduce((s, r) => s + r.bgTax, 0)),
    creditBGN: round2(dividendRows.reduce((s, r) => s + r.creditBGN, 0)),
    taxDueBGN: round2(dividendRows.reduce((s, r) => s + r.taxDueBGN, 0)),
  };

  const totalTaxDue = round2(capitalGainsTax + dividendTotals.taxDueBGN);

  return {
    taxYear,
    currencyNote:
      taxYear >= 2026
        ? "Bulgaria adopted the euro on 1 Jan 2026 — declare these amounts in EUR (BGN / 1.95583)."
        : "Amounts are in BGN, as required for tax years up to 2025.",
    annex5: {
      code: 508,
      description:
        "Приложение № 5, Таблица 2, код 508 — доходи от продажба на финансови активи",
      sumProfitsBGN: sumProfits,
      sumLossesBGN: sumLosses,
      netResultBGN: netResult,
      taxBaseBGN: taxBase,
      taxDueBGN: capitalGainsTax,
      taxableDisposals: realizedInYear.map((r) => ({ ...r, exempt: !!exemptSymbols[r.symbol] })),
      exemptNetResultBGN: round2(exempt.reduce((s, r) => s + r.resultBGN, 0)),
    },
    annex8: {
      description:
        "Приложение № 8, Част IV — дивиденти от чуждестранни лица (5% окончателен данък, чл. 38)",
      dividends: dividendRows,
      totals: dividendTotals,
      openForeignPositions: openPositions,
    },
    totalTaxDueBGN: totalTaxDue,
    totalTaxDueEUR: round2(totalTaxDue / 1.95583),
    warnings,
  };
}
