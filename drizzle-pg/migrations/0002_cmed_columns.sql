-- Adiciona colunas extras da CMED à tabela medications
ALTER TABLE "medications" ADD COLUMN IF NOT EXISTS "ggremCode" text;
ALTER TABLE "medications" ADD COLUMN IF NOT EXISTS "tpiProduto" text;
ALTER TABLE "medications" ADD COLUMN IF NOT EXISTS "regimenPreco" text;
ALTER TABLE "medications" ADD COLUMN IF NOT EXISTS "tarja" text;
ALTER TABLE "medications" ADD COLUMN IF NOT EXISTS "hospitalRestriction" boolean DEFAULT false;
ALTER TABLE "medications" ADD COLUMN IF NOT EXISTS "labCnpj" text;
ALTER TABLE "medications" ADD COLUMN IF NOT EXISTS "pfSemImpostos" numeric(10, 2);
ALTER TABLE "medications" ADD COLUMN IF NOT EXISTS "pmcSemImpostos" numeric(10, 2);

-- Remove o constraint de enum antigo se existir (category agora é text livre)
-- (não havia constraint explícito, era só enum no Drizzle)
