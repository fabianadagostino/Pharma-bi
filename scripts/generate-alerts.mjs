#!/usr/bin/env node
/**
 * Gera alertas de demand_spike e demand_drop na tabela alerts
 * com base nos dados SNGPC agregados por município × princípio ativo.
 *
 * Lógica:
 *  - Usa só meses "cheios" (volume ≥ 60% da mediana), como detect-stockouts.mjs:
 *    o mês mais recente da fonte costuma estar incompleto e geraria falsas quedas
 *  - Compara o último mês com a média dos 3 meses anteriores
 *  - spike:  último > média × 1.6 e volume mínimo de 50 un.
 *  - drop:   último < média × 0.4 e volume mínimo de 50 un. na média
 *
 * Uso: node scripts/generate-alerts.mjs
 */
import "dotenv/config";
import pg from "pg";

const connectionString = process.env.PG_DATABASE_URL ?? process.env.DATABASE_URL;
if (!connectionString) { console.error("PG_DATABASE_URL não definida"); process.exit(1); }

const SPIKE_RATIO = 1.6;
const DROP_RATIO  = 0.4;
const MIN_VOLUME  = 50;
// Alta só conta se a base histórica tiver volume: 1 unidade em 3 meses virava "169× a média".
const MIN_SPIKE_AVG = 5;
const MAX_ALERTS  = 2000; // limitar para não estourar a tabela

async function main() {
  const client = new pg.Client({ connectionString });
  await client.connect();

  // Meses com volume total, do mais recente ao mais antigo
  const { rows: monthRows } = await client.query(
    `SELECT "yearMonth", sum("totalUnits")::bigint AS units
     FROM "sngpcData" GROUP BY "yearMonth" ORDER BY "yearMonth" DESC`
  );
  // Mês "cheio" = volume ≥ 60% da mediana; meses parciais ficam de fora.
  const volumes = monthRows.map(r => Number(r.units)).sort((a, b) => a - b);
  const threshold = (volumes[Math.floor(volumes.length / 2)] ?? 0) * 0.6;
  const months = monthRows.filter(r => Number(r.units) >= threshold).map(r => r.yearMonth);
  const partial = monthRows.filter(r => Number(r.units) < threshold).map(r => r.yearMonth);
  if (partial.length) console.log(`Ignorando meses parciais: ${partial.join(", ")}`);
  if (months.length < 2) {
    console.log("Dados insuficientes (menos de 2 meses cheios). Importe mais meses com import-sngpc-history.mjs.");
    await client.end();
    return;
  }

  // Remove alertas de alta/queda gerados antes sobre meses parciais.
  if (partial.length) {
    const del = await client.query(
      `DELETE FROM alerts WHERE type IN ('demand_spike','demand_drop')
       AND (payload->>'yearMonth') = ANY($1)`,
      [partial],
    );
    if (del.rowCount) console.log(`Removidos ${del.rowCount} alertas de meses parciais.`);
  }

  const lastMonth   = months[0];
  const refMonths   = months.slice(1, 4); // até 3 meses anteriores como referência
  console.log(`Mês de análise: ${lastMonth} | Referência: ${refMonths.join(", ")}`);

  // Agregar por (cityIbge, state, activeIngredient) no mês atual
  const { rows: current } = await client.query(
    `SELECT "cityIbge", state, "activeIngredient",
            sum("totalUnits")::int AS units
     FROM "sngpcData"
     WHERE "yearMonth" = $1
     GROUP BY "cityIbge", state, "activeIngredient"`,
    [lastMonth]
  );

  if (!current.length) {
    console.log("Sem dados no mês mais recente.");
    await client.end();
    return;
  }

  // Agregar referência (média simples sobre os meses disponíveis)
  const { rows: ref } = await client.query(
    // Média MENSAL dos meses de referência: mês sem venda na cidade (sem linha no SNGPC)
    // conta como 0. Antes era a média só dos meses com linha — 91 un. em 1 de 3 meses
    // virava média 91 (e não ~30), gerando quedas falsas.
    `SELECT "cityIbge", "activeIngredient",
            (sum("totalUnits")::numeric / ${refMonths.length})::numeric(10,2) AS avg_units,
            count(DISTINCT "yearMonth")::int AS months_count
     FROM "sngpcData"
     WHERE "yearMonth" = ANY($1)
     GROUP BY "cityIbge", "activeIngredient"`,
    [refMonths]
  );

  const refMap = new Map(ref.map(r => [
    `${r.cityIbge}|${r.activeIngredient}`,
    { avg: parseFloat(r.avg_units), months: r.months_count },
  ]));

  const spikes = [], drops = [];
  for (const row of current) {
    const key = `${row.cityIbge}|${row.activeIngredient}`;
    const refRow = refMap.get(key);
    if (!refRow || refRow.months < 1) continue;
    const { avg } = refRow;
    if (avg <= 0) continue;

    const ratio = row.units / avg;

    if (ratio >= SPIKE_RATIO && row.units >= MIN_VOLUME && avg >= MIN_SPIKE_AVG) {
      spikes.push({
        type: "demand_spike",
        cityIbge: row.cityIbge,
        state: row.state,
        activeIngredient: row.activeIngredient,
        units: row.units,
        avg: parseFloat(avg.toFixed(2)),
        ratio: parseFloat(ratio.toFixed(2)),
        severity: ratio >= 3 ? "critical" : ratio >= 2 ? "high" : "medium",
        yearMonth: lastMonth,
      });
    } else if (ratio <= DROP_RATIO && avg >= MIN_VOLUME) {
      drops.push({
        type: "demand_drop",
        cityIbge: row.cityIbge,
        state: row.state,
        activeIngredient: row.activeIngredient,
        units: row.units,
        avg: parseFloat(avg.toFixed(2)),
        ratio: parseFloat(ratio.toFixed(2)),
        severity: ratio <= 0.15 ? "high" : "medium",
        yearMonth: lastMonth,
      });
    }
  }

  // Ordenar por relevância (ratio mais extremo primeiro) e limitar
  spikes.sort((a, b) => b.ratio - a.ratio);
  drops.sort((a, b) => a.ratio - b.ratio);
  const alerts = [...spikes.slice(0, MAX_ALERTS / 2), ...drops.slice(0, MAX_ALERTS / 2)];

  console.log(`Spikes detectados: ${spikes.length} | Drops detectados: ${drops.length}`);
  console.log(`Inserindo ${alerts.length} alertas…`);

  // Limpar alertas do mesmo período para não duplicar
  await client.query(
    `DELETE FROM alerts WHERE type IN ('demand_spike','demand_drop')
     AND (payload->>'yearMonth') = $1`,
    [lastMonth]
  );

  if (alerts.length === 0) {
    console.log("Nenhum alerta a inserir.");
    await client.end();
    return;
  }

  const BATCH = 200;
  let inserted = 0;
  for (let i = 0; i < alerts.length; i += BATCH) {
    const batch = alerts.slice(i, i + BATCH);
    const values = [], placeholders = [];
    let idx = 1;
    for (const a of batch) {
      const payload = JSON.stringify({
        cityIbge: a.cityIbge,
        state: a.state,
        activeIngredient: a.activeIngredient,
        units: a.units,
        avgUnits: a.avg,
        ratio: a.ratio,
        yearMonth: a.yearMonth,
      });
      values.push(a.type, null, `${a.state}:${a.cityIbge}`, a.severity, payload);
      placeholders.push(`($${idx++}::text, $${idx++}::int, $${idx++}, $${idx++}::text, $${idx++}::jsonb)`);
    }
    await client.query(
      `INSERT INTO alerts (type, "medicationId", "regionKey", severity, payload)
       VALUES ${placeholders.join(",")}`,
      values,
    );
    inserted += batch.length;
  }

  console.log(`✓ ${inserted} alertas inseridos.`);
  await client.end();
}

main().catch(e => { console.error(e); process.exit(1); });
