/**
 * Realized profit/loss engine using the weighted-average acquisition cost
 * required by Bulgarian law for identical financial assets bought at
 * different prices (чл. 33, ал. 6, т. 4 ЗДДФЛ — "средно претеглена цена").
 *
 * Every trade is converted to BGN at the BNB rate for its own date
 * (чл. 10, ал. 3 ЗДДФЛ), so the average cost is carried in BGN.
 */

/**
 * @param {Array} trades sorted ascending by date; each:
 *   { symbol, assetCategory, currency, date, quantity, proceeds, commFee }
 * @param {(currency: string, date: string) => number} getRateBGN
 * @returns {{ realized: Array, openPositions: Array }}
 */
export function computeRealized(trades, getRateBGN) {
  const positions = new Map(); // key -> { qty, avgPriceBGN }
  const realized = [];

  for (const t of trades) {
    const key = `${t.assetCategory}|${t.symbol}`;
    const rate = getRateBGN(t.currency, t.date);
    // Net cash flow of the trade in BGN: negative when buying, positive when selling.
    const cashBGN = (t.proceeds + t.commFee) * rate;
    // Effective per-unit price in BGN (cost incl. commission for buys,
    // net proceeds for sells). Positive in the normal case for both sides.
    const priceBGN = -cashBGN / t.quantity;

    let pos = positions.get(key);
    if (!pos) {
      pos = { qty: 0, avgPriceBGN: 0 };
      positions.set(key, pos);
    }

    let remaining = t.quantity;
    if (pos.qty !== 0 && Math.sign(pos.qty) !== Math.sign(remaining)) {
      // This trade closes (part of) the existing position.
      const closeQty = Math.sign(remaining) * Math.min(Math.abs(remaining), Math.abs(pos.qty));
      const closedUnits = Math.abs(closeQty);
      const proceedsBGN = priceBGN * closedUnits;
      const costBGN = pos.avgPriceBGN * closedUnits;
      // Long close (closeQty < 0): result = proceeds - cost.
      // Short close (closeQty > 0): result = original sale proceeds - buyback cost.
      const resultBGN = (priceBGN - pos.avgPriceBGN) * -closeQty;
      realized.push({
        symbol: t.symbol,
        assetCategory: t.assetCategory,
        currency: t.currency,
        date: t.date,
        quantityClosed: closedUnits,
        rate,
        proceedsBGN: closeQty < 0 ? round2(proceedsBGN) : round2(costBGN),
        costBGN: closeQty < 0 ? round2(costBGN) : round2(proceedsBGN),
        resultBGN: round2(resultBGN),
      });
      pos.qty += closeQty;
      remaining -= closeQty;
      if (pos.qty === 0) pos.avgPriceBGN = 0;
    }

    if (remaining !== 0) {
      // Opens or increases a position (possibly the opposite side after a flip).
      const newQty = pos.qty + remaining;
      pos.avgPriceBGN =
        (pos.avgPriceBGN * pos.qty + priceBGN * remaining) / newQty;
      pos.qty = newQty;
    }
  }

  const openPositions = [];
  for (const [key, pos] of positions) {
    if (pos.qty === 0) continue;
    const [assetCategory, symbol] = key.split("|");
    openPositions.push({
      symbol,
      assetCategory,
      quantity: pos.qty,
      avgCostBGN: round2(pos.avgPriceBGN),
    });
  }

  return { realized, openPositions };
}

export function round2(n) {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}
