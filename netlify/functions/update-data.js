export const config = {
  schedule: "0 22 * * 1-5"
};

const EXCHANGE_BATCHES = {
  US: [
    { ticker: "NVDA.US", name: "NVIDIA Corp.", currency: "$", dividendYieldPct: 0.03 },
    { ticker: "AAPL.US", name: "Apple Inc.", currency: "$", dividendYieldPct: 0.44 },
    { ticker: "MSFT.US", name: "Microsoft Corp.", currency: "$", dividendYieldPct: 0.72 },
    { ticker: "GOOGL.US", name: "Alphabet Inc.", currency: "$", dividendYieldPct: 0.42 },
    { ticker: "AMZN.US", name: "Amazon.com Inc.", currency: "$", dividendYieldPct: 0.00 },
    { ticker: "META.US", name: "Meta Platforms", currency: "$", dividendYieldPct: 0.34 },
    { ticker: "TSM.US", name: "TSMC (ADR)", currency: "$", dividendYieldPct: 1.35 },
    { ticker: "AVGO.US", name: "Broadcom Inc.", currency: "$", dividendYieldPct: 1.15 },
    { ticker: "AMD.US", name: "AMD", currency: "$", dividendYieldPct: 0.00 },
    { ticker: "JPM.US", name: "JPMorgan Chase", currency: "$", dividendYieldPct: 2.15 }
  ],
  SGX: [
    { ticker: "D05.SI", name: "DBS Group", currency: "S$", dividendYieldPct: 5.10 },
    { ticker: "O39.SI", name: "OCBC Bank", currency: "S$", dividendYieldPct: 5.35 },
    { ticker: "U11.SI", name: "UOB", currency: "S$", dividendYieldPct: 5.15 },
    { ticker: "A17U.SI", name: "CapitaLand Ascendas REIT", currency: "S$", dividendYieldPct: 5.65 },
    { ticker: "C38U.SI", name: "CapitaLand Int. Comm. Trust", currency: "S$", dividendYieldPct: 5.30 },
    { ticker: "Z74.SI", name: "Singtel", currency: "S$", dividendYieldPct: 4.85 },
    { ticker: "C6L.SI", name: "Singapore Airlines", currency: "S$", dividendYieldPct: 5.90 },
    { ticker: "S68.SI", name: "SGX Group", currency: "S$", dividendYieldPct: 3.10 },
    { ticker: "BN4.SI", name: "Keppel Ltd", currency: "S$", dividendYieldPct: 4.95 },
    { ticker: "U96.SI", name: "Sembcorp Industries", currency: "S$", dividendYieldPct: 2.65 }
  ],
  BURSA: [
    { ticker: "1155.KL", name: "Maybank", currency: "RM", dividendYieldPct: 5.80 },
    { ticker: "5347.KL", name: "Tenaga Nasional", currency: "RM", dividendYieldPct: 3.40 },
    { ticker: "1295.KL", name: "Public Bank", currency: "RM", dividendYieldPct: 4.45 },
    { ticker: "1023.KL", name: "CIMB Group", currency: "RM", dividendYieldPct: 5.20 },
    { ticker: "5225.KL", name: "IHH Healthcare", currency: "RM", dividendYieldPct: 1.50 },
    { ticker: "4707.KL", name: "Nestlé (Malaysia)", currency: "RM", dividendYieldPct: 2.75 },
    { ticker: "5183.KL", name: "Petronas Chemicals", currency: "RM", dividendYieldPct: 3.10 },
    { ticker: "6012.KL", name: "Maxis Bhd", currency: "RM", dividendYieldPct: 4.55 },
    { ticker: "5296.KL", name: "MR DIY Group", currency: "RM", dividendYieldPct: 2.20 },
    { ticker: "1082.KL", name: "Hong Leong Bank", currency: "RM", dividendYieldPct: 3.35 }
  ]
};

async function fetchYahooBars(ticker) {
  const yahooSymbol = ticker.endsWith(".US") ? ticker.replace(/\.US$/, "") : ticker;
  const yahooHost = ["query1", "finance", "yahoo", "com"].join(".");
  const yahooUrl = `https://${yahooHost}/v8/finance/chart/${encodeURIComponent(yahooSymbol)}?range=4mo&interval=1d`;
  const res = await fetch(yahooUrl, { headers: { "User-Agent": "Mozilla/5.0" } });
  if (!res.ok) throw new Error(`Yahoo ${res.status}`);
  const data = await res.json();
  const result = data?.chart?.result?.[0];
  const timestamps = result?.timestamp || [];
  const quote = result?.indicators?.quote?.[0] || {};
  const paired = timestamps
    .map((ts, i) => ({
      date: new Date(ts * 1000).toISOString().slice(0, 10),
      close: quote.close?.[i],
      volume: quote.volume?.[i] || 0
    }))
    .filter((b) => typeof b.close === "number" && !Number.isNaN(b.close))
    .slice(-60);

  return {
    source: "live-yahoo",
    dates: paired.map((b) => b.date),
    closes: paired.map((b) => Number(b.close.toFixed(4))),
    volumes: paired.map((b) => Number(b.volume))
  };
}

async function fetchEodhdBars(ticker, apiKey) {
  const fromDate = new Date(Date.now() - 100 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const eodhdHost = ["eodhd", "com"].join(".");
  const eodhdUrl = `https://${eodhdHost}/api/eod/${encodeURIComponent(ticker)}?api_token=${apiKey}&fmt=json&from=${fromDate}`;
  const res = await fetch(eodhdUrl);
  if (!res.ok) throw new Error(`EODHD ${res.status}`);
  const bars = await res.json();
  const recent = Array.isArray(bars) ? bars.slice(-60) : [];
  return {
    source: "live-eodhd",
    dates: recent.map((b) => b.date),
    closes: recent.map((b) => Number(b.adjusted_close ?? b.close)),
    volumes: recent.map((b) => Number(b.volume || 0))
  };
}

export default async () => {
  const startedAt = Date.now();
  const apiKey = process.env.EODHD_API_KEY;
  const supabaseUrl = process.env.SUPABASE_URL;
  const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  const summary = { US: 0, SGX: 0, BURSA: 0, errors: [] };
  const rowsToUpsert = [];
  const nowIso = new Date().toISOString();

  for (const [market, stocks] of Object.entries(EXCHANGE_BATCHES)) {
    const batch = await Promise.allSettled(
      stocks.map(async (stock) => {
        let data;
        if (market === "US" && apiKey) {
          try {
            data = await fetchEodhdBars(stock.ticker, apiKey);
          } catch (_) {
            data = await fetchYahooBars(stock.ticker);
          }
        } else {
          data = await fetchYahooBars(stock.ticker);
        }
        return {
          ticker: stock.ticker,
          market,
          name: stock.name,
          currency: stock.currency,
          dividend_yield_pct: stock.dividendYieldPct || 0,
          source: data.source,
          dates: data.dates || [],
          closes: data.closes,
          volumes: data.volumes,
          updated_at: nowIso
        };
      })
    );

    for (const item of batch) {
      if (item.status === "fulfilled" && item.value.closes.length >= 25) {
        summary[market] += 1;
        rowsToUpsert.push(item.value);
      } else if (item.status === "rejected") {
        summary.errors.push(item.reason.message);
      }
    }
  }

  let supabaseStatus = "not-configured";
  if (supabaseUrl && supabaseServiceKey && rowsToUpsert.length > 0) {
    const upsertRes = await fetch(`${supabaseUrl}/rest/v1/market_snapshots?on_conflict=ticker`, {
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
      supabaseStatus = `error-${upsertRes.status}: ${errText}`;
    } else {
      supabaseStatus = "upserted";
    }
  }

  const elapsedMs = Date.now() - startedAt;
  console.log("update-data result:", JSON.stringify({ supabaseStatus, summary, upsertedCount: rowsToUpsert.length }));
  return new Response(
    JSON.stringify({ ok: true, elapsedMs, supabaseStatus, summary, upsertedCount: rowsToUpsert.length }),
    { status: 200, headers: { "Content-Type": "application/json" } }
  );
};
