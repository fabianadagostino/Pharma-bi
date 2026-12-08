import { z } from "zod";
import { and, asc, desc, eq, ilike, isNotNull, sql, sum } from "drizzle-orm";
import { authenticatedProcedure, router } from "../_core/trpc";
import { medications, sngpcData } from "../../drizzle-pg/schema";
import { getPgDb } from "../db-pg";
import { getSngpcMonths } from "../sngpcMonths";
import { medicationSearchWhere, unaccent } from "../medicationSearch";
import { presentationGroup } from "@shared/presentationGroup";
import { getIngredientDispersion } from "../presentationDispersion";

/** Remove acentos (mesmo mapeamento do unaccent() do Postgres usado nas consultas). */
export function stripAccents(t: string): string {
  return t.normalize("NFD").replace(/\p{M}/gu, "");
}

/**
 * Regex (Postgres, case-insensitive com ~*) que casa o termo como PALAVRA INTEIRA.
 * Evita que "CITALOPRAM" pegue "ESCITALOPRAM" ou "OFLOXACINO" pegue "CIPROFLOXACINO".
 */
export function wordRegex(term: string): string {
  // Sem acento: a coluna também é comparada sem acento (unaccent), pois a CMED
  // escreve o mesmo princípio ativo com e sem acento ("ÁCIDO" / "ACIDO").
  const escaped = stripAccents(term).trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return `(^|[^A-Za-zÀ-ÿ0-9])${escaped}($|[^A-Za-zÀ-ÿ0-9])`;
}

function primaryIngredientToken(activeIngredient: string): string {
  return activeIngredient
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toUpperCase()
    .replace(/^CLORIDRATO\s+DE\s+/i, "")
    .replace(/^CLORIDRATO\s+/i, "")
    .trim()
    .split(/\s+/)[0] ?? activeIngredient;
}

/**
 * Escolhe o princípio ativo de referência para uma busca.
 * Prioridade: princípio ativo igual ao termo (ex.: "DIPIRONA" vindo do "Ver →") >
 * princípio ativo simples (sem associação ";") > ordem alfabética do nome.
 * Todas as consultas da página usam esta mesma escolha, para os blocos baterem.
 */
async function findPivot(db: ReturnType<typeof getPgDb>, search: string) {
  const searchWhere = medicationSearchWhere(search.trim());
  if (!searchWhere) return undefined;
  const [pivot] = await db
    .select({ activeIngredient: medications.activeIngredient, name: medications.name })
    .from(medications)
    .where(searchWhere)
    .orderBy(
      sql`CASE WHEN upper(${unaccent(medications.activeIngredient)}) = upper(${unaccent(sql`${search.trim()}`)}) THEN 0 ELSE 1 END`,
      sql`CASE WHEN ${medications.activeIngredient} LIKE '%;%' THEN 1 ELSE 0 END`,
      medications.name,
    )
    .limit(1);
  return pivot;
}

export const pricingRouter = router({
  /**
   * Comparativo de preços CMED para uma molécula:
   * todos os fabricantes, menor/maior/médio PMC, dispersão.
   */
  competitorPricing: authenticatedProcedure
    .input(
      z.object({
        search: z.string().min(2),
        /** Dose para filtrar (ex: "50 MG") — opcional */
        dose: z.string().optional(),
        /**
         * Chave da apresentação (presentationGroup) para comparar só ela entre fabricantes.
         * Omitida = a apresentação com mais fabricantes. "all" = todas juntas.
         */
        presentation: z.string().max(300).optional(),
      }),
    )
    .query(async ({ input }) => {
      const db = getPgDb();
      const pivot = await findPivot(db, input.search);

      if (!pivot) return { found: false as const, message: "Medicamento não encontrado." };

      const pattern = wordRegex(pivot.activeIngredient);

      // Todos os produtos com esse princípio ativo que têm preço
      const allRows = await db
        .select({
          id: medications.id,
          name: medications.name,
          manufacturer: medications.manufacturer,
          presentation: medications.presentation,
          cmedPmc: medications.cmedPmc,
          pfSemImpostos: medications.pfSemImpostos,
          pmcIcms0: medications.pmcIcms0,
          pmcIcmsMax: medications.pmcIcmsMax,
          pmcSemImpostos: medications.pmcSemImpostos,
          tarja: medications.tarja,
          regimenPreco: medications.regimenPreco,
          isControlled: medications.isControlled,
        })
        .from(medications)
        .where(
          and(
            sql`${unaccent(medications.activeIngredient)} ~* ${pattern}`,
            isNotNull(medications.cmedPmc),
            input.dose
              ? ilike(medications.presentation, `%${input.dose}%`)
              : undefined,
          ),
        )
        .orderBy(asc(medications.cmedPmc));

      if (allRows.length === 0) {
        return {
          found: true as const,
          activeIngredient: pivot.activeIngredient,
          products: [],
          summary: null,
          presentations: [],
          selectedPresentation: "all",
          message: "Nenhum produto com preço CMED encontrado para este princípio ativo.",
        };
      }

      // Agrupa apresentações equivalentes (mesma dose, forma e quantidade) para
      // comparar preço entre fabricantes sem misturar 1 frasco com caixa de 242.
      const groupOf = new Map<number, string>();
      const groups = new Map<string, { key: string; label: string; productCount: number; manufacturers: Set<string>; minPmc: number; maxPmc: number }>();
      for (const r of allRows) {
        const gr = presentationGroup(r.presentation);
        groupOf.set(r.id, gr.key);
        const pmc = Number(r.cmedPmc ?? 0);
        const cur = groups.get(gr.key) ?? { key: gr.key, label: gr.label, productCount: 0, manufacturers: new Set<string>(), minPmc: Infinity, maxPmc: 0 };
        cur.productCount++;
        cur.manufacturers.add(r.manufacturer);
        if (pmc > 0) { cur.minPmc = Math.min(cur.minPmc, pmc); cur.maxPmc = Math.max(cur.maxPmc, pmc); }
        groups.set(gr.key, cur);
      }
      const presentations = [...groups.values()]
        .map((g) => ({
          key: g.key,
          label: g.label,
          productCount: g.productCount,
          manufacturerCount: g.manufacturers.size,
          minPmc: Number.isFinite(g.minPmc) ? g.minPmc : 0,
          maxPmc: g.maxPmc,
        }))
        .sort((a, b) => b.manufacturerCount - a.manufacturerCount || b.productCount - a.productCount || a.label.localeCompare(b.label));

      const selectedPresentation =
        input.presentation === "all" || (input.presentation && groups.has(input.presentation))
          ? input.presentation
          : presentations[0].key;
      const rows = selectedPresentation === "all"
        ? allRows
        : allRows.filter((r) => groupOf.get(r.id) === selectedPresentation);

      // Agrupar por fabricante — pegar o menor PMC de cada fab
      const byManuf = new Map<string, {
        manufacturer: string;
        minPmc: number;
        maxPmc: number;
        products: typeof rows;
      }>();
      for (const r of rows) {
        const pmc = Number(r.cmedPmc ?? 0);
        if (!pmc) continue;
        const cur = byManuf.get(r.manufacturer) ?? {
          manufacturer: r.manufacturer,
          minPmc: pmc,
          maxPmc: pmc,
          products: [],
        };
        cur.minPmc = Math.min(cur.minPmc, pmc);
        cur.maxPmc = Math.max(cur.maxPmc, pmc);
        cur.products.push(r);
        byManuf.set(r.manufacturer, cur);
      }

      const pmcValues = rows.map((r) => Number(r.cmedPmc ?? 0)).filter((v) => v > 0);
      const minPmc = Math.min(...pmcValues);
      const maxPmc = Math.max(...pmcValues);
      const avgPmc = pmcValues.reduce((s, v) => s + v, 0) / pmcValues.length;
      const dispersion = maxPmc > 0 ? ((maxPmc - minPmc) / minPmc) * 100 : 0;

      // Volume SNGPC para identificar market share
      // Volume SNGPC do último mês COMPLETO (o mais recente da fonte costuma ser parcial).
      const token = primaryIngredientToken(pivot.activeIngredient);
      const { full: fullMonths } = await getSngpcMonths(db);
      const refMonth = fullMonths[0] ?? null;
      const [sngpcRow] = refMonth
        ? await db
            .select({ totalUnits: sum(sngpcData.totalUnits) })
            .from(sngpcData)
            .where(sql`${unaccent(sngpcData.activeIngredient)} ~* ${wordRegex(token)} AND ${sngpcData.yearMonth} = ${refMonth}`)
        : [];
      const sngpc = { totalUnits: sngpcRow?.totalUnits ?? null, latestMonth: refMonth };

      return {
        found: true as const,
        activeIngredient: pivot.activeIngredient,
        products: rows.map((r) => ({
          id: r.id,
          name: r.name,
          manufacturer: r.manufacturer,
          presentation: r.presentation,
          cmedPmc: Number(r.cmedPmc),
          pfSemImpostos: r.pfSemImpostos != null ? Number(r.pfSemImpostos) : null,
          pmcIcms0: r.pmcIcms0 != null ? Number(r.pmcIcms0) : null,
          pmcIcmsMax: r.pmcIcmsMax != null ? Number(r.pmcIcmsMax) : null,
          pmcSemImpostos: r.pmcSemImpostos != null ? Number(r.pmcSemImpostos) : null,
          tarja: r.tarja,
          regimenPreco: r.regimenPreco,
          isControlled: r.isControlled,
        })),
        byManufacturer: [...byManuf.values()].sort((a, b) => a.minPmc - b.minPmc),
        presentations,
        selectedPresentation,
        summary: {
          minPmc,
          maxPmc,
          avgPmc,
          dispersionPct: Math.round(dispersion * 10) / 10,
          productCount: rows.length,
          manufacturerCount: byManuf.size,
          sngpcUnits: sngpc?.totalUnits != null ? Number(sngpc.totalUnits) : null,
          sngpcLatestMonth: sngpc?.latestMonth ?? null,
        },
      };
    }),

  /**
   * Top moléculass com maior dispersão de preço (oportunidade de captura de mercado).
   */
  topDispersion: authenticatedProcedure
    .input(z.object({ limit: z.number().min(1).max(50).default(20) }))
    .query(async ({ input }) => {
      const db = getPgDb();
      // Dispersão dentro da mesma apresentação (ver presentationDispersion.ts).
      const byIng = await getIngredientDispersion(db);
      return [...byIng.values()]
        .sort((a, b) => b.dispersionPct - a.dispersionPct)
        .slice(0, input.limit);
    }),

  /**
   * Exporta CSV dos dados SNGPC para um medicamento (download).
   * Retorna linhas prontas para CSV (string).
   */
  exportCsv: authenticatedProcedure
    .input(
      z.object({
        search: z.string().min(2),
        yearMonth: z.string().regex(/^\d{6}$/).optional(),
        state: z.string().length(2).optional(),
      }),
    )
    .query(async ({ input }) => {
      const db = getPgDb();
      const med = await findPivot(db, input.search);

      if (!med) return { found: false as const, csv: "" };

      const token = primaryIngredientToken(med.activeIngredient);
      const pattern = wordRegex(token);

      const filters = [sql`${unaccent(sngpcData.activeIngredient)} ~* ${pattern}`];
      if (input.yearMonth) filters.push(eq(sngpcData.yearMonth, input.yearMonth));
      if (input.state) filters.push(eq(sngpcData.state, input.state));

      const rows = await db
        .select({
          yearMonth: sngpcData.yearMonth,
          cityIbge: sngpcData.cityIbge,
          state: sngpcData.state,
          activeIngredient: sngpcData.activeIngredient,
          totalUnits: sngpcData.totalUnits,
        })
        .from(sngpcData)
        .where(and(...filters))
        .orderBy(asc(sngpcData.yearMonth), asc(sngpcData.state), asc(sngpcData.cityIbge));

      const header = "yearMonth,cityIbge,state,activeIngredient,totalUnits";
      const lines = rows.map((r) =>
        `${r.yearMonth},${r.cityIbge},${r.state},"${(r.activeIngredient ?? "").replace(/"/g, '""')}",${r.totalUnits}`,
      );

      return {
        found: true as const,
        medicationName: med.name,
        activeIngredient: med.activeIngredient,
        rowCount: rows.length,
        csv: [header, ...lines].join("\n"),
      };
    }),

  /**
   * Ranking de fabricantes por volume SNGPC de um princípio ativo.
   */
  /**
   * Portfólio por fabricante (CMED): quantas apresentações com preço cada fabricante tem
   * registradas para o princípio ativo. NÃO é venda: o SNGPC não informa fabricante.
   * (Substitui o antigo "share de volume SNGPC por fabricante", que cruzava cada venda
   * com cada produto da CMED e inventava volume por fabricante.)
   */
  manufacturerPortfolio: authenticatedProcedure
    .input(z.object({ search: z.string().min(2) }))
    .query(async ({ input }) => {
      const db = getPgDb();
      const med = await findPivot(db, input.search);
      if (!med) return { found: false as const, totalPresentations: 0, items: [] };

      // Mesmo conjunto de produtos da página (princípio ativo como palavra inteira, sem acento).
      const rows = await db.execute(sql`
        SELECT manufacturer, count(*)::int AS presentations
        FROM medications
        WHERE ${unaccent(medications.activeIngredient)} ~* ${wordRegex(med.activeIngredient)}
          AND "cmedPmc" IS NOT NULL AND "cmedPmc" > 0
        GROUP BY manufacturer
        ORDER BY presentations DESC, manufacturer
      `);
      const all = rows.rows as Array<{ manufacturer: string; presentations: number }>;
      const totalPresentations = all.reduce((a, r) => a + r.presentations, 0);
      return {
        found: true as const,
        activeIngredient: med.activeIngredient,
        totalPresentations,
        manufacturerCount: all.length,
        items: all.map((r) => ({
          manufacturer: r.manufacturer,
          presentations: r.presentations,
          sharePct: totalPresentations > 0 ? Math.round((r.presentations / totalPresentations) * 1000) / 10 : 0,
        })),
      };
    }),

  /**
   * Top princípios ativos em crescimento (mês atual vs anterior).
   * Retorna ingredientes com maior variação MoM positiva e negativa.
   */
  topMovers: authenticatedProcedure
    .input(z.object({ limit: z.number().min(1).max(30).default(15) }))
    .query(async ({ input }) => {
      const db = getPgDb();

      // Só meses completos: o mês mais recente da fonte costuma ser parcial.
      const { full } = await getSngpcMonths(db);
      if (full.length < 2) {
        return { currentMonth: null, prevMonth: null, gainers: [], losers: [] };
      }

      const [currentMonth, prevMonth] = [full[0]!, full[1]!];

      const rows = await db.execute(sql`
        WITH current_m AS (
          SELECT "activeIngredient", SUM("totalUnits")::bigint AS units
          FROM "sngpcData" WHERE "yearMonth" = ${currentMonth}
          GROUP BY "activeIngredient"
        ),
        prev_m AS (
          SELECT "activeIngredient", SUM("totalUnits")::bigint AS units
          FROM "sngpcData" WHERE "yearMonth" = ${prevMonth}
          GROUP BY "activeIngredient"
        )
        SELECT
          c."activeIngredient",
          c.units AS current_units,
          p.units AS prev_units,
          ROUND(((c.units::numeric - p.units::numeric) / NULLIF(p.units::numeric, 0)) * 100, 1) AS mom_pct
        FROM current_m c
        JOIN prev_m p ON p."activeIngredient" = c."activeIngredient"
        WHERE p.units >= 500 AND c.units >= 500
        ORDER BY mom_pct DESC
      `);

      type MoverRow = { activeIngredient: string; current_units: string; prev_units: string; mom_pct: string };
      const all = (rows.rows as MoverRow[]).map((r) => ({
        activeIngredient: r.activeIngredient,
        currentUnits: Number(r.current_units),
        prevUnits: Number(r.prev_units),
        momPct: parseFloat(r.mom_pct),
      }));

      return {
        currentMonth,
        prevMonth,
        gainers: all.filter((r) => r.momPct > 0).slice(0, input.limit),
        losers: all.filter((r) => r.momPct < 0).reverse().slice(0, input.limit),
      };
    }),

  /**
   * Gera resumo executivo de inteligência para um princípio ativo.
   * Combina preços CMED + volume SNGPC + share por estado + share por fabricante.
   */
  intelligenceReport: authenticatedProcedure
    .input(z.object({ search: z.string().min(2) }))
    .query(async ({ input }) => {
      const db = getPgDb();
      const med = await findPivot(db, input.search);

      if (!med) return { found: false as const };

      const token = primaryIngredientToken(med.activeIngredient);

      // Só meses completos (últimos 3) — o mais recente da fonte costuma ser parcial.
      const { full: fullMonths } = await getSngpcMonths(db);
      const reportMonths = fullMonths.slice(0, 3);
      if (!reportMonths.length) return { found: false as const };

      const [priceRows, sngpcTrend, stateRows, fabRows] = await Promise.all([
        // Preços CMED
        db.execute(sql`
          SELECT
            COUNT(*)::int AS product_count,
            COUNT(DISTINCT manufacturer)::int AS manufacturer_count,
            MIN("cmedPmc"::numeric) AS min_pmc,
            MAX("cmedPmc"::numeric) AS max_pmc,
            AVG("cmedPmc"::numeric) AS avg_pmc,
            ROUND(((MAX("cmedPmc"::numeric) - MIN("cmedPmc"::numeric)) / NULLIF(MIN("cmedPmc"::numeric), 0)) * 100, 1) AS dispersion_pct
          FROM medications
          WHERE ${unaccent(sql.raw('"activeIngredient"'))} ~* ${wordRegex(med.activeIngredient)}
            AND "cmedPmc" IS NOT NULL AND "cmedPmc" > 0
        `),
        // Volume SNGPC últimos 3 meses
        db.execute(sql`
          SELECT "yearMonth", SUM("totalUnits")::bigint AS units
          FROM "sngpcData"
          WHERE ${unaccent(sql.raw('"activeIngredient"'))} ~* ${wordRegex(token)}
            AND "yearMonth" IN ${reportMonths}
          GROUP BY "yearMonth"
          ORDER BY "yearMonth" ASC
        `),
        // Top 5 estados
        db.execute(sql`
          SELECT state, SUM("totalUnits")::bigint AS units
          FROM "sngpcData"
          WHERE ${unaccent(sql.raw('"activeIngredient"'))} ~* ${wordRegex(token)}
            AND "yearMonth" = ${reportMonths[0]}
          GROUP BY state ORDER BY units DESC LIMIT 5
        `),
        // Top 5 fabricantes por portfólio CMED (nº de apresentações). O SNGPC não informa
        // fabricante, então não existe "volume por fabricante".
        db.execute(sql`
          SELECT manufacturer, count(*)::int AS units
          FROM medications
          WHERE ${unaccent(medications.activeIngredient)} ~* ${wordRegex(med.activeIngredient)}
            AND "cmedPmc" IS NOT NULL AND "cmedPmc" > 0
          GROUP BY manufacturer ORDER BY units DESC, manufacturer LIMIT 5
        `),
      ]);

      type PriceRow = { product_count: number; manufacturer_count: number; min_pmc: string; max_pmc: string; avg_pmc: string; dispersion_pct: string };
      type TrendRow = { yearMonth: string; units: string };
      type StateRow = { state: string; units: string };
      type FabRow = { manufacturer: string; units: string };

      const price = (priceRows.rows[0] as PriceRow | undefined);
      const trend = (sngpcTrend.rows as TrendRow[]).map((r) => ({ yearMonth: r.yearMonth, units: Number(r.units) }));
      const states = (stateRows.rows as StateRow[]).map((r) => ({ state: r.state, units: Number(r.units) }));
      const fabs = (fabRows.rows as FabRow[]).map((r) => ({ manufacturer: r.manufacturer, units: Number(r.units) }));

      const totalUnits = trend.reduce((s, r) => s + r.units, 0);
      const latestMonth = trend[trend.length - 1];
      const prevMonth = trend[trend.length - 2];
      const momPct = latestMonth && prevMonth && prevMonth.units > 0
        ? ((latestMonth.units / prevMonth.units - 1) * 100).toFixed(1)
        : null;

      return {
        found: true as const,
        activeIngredient: med.activeIngredient,
        generatedAt: new Date().toISOString(),
        price: price ? {
          productCount: Number(price.product_count),
          manufacturerCount: Number(price.manufacturer_count),
          minPmc: parseFloat(price.min_pmc),
          maxPmc: parseFloat(price.max_pmc),
          avgPmc: parseFloat(price.avg_pmc),
          dispersionPct: parseFloat(price.dispersion_pct),
        } : null,
        sngpc: {
          trend,
          totalUnits,
          latestMonth: latestMonth?.yearMonth ?? null,
          momPct: momPct ? parseFloat(momPct) : null,
        },
        states,
        manufacturers: fabs,
      };
    }),

  /**
   * Volume SNGPC por estado para um princípio ativo (top N estados).
   */
  stateBreakdown: authenticatedProcedure
    .input(
      z.object({
        search: z.string().min(2),
        yearMonth: z.string().regex(/^\d{6}$/).optional(),
        limit: z.number().min(1).max(30).default(15),
      }),
    )
    .query(async ({ input }) => {
      const db = getPgDb();
      const med = await findPivot(db, input.search);

      if (!med) return { found: false as const, states: [] };

      const token = primaryIngredientToken(med.activeIngredient);

      // Só meses completos: compara o último mês completo com o completo anterior.
      const { full: fullMonths } = await getSngpcMonths(db);
      const curMonth = input.yearMonth ?? fullMonths[0];
      const prevMonth = fullMonths.find((m) => curMonth != null && m < curMonth) ?? null;
      if (!curMonth) return { found: false as const, states: [] };

      const rows = await db.execute(sql`
        WITH latest AS (
          SELECT ${curMonth}::text AS ym
        ),
        cur AS (
          SELECT state, SUM("totalUnits")::bigint AS units
          FROM "sngpcData", latest
          WHERE ${unaccent(sql.raw('"activeIngredient"'))} ~* ${wordRegex(token)} AND "yearMonth" = ym
          GROUP BY state
        ),
        prev AS (
          SELECT state, SUM("totalUnits")::bigint AS prev_units
          FROM "sngpcData", latest
          WHERE ${unaccent(sql.raw('"activeIngredient"'))} ~* ${wordRegex(token)}
            AND "yearMonth" = ${prevMonth}
          GROUP BY state
        )
        SELECT
          cur.state,
          cur.units,
          prev.prev_units,
          ROUND(((cur.units::numeric - COALESCE(prev.prev_units,0)) / NULLIF(prev.prev_units::numeric, 0)) * 100, 1) AS mom_pct
        FROM cur
        LEFT JOIN prev ON prev.state = cur.state
        ORDER BY cur.units DESC
        LIMIT ${input.limit}
      `);

      type StateRow = { state: string; units: string; prev_units: string | null; mom_pct: string | null };
      return {
        found: true as const,
        activeIngredient: med.activeIngredient,
        yearMonth: curMonth,
        states: (rows.rows as StateRow[]).map((r) => ({
          state: r.state,
          units: Number(r.units),
          prevUnits: r.prev_units != null ? Number(r.prev_units) : null,
          momPct: r.mom_pct != null ? parseFloat(r.mom_pct) : null,
        })),
      };
    }),

  /**
   * Série temporal de volume SNGPC para um princípio ativo.
   * Retorna agregado mensal (todos os municípios + UFs).
   */
  moleculeTrend: authenticatedProcedure
    .input(
      z.object({
        search: z.string().min(2),
        state: z.string().length(2).optional(),
      }),
    )
    .query(async ({ input }) => {
      const db = getPgDb();
      const med = await findPivot(db, input.search);

      if (!med) return { found: false as const, trend: [] };

      const token = primaryIngredientToken(med.activeIngredient);
      // Só meses completos: os parciais aparecem como queda falsa no fim do gráfico.
      const { full: fullMonths } = await getSngpcMonths(db);
      if (!fullMonths.length) return { found: false as const, trend: [] };

      const rows = await db.execute(sql`
        SELECT "yearMonth", SUM("totalUnits")::bigint AS units
        FROM "sngpcData"
        WHERE ${unaccent(sql.raw('"activeIngredient"'))} ~* ${wordRegex(token)}
          ${input.state ? sql`AND state = ${input.state}` : sql``}
          AND "yearMonth" IN ${fullMonths}
        GROUP BY "yearMonth"
        ORDER BY "yearMonth" ASC
      `);

      return {
        found: true as const,
        activeIngredient: med.activeIngredient,
        medicationName: med.name,
        trend: (rows.rows as Array<{ yearMonth: string; units: string }>).map((r) => ({
          yearMonth: r.yearMonth,
          units: Number(r.units),
        })),
      };
    }),
});
