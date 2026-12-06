-- Índices compostos para queries de alto volume no sngpcData
-- Cobre: moleculeTrend, stateBreakdown, manufacturerShare, topOpportunities
CREATE INDEX IF NOT EXISTS sngpc_ym_ingredient_idx
  ON "sngpcData" ("yearMonth", "activeIngredient");

-- Cobre: geração de alertas competitor_gain e stockout_predicted
CREATE INDEX IF NOT EXISTS sngpc_ym_state_ingredient_idx
  ON "sngpcData" ("yearMonth", state, "activeIngredient");

-- Cobre: geração de alertas demand_spike/demand_drop
CREATE INDEX IF NOT EXISTS sngpc_ym_city_ingredient_idx
  ON "sngpcData" ("yearMonth", "cityIbge", "activeIngredient");

-- Unique para evitar duplicatas no import
CREATE UNIQUE INDEX IF NOT EXISTS sngpc_unique_row_idx
  ON "sngpcData" ("yearMonth", "cityIbge", "activeIngredient");

-- Índice parcial: alertas não lidos (filtro padrão da página de Alertas)
CREATE INDEX IF NOT EXISTS alerts_unread_idx
  ON alerts (type, severity, "createdAt" DESC)
  WHERE acknowledged = false;

-- Índice composto para filtro tipo + acknowledged
CREATE INDEX IF NOT EXISTS alerts_type_ack_idx
  ON alerts (type, acknowledged, "createdAt" DESC);

-- Índice no payload->>'yearMonth' para DELETE na regeneração
CREATE INDEX IF NOT EXISTS alerts_payload_ym_idx
  ON alerts ((payload->>'yearMonth'));

-- Índice composto em medications para busca por ingrediente + ean
CREATE INDEX IF NOT EXISTS medications_ingredient_ean_idx
  ON medications ("activeIngredient", ean);
