-- PMC com impostos (PIS/COFINS + ICMS), lidos da lista CMED.
-- "cmedPmc"/"pmcSemImpostos" é a coluna "PMC Sem Impostos" (sem PIS/COFINS nem ICMS).
-- O teto na drogaria é o PMC na alíquota de ICMS do estado: vai da coluna "PMC 0 %"
-- (menor) à "PMC 23 %" (maior) da própria lista.
ALTER TABLE "medications" ADD COLUMN IF NOT EXISTS "pmcIcms0" numeric(10, 2);
ALTER TABLE "medications" ADD COLUMN IF NOT EXISTS "pmcIcmsMax" numeric(10, 2);
