# IBKR → НАП: Bulgarian annual tax declaration helper

Upload your **Interactive Brokers Activity Statement (CSV)** and get the
numbers you need for the Bulgarian annual tax return (годишна данъчна
декларация по чл. 50 ЗДДФЛ):

- **Приложение № 5, Таблица 2, код 508** — realized gains/losses from selling
  stocks, ETFs and options, computed per transaction with the
  **weighted-average acquisition cost** required by чл. 33, ал. 6, т. 4 ЗДДФЛ,
  netted per чл. 33, ал. 3 and taxed at **10%**.
- **чл. 13, ал. 1, т. 3 exemption** — disposals on **EU/EEA regulated markets**
  are tax-free. The app pre-selects symbols listed on EU venues (from IBKR's
  "Financial Instrument Information" section) and lets you toggle each one.
- **Приложение № 8, Част IV** — foreign dividends: **5% final tax** (чл. 38)
  with the ordinary foreign tax credit capped at the Bulgarian tax (so typical
  US dividends with 10% treaty withholding owe nothing extra).
- **Open foreign positions** at the broker, for the Annex 8 disclosure.

**Bulgaria adopted the euro on 1 January 2026**, so the engine works in EUR.
Every cash flow is converted at the **official rate for its own date**
(чл. 10, ал. 3) using the ECB euro reference feed — for pre-changeover dates
this is exactly the old BNB fixing divided by the fixed rate 1.95583, so
history is unchanged. Declarations filed from 2026 onwards (income year 2025
and later) are produced in **EUR**; older tax years are converted to **BGN**
at the fixed rate automatically. Offline? Put EUR-per-unit rates in
`server/data/manual-rates.json`: `{ "USD": { "2025-03-14": 0.9276 } }`
(see `manual-rates.example.json`).

## Stack

MERN: **M**ongoDB (optional — falls back to in-memory storage), **E**xpress,
**R**eact (Vite), **N**ode 18+.

## Run it

```bash
# 1. API (port 4000)
cd server
npm install
npm test          # smoke test on sample-data/ibkr-activity-sample.csv
npm start         # set MONGODB_URI=mongodb://... to persist reports

# 2. UI (port 5173, proxies /api to 4000)
cd ../client
npm install
npm run dev
```

For a single-process deployment: `cd client && npm run build`, then `npm start`
in `server/` also serves the built UI on port 4000.

## Deploying (Netlify + Render)

The repo ships deploy configs for a free-tier split deployment:

**API on Render** — [dashboard.render.com](https://dashboard.render.com) →
*New + → Blueprint* → connect this repo/branch. `render.yaml` creates the
`ib-nap-tax-api` web service (root `server/`, health check `/api/health`).
Optionally set `MONGODB_URI` (free MongoDB Atlas cluster) — without it,
reports live in memory and disappear when the free instance sleeps.

**Client on Netlify** — [app.netlify.com](https://app.netlify.com) →
*Add new site → Import an existing project* → pick the same repo/branch.
`netlify.toml` sets base `client/`, build `npm run build`, publish `dist`,
and proxies `/api/*` to `https://ib-nap-tax-api.onrender.com`. If Render
assigned a different URL, update the redirect in `netlify.toml` (or set the
`VITE_API_BASE` build env var to the Render URL instead).

Free Render instances cold-start in ~30 s after idling — the first upload of
the day may be slow.

## Getting the CSV from Interactive Brokers

Client Portal → **Performance & Reports → Statements → Activity**, period
*Annual* (or a custom range covering all years in which you bought the
positions you sold — the average cost needs the buys too), format **CSV**.

## API

| Method | Path | Description |
| --- | --- | --- |
| POST | `/api/reports` | multipart upload: `statement` (CSV file), `taxYear` |
| GET | `/api/reports/:id` | fetch a computed report |
| PATCH | `/api/reports/:id/exemptions` | `{ "VWCE": true }` — toggle чл. 13 exemption, recomputes |
| GET | `/api/reports/:id/export.csv` | CSV with the figures to copy into the NAP e-portal |

## MVP limitations (read before filing!)

- **Not tax advice.** Verify everything, ideally with an accountant.
- Buys made **before** the statement period are unknown to the app — export a
  statement range that includes them, or the cost basis will be wrong.
- FX/Forex conversions and cash interest are skipped (interest from brokers is
  taxable under чл. 35 — add it manually to Приложение 6 for now).
- Corporate actions (splits, mergers, spin-offs) are not handled.
- The EU-venue auto-detection is a heuristic over IBKR exchange codes — you
  confirm each symbol; equivalence of third-country markets is not assessed.
- The чл. 13 exemption applies to trades **executed on** the regulated market;
  an EU listing alone is not conclusive.
