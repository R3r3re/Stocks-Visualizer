# Stock Technical Entry Visualizer & Multi-Market Screener

A progressive web app (PWA) and Netlify serverless backend for screening technical entry points (EMA 25 / EMA 50 Golden Cross breakouts and EMA 25 pullback bounces) across **US**, **SGX**, and **Bursa Malaysia** equities.

## Project Structure

```text
├── index.html
├── manifest.json
├── service-worker.js
├── netlify.toml
├── README.md
├── icons/
│   ├── icon-192.png
│   └── icon-512.png
└── netlify/
    └── functions/
        ├── get-stocks.js
        ├── screen-stocks.js
        └── update-data.js
```

## Required Netlify Environment Variables

Configure these keys in **Netlify Dashboard → Site configuration → Environment variables** (or in a local `.env` file in the project root when running `netlify dev`):

| Variable | Required | Description |
| :--- | :--- | :--- |
| `EODHD_API_KEY` | Optional (falls back to `demo`) | API token from EODHD for fetching 60-day OHLCV bars and real-time quotes. When omitted, `get-stocks.js` automatically returns clearly labeled `demo` proxy data. |
| `SUPABASE_URL` | Optional (for scheduled persistence) | Your Supabase project URL (e.g., `https://your-project.supabase.co`). |
| `SUPABASE_SERVICE_ROLE_KEY` | Optional (server-side only) | Service role key used exclusively inside `netlify/functions/update-data.js` for upserting snapshots. Never expose this key in `index.html` or client-side JS. |

## Local Development & Testing (`netlify dev`)

1. **Install the Netlify CLI** (if not already installed):
   ```bash
   npm install -g netlify-cli
   ```

2. **Start the local development server** (serves static PWA assets and serverless functions on `http://localhost:8888`):
   ```bash
   netlify dev
   ```

3. **Test the Serverless Endpoints**:

   * **Fetch SGX stocks (returns live EODHD data if `EODHD_API_KEY` is set, otherwise `demo` fallback):**
     ```bash
     curl "http://localhost:8888/.netlify/functions/get-stocks?market=SGX"
     ```

   * **Fetch specific custom tickers across markets:**
     ```bash
     curl "http://localhost:8888/.netlify/functions/get-stocks?tickers=NVDA,D05.SI,1155.KL"
     ```

   * **Evaluate & rank stocks via `screen-stocks.js`:**
     ```bash
     curl -X POST "http://localhost:8888/.netlify/functions/screen-stocks" \
       -H "Content-Type: application/json" \
       -d '{
         "stocks": [
           {
             "ticker": "D05.SI",
             "name": "DBS Group",
             "market": "SGX",
             "currency": "S$",
             "closes": [38.0,38.2,38.4,38.5,38.7,38.9,39.0,39.2,39.1,39.4,39.6,39.8,40.0,40.1,40.3,40.5,40.4,40.6,40.8,41.0,41.1,41.3,41.5,41.6,41.8,42.0,42.1,42.3,42.5,42.6,42.8,43.0,43.1,43.3,43.5,43.6,43.8,44.0,44.1,44.3,44.5,44.6,44.8,45.0,45.1,45.3,45.5,45.6,45.8,46.5],
             "volumes": [1800000,1750000,1900000,1850000,1700000,1820000,1880000,1920000,1760000,1810000,1840000,1950000,1890000,1780000,1830000,1870000,1910000,1790000,1860000,1940000,1820000,1850000,1900000,1880000,1810000,1840000,1890000,1920000,1860000,1830000,1870000,1910000,1850000,1880000,1940000,1890000,1860000,1910000,1950000,1880000,1920000,1960000,1900000,1940000,1980000,1930000,1970000,2010000,1990000,3600000]
           }
         ],
         "ema25VolThreshold": 1.5,
         "pullbackTolerancePct": 2.0,
         "pullbackVolThreshold": 1.2
       }'
     ```

   * **Manually trigger the scheduled `update-data` function locally:**
     ```bash
     netlify functions:invoke update-data
     ```

## Disclaimer

This application is a technical screening and visualization prototype. Synthesized and proxy series are labeled for demonstration purposes and do not constitute financial or investment advice.
