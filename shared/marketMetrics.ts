/** Unidades SNGPC por mil habitantes no período agregado. */
export function ratePerThousand(units: number, population: number): number | null {
  if (!Number.isFinite(units) || population <= 0) return null;
  return (units / population) * 1000;
}

/** Índice vs referência agregada (Brasil ou estado = 100). */
export function relativeDemandIndex(localRate: number, referenceRate: number): number | null {
  if (!Number.isFinite(localRate) || referenceRate <= 0) return null;
  return (localRate / referenceRate) * 100;
}

export type PopulationBand = "lt20k" | "20-50k" | "50-100k" | "100-500k" | "500k+";

export function populationBand(population: number): PopulationBand {
  if (population < 20_000) return "lt20k";
  if (population < 50_000) return "20-50k";
  if (population < 100_000) return "50-100k";
  if (population < 500_000) return "100-500k";
  return "500k+";
}

const POP_BAND_LABELS: Record<PopulationBand, string> = {
  lt20k: "<20 mil hab.",
  "20-50k": "20–50 mil hab.",
  "50-100k": "50–100 mil hab.",
  "100-500k": "100–500 mil hab.",
  "500k+": "500 mil+ hab.",
};

export type IdhBand = "na" | "low" | "mid" | "high-mid" | "high";

export function idhBand(idh: number | null | undefined): IdhBand {
  if (idh == null || !Number.isFinite(idh)) return "na";
  if (idh < 0.65) return "low";
  if (idh < 0.75) return "mid";
  if (idh < 0.8) return "high-mid";
  return "high";
}

const IDH_BAND_LABELS: Record<Exclude<IdhBand, "na">, string> = {
  low: "IDH baixo",
  mid: "IDH médio",
  "high-mid": "IDH médio-alto",
  high: "IDH alto",
};

export function peerClusterKey(state: string, population: number, idh: number | null | undefined): string {
  return `${state}|${populationBand(population)}|${idhBand(idh)}`;
}

export function describePeerCluster(
  state: string,
  population: number,
  idh: number | null | undefined,
): string {
  const popLabel = POP_BAND_LABELS[populationBand(population)];
  const band = idhBand(idh);
  const idhLabel = band === "na" ? "" : ` · ${IDH_BAND_LABELS[band]}`;
  return `${state} · ${popLabel}${idhLabel}`;
}

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid]!;
  return (sorted[mid - 1]! + sorted[mid]!) / 2;
}

export const MIN_PEER_CLUSTER_SIZE = 3;

export type PeerRateRow = {
  state: string;
  population: number | null;
  idh: number | null;
  ratePerThousand: number | null;
};

function bucketMedians(
  rows: PeerRateRow[],
  keyFn: (row: PeerRateRow) => string | null,
): { medians: Map<string, number>; sizes: Map<string, number> } {
  const buckets = new Map<string, number[]>();
  for (const row of rows) {
    if (row.ratePerThousand == null || row.population == null || row.population <= 0) continue;
    const key = keyFn(row);
    if (!key) continue;
    const list = buckets.get(key) ?? [];
    list.push(row.ratePerThousand);
    buckets.set(key, list);
  }
  const medians = new Map<string, number>();
  const sizes = new Map<string, number>();
  for (const [key, vals] of buckets) {
    sizes.set(key, vals.length);
    const m = median(vals);
    if (m != null) medians.set(key, m);
  }
  return { medians, sizes };
}

export function buildClusterMedianRates(rows: PeerRateRow[]) {
  return bucketMedians(rows, (row) =>
    peerClusterKey(row.state, row.population!, row.idh));
}

export function buildStateMedianRates(rows: PeerRateRow[]) {
  return bucketMedians(rows, (row) => row.state);
}

export function resolvePeerReferenceRate(
  state: string,
  population: number,
  idh: number | null,
  clusterMedians: Map<string, number>,
  clusterSizes: Map<string, number>,
  stateMedians: Map<string, number>,
  stateSizes: Map<string, number>,
  nationalRate: number,
): { rate: number; source: "cluster" | "state" | "national" } {
  const clusterKey = peerClusterKey(state, population, idh);
  const clusterRate = clusterMedians.get(clusterKey);
  const clusterN = clusterSizes.get(clusterKey) ?? 0;
  if (clusterRate != null && clusterN >= MIN_PEER_CLUSTER_SIZE) {
    return { rate: clusterRate, source: "cluster" };
  }
  const stateRate = stateMedians.get(state);
  const stateN = stateSizes.get(state) ?? 0;
  if (stateRate != null && stateN >= MIN_PEER_CLUSTER_SIZE) {
    return { rate: stateRate, source: "state" };
  }
  return { rate: nationalRate, source: "national" };
}

export function formatRatePerThousand(rate: number | null): string {
  if (rate == null || !Number.isFinite(rate)) return "—";
  return rate.toLocaleString("pt-BR", { maximumFractionDigits: 2, minimumFractionDigits: 2 });
}

export function formatRelativeIndex(index: number | null): string {
  if (index == null || !Number.isFinite(index)) return "—";
  return index.toLocaleString("pt-BR", { maximumFractionDigits: 0 });
}