/** Rateio ponderado SNGPC municipal → farmácias CNES (estimativa). */

export type ChainTier = "large" | "regional" | "independent";

export const TIER_WEIGHTS: Record<ChainTier, number> = {
  large: 1.6,
  regional: 1.25,
  independent: 1.0,
};

/** Limiares de porte pela quantidade de lojas da mesma raiz CNPJ no Brasil. */
export const TIER_STORE_THRESHOLDS = {
  large: 50,
  regional: 10,
} as const;

export function digitsOnly(value: string): string {
  return value.replace(/\D/g, "");
}

/** Raiz CNPJ (8 dígitos). */
export function cnpjRoot(cnpj: string): string {
  const d = digitsOnly(cnpj);
  if (d.length < 8) return d.padStart(8, "0");
  return d.slice(0, 8);
}

export function chainTierFromStoreCount(n: number): ChainTier {
  if (n >= TIER_STORE_THRESHOLDS.large) return "large";
  if (n >= TIER_STORE_THRESHOLDS.regional) return "regional";
  return "independent";
}

export function normalizeNeighborhood(raw: string | null | undefined): string {
  const t = (raw ?? "")
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}/gu, "");
  return t.length > 0 ? t : "sem bairro informado";
}

export function neighborhoodDisplayLabel(raw: string | null | undefined): string {
  const t = (raw ?? "").trim();
  return t.length > 0 ? t : "Sem bairro informado";
}

/** Peso = porte(rede) × (1 + ln(1 + peers no bairro)). */
export function pharmacyWeight(neighborhoodPeers: number, rootStoreCountNational: number): number {
  const tier = chainTierFromStoreCount(rootStoreCountNational);
  const wPorte = TIER_WEIGHTS[tier];
  const wBairro = 1 + Math.log1p(Math.max(0, neighborhoodPeers));
  return wPorte * wBairro;
}

/**
 * Distribui `cityTotal` em inteiros proporcionalmente aos pesos.
 * A soma dos valores é exatamente `cityTotal` (método do maior resto).
 */
export function allocateWeightedShares(
  cityTotal: number,
  items: Array<{ id: string; weight: number }>,
): Map<string, number> {
  const result = new Map<string, number>();
  if (items.length === 0 || cityTotal <= 0) return result;

  const sumW = items.reduce((s, i) => s + Math.max(0, i.weight), 0);
  if (sumW <= 0) {
    const equal = Math.floor(cityTotal / items.length);
    let rem = cityTotal - equal * items.length;
    for (const i of items) {
      result.set(i.id, equal + (rem > 0 ? 1 : 0));
      if (rem > 0) rem -= 1;
    }
    return result;
  }

  const parts = items.map((i) => {
    const raw = (cityTotal * Math.max(0, i.weight)) / sumW;
    const value = Math.floor(raw);
    return { id: i.id, value, frac: raw - value };
  });
  let assigned = parts.reduce((s, p) => s + p.value, 0);
  let rem = cityTotal - assigned;
  parts.sort((a, b) => b.frac - a.frac || a.id.localeCompare(b.id));
  for (const p of parts) {
    const extra = rem > 0 ? 1 : 0;
    result.set(p.id, p.value + extra);
    if (rem > 0) rem -= 1;
  }
  return result;
}

export type SharePharmacyInput = {
  id: number | string;
  cnpj: string;
  neighborhood: string | null;
};

/**
 * Calcula pesos e fatias para as farmácias de um município.
 * `rootCountsNational`: mapa raiz CNPJ → nº de lojas no Brasil.
 */
export function computeCityPharmacyShares(
  cityTotal: number,
  pharmacies: SharePharmacyInput[],
  rootCountsNational: Map<string, number>,
): Array<{ id: string; weight: number; value: number; share: number; tier: ChainTier }> {
  if (pharmacies.length === 0 || cityTotal <= 0) return [];

  const peerByNb = new Map<string, number>();
  for (const p of pharmacies) {
    const nb = normalizeNeighborhood(p.neighborhood);
    peerByNb.set(nb, (peerByNb.get(nb) ?? 0) + 1);
  }

  const weighted = pharmacies.map((p) => {
    const root = cnpjRoot(p.cnpj);
    const rootCount = rootCountsNational.get(root) ?? 1;
    const peers = peerByNb.get(normalizeNeighborhood(p.neighborhood)) ?? 1;
    const weight = pharmacyWeight(peers, rootCount);
    const tier = chainTierFromStoreCount(rootCount);
    return { id: String(p.id), weight, tier };
  });

  const sumW = weighted.reduce((s, w) => s + w.weight, 0);
  const values = allocateWeightedShares(
    cityTotal,
    weighted.map((w) => ({ id: w.id, weight: w.weight })),
  );

  return weighted.map((w) => ({
    id: w.id,
    weight: w.weight,
    value: values.get(w.id) ?? 0,
    share: sumW > 0 ? w.weight / sumW : 1 / weighted.length,
    tier: w.tier,
  }));
}

/** Contagem nacional de lojas por raiz CNPJ. */
export function buildRootStoreCounts(
  pharmacies: Array<{ cnpj: string }>,
): Map<string, number> {
  const counts = new Map<string, number>();
  for (const p of pharmacies) {
    const root = cnpjRoot(p.cnpj);
    counts.set(root, (counts.get(root) ?? 0) + 1);
  }
  return counts;
}
