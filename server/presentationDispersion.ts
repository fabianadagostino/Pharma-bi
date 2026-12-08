import { sql } from "drizzle-orm";
import type { getPgDb } from "./db-pg";
import { presentationGroup } from "@shared/presentationGroup";

/**
 * Dispersão de preço CMED por princípio ativo, calculada DENTRO de uma mesma
 * apresentação (mesma dose, forma e quantidade) — nunca 1 frasco vs caixa de 242.
 *
 * Para cada princípio ativo usa a "apresentação de referência": a vendida pelo
 * maior número de fabricantes (empate: mais produtos). É a mesma que a página de
 * Preços abre por padrão, e o conjunto de produtos é o mesmo da página
 * (princípio ativo que contém o termo como palavra inteira, como o wordRegex do competitorPricing).
 * Assim os números do ranking batem com os da página ao clicar em "Ver".
 */
export interface IngredientDispersion {
  activeIngredient: string;
  presentationKey: string;
  presentationLabel: string;
  manufacturerCount: number;
  productCount: number;
  minPmc: number;
  maxPmc: number;
  avgPmc: number;
  dispersionPct: number;
}

type Row = { activeIngredient: string; manufacturer: string; presentation: string | null; cmedPmc: string };

const TTL_MS = 30 * 60 * 1000;
let cache: { at: number; byIngredient: Map<string, IngredientDispersion> } | null = null;

export async function getIngredientDispersion(
  db: ReturnType<typeof getPgDb>,
): Promise<Map<string, IngredientDispersion>> {
  if (cache && Date.now() - cache.at < TTL_MS) return cache.byIngredient;

  const res = await db.execute(sql`
    SELECT "activeIngredient", manufacturer, presentation, "cmedPmc"
    FROM medications
    WHERE "cmedPmc" IS NOT NULL AND "cmedPmc" > 0 AND "activeIngredient" IS NOT NULL
  `);
  const rows = res.rows as Row[];

  // Agrupa por princípio ativo exato, já com a chave de apresentação.
  const byIng = new Map<string, Array<{ manufacturer: string; key: string; label: string; pmc: number }>>();
  for (const r of rows) {
    const g = presentationGroup(r.presentation);
    const list = byIng.get(r.activeIngredient) ?? [];
    list.push({ manufacturer: r.manufacturer, key: g.key, label: g.label, pmc: Number(r.cmedPmc) });
    byIng.set(r.activeIngredient, list);
  }

  const names = [...byIng.keys()];
  // Mesmo critério do wordRegex() da página: o nome como palavra inteira
  // ("CITALOPRAM" não pega "ESCITALOPRAM").
  const esc = (t: string) => t.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  // Sem acento dos dois lados ("ÁCIDO ACETILSALICÍLICO" = "ACIDO ACETILSALICILICO"), como na página.
  const plain = names.map((n) => n.normalize("NFD").replace(/\p{M}/gu, ""));
  const matchers = plain.map((n) => new RegExp(`(^|[^A-Za-zÀ-ÿ0-9])${esc(n)}($|[^A-Za-zÀ-ÿ0-9])`, "i"));
  const out = new Map<string, IngredientDispersion>();

  names.forEach((name, i) => {
    // Mesmo conjunto da página: todos os princípios ativos que contêm este nome.
    const groups = new Map<string, { label: string; manufacturers: Set<string>; prices: number[] }>();
    names.forEach((other, j) => {
      if (!matchers[i]!.test(plain[j]!)) return;
      for (const p of byIng.get(names[j]!)!) {
        const g = groups.get(p.key) ?? { label: p.label, manufacturers: new Set<string>(), prices: [] };
        g.manufacturers.add(p.manufacturer);
        g.prices.push(p.pmc);
        groups.set(p.key, g);
      }
    });

    let best: [string, { label: string; manufacturers: Set<string>; prices: number[] }] | null = null;
    for (const entry of groups) {
      const [, g] = entry;
      if (
        !best ||
        g.manufacturers.size > best[1].manufacturers.size ||
        (g.manufacturers.size === best[1].manufacturers.size &&
          (g.prices.length > best[1].prices.length ||
            (g.prices.length === best[1].prices.length && g.label.localeCompare(best[1].label) < 0)))
      ) best = entry;
    }
    if (!best || best[1].manufacturers.size < 2) return; // sem concorrência na mesma apresentação

    const [key, g] = best;
    const minPmc = Math.min(...g.prices);
    const maxPmc = Math.max(...g.prices);
    out.set(name.toUpperCase(), {
      activeIngredient: name,
      presentationKey: key,
      presentationLabel: g.label,
      manufacturerCount: g.manufacturers.size,
      productCount: g.prices.length,
      minPmc,
      maxPmc,
      avgPmc: g.prices.reduce((s, v) => s + v, 0) / g.prices.length,
      dispersionPct: Math.round(((maxPmc - minPmc) / minPmc) * 1000) / 10,
    });
  });

  cache = { at: Date.now(), byIngredient: out };
  return out;
}
