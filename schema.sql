-- Supabase Schema for Stock Technical Entry Visualizer (Free Tier Optimized)
-- Stores 60-day OHLCV arrays per ticker so get-stocks.js reads from Supabase
-- instead of consuming EODHD's 20 daily API calls on every browser load.

CREATE TABLE IF NOT EXISTS public.market_snapshots (
  ticker TEXT PRIMARY KEY,
  market TEXT NOT NULL CHECK (market IN ('US', 'SGX', 'BURSA')),
  name TEXT NOT NULL,
  currency TEXT NOT NULL,
  closes JSONB NOT NULL DEFAULT '[]'::jsonb,
  volumes JSONB NOT NULL DEFAULT '[]'::jsonb,
  latest_close NUMERIC(12, 4),
  latest_volume BIGINT,
  dividend_yield_pct NUMERIC(6, 2) DEFAULT 0,
  source TEXT NOT NULL DEFAULT 'live-eodhd',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Index for fast market-pill filtering (ALL, US, SGX, BURSA)
CREATE INDEX IF NOT EXISTS idx_market_snapshots_market
  ON public.market_snapshots (market);

-- Enable Row Level Security (RLS)
ALTER TABLE public.market_snapshots ENABLE ROW LEVEL SECURITY;

-- Allow read-only public access (safe for anon key or server reads)
DROP POLICY IF EXISTS "Allow public read access to market_snapshots" ON public.market_snapshots;
CREATE POLICY "Allow public read access to market_snapshots"
  ON public.market_snapshots
  FOR SELECT
  USING (true);

-- Note: INSERT/UPDATE/DELETE are restricted by default under RLS.
-- netlify/functions/update-data.js uses SUPABASE_SERVICE_ROLE_KEY server-side,
-- which bypasses RLS safely without exposing write access to the browser.
