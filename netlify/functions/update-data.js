// Inline schedule config (22:00 UTC Mon-Fri = 06:00 AM SGT Tue-Sat)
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

async function fetchFromEODHD(ticker, apiKey, fromDate) {
  if (!apiKey) throw new Error("EODHD_API_KEY missing");
  const endpoint = `https://eodhd.com/api/eod/${encodeURIComponent(ticker)}?api_token=${apiKey}&fmt=json&from=${fromDate}`;
  const res = await fetch(endpoint);
  if (!res.ok) throw new Error(`EODHD ${ticker}: HTTP ${res.status}`);
  const bars = await res.json();
  const recent = Array.isArray(bars) ? bars.slice(-60) : [];
  if (recent.length < 25) throw new Error(`EODHD ${ticker}: insufficient bars (${recent.length})`);
  return {
    closes: recent.map((b) => Number(b.adjusted_close ?? b.close)),
    volumes: recent.map((b) => Number(b.volume || 0))
  };
}

async function fetchFromYahoo(ticker) {
  const yahooSymbol = ticker.endsWith(".US") ? ticker.replace(/\.US$/, "") : ticker;
  const endpoint = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(yahooSymbol)}?range=4mo&interval=1d`;
  const res = await fetch(endpoint, {
    headers: {
      "User-Agent": "Mozilla/5.0 (compatible; StockEntryVisualizer/1.0)"
    }
  });
  if (!res.ok) throw new Error(`Yahoo ${yahooSymbol}: HTTP ${res.status}`);
  const json = await res.json();
  const quote = json?.chart?.result?.[0]?.indicators?.quote?.[0];
  if (!quote || !Array.isArray(quote.close) || !Array.isArray(quote.volume)) {
    throw new Error(`Yahoo ${yahooSymbol}: invalid chart payload`);
  }

  const paired = [];
  for (let i = 0; i < quote.close.length; i++) {
    const c = quote.close[i];
    const v = quote.volume[i];
    if (c !== null && c !== undefined && !Number.isNaN(Number(c))) {
      paired.push({ close: Number(Number(c).toFixed(4)), volume: Number(v || 0) });
    }
  }

  const recent = paired.slice(-60);
  if (recent.length < 25) throw new Error(`Yahoo ${yahooSymbol}: insufficient bars (${recent.length})`);

  return {
    closes: recent.map((p) => p.close),
    volumes: recent.map((p) => p.volume)
  };
}

export default async () => {
  const startedAt = Date.now();
  const apiKey = process.env.EODHD_API_KEY;
  const supabaseUrl = process.env.SUPABASE_URL;
  const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  const fromDate = new Date(Date.now() - 95 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const summary = { US: 0, SGX: 0, BURSA: 0, errors: [] };
  const rowsToUpsert = [];

  for (const [market, items] of Object.entries(EXCHANGE_BATCHES)) {
    const batchResults = await Promise.allSettled(
      items.map(async (item) => {
        let series;
        if (market === "US" && apiKey) {
          try {
            series = await fetchFromEODHD(item.ticker, apiKey, fromDate);
          } catch (err) {
            series = await fetchFromYahoo(item.ticker);
          }
        } else {
          series = await fetchFromYahoo(item.ticker);
        }

        return {
          ticker: item.ticker,
          market,
          name: item.name,
          currency: item.currency,
          closes: series.closes,
          volumes: series.volumes,
          dividend_yield_pct: item.dividendYieldPct,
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

  let supabaseStatus = "not-configured";
  if (supabaseUrl && supabaseServiceKey && rowsToUpsert.length > 0) {
    const upsertRes = await fetch(`${supabaseUrl}/rest/v1/market_snapshots?on_conflict=ticker`, {
      method: "POST",
      headers: {
        apikey: supabaseServiceKey,
        Authorization: `Bearer ${supabaseServiceKey}`,
        "Content-Type": "application/json",
        Prefer: "resolution=merge-duplicates,return=minimal"
      },
      body: JSON.stringify(rowsToUpsert)
    });

    if (!upsertRes.ok) {
      const errText = await upsertRes.text();
      console.error("[update-data] Supabase upsert failed:", errText);
      supabaseStatus = `error:${upsertRes.status}`;
    } else {
      supabaseStatus = "upserted";
    }
  }

  const elapsedMs = Date.now() - startedAt;
  console.log(`[update-data] Completed in ${elapsedMs}ms`, JSON.stringify({ summary, supabaseStatus }));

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
