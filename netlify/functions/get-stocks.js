// Cache-first reader:
// 1. Reads cached 60-day OHLCV rows from Supabase (0 EODHD API calls used!)
// 2. If Supabase is empty/unconfigured and ?live=1 is passed (or fallback needed), queries EODHD directly
// 3. Falls back cleanly to clearly labeled demo data if neither is configured

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
  "Content-Type": "application/json"
};

const DEFAULT_WATCHLIST = [
  { ticker: "NVDA.US", market: "US", name: "NVIDIA Corp.", currency: "$", dividendYieldPct: 0.03 },
  { ticker: "AAPL.US", market: "US", name: "Apple Inc.", currency: "$", dividendYieldPct: 0.44 },
  { ticker: "MSFT.US", market: "US", name: "Microsoft Corp.", currency: "$", dividendYieldPct: 0.72 },
  { ticker: "D05.SI", market: "SGX", name: "DBS Group", currency: "S$", dividendYieldPct: 5.10 },
  { ticker: "O39.SI", market: "SGX", name: "OCBC Bank", currency: "S$", dividendYieldPct: 5.35 },
  { ticker: "A17U.SI", market: "SGX", name: "CapitaLand Ascendas REIT", currency: "S$", dividendYieldPct: 5.65 },
  { ticker: "1155.KL", market: "BURSA", name: "Maybank", currency: "RM", dividendYieldPct: 5.80 },
  { ticker: "5347.KL", market: "BURSA", name: "Tenaga Nasional", currency: "RM", dividendYieldPct: 3.40 },
  { ticker: "1295.KL", market: "BURSA", name: "Public Bank", currency: "RM", dividendYieldPct: 4.30 }
];

function normalizeTicker(raw, marketHint = "US") {
  const upper = raw.trim().toUpperCase();
  if (upper.endsWith(".SG")) return upper.replace(/\.SG$/, ".SI");
  if (upper.includes(".")) return upper;
  if (marketHint === "SGX") return `${upper}.SI`;
  if (marketHint === "BURSA") return `${upper}.KL`;
  return `${upper}.US`;
}

function buildDemoPayload(list) {
  return list.map((item, idx) => {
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
      volumes
    };
  });
}

async function readFromSupabase(supabaseUrl, serviceKey, market, tickerFilterList) {
  const query = new URL(`${supabaseUrl}/rest/v1/market_snapshots`);
  query.searchParams.set("select", "ticker,market,name,currency,closes,volumes,dividend_yield_pct,source,updated_at");
  if (market !== "ALL") {
    query.searchParams.set("market", `eq.${market}`);
  }
  if (tickerFilterList && tickerFilterList.length > 0) {
    query.searchParams.set("ticker", `in.(${tickerFilterList.join(",")})`);
  }

  const res = await fetch(query.toString(), {
    headers: {
      apikey: serviceKey,
      Authorization: `Bearer ${serviceKey}`
    }
  });
  if (!res.ok) throw new Error(`Supabase read HTTP ${res.status}`);
  const rows = await res.json();
  return Array.isArray(rows) ? rows : [];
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
  let normalizedCustomTickers = null;

  if (tickersParam) {
    normalizedCustomTickers = tickersParam
      .split(",")
      .map((t) => t.trim())
      .filter(Boolean)
      .map((raw) => normalizeTicker(raw, market === "ALL" ? "US" : market));

    targets = normalizedCustomTickers.map((ticker) => {
      const inferredMarket = ticker.endsWith(".SI") ? "SGX" : ticker.endsWith(".KL") ? "BURSA" : "US";
      const currency = inferredMarket === "SGX" ? "S$" : inferredMarket === "BURSA" ? "RM" : "$";
      return { ticker, market: inferredMarket, name: ticker, currency, dividendYieldPct: 0 };
    });
  }

  // 1. Primary Free-Tier Path: Read cached 60-day bars from Supabase (saves EODHD daily quota)
  if (!forceLive && supabaseUrl && supabaseServiceKey) {
    try {
      const cachedRows = await readFromSupabase(
        supabaseUrl,
        supabaseServiceKey,
        market,
        normalizedCustomTickers
      );

      if (cachedRows.length > 0) {
        const formatted = cachedRows.map((r) => ({
          ticker: r.ticker,
          market: r.market,
          name: r.name,
          currency: r.currency,
          closes: r.closes || [],
          volumes: r.volumes || [],
          dividendYieldPct: Number(r.dividend_yield_pct || 0),
          source: "live-eodhd",
          updatedAt: r.updated_at
        }));

        return new Response(
          JSON.stringify({
            ok: true,
            source: "live-eodhd",
            cachedVia: "supabase",
            notice: `Loaded ${formatted.length} cached EODHD snapshots from Supabase (0 daily API calls spent).`,
            stocks: formatted
          }),
          { status: 200, headers: CORS_HEADERS }
        );
      }
    } catch (err) {
      console.warn("[get-stocks] Supabase read fallback:", err.message);
    }
  }

  // 2. Fallback if Supabase has no rows yet (or ?live=1 requested) and EODHD_API_KEY is set
  if (apiKey) {
    try {
      const fromDate = new Date(Date.now() - 95 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
      const results = await Promise.all(
        targets.map(async (item) => {
          const eodTicker = item.ticker.replace(/\.SI$/, ".SG");
          const endpoint = `https://eodhd.com/api/eod/${encodeURIComponent(eodTicker)}?api_token=${apiKey}&fmt=json&from=${fromDate}`;
          const res = await fetch(endpoint);
          if (!res.ok) throw new Error(`EODHD error (${res.status}) for ${eodTicker}`);
          const bars = await res.json();
          const recent = Array.isArray(bars) ? bars.slice(-60) : [];
          return {
            ...item,
            source: "live-eodhd",
            closes: recent.map((b) => Number(b.adjusted_close ?? b.close)),
            volumes: recent.map((b) => Number(b.volume || 0))
          };
        })
      );

      return new Response(
        JSON.stringify({
          ok: true,
          source: "live-eodhd",
          cachedVia: "direct-eodhd",
          stocks: results
        }),
        { status: 200, headers: CORS_HEADERS }
      );
    } catch (err) {
      return new Response(
        JSON.stringify({ ok: false, error: err.message, source: "error" }),
        { status: 502, headers: CORS_HEADERS }
      );
    }
  }

  // 3. Demo Fallback when neither Supabase nor EODHD_API_KEY is configured
  return new Response(
    JSON.stringify({
      ok: true,
      source: "demo",
      notice: "EODHD_API_KEY not configured; returning synthesized demo/proxy series.",
      stocks: buildDemoPayload(targets)
    }),
    { status: 200, headers: CORS_HEADERS }
  );
};
