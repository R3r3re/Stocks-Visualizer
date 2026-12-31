const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
  "Content-Type": "application/json"
};

const DEFAULT_WATCHLIST = [
  { ticker: "NVDA.US", market: "US", name: "NVIDIA Corp.", currency: "$" },
  { ticker: "AAPL.US", market: "US", name: "Apple Inc.", currency: "$" },
  { ticker: "MSFT.US", market: "US", name: "Microsoft Corp.", currency: "$" },
  { ticker: "GOOGL.US", market: "US", name: "Alphabet Inc.", currency: "$" },
  { ticker: "AMZN.US", market: "US", name: "Amazon.com Inc.", currency: "$" },
  { ticker: "META.US", market: "US", name: "Meta Platforms", currency: "$" },
  { ticker: "TSM.US", market: "US", name: "TSMC (ADR)", currency: "$" },
  { ticker: "AVGO.US", market: "US", name: "Broadcom Inc.", currency: "$" },
  { ticker: "AMD.US", market: "US", name: "AMD", currency: "$" },
  { ticker: "JPM.US", market: "US", name: "JPMorgan Chase", currency: "$" },
  { ticker: "D05.SI", market: "SGX", name: "DBS Group", currency: "S$" },
  { ticker: "O39.SI", market: "SGX", name: "OCBC Bank", currency: "S$" },
  { ticker: "U11.SI", market: "SGX", name: "UOB", currency: "S$" },
  { ticker: "A17U.SI", market: "SGX", name: "CapitaLand Ascendas REIT", currency: "S$" },
  { ticker: "C38U.SI", market: "SGX", name: "CapitaLand Int. Comm. Trust", currency: "S$" },
  { ticker: "Z74.SI", market: "SGX", name: "Singtel", currency: "S$" },
  { ticker: "C6L.SI", market: "SGX", name: "Singapore Airlines", currency: "S$" },
  { ticker: "S68.SI", market: "SGX", name: "SGX Group", currency: "S$" },
  { ticker: "BN4.SI", market: "SGX", name: "Keppel Ltd", currency: "S$" },
  { ticker: "U96.SI", market: "SGX", name: "Sembcorp Industries", currency: "S$" },
  { ticker: "1155.KL", market: "BURSA", name: "Maybank", currency: "RM" },
  { ticker: "5347.KL", market: "BURSA", name: "Tenaga Nasional", currency: "RM" },
  { ticker: "1295.KL", market: "BURSA", name: "Public Bank", currency: "RM" },
  { ticker: "1023.KL", market: "BURSA", name: "CIMB Group", currency: "RM" },
  { ticker: "5225.KL", market: "BURSA", name: "IHH Healthcare", currency: "RM" },
  { ticker: "4707.KL", market: "BURSA", name: "Nestlé (Malaysia)", currency: "RM" },
  { ticker: "5183.KL", market: "BURSA", name: "Petronas Chemicals", currency: "RM" },
  { ticker: "6012.KL", market: "BURSA", name: "Maxis Bhd", currency: "RM" },
  { ticker: "5296.KL", market: "BURSA", name: "MR DIY Group", currency: "RM" },
  { ticker: "1082.KL", market: "BURSA", name: "Hong Leong Bank", currency: "RM" }
];

function normalizeTicker(raw, marketHint = "US") {
  const upper = raw.trim().toUpperCase();
  if (upper.endsWith(".SG")) return upper.replace(/\.SG$/, ".SI");
  if (upper.includes(".")) return upper;
  if (marketHint === "SGX") return `${upper}.SI`;
  if (marketHint === "BURSA") return `${upper}.KL`;
  return `${upper}.US`;
}

function buildSingleDemoStock(item, idx = 0) {
  const base = item.market === "US" ? 180 + idx * 45 : item.market === "SGX" ? 15 + idx * 5 : 8 + idx * 2;
  const closes = Array.from({ length: 60 }, (_, d) =>
    Number((base * (0.9 + (d / 60) * 0.14 + Math.sin(d / 4) * 0.01)).toFixed(2))
  );
  const volumes = Array.from({ length: 60 }, (_, d) =>
    d === 59 ? 3200000 : 1800000 + (d % 5) * 90000
  );
  return {
    ...item,
    source: "demo",
    closes,
    volumes,
    dividendYieldPct: item.market === "US" ? 0.65 : 4.85,
    updatedAt: null
  };
}

function buildDemoPayload(list) {
  return list.map((item, idx) => buildSingleDemoStock(item, idx));
}

async function fetchFromEODHD(ticker, apiKey, fromDate) {
  if (!apiKey) throw new Error("EODHD_API_KEY not configured");
  const endpoint = `https://eodhd.com/api/eod/${encodeURIComponent(ticker)}?api_token=${apiKey}&fmt=json&from=${fromDate}`;
  const res = await fetch(endpoint);
  if (!res.ok) throw new Error(`EODHD error (${res.status}) for ${ticker}`);
  const bars = await res.json();
  const recent = Array.isArray(bars) ? bars.slice(-60) : [];
  if (recent.length < 25) throw new Error(`Insufficient EODHD bars (${recent.length}) for ${ticker}`);
  return {
    source: "live-eodhd",
    closes: recent.map((b) => Number(b.adjusted_close ?? b.close)),
    volumes: recent.map((b) => Number(b.volume || 0))
  };
}

async function fetchFromYahoo(ticker) {
  // Yahoo uses plain symbol without .US for US stocks, and keeps .SI / .KL for SGX / Bursa
  const yahooSymbol = ticker.endsWith(".US") ? ticker.replace(/\.US$/, "") : ticker;
  const endpoint = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(yahooSymbol)}?range=4mo&interval=1d`;
  const res = await fetch(endpoint, {
    headers: {
      "User-Agent": "Mozilla/5.0 (compatible; StockEntryVisualizer/1.0)"
    }
  });
  if (!res.ok) throw new Error(`Yahoo error (${res.status}) for ${yahooSymbol}`);
  const json = await res.json();
  const result = json?.chart?.result?.[0];
  const quote = result?.indicators?.quote?.[0];
  if (!quote || !Array.isArray(quote.close) || !Array.isArray(quote.volume)) {
    throw new Error(`Invalid Yahoo chart payload for ${yahooSymbol}`);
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
  if (recent.length < 25) throw new Error(`Insufficient Yahoo bars (${recent.length}) for ${yahooSymbol}`);

  return {
    source: "live-yahoo",
    closes: recent.map((p) => p.close),
    volumes: recent.map((p) => p.volume)
  };
}

async function readFromSupabase(supabaseUrl, serviceKey, market, tickerFilterList) {
  const query = new URL(`${supabaseUrl}/rest/v1/market_snapshots`);
  query.searchParams.set("select", "ticker,market,name,currency,closes,volumes,dividend_yield_pct,updated_at");
  if (market !== "ALL") {
    query.searchParams.set("market", `eq.${market}`);
  }
  if (tickerFilterList && tickerFilterList.length > 0) {
    query.searchParams.set("ticker", `in.(${tickerFilterList.join(",")})`);
  }

  const res = await fetch(query.toString(), {
    headers: {
      apikey: serviceKey,
      Authorization: `Bearer ${serviceKey}`,
      "Content-Type": "application/json"
    }
  });

  if (!res.ok) {
    throw new Error(`Supabase read failed (${res.status})`);
  }

  const rows = await res.json();
  if (!Array.isArray(rows) || rows.length === 0) return [];

  return rows.map((r) => ({
    ticker: r.ticker,
    market: r.market,
    name: r.name || r.ticker,
    currency: r.currency || "$",
    source: "supabase-cache",
    closes: Array.isArray(r.closes) ? r.closes.map(Number) : [],
    volumes: Array.isArray(r.volumes) ? r.volumes.map(Number) : [],
    dividendYieldPct: Number(r.dividend_yield_pct || 0),
    updatedAt: r.updated_at || null
  }));
}

export default async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }
  if (req.method !== "GET") {
    return new Response(JSON.stringify({ error: "Method not allowed" }), {
      status: 405,
      headers: CORS_HEADERS
    });
  }

  const url = new URL(req.url);
  const market = (url.searchParams.get("market") || "ALL").toUpperCase();
  const tickersParam = url.searchParams.get("tickers");
  const forceLive = url.searchParams.get("live") === "1";

  const apiKey = process.env.EODHD_API_KEY;
  const supabaseUrl = process.env.SUPABASE_URL;
  const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  let targets = DEFAULT_WATCHLIST.filter((s) => market === "ALL" || s.market === market);
  let explicitTickers = null;

  if (tickersParam) {
    explicitTickers = tickersParam
      .split(",")
      .map((t) => t.trim())
      .filter(Boolean)
      .map((raw) => normalizeTicker(raw, market === "ALL" ? "US" : market));

    targets = explicitTickers.map((ticker) => {
      const inferredMarket = ticker.endsWith(".SI") ? "SGX" : ticker.endsWith(".KL") ? "BURSA" : "US";
      const currency = inferredMarket === "SGX" ? "S$" : inferredMarket === "BURSA" ? "RM" : "$";
      return { ticker, market: inferredMarket, name: ticker, currency };
    });
  }

  // 1. Primary Path: Read cached 60-day bars from Supabase (0 external API calls)
  if (!forceLive && supabaseUrl && supabaseServiceKey) {
    try {
      const cachedStocks = await readFromSupabase(supabaseUrl, supabaseServiceKey, market, explicitTickers);
      if (cachedStocks.length > 0) {
        const latestTimestamp = cachedStocks
          .map((s) => s.updatedAt)
          .filter(Boolean)
          .sort()
          .pop() || new Date().toISOString();

        return new Response(
          JSON.stringify({
            ok: true,
            source: "supabase-cache",
            generatedAt: latestTimestamp,
            notice: "Served from Supabase daily snapshot cache (0 EODHD API calls used).",
            stocks: cachedStocks
          }),
          { status: 200, headers: CORS_HEADERS }
        );
      }
    } catch (err) {
      console.warn("[get-stocks] Supabase cache read failed, falling back:", err.message);
    }
  }

  // 2. Hybrid Live Fetch: EODHD for US stocks, Yahoo Finance for SGX (.SI) & Bursa (.KL)
  const fromDate = new Date(Date.now() - 95 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const settled = await Promise.allSettled(
    targets.map(async (item) => {
      let data;
      if (item.market === "US" && apiKey) {
        try {
          data = await fetchFromEODHD(item.ticker, apiKey, fromDate);
        } catch (eodErr) {
          // Fallback to Yahoo if EODHD daily quota is hit
          data = await fetchFromYahoo(item.ticker);
        }
      } else {
        data = await fetchFromYahoo(item.ticker);
      }

      return {
        ...item,
        source: data.source,
        closes: data.closes,
        volumes: data.volumes,
        updatedAt: new Date().toISOString()
      };
    })
  );

  const warnings = [];
  const results = settled.map((entry, idx) => {
    if (entry.status === "fulfilled") {
      return entry.value;
    }
    warnings.push(entry.reason?.message || `Failed ${targets[idx].ticker}`);
    return buildSingleDemoStock(targets[idx], idx);
  });

  const liveCount = results.filter((r) => r.source !== "demo").length;
  const overallSource = liveCount > 0 ? "live-hybrid" : "demo";

  return new Response(
    JSON.stringify({
      ok: true,
      source: overallSource,
      generatedAt: new Date().toISOString(),
      notice: warnings.length > 0
        ? `Loaded ${liveCount}/${results.length} live tickers (EODHD US + Yahoo SGX/Bursa); demo fallback for: ${warnings.join("; ")}`
        : `Loaded ${liveCount}/${results.length} live tickers (EODHD US + Yahoo SGX/Bursa).`,
      warnings,
      stocks: results
    }),
    { status: 200, headers: CORS_HEADERS }
  );
};
