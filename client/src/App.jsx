import React, { useState } from "react";

const BGN_PER_EUR = 1.95583;

// Same-origin by default (Netlify proxies /api to Render); set VITE_API_BASE
// to call the Render service directly instead.
const API_BASE = import.meta.env.VITE_API_BASE || "";

async function api(url, options) {
  const res = await fetch(API_BASE + url, options);
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || `HTTP ${res.status}`);
  return body;
}

export default function App() {
  const [taxYear, setTaxYear] = useState(new Date().getFullYear() - 1);
  const [file, setFile] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [result, setResult] = useState(null); // { id, exemptSymbols, instruments, report }

  const upload = async (e) => {
    e.preventDefault();
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      const form = new FormData();
      form.append("statement", file);
      form.append("taxYear", taxYear);
      setResult(await api("/api/reports", { method: "POST", body: form }));
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const toggleExempt = async (symbol, value) => {
    setBusy(true);
    try {
      setResult(
        await api(`/api/reports/${result.id}/exemptions`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ [symbol]: value }),
        }),
      );
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="container">
      <h1>IBKR → НАП: годишна данъчна декларация</h1>
      <p className="subtitle">
        Upload your Interactive Brokers Activity Statement (CSV) and get the figures for the annual
        tax return (чл. 50 ЗДДФЛ) — Приложение 5 (код 508) and Приложение 8. Amounts are in euro
        (Bulgaria adopted it on 1 January 2026); pre-2025 tax years are shown in BGN automatically.
      </p>

      <form className="card" onSubmit={upload}>
        <h2>1. Activity Statement</h2>
        <div className="upload-row">
          <input type="file" accept=".csv,text/csv" onChange={(e) => setFile(e.target.files[0])} />
          <label>
            Tax year{" "}
            <input
              type="number"
              value={taxYear}
              min="2015"
              max="2030"
              onChange={(e) => setTaxYear(Number(e.target.value))}
            />
          </label>
          <button type="submit" disabled={!file || busy}>
            {busy ? "Computing…" : "Compute"}
          </button>
        </div>
        {error && <div className="error">{error}</div>}
      </form>

      {result && <Report result={result} busy={busy} onToggleExempt={toggleExempt} />}

      <p className="footnote">
        ⚠️ This tool is an MVP and not tax advice. Acquisition cost uses the weighted-average method
        (чл. 33, ал. 6, т. 4 ЗДДФЛ); FX conversion uses the official ECB/BNB rate for each
        transaction date (чл. 10, ал. 3). Verify the чл. 13, ал. 1, т. 3 exemption (EU/EEA
        regulated markets) per symbol yourself and consult an accountant before filing.
      </p>
    </div>
  );
}

function Report({ result, busy, onToggleExempt }) {
  const { report, exemptSymbols, instruments } = result;
  const a5 = report.annex5;
  const a8 = report.annex8;
  const inBGN = report.reportingCurrency === "BGN";

  // The engine works in EUR; pre-2025 declarations were filed in BGN, so
  // convert for display at the fixed changeover rate.
  const fmt = (eur) => {
    const v = inBGN ? eur * BGN_PER_EUR : eur;
    const s = new Intl.NumberFormat("bg-BG", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(v ?? 0);
    return `${s} ${inBGN ? "лв." : "€"}`;
  };

  return (
    <>
      {report.warnings.map((w, i) => (
        <div key={i} className="warning">{w}</div>
      ))}

      <div className="card">
        <h2>2. Summary — tax year {report.taxYear}</h2>
        <div className="summary-grid">
          <div className="metric">
            <div className="label">Capital gains tax (Прил. 5, код 508)</div>
            <div className="value">{fmt(a5.taxDueEUR)}</div>
          </div>
          <div className="metric">
            <div className="label">Dividend tax due (Прил. 8)</div>
            <div className="value">{fmt(a8.totals.taxDueEUR)}</div>
          </div>
          <div className="metric total">
            <div className="label">Total tax due</div>
            <div className="value">
              {fmt(report.totalTaxDueEUR)}{" "}
              <small>
                ({inBGN ? `${report.totalTaxDueEUR} €` : `${report.totalTaxDueBGN} лв.`})
              </small>
            </div>
          </div>
        </div>
        <p className="footnote">{report.currencyNote}</p>
        <a className="button" href={`${API_BASE}/api/reports/${result.id}/export.csv`}>
          Download CSV for НАП
        </a>
      </div>

      <div className="card">
        <h2>3. Приложение 5, Таблица 2 (код 508) — продажби на финансови активи</h2>
        <table>
          <tbody>
            <tr><td className="left">Сума на печалбите</td><td>{fmt(a5.sumProfitsEUR)}</td></tr>
            <tr><td className="left">Сума на загубите</td><td>{fmt(a5.sumLossesEUR)}</td></tr>
            <tr><td className="left"><b>Облагаем доход (нетен резултат)</b></td><td><b>{fmt(a5.netResultEUR)}</b></td></tr>
            <tr><td className="left">Данък 10%</td><td>{fmt(a5.taxDueEUR)}</td></tr>
            <tr><td className="left">Необлагаем резултат (чл. 13 — регулиран пазар в ЕС/ЕИП)</td><td>{fmt(a5.exemptNetResultEUR)}</td></tr>
          </tbody>
        </table>

        <h2 style={{ marginTop: 18 }}>Сделки (реализиран резултат)</h2>
        <table>
          <thead>
            <tr>
              <th className="left">Symbol</th>
              <th>Date</th>
              <th>Qty</th>
              <th>Proceeds</th>
              <th>Cost</th>
              <th>Result</th>
              <th>Exempt (чл. 13)</th>
            </tr>
          </thead>
          <tbody>
            {a5.taxableDisposals.map((r, i) => (
              <tr key={i}>
                <td className="left">
                  {r.symbol}
                  {instruments[r.symbol]?.listingExchange && (
                    <span className="tag">{instruments[r.symbol].listingExchange}</span>
                  )}
                </td>
                <td>{r.date}</td>
                <td>{r.quantityClosed}</td>
                <td>{fmt(r.proceedsEUR)}</td>
                <td>{fmt(r.costEUR)}</td>
                <td className={r.resultEUR < 0 ? "neg" : "pos"}>{fmt(r.resultEUR)}</td>
                <td>
                  <input
                    type="checkbox"
                    disabled={busy}
                    checked={!!exemptSymbols[r.symbol]}
                    onChange={(e) => onToggleExempt(r.symbol, e.target.checked)}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {a5.taxableDisposals.length === 0 && <p>No disposals in {report.taxYear}.</p>}
      </div>

      <div className="card">
        <h2>4. Приложение 8, Част IV — дивиденти от чужбина</h2>
        <table>
          <thead>
            <tr>
              <th className="left">Symbol</th>
              <th className="left">ISIN</th>
              <th>Country</th>
              <th>Брутен дивидент</th>
              <th>Удържан данък</th>
              <th>Данък 5%</th>
              <th>Данъчен кредит</th>
              <th>Дължим</th>
            </tr>
          </thead>
          <tbody>
            {a8.dividends.map((d, i) => (
              <tr key={i}>
                <td className="left">{d.symbol || "—"}</td>
                <td className="left">{d.isin || "—"}</td>
                <td>{d.country || "—"}</td>
                <td>{fmt(d.grossEUR)}</td>
                <td>{fmt(d.withheldEUR)}</td>
                <td>{fmt(d.bgTaxEUR)}</td>
                <td>{fmt(d.creditEUR)}</td>
                <td>{fmt(d.taxDueEUR)}</td>
              </tr>
            ))}
            <tr>
              <td className="left"><b>Total</b></td>
              <td /><td />
              <td><b>{fmt(a8.totals.grossEUR)}</b></td>
              <td><b>{fmt(a8.totals.withheldEUR)}</b></td>
              <td><b>{fmt(a8.totals.bgTaxEUR)}</b></td>
              <td><b>{fmt(a8.totals.creditEUR)}</b></td>
              <td><b>{fmt(a8.totals.taxDueEUR)}</b></td>
            </tr>
          </tbody>
        </table>
        {a8.dividends.length === 0 && <p>No dividends in {report.taxYear}.</p>}

        <h2 style={{ marginTop: 18 }}>Открити позиции в чужбина (за декларирането в Прил. 8)</h2>
        <table>
          <thead>
            <tr>
              <th className="left">Symbol</th>
              <th>Quantity</th>
              <th>Avg cost</th>
            </tr>
          </thead>
          <tbody>
            {a8.openForeignPositions.map((p, i) => (
              <tr key={i}>
                <td className="left">{p.symbol}</td>
                <td>{p.quantity}</td>
                <td>{fmt(p.avgCostEUR)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
