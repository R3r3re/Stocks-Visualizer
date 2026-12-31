const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
  "Content-Type": "application/json"
};

const DEFAULT_MIN_LIQUIDITY = {
  US: 5_000_000,
  SGX: 500_000,
  BURSA: 1_000_000
};

const RANK_ORDER = { "STRONG BUY": 1, BUY: 2, WATCH: 3, AVOID: 4 };

function calculateEMA(prices, period) {
  const k = 2 / (period + 1);
  const ema = [prices[0]];
  for (let i = 1; i < prices.length; i++) {
    ema.push(prices[i] * k + ema[i - 1] * (1 - k));
  }
  return ema;
}

export default async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }
  if (req.method !== "POST") {
    return new Response(JSON.stringify({ error: "POST required" }), {
      status: 405,
      headers: CORS_HEADERS
    });
  }

  try {
    const body = await req.json();
    const {
      stocks = [],
      ema25VolThreshold = 1.5,
      pullbackTolerancePct = 2.0,
      pullbackVolThreshold = 1.2,
      minDailyValue = null
    } = body;

    const screened = stocks
      .filter((s) => Array.isArray(s.closes) && s.closes.length >= 50 && Array.isArray(s.volumes))
      .map((stock) => {
        const idx = stock.closes.length - 1;
        const close = stock.closes[idx];
        const prevClose = stock.closes[idx - 1];
        const ema25Arr = calculateEMA(stock.closes, 25);
        const ema50Arr = calculateEMA(stock.closes, 50);

        const e25 = ema25Arr[idx];
        const prevE25 = ema25Arr[idx - 1];
        const e50 = ema50Arr[idx];
        const prevE50 = ema50Arr[idx - 1];

        const volSlice = stock.volumes.slice(Math.max(0, idx - 20), idx);
        const avgVol20 = volSlice.reduce((a, b) => a + b, 0) / (volSlice.length || 1);
        const lastVol = stock.volumes[idx];
        const volRatio = Number((lastVol / (avgVol20 || 1)).toFixed(2));

        const dailyValueTraded = close * lastVol;
        const requiredLiq =
          typeof minDailyValue === "number"
            ? minDailyValue
            : DEFAULT_MIN_LIQUIDITY[stock.market] || 500_000;
        const liquidityPass = dailyValueTraded >= requiredLiq;

        const uptrend = e25 > e50;
        const recentGoldenCross = uptrend && (prevE25 <= prevE50 || (e25 - e50) / e50 <= 0.028);
        const distToEma25Pct = (Math.abs(close - e25) / e25) * 100;
        const greenBar = close >= prevClose;

        const isGoldenCross = recentGoldenCross && close > e25 && volRatio >= ema25VolThreshold;
        const isPullback =
          uptrend && distToEma25Pct <= pullbackTolerancePct && greenBar && volRatio >= pullbackVolThreshold;

        let verdict = "AVOID";
        let setup = "Below Trend";

        if (!liquidityPass) {
          verdict = "AVOID";
          setup = "Liquidity Fail";
        } else if (isGoldenCross) {
          verdict = "STRONG BUY";
          setup = "Golden Cross Breakout";
        } else if (isPullback) {
          verdict = "BUY";
          setup = "EMA 25 Pullback Bounce";
        } else if (uptrend) {
          verdict = "WATCH";
          setup = "Uptrend Intact";
        }

        return {
          ticker: stock.ticker,
          name: stock.name || stock.ticker,
          market: stock.market || "US",
          currency: stock.currency || "$",
          close: Number(close.toFixed(2)),
          ema25: Number(e25.toFixed(2)),
          ema50: Number(e50.toFixed(2)),
          volRatio,
          dailyValueTraded: Math.round(dailyValueTraded),
          liquidityPass,
          verdict,
          setup
        };
      })
      .sort((a, b) => RANK_ORDER[a.verdict] - RANK_ORDER[b.verdict] || b.volRatio - a.volRatio);

    return new Response(JSON.stringify({ ok: true, count: screened.length, results: screened }), {
      status: 200,
      headers: CORS_HEADERS
    });
  } catch (err) {
    return new Response(JSON.stringify({ ok: false, error: err.message }), {
      status: 400,
      headers: CORS_HEADERS
    });
  }
};
