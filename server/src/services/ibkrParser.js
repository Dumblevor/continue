/**
 * Parser for Interactive Brokers "Activity Statement" CSV exports
 * (Performance & Reports -> Statements -> Activity, format: CSV).
 *
 * The file is a multi-section CSV: every line starts with a section name
 * and a row type, e.g.
 *   Trades,Header,DataDiscriminator,Asset Category,Currency,Symbol,Date/Time,...
 *   Trades,Data,Order,Stocks,USD,AAPL,"2025-03-14, 09:30:15",10,...
 */

/** Split one CSV line honouring double quotes. */
export function splitCsvLine(line) {
  const out = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          cur += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cur += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      out.push(cur);
      cur = "";
    } else {
      cur += ch;
    }
  }
  out.push(cur);
  return out;
}

function toNumber(value) {
  if (value === undefined || value === null) return NaN;
  const cleaned = String(value).replace(/,/g, "").trim();
  if (cleaned === "" || cleaned === "--") return NaN;
  return Number(cleaned);
}

/** "2025-03-14, 09:30:15" -> "2025-03-14" */
function toIsoDate(value) {
  const m = String(value).match(/(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : null;
}

/**
 * Parse the raw statement text into structured records.
 * Returns { trades, dividends, withholdingTax, instruments, warnings }.
 */
export function parseActivityStatement(text) {
  const lines = text.split(/\r?\n/).filter((l) => l.trim() !== "");
  const headers = {}; // section name -> column names (after section + rowType)
  const trades = [];
  const dividends = [];
  const withholdingTax = [];
  const instruments = {}; // symbol -> { isin, listingExchange, description }
  const warnings = [];

  for (const line of lines) {
    const cells = splitCsvLine(line);
    const [section, rowType, ...rest] = cells;
    if (!section || !rowType) continue;

    if (rowType === "Header") {
      headers[section] = rest;
      continue;
    }
    if (rowType !== "Data") continue;

    const cols = headers[section];
    if (!cols) continue;
    const row = {};
    cols.forEach((name, i) => {
      row[name] = rest[i];
    });

    if (section === "Trades") {
      if (row.DataDiscriminator !== "Order") continue; // skip SubTotal/Total/ClosedLot rows
      const assetCategory = row["Asset Category"] || "";
      if (/forex|cash/i.test(assetCategory)) {
        warnings.push(
          `Skipped ${assetCategory} trade in ${row.Symbol || "?"} — FX/cash conversions are out of scope for the MVP.`,
        );
        continue;
      }
      const date = toIsoDate(row["Date/Time"]);
      const quantity = toNumber(row.Quantity);
      const proceeds = toNumber(row.Proceeds);
      const commFee = toNumber(row["Comm/Fee"]);
      if (!date || !Number.isFinite(quantity) || !Number.isFinite(proceeds)) {
        warnings.push(`Skipped unparseable trade row: ${line.slice(0, 120)}`);
        continue;
      }
      trades.push({
        assetCategory,
        currency: row.Currency,
        symbol: row.Symbol,
        date,
        quantity,
        proceeds, // negative for buys, positive for sells (in trade currency)
        commFee: Number.isFinite(commFee) ? commFee : 0, // negative
      });
    } else if (section === "Dividends" || section === "Withholding Tax") {
      // Subtotal rows have the literal currency "Total..." or an empty date.
      if (!row.Currency || /^total/i.test(row.Currency)) continue;
      const date = toIsoDate(row.Date);
      const amount = toNumber(row.Amount);
      if (!date || !Number.isFinite(amount)) continue;
      const description = row.Description || "";
      const symMatch = description.match(/^([A-Za-z0-9. ]+?)\s*\(([A-Z]{2}[A-Z0-9]{9}\d)\)/);
      const record = {
        currency: row.Currency,
        date,
        description,
        symbol: symMatch ? symMatch[1].trim() : null,
        isin: symMatch ? symMatch[2] : null,
        country: symMatch ? symMatch[2].slice(0, 2) : null,
        amount,
      };
      (section === "Dividends" ? dividends : withholdingTax).push(record);
    } else if (section === "Financial Instrument Information") {
      const symbolField = row.Symbol || "";
      // One row can describe several symbols ("AAPL, MSFT").
      for (const sym of symbolField.split(",").map((s) => s.trim()).filter(Boolean)) {
        instruments[sym] = {
          isin: row["Security ID"] || null,
          listingExchange: row["Listing Exch"] || null,
          description: row.Description || null,
        };
      }
    }
  }

  trades.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  return { trades, dividends, withholdingTax, instruments, warnings };
}
