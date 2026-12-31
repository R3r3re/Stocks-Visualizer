// Scheduled daily market refresh (22:00 UTC Mon-Fri, after US close & ahead of SGX/Bursa open)
// Fetches 60-day EOD OHLCV bars for 9 tickers (9 EODHD API calls/day, well within 20/day Free limit)
// and upserts them into Supabase so get-stocks.js serves unlimited cached reads.

export const config = {
  schedule: "0 22 * * 1-5"
};

const WATCHLIST = [
  { ticker: "NVDA.US", eodTicker: "NVDA.US", market: "US", name: "NVIDIA Corp.", currency: "$", dividendYieldPct: 0.03 },
  { ticker: "AAPL.US", eodTicker: "AAPL.US", market: "US", name: "Apple Inc.", currency: "$", dividendYieldPct: 0.44 },
  { ticker: "MSFT.US", eodTicker: "MSFT.US", market: "US", name: "Microsoft Corp.", currency: "$", dividendYieldPct: 0.72 },
  { ticker: "D05.SI", eodTicker: "D05.SG", market: "SGX", name: "DBS Group", currency: "S$", dividendYieldPct: 5.10 },
  { ticker: "O39.SI", eodTicker: "O39.SG", market: "SGX", name: "OCBC Bank", currency: "S$", dividendYieldPct: 5.35 },
  { ticker: "A17U.SI", eodTicker: "A17U.SG", market: "SGX", name: "CapitaLand Ascendas REIT", currency: "S$", dividendYieldPct: 5.65 },
  { ticker: "1155.KL", eodTicker: "1155.KL", market: "BURSA", name: "Maybank", currency: "RM", dividendYieldPct: 5.80 },
  { ticker: "5347.KL", eodTicker: "5347.KL", market: "BURSA", name: "Tenaga Nasional", currency: "RM", dividendYieldPct: 3.40 },
  { ticker: "1295.KL", eodTicker: "1295.KL", market: "BURSA", name: "Public Bank", currency: "RM", dividendYieldPct: 4.30 }
];

export default async () => {
  const startedAt = Date.now();
  const apiKey = process.env.EODHD_API_KEY;
  const supabaseUrl = process.env.SUPABASE_URL;
  const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!apiKey) {
    console.log("[update-data] Skipped: EODHD_API_KEY is not configured.");
    return new Response(JSON.stringify({ ok: true, mode: "demo-skipped" }), {
      status: 200,
      headers: { "Content-Type": "application/json" }
    });
  }

  // Fetch ~95 calendar days to guarantee at least 60 trading sessions
  const fromDate = new Date(Date.now() - 95 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const summary = { US: 0, SGX: 0, BURSA: 0, errors: [] };
  const rowsToUpsert = [];

  // Process by exchange batch to stay within Netlify function execution limits
  for (const market of ["US", "SGX", "BURSA"]) {
    const batch = WATCHLIST.filter((item) => item.market === market);
    const batchResults = await Promise.allSettled(
      batch.map(async (item) => {
        const endpoint = `https://eodhd.com/api/eod/${encodeURIComponent(item.eodTicker)}?api_token=${apiKey}&fmt=json&from=${fromDate}`;
        const res = await fetch(endpoint);
        if (!res.ok) throw new Error(`${item.eodTicker}: HTTP ${res.status}`);

        const bars = await res.json();
        const recent = Array.isArray(bars) ? bars.slice(-60) : [];
        if (recent.length === 0) throw new Error(`${item.eodTicker}: Empty EOD response`);

        const closes = recent.map((b) => Number(b.adjusted_close ?? b.close));
        const volumes = recent.map((b) => Number(b.volume || 0));

        return {
          ticker: item.ticker,
          market: item.market,
          name: item.name,
          currency: item.currency,
          closes,
          volumes,
          latest_close: closes[closes.length - 1],
          latest_volume: volumes[volumes.length - 1],
          dividend_yield_pct: item.dividendYieldPct,
          source: "live-eodhd",
          updated_at: new Date().toISOString()
        };
      })
    );

    for (const result of batchResults) {
      if (result.status === "fulfilled") {
        summary[market] += 1;
        rowsToUpsert.push(result.value);
      } else {
        summary.errors.push(result.reason.message);
      }
    }
  }

  let supabaseStatus = "skipped-no-env";
  if (supabaseUrl && supabaseServiceKey && rowsToUpsert.length > 0) {
    const upsertRes = await fetch(`${supabaseUrl}/rest/v1/market_snapshots`, {
      method: "POST",
      headers: {
        apikey: supabaseServiceKey,
        Authorization: `Bearer ${supabaseServiceKey}`,
        "Content-Type": "application/json",
        Prefer: "resolution=merge-duplicates"
      },
      body: JSON.stringify(rowsToUpsert)
    });

    if (!upsertRes.ok) {
      const errText = await upsertRes.text();
      console.error("[update-data] Supabase upsert failed:", errText);
      supabaseStatus = `error: ${upsertRes.status}`;
    } else {
      supabaseStatus = "upserted";
    }
  }

  const elapsedMs = Date.now() - startedAt;
  console.log(`[update-data] Done in ${elapsedMs}ms | Supabase: ${supabaseStatus}`, JSON.stringify(summary));

  return new Response(
    JSON.stringify({
      ok: true,
      elapsedMs,
      supabaseStatus,
      summary,
      recordsUpserted: rowsToUpsert.length
    }),
    { status: 200, headers: { "Content-Type": "application/json" } }
  );
};
