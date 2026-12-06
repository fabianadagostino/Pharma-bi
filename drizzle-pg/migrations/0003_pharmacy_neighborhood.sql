ALTER TABLE pharmacies ADD COLUMN IF NOT EXISTS neighborhood text;
CREATE INDEX IF NOT EXISTS pharmacies_neighborhood_idx ON pharmacies ("cityIbge", neighborhood);