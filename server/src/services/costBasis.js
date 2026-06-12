/**
 * Realized profit/loss engine using the weighted-average acquisition cost
 * required by Bulgarian law for identical financial assets bought at
 * different prices (чл. 33, ал. 6, т. 4 ЗДДФЛ — "средно претеглена цена").
 *
 * Every trade is converted to EUR at the official rate for its own date
 * (чл. 10, ал. 3 ЗДДФЛ), so the average cost is carried in EUR. Bulgaria
 * adopted the euro on 1 Jan 2026; for earlier dates this equals the old
 * BNB BGN fixing divided by the fixed rate 1.95583, so history is exact.
 */

/**
 * @param {Array} trades sorted ascending by date; each:
 *   { symbol, assetCategory, currency, date, quantity, proceeds, commFee }
 * @param {(currency: string, date: string) => number} getRateEUR
 * @returns {{ realized: Array, openPositions: Array }}
 */
export function computeRealized(trades, getRateEUR) {
  const positions = new Map(); // key -> { qty, avgPriceEUR }
  const realized = [];

  for (const t of trades) {
    const key = `${t.assetCategory}|${t.symbol}`;
    const rate = getRateEUR(t.currency, t.date);
    // Net cash flow of the trade in EUR: negative when buying, positive when selling.
    const cashEUR = (t.proceeds + t.commFee) * rate;
    // Effective per-unit price in EUR (cost incl. commission for buys,
    // net proceeds for sells). Positive in the normal case for both sides.
    const priceEUR = -cashEUR / t.quantity;

    let pos = positions.get(key);
    if (!pos) {
      pos = { qty: 0, avgPriceEUR: 0 };
      positions.set(key, pos);
    }

    let remaining = t.quantity;
    if (pos.qty !== 0 && Math.sign(pos.qty) !== Math.sign(remaining)) {
      // This trade closes (part of) the existing position.
      const closeQty = Math.sign(remaining) * Math.min(Math.abs(remaining), Math.abs(pos.qty));
      const closedUnits = Math.abs(closeQty);
      const proceedsEUR = priceEUR * closedUnits;
      const costEUR = pos.avgPriceEUR * closedUnits;
      // Long close (closeQty < 0): result = proceeds - cost.
      // Short close (closeQty > 0): result = original sale proceeds - buyback cost.
      const resultEUR = (priceEUR - pos.avgPriceEUR) * -closeQty;
      realized.push({
        symbol: t.symbol,
        assetCategory: t.assetCategory,
        currency: t.currency,
        date: t.date,
        quantityClosed: closedUnits,
        rate,
        proceedsEUR: closeQty < 0 ? round2(proceedsEUR) : round2(costEUR),
        costEUR: closeQty < 0 ? round2(costEUR) : round2(proceedsEUR),
        resultEUR: round2(resultEUR),
      });
      pos.qty += closeQty;
      remaining -= closeQty;
      if (pos.qty === 0) pos.avgPriceEUR = 0;
    }

    if (remaining !== 0) {
      // Opens or increases a position (possibly the opposite side after a flip).
      const newQty = pos.qty + remaining;
      pos.avgPriceEUR =
        (pos.avgPriceEUR * pos.qty + priceEUR * remaining) / newQty;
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
      avgCostEUR: round2(pos.avgPriceEUR),
    });
  }

  return { realized, openPositions };
}

export function round2(n) {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}
