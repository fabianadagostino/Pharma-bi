#!/usr/bin/env node
/**
 * Detector de ruptura provável no PDV (stockout_predicted).
 *
 * Lógica:
 *  - Para cada (cityIbge, activeIngredient) no mês mais recente, compara com
 *    o mês anterior efetivamente presente no banco.
 *  - Também calcula a variação do MESMO princípio ativo no ESTADO (sem a cidade).
 *  - Se a cidade cai forte E o estado continua estável/subindo,
 *    é sinal de falta de produto na gôndola (não queda de demanda),
 *    porque a demanda regional não caiu.
 *
 * Regras:
 *  - cidade cai >= STOCKOUT_CITY_DROP_PCT (-40%)
 *  - estado cai menos que STATE_STABLE_PCT (-10%) — ou seja, estado > -10%
 *  - volume do mês anterior na cidade >= MIN_PREV_VOLUME (30 un.) — descarta ruído
 *  - severidade:
 *      critical: cidade <= -70% e estado >= 0 (demanda regional subindo)
 *      high:     cidade <= -50%
 *      medium:   demais casos
 *
 * NÃO é prova de ruptura — é um proxy. Decisão final exige confirmar com farmácia
 * ou com dado de sell-in do distribuidor.
 *
 * Uso: node scripts/detect-stockouts.mjs
 */
import "dotenv/config";
import pg from "pg";

const connectionString = process.env.PG_DATABASE_URL ?? process.env.DATABASE_URL;
if (!connectionString) { console.error("PG_DATABASE_URL não definida"); process.exit(1); }

const STOCKOUT_CITY_DROP_PCT = -40;   // cidade precisa cair pelo menos isso
const STATE_STABLE_PCT       = -10;   // estado NÃO pode ter caído mais que isso
const MIN_PREV_VOLUME        = 30;    // volume mínimo no mês anterior (descarta ruído)
const CRITICAL_CITY_PCT      = -70;
const HIGH_CITY_PCT          = -50;
const MAX_ALERTS             = 1500;

async function main() {
  const client = new pg.Client({ connectionString });
  await client.connect();

  // Pega todos os meses com o total de unidades para detectar imports parciais.
  const { rows: monthRows } = await client.query(
    `SELECT "yearMonth", sum("totalUnits")::bigint AS units
     FROM "sngpcData"
     GROUP BY "yearMonth"
     ORDER BY "yearMonth" DESC`,
  );
  if (monthRows.length < 2) {
    console.log("Dados insuficientes (precisa de 2 meses). Importe mais com import-sngpc-history.mjs.");
    await client.end();
    return;
  }

  // Heurística: considera "cheio" um mês cujo volume é >= 60% da mediana dos meses disponíveis.
  // Evita comparar com um mês de import parcial/interrompido.
  const volumes = monthRows.map(r => Number(r.units)).sort((a, b) => a - b);
  const median = volumes[Math.floor(volumes.length / 2)];
  const threshold = median * 0.6;
  const fullMonths = monthRows.filter(r => Number(r.units) >= threshold).map(r => r.yearMonth);

  if (fullMonths.length < 2) {
    console.log(`Dados insuficientes: só ${fullMonths.length} mês(es) cheio(s). Mediana=${median.toLocaleString("pt-BR")} un.`);
    console.log("Meses por volume:", monthRows.slice(0, 6).map(r => `${r.yearMonth}=${Number(r.units).toLocaleString("pt-BR")}`).join(" | "));
    await client.end();
    return;
  }

  const [curMonth, prevMonth] = fullMonths;
  const skippedTail = monthRows
    .filter(r => r.yearMonth > curMonth)
    .map(r => `${r.yearMonth} (${Number(r.units).toLocaleString("pt-BR")} un., parcial)`);
  if (skippedTail.length) {
    console.log(`Ignorando meses parciais mais recentes: ${skippedTail.join(", ")}`);
  }
  console.log(`Mês atual: ${curMonth} | Mês anterior: ${prevMonth}`);

  // Volumes por (cidade, princípio ativo) nos dois meses
  const { rows } = await client.query(
    `SELECT "cityIbge", state, "activeIngredient",
            sum(CASE WHEN "yearMonth" = $1 THEN "totalUnits" ELSE 0 END)::int AS cur_units,
            sum(CASE WHEN "yearMonth" = $2 THEN "totalUnits" ELSE 0 END)::int AS prev_units
     FROM "sngpcData"
     WHERE "yearMonth" IN ($1, $2)
     GROUP BY "cityIbge", state, "activeIngredient"`,
    [curMonth, prevMonth],
  );

  // Agregar o mesmo princípio ativo no nível ESTADO nos dois meses
  // (precisamos do estado "sem a cidade em questão" para não contaminar o sinal;
  //  mas para começar usamos o estado inteiro — se a cidade pesa muito, podemos
  //  refinar depois).
  const stateMap = new Map(); // key: `${state}|${ai}` → {cur, prev}
  for (const r of rows) {
    const k = `${r.state}|${r.activeIngredient}`;
    const cur = stateMap.get(k) ?? { cur: 0, prev: 0 };
    cur.cur  += r.cur_units;
    cur.prev += r.prev_units;
    stateMap.set(k, cur);
  }

  const pct = (cur, prev) => {
    if (prev === 0) return cur > 0 ? 100 : 0;
    return ((cur - prev) / prev) * 100;
  };

  const alerts = [];
  for (const r of rows) {
    if (r.prev_units < MIN_PREV_VOLUME) continue; // sem baseline relevante

    const cityPct = pct(r.cur_units, r.prev_units);
    if (cityPct > STOCKOUT_CITY_DROP_PCT) continue; // não caiu o suficiente

    // Variação do estado inteiro (inclui a cidade; se a cidade é grande, o estado
    // já reflete a queda e não entra como ruptura — é queda real de demanda).
    const st = stateMap.get(`${r.state}|${r.activeIngredient}`);
    if (!st || st.prev < MIN_PREV_VOLUME) continue;
    const statePct = pct(st.cur, st.prev);
    if (statePct < STATE_STABLE_PCT) continue; // estado também caiu → demanda, não ruptura

    const severity =
      cityPct <= CRITICAL_CITY_PCT && statePct >= 0
        ? "critical"
        : cityPct <= HIGH_CITY_PCT
          ? "high"
          : "medium";

    alerts.push({
      cityIbge: r.cityIbge,
      state: r.state,
      activeIngredient: r.activeIngredient,
      curUnits: r.cur_units,
      prevUnits: r.prev_units,
      cityPct: Number(cityPct.toFixed(1)),
      statePct: Number(statePct.toFixed(1)),
      severity,
      yearMonth: curMonth,
      prevYearMonth: prevMonth,
    });
  }

  // Ordena por maior divergência (cidade - estado) — ruptura mais plausível primeiro
  alerts.sort((a, b) => (a.cityPct - a.statePct) - (b.cityPct - b.statePct));
  const toInsert = alerts.slice(0, MAX_ALERTS);

  console.log(`Candidatos: ${alerts.length} | Inserindo: ${toInsert.length}`);

  // Limpa alertas de ruptura do mesmo mês para não duplicar
  await client.query(
    `DELETE FROM alerts WHERE type = 'stockout_predicted'
     AND (payload->>'yearMonth') = $1`,
    [curMonth],
  );

  if (!toInsert.length) {
    console.log("Nenhum alerta a inserir.");
    await client.end();
    return;
  }

  const BATCH = 200;
  let inserted = 0;
  for (let i = 0; i < toInsert.length; i += BATCH) {
    const batch = toInsert.slice(i, i + BATCH);
    const values = [], placeholders = [];
    let idx = 1;
    for (const a of batch) {
      const payload = JSON.stringify({
        cityIbge: a.cityIbge,
        state: a.state,
        activeIngredient: a.activeIngredient,
        curUnits: a.curUnits,
        prevUnits: a.prevUnits,
        cityPct: a.cityPct,
        statePct: a.statePct,
        yearMonth: a.yearMonth,
        prevYearMonth: a.prevYearMonth,
      });
      values.push("stockout_predicted", null, `${a.state}:${a.cityIbge}`, a.severity, payload);
      placeholders.push(`($${idx++}::text, $${idx++}::int, $${idx++}, $${idx++}::text, $${idx++}::jsonb)`);
    }
    await client.query(
      `INSERT INTO alerts (type, "medicationId", "regionKey", severity, payload)
       VALUES ${placeholders.join(",")}`,
      values,
    );
    inserted += batch.length;
  }

  // Resumo por severidade
  const bySev = toInsert.reduce((acc, a) => (acc[a.severity] = (acc[a.severity] ?? 0) + 1, acc), {});
  console.log(`✓ ${inserted} alertas de ruptura provável inseridos.`);
  console.log(`  Severidade: ${JSON.stringify(bySev)}`);
  await client.end();
}

main().catch(e => { console.error(e); process.exit(1); });
