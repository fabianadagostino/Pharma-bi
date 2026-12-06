-- Pharma BI: schema inicial
-- Requer extensões PostGIS (geometry) e pg_trgm (busca fuzzy)

CREATE EXTENSION IF NOT EXISTS postgis;
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- users
CREATE TABLE IF NOT EXISTS users (
  id SERIAL PRIMARY KEY,
  "openId" TEXT NOT NULL UNIQUE,
  name TEXT,
  email TEXT,
  "passwordHash" TEXT,
  phone TEXT,
  role TEXT NOT NULL DEFAULT 'user',
  plan TEXT NOT NULL DEFAULT 'free',
  "planExpiresAt" TIMESTAMPTZ,
  "planSource" TEXT,
  locale TEXT,
  "emailVerifiedAt" TIMESTAMPTZ,
  "emailOptOut" BOOLEAN NOT NULL DEFAULT false,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "lastSignedIn" TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- passwordResetTokens
CREATE TABLE IF NOT EXISTS "passwordResetTokens" (
  id SERIAL PRIMARY KEY,
  "userId" INTEGER NOT NULL,
  "tokenHash" TEXT NOT NULL UNIQUE,
  "expiresAt" TIMESTAMPTZ NOT NULL,
  "usedAt" TIMESTAMPTZ,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- emailVerificationTokens
CREATE TABLE IF NOT EXISTS "emailVerificationTokens" (
  id SERIAL PRIMARY KEY,
  "userId" INTEGER NOT NULL,
  "tokenHash" TEXT NOT NULL UNIQUE,
  "expiresAt" TIMESTAMPTZ NOT NULL,
  "usedAt" TIMESTAMPTZ,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- organizations (multi-tenant B2B)
CREATE TABLE IF NOT EXISTS organizations (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  plan TEXT NOT NULL DEFAULT 'free',
  "medicationsLimit" INTEGER NOT NULL DEFAULT 2,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- orgMembers
CREATE TABLE IF NOT EXISTS "orgMembers" (
  id SERIAL PRIMARY KEY,
  "orgId" INTEGER NOT NULL REFERENCES organizations(id),
  "userId" INTEGER NOT NULL REFERENCES users(id),
  role TEXT NOT NULL DEFAULT 'viewer',
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- chains (redes de farmácia)
CREATE TABLE IF NOT EXISTS chains (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  "cnpjRoot" TEXT,
  tier TEXT,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- medications
CREATE TABLE IF NOT EXISTS medications (
  id SERIAL PRIMARY KEY,
  ean TEXT UNIQUE,
  "anvisaReg" TEXT,
  name TEXT NOT NULL,
  "activeIngredient" TEXT NOT NULL,
  presentation TEXT,
  manufacturer TEXT NOT NULL,
  category TEXT,
  "atcCode" TEXT,
  "therapeuticClass" TEXT,
  "cmedPmc" NUMERIC(10,2),
  "isControlled" BOOLEAN NOT NULL DEFAULT false,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS medications_active_ingredient_idx ON medications ("activeIngredient");
CREATE INDEX IF NOT EXISTS medications_manufacturer_idx ON medications (manufacturer);
CREATE INDEX IF NOT EXISTS medications_name_trgm_idx ON medications USING gin (name gin_trgm_ops);

-- orgMedications (quais medicamentos cada org monitora)
CREATE TABLE IF NOT EXISTS "orgMedications" (
  id SERIAL PRIMARY KEY,
  "orgId" INTEGER NOT NULL REFERENCES organizations(id),
  "medicationId" INTEGER NOT NULL REFERENCES medications(id),
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- pharmacies
CREATE TABLE IF NOT EXISTS pharmacies (
  id SERIAL PRIMARY KEY,
  cnpj TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  "chainId" INTEGER REFERENCES chains(id),
  address TEXT,
  "cityIbge" TEXT NOT NULL,
  state CHAR(2) NOT NULL,
  lat DOUBLE PRECISION,
  lng DOUBLE PRECISION,
  geom geometry(Point,4326),
  source TEXT,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS pharmacies_city_ibge_idx ON pharmacies ("cityIbge");
CREATE INDEX IF NOT EXISTS pharmacies_state_idx ON pharmacies (state);
CREATE INDEX IF NOT EXISTS pharmacies_chain_idx ON pharmacies ("chainId");
CREATE INDEX IF NOT EXISTS pharmacies_geom_idx ON pharmacies USING gist (geom);

-- stockSnapshots (séries temporais de estoque)
CREATE TABLE IF NOT EXISTS "stockSnapshots" (
  id SERIAL PRIMARY KEY,
  ts TIMESTAMPTZ NOT NULL,
  "pharmacyId" INTEGER NOT NULL REFERENCES pharmacies(id),
  "medicationId" INTEGER NOT NULL REFERENCES medications(id),
  quantity INTEGER,
  "daysOfStock" NUMERIC(5,1),
  source TEXT
);
CREATE INDEX IF NOT EXISTS stock_snapshots_ts_idx ON "stockSnapshots" (ts);
CREATE INDEX IF NOT EXISTS stock_snapshots_medication_idx ON "stockSnapshots" ("medicationId");

-- sales (séries temporais de sell-out)
CREATE TABLE IF NOT EXISTS sales (
  id SERIAL PRIMARY KEY,
  ts TIMESTAMPTZ NOT NULL,
  "pharmacyId" INTEGER NOT NULL REFERENCES pharmacies(id),
  "medicationId" INTEGER NOT NULL REFERENCES medications(id),
  quantity INTEGER NOT NULL,
  revenue NUMERIC(12,2),
  "avgPrice" NUMERIC(10,2),
  source TEXT
);
CREATE INDEX IF NOT EXISTS sales_ts_idx ON sales (ts);
CREATE INDEX IF NOT EXISTS sales_medication_idx ON sales ("medicationId");

-- alerts
CREATE TABLE IF NOT EXISTS alerts (
  id SERIAL PRIMARY KEY,
  type TEXT NOT NULL,
  "medicationId" INTEGER REFERENCES medications(id),
  "regionKey" TEXT,
  severity TEXT NOT NULL DEFAULT 'medium',
  payload JSONB,
  acknowledged BOOLEAN NOT NULL DEFAULT false,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS alerts_type_idx ON alerts (type);
CREATE INDEX IF NOT EXISTS alerts_medication_idx ON alerts ("medicationId");

-- municipalities (referência IBGE)
CREATE TABLE IF NOT EXISTS municipalities (
  "ibgeCode" TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  state CHAR(2) NOT NULL,
  population INTEGER,
  idh NUMERIC(4,3),
  lat DOUBLE PRECISION,
  lng DOUBLE PRECISION
);
CREATE INDEX IF NOT EXISTS municipalities_state_idx ON municipalities (state);

-- emailLog (dedup de e-mails transacionais)
CREATE TABLE IF NOT EXISTS "emailLog" (
  id SERIAL PRIMARY KEY,
  "dedupeKey" TEXT NOT NULL UNIQUE,
  "recipientEmail" TEXT NOT NULL,
  subject TEXT,
  "sentAt" TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- sngpcData (dados do SNGPC/ANVISA)
CREATE TABLE IF NOT EXISTS "sngpcData" (
  id SERIAL PRIMARY KEY,
  "yearMonth" TEXT NOT NULL,
  "cityIbge" TEXT NOT NULL,
  state CHAR(2) NOT NULL,
  "activeIngredient" TEXT NOT NULL,
  "totalUnits" INTEGER,
  "totalPharmacies" INTEGER,
  source TEXT,
  "importedAt" TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS sngpc_year_month_idx ON "sngpcData" ("yearMonth");
CREATE INDEX IF NOT EXISTS sngpc_city_idx ON "sngpcData" ("cityIbge");
CREATE INDEX IF NOT EXISTS sngpc_active_ing_idx ON "sngpcData" ("activeIngredient");
