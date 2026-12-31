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

async function fetchYahooBars(ticker) {
  const yahooSymbol = ticker.endsWith(".US") ? ticker.replace(/\.US$/, "") : ticker;
  const yahooHost = ["query1", "finance", "yahoo", "com"].join(".");
  const endpoint = `https://${yahooHost}/v8/finance/chart/${encodeURIComponent(yahooSymbol)}?range=4mo&interval=1d`;
  const res = await fetch(endpoint, { headers: { "User-Agent": "Mozilla/5.0" } });

  if (!res.ok) throw new Error(`Yahoo HTTP ${res.status} for ${yahooSymbol}`);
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

  if (paired.length < 25) throw new Error(`Insufficient bars for ${yahooSymbol}`);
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
  const endpoint = `https://${eodhdHost}/api/eod/${encodeURIComponent(ticker)}?api_token=${apiKey}&fmt=json&from=${fromDate}`;
  const res = await fetch(endpoint);

  if (!res.ok) throw new Error(`EODHD HTTP ${res.status} for ${ticker}`);
  const bars = await res.json();
  const recent = Array.isArray(bars) ? bars.slice(-60) : [];
  if (recent.length < 25) throw new Error(`Insufficient EODHD bars for ${ticker}`);
  return {
    source: "live-eodhd",
    dates: recent.map((b) => b.date),
    closes: recent.map((b) => Number(b.adjusted_close ?? b.close)),
    volumes: recent.map((b) => Number(b.volume || 0))
  };
}

export default async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS_HEADERS });
  if (req.method !== "GET") return new Response(JSON.stringify({ error: "Method not allowed" }), { status: 405, headers: CORS_HEADERS });

  const url = new URL(req.url);
  const market = (url.searchParams.get("market") || "ALL").toUpperCase();
  const tickersParam = url.searchParams.get("tickers");
  const forceLive = url.searchParams.get("live") === "1";

  const apiKey = process.env.EODHD_API_KEY;
  const supabaseUrl = process.env.SUPABASE_URL;
  const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  // 1. Read cached snapshots from Supabase unless ?live=1 or specific custom tickers requested
  if (!forceLive && !tickersParam && supabaseUrl && supabaseKey) {
    try {
      const filter = market !== "ALL" ? `&market=eq.${encodeURIComponent(market)}` : "";
      const sbRes = await fetch(`${supabaseUrl}/rest/v1/market_snapshots?select=*${filter}`, {
        headers: { apikey: supabaseKey, Authorization: `Bearer ${supabaseKey}` }
      });
      if (sbRes.ok) {
        const rows = await sbRes.json();
        if (Array.isArray(rows) && rows.length > 0) {
          const newest = rows.reduce((max, r) => (r.updated_at > max ? r.updated_at : max), rows[0].updated_at);
          return new Response(
            JSON.stringify({
              ok: true,
              source: "supabase-cache",
              generatedAt: newest,
              notice: `Loaded ${rows.length} stocks from Supabase cache (0 external API calls).`,
              stocks: rows.map((r) => ({
                ticker: r.ticker,
                market: r.market,
                name: r.name,
                currency: r.currency,
                source: r.source || "supabase-cache",
                dates: r.dates || [],
                closes: r.closes || [],
                volumes: r.volumes || [],
                updatedAt: r.updated_at
              }))
            }),
            { status: 200, headers: CORS_HEADERS }
          );
        }
      }
    } catch (_) {}
  }

  // 2. Live Hybrid Fetch (EODHD for US, Yahoo for SGX/Bursa & fallback)
  let targets = DEFAULT_WATCHLIST.filter((s) => market === "ALL" || s.market === market);
  if (tickersParam) {
    targets = tickersParam
      .split(",")
      .map((t) => t.trim())
      .filter(Boolean)
      .map((raw) => {
        const ticker = normalizeTicker(raw, market === "ALL" ? "US" : market);
        const inferredMarket = ticker.endsWith(".SI") ? "SGX" : ticker.endsWith(".KL") ? "BURSA" : "US";
        const currency = inferredMarket === "SGX" ? "S$" : inferredMarket === "BURSA" ? "RM" : "$";
        return { ticker, market: inferredMarket, name: ticker, currency };
      });
  }

  const settled = await Promise.allSettled(
    targets.map(async (item) => {
      let bars;
      if (item.market === "US" && apiKey) {
        try {
          bars = await fetchEodhdBars(item.ticker, apiKey);
        } catch (_) {
          bars = await fetchYahooBars(item.ticker);
        }
      } else {
        bars = await fetchYahooBars(item.ticker);
      }
      return {
        ...item,
        ...bars,
        updatedAt: new Date().toISOString()
      };
    })
  );

  const liveStocks = settled.filter((r) => r.status === "fulfilled").map((r) => r.value);

  if (liveStocks.length === 0) {
    return new Response(
      JSON.stringify({
        ok: true,
        source: "demo",
        notice: "Live API limit reached or Supabase cache empty; using local proxy catalog.",
        generatedAt: new Date().toISOString(),
        stocks: []
      }),
      { status: 200, headers: CORS_HEADERS }
    );
  }


  return new Response(
    JSON.stringify({
      ok: true,
      source: "live-hybrid",
      generatedAt: new Date().toISOString(),
      notice: `Loaded ${liveStocks.length}/${targets.length} live tickers (EODHD US + Yahoo SGX/Bursa).`,
      stocks: liveStocks
    }),
    { status: 200, headers: CORS_HEADERS }
  );
};
