CREATE TABLE IF NOT EXISTS public.market_snapshots (
  ticker TEXT PRIMARY KEY,
  market TEXT NOT NULL,
  name TEXT NOT NULL,
  currency TEXT NOT NULL,
  dividend_yield_pct NUMERIC(6, 2) DEFAULT 0,
  source TEXT NOT NULL DEFAULT 'live-hybrid',
  dates JSONB NOT NULL DEFAULT '[]'::jsonb,
  closes JSONB NOT NULL DEFAULT '[]'::jsonb,
  volumes JSONB NOT NULL DEFAULT '[]'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.market_snapshots
  ADD COLUMN IF NOT EXISTS dates JSONB NOT NULL DEFAULT '[]'::jsonb;

ALTER TABLE public.market_snapshots ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE tablename = 'market_snapshots' AND policyname = 'Allow public read snapshots'
  ) THEN
    CREATE POLICY "Allow public read snapshots"
      ON public.market_snapshots
      FOR SELECT
      USING (true);
  END IF;
END $$;

