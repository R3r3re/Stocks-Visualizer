// Inline schedule config (22:00 UTC Mon-Fri = 06:00 AM SGT Tue-Sat)
export const config = {
  schedule: "0 22 * * 1-5"
};

const EXCHANGE_BATCHES = {
  US: [
    { ticker: "NVDA.US", name: "NVIDIA Corp.", currency: "$", dividendYieldPct: 0.03 },
    { ticker: "AAPL.US", name: "Apple Inc.", currency: "$", dividendYieldPct: 0.44 },
    { ticker: "MSFT.US", name: "Microsoft Corp.", currency: "$", dividendYieldPct: 0.72 }
  ],
  SGX: [
    { ticker: "D05.SI", name: "DBS Group", currency: "S$", dividendYieldPct: 5.10 },
    { ticker: "O39.SI", name: "OCBC Bank", currency: "S$", dividendYieldPct: 5.35 },
    { ticker: "A17U.SI", name: "CapitaLand Ascendas REIT", currency: "S$", dividendYieldPct: 5.65 }
  ],
  BURSA: [
    { ticker: "1155.KL", name: "Maybank", currency: "RM", dividendYieldPct: 5.80 },
    { ticker: "5347.KL", name: "Tenaga Nasional", currency: "RM", dividendYieldPct: 3.40 },
    { ticker: "1295.KL", name: "Public Bank", currency: "RM", dividendYieldPct: 4.45 }
  ]
};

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

  const fromDate = new Date(Date.now() - 95 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const summary = { US: 0, SGX: 0, BURSA: 0, errors: [] };
  const rowsToUpsert = [];

  // Process sequentially by exchange batch to respect free-tier rate limits & function timeout
  for (const [market, items] of Object.entries(EXCHANGE_BATCHES)) {
    const batchResults = await Promise.allSettled(
      items.map(async (item) => {
        // Keep .SI for SGX (do not rewrite to .SG)
        const eodTicker = item.ticker.replace(/\.SG$/, ".SI");
        const endpoint = `https://eodhd.com/api/eod/${encodeURIComponent(eodTicker)}?api_token=${apiKey}&fmt=json&from=${fromDate}`;
        const res = await fetch(endpoint);
        if (!res.ok) throw new Error(`${eodTicker}: HTTP ${res.status}`);

        const bars = await res.json();
        const recent = Array.isArray(bars) ? bars.slice(-60) : [];
        if (recent.length < 25) {
          throw new Error(`${eodTicker}: insufficient bars (${recent.length})`);
        }

        return {
          ticker: item.ticker,
          market,
          name: item.name,
          currency: item.currency,
          closes: recent.map((b) => Number(b.adjusted_close ?? b.close)),
          volumes: recent.map((b) => Number(b.volume || 0)),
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
