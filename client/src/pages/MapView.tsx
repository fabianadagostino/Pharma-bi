import { useEffect, useRef, useState, useCallback, useMemo } from "react";
import PageGuide from "@/components/PageGuide";
import { fmtDec } from "@/lib/numero";
import { Link } from "wouter";
import { Map as MapIcon, Satellite, MapPin, Search, X, Info } from "lucide-react";
import maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { trpc } from "@/lib/trpc";
import { medicationDoseLabel, medicationSuggestionSubtitle } from "@shared/medicationDisplay";
import { formatRatePerThousand, ratePerThousand } from "@shared/marketMetrics";

/** Centróide aproximado do território (melhor enquadramento que -52 em zoom 3.5) */
const BRAZIL_CENTER: [number, number] = [-49, -14.2];
const BRAZIL_DEFAULT_ZOOM = 3.5;
const MAP_MAX_ZOOM = 17;
/** Compensa a faixa superior de busca/filtros para o Brasil ficar no meio visual */
const MAP_HOME_PADDING = { top: 72, bottom: 32, left: 24, right: 24 };

function resetMapHome(map: maplibregl.Map) {
  map.jumpTo({
    center: BRAZIL_CENTER,
    zoom: BRAZIL_DEFAULT_ZOOM,
    padding: MAP_HOME_PADDING,
  });
}
/** Bolinhas de drogaria (cor = volume) em qualquer zoom; rótulos só de perto. */
const ZOOM_PHARMACY_MARKERS = 0;
const ZOOM_PHARMACY_LABELS = 11;
/** Contorno dos municípios (aproxime o mapa) */
const ZOOM_MUN_BORDERS = 4.5;
/** Nomes das cidades */
const ZOOM_MUN_LABELS = 7;

/** 4 faixas de 25% — menor vermelho, maior azul (estado, cidade, drogaria). */
const HEAT_QUARTILE_LOW_TO_HIGH = [
  "#3b82f6",  // baixa demanda — azul
  "#facc15",  // média-baixa — amarelo
  "#f97316",  // média-alta — laranja
  "#dc2626",  // alta demanda — vermelho
] as const;

/**
 * Versão "sombra" (centro escuro) da escala — cada cor com ~45% da luminosidade
 * da versão viva acima. Usada como fill no corpo do estado; as cores vivas
 * aparecem como halo nas bordas via line + blur.
 */
const HEAT_QUARTILE_DARK_LOW_TO_HIGH = [
  "#1e3a8a",  // azul escuro
  "#854d0e",  // amarelo escuro (âmbar queimado)
  "#7c2d12",  // laranja escuro
  "#7f1d1d",  // vermelho escuro (vinho)
] as const;

/** Heatmap de Região: densidade visual nas 4 cores (manchas que se fundem). */
const REGION_HEATMAP_DENSITY_COLORS: maplibregl.ExpressionSpecification = [
  "interpolate",
  ["linear"],
  ["heatmap-density"],
  0,
  "rgba(0,0,0,0)",
  0.08,
  HEAT_QUARTILE_LOW_TO_HIGH[0],
  0.35,
  HEAT_QUARTILE_LOW_TO_HIGH[1],
  0.62,
  HEAT_QUARTILE_LOW_TO_HIGH[2],
  0.9,
  HEAT_QUARTILE_LOW_TO_HIGH[3],
];

/** heat=0 transparente; heat>0 entra na 1ª faixa (vermelho). Cortes = % do máximo. */
/** Retorna o valor no percentil p (0-100) de um array ordenável. */
function percentile(values: number[], p: number): number {
  if (!values.length) return 1;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.ceil((p / 100) * sorted.length) - 1;
  return sorted[Math.max(0, idx)] ?? 1;
}

function buildHeatQuartileColorExpression(maxVal: number): maplibregl.ExpressionSpecification {
  const max = Math.max(maxVal, 1);
  return buildHeatBreakColorExpression([max / 4, (2 * max) / 4, (3 * max) / 4]);
}

/** Cortes absolutos (ex.: quartis da distribuição das drogarias). */
function buildHeatBreakColorExpression(breaks: [number, number, number]): maplibregl.ExpressionSpecification {
  return buildHeatBreakColorExpressionWithPalette(breaks, HEAT_QUARTILE_LOW_TO_HIGH);
}

/** Variante escura — para fill "miolo escurecido" dos polígonos. */
function buildHeatBreakDarkColorExpression(breaks: [number, number, number]): maplibregl.ExpressionSpecification {
  return buildHeatBreakColorExpressionWithPalette(breaks, HEAT_QUARTILE_DARK_LOW_TO_HIGH);
}

function buildHeatBreakColorExpressionWithPalette(
  breaks: [number, number, number],
  palette: readonly [string, string, string, string],
): maplibregl.ExpressionSpecification {
  const heat = ["to-number", ["get", "heat"]] as unknown[];
  const [b1, b2, b3] = breaks;
  return [
    "step",
    heat,
    "rgba(0,0,0,0)",
    0.0001, palette[0],
    b1, palette[1],
    b2, palette[2],
    b3, palette[3],
  ] as unknown as maplibregl.ExpressionSpecification;
}

/**
 * Opacidade por faixa. Sem multiplicar por zoom (expressão aninhada quebrava
 * fill-opacity do state-fill no MapLibre e deixava ~0.03 — cores “sumiam”).
 */
function buildHeatQuartileOpacityExpression(maxVal: number): maplibregl.ExpressionSpecification {
  const max = Math.max(maxVal, 1);
  return buildHeatBreakOpacityExpression([max / 4, (2 * max) / 4, (3 * max) / 4]);
}

function buildHeatBreakOpacityExpression(breaks: [number, number, number]): maplibregl.ExpressionSpecification {
  const [b1, b2, b3] = breaks;
  return [
    "case",
    ["<=", ["to-number", ["get", "heat"]], 0],
    0,
    [
      "step",
      ["to-number", ["get", "heat"]],
      0.78,
      b1,
      0.92,
      b2,
      0.8,
      b3,
      0.85,
    ],
  ];
}

function buildHeatValueColorExpression(maxVal: number): maplibregl.ExpressionSpecification {
  return buildHeatQuartileColorExpression(maxVal);
}

function buildHeatValueDarkColorExpression(maxVal: number): maplibregl.ExpressionSpecification {
  const max = Math.max(maxVal, 1);
  return buildHeatBreakDarkColorExpression([max / 4, (2 * max) / 4, (3 * max) / 4]);
}

/** Quartis empíricos (~25% das lojas em cada cor). Evita tudo vermelho quando há outlier. */
function quartileBreaks(values: number[]): [number, number, number] {
  const sorted = values.filter((v) => Number.isFinite(v) && v > 0).sort((a, b) => a - b);
  if (sorted.length === 0) return [1, 2, 3];
  const at = (p: number) => {
    const i = Math.min(sorted.length - 1, Math.max(0, Math.floor(p * (sorted.length - 1))));
    return sorted[i];
  };
  let b1 = at(0.25);
  let b2 = at(0.5);
  let b3 = at(0.75);
  const bump = Math.max((sorted[sorted.length - 1] - sorted[0]) / 1000, 0.01);
  if (b2 <= b1) b2 = b1 + bump;
  if (b3 <= b2) b3 = b2 + bump;
  return [b1, b2, b3];
}

/** Pico e cortes das bolinhas (quartis da distribuição). */
let pharmacyNationalScaleMax = 1;
let pharmacyColorBreaks: [number, number, number] = [1, 2, 3];

function pharmacyValues(payload: HeatPayload): number[] {
  return [
    ...payload.layers.pharmacy.map((r) => r.value),
    ...payload.pharmacies.map((r) => r.value),
  ].filter((v) => v > 0);
}

function pharmacyScaleMax(payload: HeatPayload): number {
  const values = pharmacyValues(payload);
  return Math.max(...values, 1);
}

function updatePharmacyDotColors(map: maplibregl.Map) {
  if (pharmacyDetailCount === 0 || !map.getLayer("pharmacy-detail-dot")) return;
  const colorExpr = buildHeatBreakColorExpression(pharmacyColorBreaks);
  map.setPaintProperty("pharmacy-detail-dot", "circle-color", colorExpr);
  // Bolinha 100% opaca: mesma cor do brilho, só se destaca sobre ele se for sólida.
  map.setPaintProperty("pharmacy-detail-dot", "circle-opacity", [
    "case", ["<=", ["to-number", ["get", "heat"]], 0], 0, 1,
  ]);
  if (map.getLayer("pharmacy-detail-glow")) {
    map.setPaintProperty("pharmacy-detail-glow", "circle-color", colorExpr);
    map.setPaintProperty(
      "pharmacy-detail-glow",
      "circle-opacity",
      [
        "case",
        ["<=", ["to-number", ["get", "heat"]], 0],
        0,
        0.45,
      ] as maplibregl.ExpressionSpecification,
    );
  }
}

function buildHeatmapWeightExpression(maxVal: number): maplibregl.ExpressionSpecification {
  const max = Math.max(maxVal, 1);
  return [
    "interpolate",
    ["linear"],
    ["get", "heat"],
    0,
    0,
    1,
    0.12,
    max / 3,
    0.45,
    max,
    1,
  ];
}

const HEAT_LEGEND_GRADIENT =
  `linear-gradient(to right, ${HEAT_QUARTILE_LOW_TO_HIGH[0]} 0%, ${HEAT_QUARTILE_LOW_TO_HIGH[0]} 25%, `
  + `${HEAT_QUARTILE_LOW_TO_HIGH[1]} 25%, ${HEAT_QUARTILE_LOW_TO_HIGH[1]} 50%, `
  + `${HEAT_QUARTILE_LOW_TO_HIGH[2]} 50%, ${HEAT_QUARTILE_LOW_TO_HIGH[2]} 75%, `
  + `${HEAT_QUARTILE_LOW_TO_HIGH[3]} 75%, ${HEAT_QUARTILE_LOW_TO_HIGH[3]} 100%)`;

let pharmacyDetailCount = 0;
let pointHeatActive = { pharmacy: false, region: false };
/** Estado/cidade ativos: heatmap de drogaria (pixels) não pode cobrir o polígono municipal. */
let areaChoroplethActive = false;

type BaseLayer = "streets" | "satellite";
type HeatGranularity = "state" | "region" | "city" | "pharmacy";

type HeatMetric = "absolute" | "perThousand";

type HeatRegionItem = {
  id: string;
  label: string;
  state: string;
  cityIbge?: string;
  value: number;
  population?: number | null;
  lat?: number | null;
  lng?: number | null;
  prevValue?: number | null;
  pctChange?: number | null;
};

type HeatPayload = {
  granularities: HeatGranularity[];
  layers: {
    state: HeatRegionItem[];
    city: HeatRegionItem[];
    pharmacy: Array<{ id: string; label: string; value: number; lat: number; lng: number }>;
  };
  pharmacies: Array<{
    id: string;
    label: string;
    value: number;
    lat: number;
    lng: number;
    address?: string | null;
    coordSuspect?: boolean;
    share?: number;
    tier?: "large" | "regional" | "independent";
    chainName?: string | null;
    chainId?: number | null;
    chainTier?: "large" | "regional" | "independent" | null;
  }>;
  maxValue: number;
  estimated: boolean;
};

const TIER_LABEL_PT: Record<"large" | "regional" | "independent", string> = {
  large: "rede grande",
  regional: "rede regional",
  independent: "independente",
};

/** IDs de redes que têm logo baixada em /chain-logos/{id}.png */
const CHAIN_LOGO_IDS = new Set([1, 2, 3, 4, 17, 33, 40, 41, 44, 55, 62, 152, 386, 555, 606, 1519, 2608, 3101]);

/** Dimensões do balão (escala @2x). */
const BALLOON_SCALE = 2;
const BALLOON_W = 60 * BALLOON_SCALE;
const BALLOON_CIRCLE_D = 52 * BALLOON_SCALE;
const BALLOON_TAIL_H = 14 * BALLOON_SCALE;
const BALLOON_H = BALLOON_CIRCLE_D + BALLOON_TAIL_H;
const BALLOON_R = BALLOON_CIRCLE_D / 2;
const BALLOON_CX = BALLOON_W / 2;
const BALLOON_CY = BALLOON_R;

/** Desenha a forma do balão (círculo branco + ponta) em um ctx. */
function drawBalloonShape(ctx: CanvasRenderingContext2D) {
  const { BALLOON_R: r, BALLOON_CX: cx, BALLOON_CY: cy, BALLOON_H: H, BALLOON_SCALE: s } = {
    BALLOON_R, BALLOON_CX, BALLOON_CY, BALLOON_H, BALLOON_SCALE,
  };
  ctx.shadowColor = "rgba(0,0,0,0.3)";
  ctx.shadowBlur = 5 * s;
  ctx.shadowOffsetY = 2 * s;
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fillStyle = "#ffffff";
  ctx.fill();
  ctx.shadowColor = "transparent";
  ctx.beginPath();
  ctx.moveTo(cx - 8 * s, cy + r * 0.7);
  ctx.lineTo(cx, H - 2 * s);
  ctx.lineTo(cx + 8 * s, cy + r * 0.7);
  ctx.closePath();
  ctx.fillStyle = "#ffffff";
  ctx.fill();
  ctx.strokeStyle = "rgba(0,0,0,0.15)";
  ctx.lineWidth = 2 * s;
  ctx.beginPath();
  ctx.arc(cx, cy, r - 1, 0, Math.PI * 2);
  ctx.stroke();
}

/** Balão com logo (favicon PNG da rede). */
function drawLogoBalloon(logoSrc: HTMLImageElement | ImageBitmap): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = BALLOON_W;
  canvas.height = BALLOON_H;
  const ctx = canvas.getContext("2d")!;
  drawBalloonShape(ctx);
  const pad = 7 * BALLOON_SCALE;
  ctx.save();
  ctx.beginPath();
  ctx.arc(BALLOON_CX, BALLOON_CY, BALLOON_R - 2, 0, Math.PI * 2);
  ctx.clip();
  ctx.drawImage(
    logoSrc,
    BALLOON_CX - BALLOON_R + pad,
    BALLOON_CY - BALLOON_R + pad,
    (BALLOON_R - pad) * 2,
    (BALLOON_R - pad) * 2,
  );
  ctx.restore();
  return canvas;
}

/** Círculo azul com sigla (redes sem logo PNG). */
function drawTextBalloon(abbr: string): HTMLCanvasElement {
  const size = 64;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  // Círculo azul com borda branca
  ctx.beginPath();
  ctx.arc(size / 2, size / 2, size / 2 - 2, 0, Math.PI * 2);
  ctx.fillStyle = "#1d4ed8";
  ctx.fill();
  ctx.strokeStyle = "#ffffff";
  ctx.lineWidth = 2;
  ctx.stroke();
  // Texto branco
  const fontSize = abbr.length > 2 ? 20 : 26;
  ctx.fillStyle = "#ffffff";
  ctx.font = `bold ${fontSize}px Arial, sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(abbr.slice(0, 3), size / 2, size / 2);
  return canvas;
}

async function loadChainLogos(map: maplibregl.Map): Promise<void> {
  const promises = [...CHAIN_LOGO_IDS].map(async (id) => {
    const key = `chain-logo-${id}`;
    try {
      const { data } = await map.loadImage(`/chain-logos/${id}.png`);
      if (map.hasImage(key)) map.removeImage(key);
      try {
        map.addImage(key, data as any, { pixelRatio: 2 });
      } catch (e) {
        console.warn(`[chain-logo] addImage falhou id=${id}:`, e);
      }
    } catch (e) {
      console.warn(`[chain-logo] loadImage falhou id=${id}:`, e);
    }
  });
  await Promise.all(promises);
}

function medicationHeatTitle(med: { name: string; presentation?: string | null }) {
  const dose = medicationDoseLabel(med.presentation, med.name);
  return dose ? `${med.name} (${dose})` : med.name;
}

function cityHeatScalar(city: HeatRegionItem, metric: HeatMetric): number {
  if (metric === "absolute") return city.value;
  if (!city.population || city.population <= 0) return 0;
  return ratePerThousand(city.value, city.population) ?? 0;
}

function stateRegionsForMetric(
  stateLayer: HeatRegionItem[],
  cityLayer: HeatRegionItem[],
  metric: HeatMetric,
): Array<{ id: string; value: number }> {
  if (metric === "absolute") {
    if (stateLayer.length > 0) {
      return stateLayer.map((r) => ({
        id: String(r.id).trim().toUpperCase(),
        value: Number(r.value) || 0,
      }));
    }
    const byState = new Map<string, number>();
    for (const c of cityLayer) {
      const uf = String(c.state).trim().toUpperCase();
      byState.set(uf, (byState.get(uf) ?? 0) + (Number(c.value) || 0));
    }
    return [...byState.entries()].map(([id, value]) => ({ id, value }));
  }
  const byState = new Map<string, { units: number; pop: number }>();
  for (const c of cityLayer) {
    if (!c.population || c.population <= 0) continue;
    const uf = String(c.state).trim().toUpperCase();
    const cur = byState.get(uf) ?? { units: 0, pop: 0 };
    cur.units += Number(c.value) || 0;
    cur.pop += c.population;
    byState.set(uf, cur);
  }
  return [...byState.entries()].map(([id, agg]) => ({
    id,
    value: ratePerThousand(agg.units, agg.pop) ?? 0,
  }));
}

function heatScaleMax(
  payload: HeatPayload,
  granularities: HeatGranularity[],
  metric: HeatMetric,
): number {
  const active = new Set(granularities);
  if (active.has("pharmacy") && !active.has("state") && !active.has("city") && !active.has("region")) {
    return pharmacyScaleMax(payload);
  }
  const values: number[] = [];
  if (metric === "perThousand") {
    if (active.has("state")) {
      values.push(
        ...stateRegionsForMetric(payload.layers.state, payload.layers.city, metric).map((r) => r.value),
      );
    }
    if (active.has("city") || active.has("region")) {
      values.push(...payload.layers.city.map((c) => cityHeatScalar(c, metric)));
    }
  } else {
    if (active.has("state")) {
      values.push(
        ...stateRegionsForMetric(payload.layers.state, payload.layers.city, metric).map((r) => r.value),
      );
    }
    if (active.has("city") || active.has("region")) {
      values.push(...payload.layers.city.map((r) => r.value));
    }
  }
  if (!values.length) return 1;
  // Para taxa por mil hab., usa P95 para evitar que municípios minúsculos
  // (pop. < 2.000) com volumes moderados distorçam a escala de todo o mapa.
  // Para absoluto, P99 (outliers extremos ainda ficam na cor máxima).
  const cap = metric === "perThousand" ? percentile(values, 95) : percentile(values, 99);
  return Math.max(cap, 1);
}

function formatStateHeatLabel(heat: number, estimated: boolean, metric: HeatMetric): string {
  if (metric === "perThousand") return `${formatRatePerThousand(heat)} /mil hab.`;
  return formatHeatUnits(heat, estimated);
}

const GRANULARITY_OPTIONS: { id: HeatGranularity; label: string }[] = [
  { id: "state", label: "Estado" },
  { id: "region", label: "Região" },
  { id: "city", label: "Cidade" },
  { id: "pharmacy", label: "Drogarias" },
];

const TILE_URLS: Record<BaseLayer, { tiles: string[]; attribution: string; maxzoom: number }> = {
  streets: {
    tiles: ["https://tile.openstreetmap.org/{z}/{x}/{y}.png"],
    attribution: "&copy; OpenStreetMap",
    maxzoom: 19,
  },
  satellite: {
    tiles: ["https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}"],
    attribution: "&copy; Esri, Maxar, Earthstar Geographics",
    maxzoom: 18,
  },
};

const UF_SIGLAS: Record<string, string> = {
  "11": "RO", "12": "AC", "13": "AM", "14": "RR", "15": "PA", "16": "AP", "17": "TO",
  "21": "MA", "22": "PI", "23": "CE", "24": "RN", "25": "PB", "26": "PE", "27": "AL",
  "28": "SE", "29": "BA",
  "31": "MG", "32": "ES", "33": "RJ", "35": "SP",
  "41": "PR", "42": "SC", "43": "RS",
  "50": "MS", "51": "MT", "52": "GO", "53": "DF",
};

function centroid(geometry: any): [number, number] {
  if (!geometry?.coordinates) return [0, 0];
  const pts: number[][] = [];
  try {
    if (geometry.type === "Polygon") {
      for (const c of geometry.coordinates[0]) pts.push(c);
    } else if (geometry.type === "MultiPolygon") {
      for (const poly of geometry.coordinates)
        for (const c of poly[0]) pts.push(c);
    }
  } catch { /* noop */ }
  if (pts.length === 0) return [0, 0];
  let sx = 0, sy = 0;
  for (const c of pts) { sx += c[0]; sy += c[1]; }
  return [sx / pts.length, sy / pts.length];
}

/** Ajustes manuais onde a média dos vértices cai fora do "miolo" visual do estado. */
const STATE_CENTER_OFFSET: Record<string, [number, number]> = {
  PA: [0, -1.7], // litoral/ilhas da foz puxam o centro para o norte
  PB: [0.6, 0],  // afasta de PE/RN, que ficam colados
  RN: [0, 0.4],  // sobe para desgrudar da PB
};

/** Fator de raio da bolinha por estado (estados estreitos do NE se sobrepõem). */
const STATE_BLOB_SCALE: Record<string, number> = { PE: 0.7, PB: 0.7, RN: 0.7 };

function stateCenter(f: any): [number, number] {
  const [lng, lat] = centroid(f.geometry);
  const off = STATE_CENTER_OFFSET[String(f.properties?.sigla ?? "")];
  return off ? [lng + off[0], lat + off[1]] : [lng, lat];
}

/** Área aproximada em graus² (shoelace com correção cos(lat)) — só para escalar bolinhas. */
function areaDeg2(geometry: any): number {
  const ringArea = (ring: number[][]) => {
    let a = 0;
    let latSum = 0;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      a += (ring[j]![0]! * ring[i]![1]!) - (ring[i]![0]! * ring[j]![1]!);
      latSum += ring[i]![1]!;
    }
    const cosLat = Math.cos(((latSum / Math.max(ring.length, 1)) * Math.PI) / 180);
    return Math.abs(a / 2) * cosLat;
  };
  try {
    if (geometry?.type === "Polygon") return ringArea(geometry.coordinates[0]);
    if (geometry?.type === "MultiPolygon") {
      return geometry.coordinates.reduce((s: number, p: number[][][]) => s + ringArea(p[0]!), 0);
    }
  } catch { /* noop */ }
  return 0;
}

function pointInRing(lng: number, lat: number, ring: number[][]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i]![0]!;
    const yi = ring[i]![1]!;
    const xj = ring[j]![0]!;
    const yj = ring[j]![1]!;
    if ((yi > lat) !== (yj > lat) && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) {
      inside = !inside;
    }
  }
  return inside;
}

function pointInGeometry(lng: number, lat: number, geometry: { type?: string; coordinates?: unknown }): boolean {
  if (!geometry?.coordinates) return false;
  if (geometry.type === "Polygon") {
    const ring = (geometry.coordinates as number[][][])[0];
    return ring ? pointInRing(lng, lat, ring) : false;
  }
  if (geometry.type === "MultiPolygon") {
    for (const poly of geometry.coordinates as number[][][][]) {
      const ring = poly[0];
      if (ring && pointInRing(lng, lat, ring)) return true;
    }
  }
  return false;
}

function findMunicipalityAt(munGeo: { features?: Array<{ properties?: { cod?: string; name?: string }; geometry?: unknown }> }, lng: number, lat: number) {
  for (const f of munGeo.features ?? []) {
    if (f.geometry && pointInGeometry(lng, lat, f.geometry as { type?: string; coordinates?: unknown })) {
      return {
        cod: String(f.properties?.cod ?? ""),
        name: String(f.properties?.name ?? "").trim(),
      };
    }
  }
  return null;
}

/** Município no polígono de calor — funciona mesmo com rótulos/camadas por cima do fill. */
function pickMunHeatAt(
  map: maplibregl.Map,
  point: maplibregl.PointLike,
): { cod: string; name: string; heat: number } | null {
  if (!map.getLayer("mun-heat") || map.getLayoutProperty("mun-heat", "visibility") === "none") {
    return null;
  }
  const feat = map.queryRenderedFeatures(point, { layers: ["mun-heat"] })[0];
  if (!feat?.properties) return null;
  const cod = String(feat.properties.cod ?? "");
  const name = String(feat.properties.name ?? "").trim();
  const heat = Number(feat.properties.heat ?? 0);
  if (!cod || !name) return null;
  return { cod, name, heat };
}

function pickMunicipalityAtMapPoint(
  map: maplibregl.Map,
  point: maplibregl.PointLike,
  lng: number,
  lat: number,
  munGeo: { features?: Array<{ properties?: { cod?: string; name?: string }; geometry?: unknown }> } | null,
): { cod: string; name: string; heat: number } | null {
  const fromHeat = pickMunHeatAt(map, point);
  if (fromHeat) return fromHeat;
  if (!munGeo?.features?.length) return null;
  const geoHit = findMunicipalityAt(munGeo, lng, lat);
  if (!geoHit?.cod || !geoHit.name) return null;
  return { cod: geoHit.cod, name: geoHit.name, heat: 0 };
}

function munOverlayColors(base: BaseLayer) {
  return base === "satellite"
    ? { line: "#ffffff", labelHalo: "#0f172a" }
    : { line: "#475569", labelHalo: "#ffffff" };
}

/** Contornos de estado/município acima de preenchimento, heatmap e bolinhas. */
function ensureBorderLayersOnTop(map: maplibregl.Map) {
  const before = map.getLayer("state-labels")
    ? "state-labels"
    : map.getLayer("mun-labels")
      ? "mun-labels"
      : map.getLayer("pharmacy-detail-label")
        ? "pharmacy-detail-label"
        : undefined;
  if (!before) return;
  try {
    // Cidades primeiro, estados por último: a divisa estadual fica por cima.
    if (map.getLayer("mun-borders")) map.moveLayer("mun-borders", before);
    if (map.getLayer("state-borders")) map.moveLayer("state-borders", before);
    // Bolinhas das cidades logo abaixo dos contornos, como as dos estados.
    if (map.getLayer("mun-center-blob") && map.getLayer("mun-borders")) {
      map.moveLayer("mun-center-blob", "mun-borders");
    }
  } catch { /* noop */ }
}

function makeStyle(layer: BaseLayer): maplibregl.StyleSpecification {
  const t = TILE_URLS[layer];
  return {
    version: 8,
    glyphs: "https://demotiles.maplibre.org/font/{fontstack}/{range}.pbf",
    sources: {
      basemap: { type: "raster", tiles: t.tiles, tileSize: 256, attribution: t.attribution, maxzoom: t.maxzoom },
    },
    layers: [{ id: "basemap-tiles", type: "raster", source: "basemap", minzoom: 0, maxzoom: t.maxzoom }],
  };
}

let _geoCache: any = null;
async function loadGeo(): Promise<any> {
  if (_geoCache) return _geoCache;
  const res = await fetch("/geo/br-states.geojson");
  const geo = await res.json();
  for (const f of geo.features ?? []) {
    const cod = f.properties?.codarea ?? "";
    if (!f.properties) f.properties = {};
    f.properties.sigla = UF_SIGLAS[cod] ?? cod;
  }
  _geoCache = geo;
  return geo;
}

let _munCache: any = null;
async function loadMunicipios(): Promise<any> {
  if (_munCache) return _munCache;
  const res = await fetch("/geo/br-municipios.geojson");
  const geo = await res.json();
  for (const f of geo.features ?? []) {
    if (!f.properties) f.properties = {};
    const p = f.properties;
    if (!p.cod && p.id != null) p.cod = String(p.id);
    if (!p.name && p.nome) p.name = p.nome;
    if (!p.name && p.description) p.name = String(p.description);
  }
  _munCache = geo;
  return geo;
}

const ALL_OVERLAY_LAYERS = [
  "state-labels", "state-center-heatmap", "state-borders", "state-fill",
  "mun-heat", "mun-center-blob", "mun-borders", "mun-labels",
  "heat-pharmacy-layer",
  "pharmacy-detail-heat", "pharmacy-detail-glow", "pharmacy-detail-dot", "pharmacy-detail-label",
  "pharmacy-chain-badge",
];
const ALL_OVERLAY_SOURCES = ["state-labels-src", "states", "municipios", "mun-centers-src", "heat-points", "pharmacy-detail"];

function clearOverlays(map: maplibregl.Map) {
  for (const id of ALL_OVERLAY_LAYERS) {
    try { if (map.getLayer(id)) map.removeLayer(id); } catch { /* noop */ }
  }
  for (const id of ALL_OVERLAY_SOURCES) {
    try { if (map.getSource(id)) map.removeSource(id); } catch { /* noop */ }
  }
}

async function addAllOverlays(map: maplibregl.Map, stateGeo: any, munGeo: any, base: BaseLayer) {
  clearOverlays(map);

  const borderColor = base === "satellite" ? "#ffffff" : "#dc2626";
  const { line: munLineColor, labelHalo: munLabelHalo } = munOverlayColors(base);

  if (stateGeo?.features) {
    map.addSource("states", { type: "geojson", data: stateGeo });
    const labelFeatures = stateGeo.features
      .filter((f: any) => f?.geometry)
      .map((f: any) => ({
        type: "Feature",
        properties: { sigla: f.properties?.sigla ?? "" },
        geometry: { type: "Point", coordinates: stateCenter(f) },
      }));
    map.addSource("state-labels-src", {
      type: "geojson",
      data: { type: "FeatureCollection", features: labelFeatures },
    });
  }

  if (munGeo?.features) {
    map.addSource("municipios", { type: "geojson", data: munGeo });
    map.addSource("mun-centers-src", {
      type: "geojson",
      data: { type: "FeatureCollection", features: [] },
    });
  }

  map.addSource("heat-points", {
    type: "geojson",
    data: { type: "FeatureCollection", features: [] },
  });
  map.addSource("pharmacy-detail", {
    type: "geojson",
    data: { type: "FeatureCollection", features: [] },
  });

  if (stateGeo?.features) {
    map.addLayer({
      id: "state-fill",
      type: "fill",
      source: "states",
      paint: { "fill-color": borderColor, "fill-opacity": 0.03 },
    });
  }

  if (munGeo?.features) {
    map.addLayer({
      id: "mun-heat",
      type: "fill",
      source: "municipios",
      minzoom: 0,
      paint: {
        "fill-color": "rgba(0,0,0,0)",
        "fill-opacity": 0.72,
      },
      layout: { visibility: "none" },
    });
  }

  map.addLayer({
    id: "heat-pharmacy-layer",
    type: "heatmap",
    source: "heat-points",
    paint: {
      "heatmap-weight": 0.6,
      "heatmap-intensity": ["interpolate", ["linear"], ["zoom"], 2, 0.7, 7, 1.15],
      "heatmap-radius": ["interpolate", ["linear"], ["zoom"], 2, 22, 5, 28, 8, 36, 12, 28],
      "heatmap-opacity": 0.88,
      "heatmap-color": REGION_HEATMAP_DENSITY_COLORS,
    },
    layout: { visibility: "none" },
  });
  map.addLayer({
    id: "pharmacy-detail-heat",
    type: "heatmap",
    source: "pharmacy-detail",
    maxzoom: ZOOM_PHARMACY_MARKERS,
    paint: {
      "heatmap-weight": ["interpolate", ["linear"], ["get", "heat"], 0, 0, 1, 0.2, 500, 1],
      "heatmap-intensity": 1,
      "heatmap-radius": 18,
      "heatmap-opacity": 0.8,
      "heatmap-color": REGION_HEATMAP_DENSITY_COLORS,
    },
    layout: { visibility: "none" },
  });
  map.addLayer({
    id: "pharmacy-detail-glow",
    type: "circle",
    source: "pharmacy-detail",
    minzoom: 0,
    layout: { visibility: "none" },
    paint: {
      "circle-radius": ["interpolate", ["linear"], ["zoom"], 2, 14, 5, 22, 8, 32, 12, 48, 15, 64],
      "circle-color": buildHeatBreakColorExpression([1, 2, 3]),
      "circle-blur": 1,
      "circle-opacity": 0.55,
      "circle-stroke-width": 0,
    },
  });
  map.addLayer({
    id: "pharmacy-detail-dot",
    type: "circle",
    source: "pharmacy-detail",
    minzoom: 0,
    layout: { visibility: "none" },
    paint: {
      "circle-radius": ["interpolate", ["linear"], ["zoom"], 2, 1.5, 5, 2.5, 8, 4, 12, 7, 15, 10],
      "circle-color": buildHeatBreakColorExpression([1, 2, 3]),
      "circle-stroke-width": 0,
      "circle-stroke-color": "#ffffff",
      "circle-opacity": 0.92,
    },
  });

  if (stateGeo?.features) {
    map.addLayer({
      id: "state-borders",
      type: "line",
      source: "states",
      // Engrossa com o zoom para continuar visível sobre as bordas dos municípios.
      paint: {
        "line-color": borderColor,
        "line-width": ["interpolate", ["linear"], ["zoom"], 3, 0.9, 6, 1.6, 10, 2.4],
        "line-opacity": 0.9,
      },
    });
  }

  if (munGeo?.features) {
    map.addLayer({
      id: "mun-borders",
      type: "line",
      source: "municipios",
      minzoom: ZOOM_MUN_BORDERS,
      paint: {
        "line-color": munLineColor,
        "line-width": ["interpolate", ["linear"], ["zoom"], 4.5, 0.35, 8, 0.75, 12, 1.25],
        "line-opacity": ["interpolate", ["linear"], ["zoom"], 4.5, 0.55, 8, 0.85, 12, 1],
      },
    });
    if (map.getLayer("state-borders")) map.moveLayer("state-borders");
  }

  if (stateGeo?.features) {
    // Bolinha borrada no centro do estado: cor do quartil do próprio estado
    // (não densidade), esmaecendo para fora — efeito "heatmap" sem misturar vizinhos.
    map.addLayer({
      id: "state-center-heatmap",
      type: "circle",
      source: "state-labels-src",
      paint: {
        // Raio ∝ √área do estado, escalando com o zoom como o próprio mapa
        // (base 2): AM fica grande, DF/SE pequenos. Mínimo de 6px.
        "circle-radius": [
          "interpolate", ["exponential", 2], ["zoom"],
          0, ["max", 3, ["*", 0.7, ["sqrt", ["to-number", ["get", "area"], 0]]]],
          12, ["max", 7, ["*", 2870, ["sqrt", ["to-number", ["get", "area"], 0]]]],
        ],
        "circle-color": HEAT_QUARTILE_LOW_TO_HIGH[3],
        // blur 0.7 = miolo de cor cheia, esmaecendo nos ~70% externos.
        "circle-blur": 0.7,
        "circle-stroke-width": 0,
        "circle-opacity": [
          "case",
          ["<=", ["to-number", ["get", "heat"]], 0], 0,
          1,
        ],
      },
    });
    map.addLayer({
      id: "state-labels",
      type: "symbol",
      source: "state-labels-src",
      layout: { "text-field": ["get", "sigla"], "text-size": 14, "text-allow-overlap": true },
      paint: { "text-color": borderColor },
    });
  }

  if (munGeo?.features) {
    // Mesmo visual das bolinhas dos estados: cor do quartil, raio ∝ √área.
    map.addLayer({
      id: "mun-center-blob",
      type: "circle",
      source: "mun-centers-src",
      layout: { visibility: "none" },
      paint: {
        "circle-radius": [
          "interpolate", ["exponential", 2], ["zoom"],
          0, ["max", 2.5, ["*", 0.7, ["sqrt", ["to-number", ["get", "area"], 0]]]],
          12, ["max", 6, ["*", 2870, ["sqrt", ["to-number", ["get", "area"], 0]]]],
        ],
        "circle-color": HEAT_QUARTILE_LOW_TO_HIGH[3],
        "circle-blur": 0.7,
        "circle-stroke-width": 0,
        "circle-opacity": 1,
      },
    });
    map.addLayer({
      id: "mun-labels",
      type: "symbol",
      source: "municipios",
      minzoom: ZOOM_MUN_LABELS,
      filter: ["all", ["has", "name"], ["!=", ["get", "name"], ""]],
      layout: {
        "text-field": ["get", "name"],
        "text-size": ["interpolate", ["linear"], ["zoom"], 7, 9, 10, 11, 14, 14],
        "text-max-width": 10,
        "text-padding": 4,
        "text-allow-overlap": false,
        "text-ignore-placement": false,
      },
      paint: {
        "text-color": munLineColor,
        "text-halo-color": munLabelHalo,
        "text-halo-width": 1.4,
      },
    });
  }

  map.addLayer({
    id: "pharmacy-detail-label",
    type: "symbol",
    source: "pharmacy-detail",
    minzoom: ZOOM_PHARMACY_LABELS,
    layout: {
      visibility: "none",
      "text-field": ["concat", ["get", "heatLabel"], "\n", ["get", "name"]],
      "text-size": 11,
      "text-offset": [0, 1.4],
      "text-anchor": "top",
      "text-max-width": 14,
      "text-allow-overlap": false,
    },
    paint: {
      "text-color": "#ffffff",
      "text-halo-color": "#000000",
      "text-halo-width": 1.2,
    },
  });

  await loadChainLogos(map);

  map.addLayer({
    id: "pharmacy-chain-badge",
    type: "symbol",
    source: "pharmacy-detail",
    minzoom: 9,
    filter: ["has", "chainLogoId"],
    layout: {
      visibility: "none",
      "icon-image": ["get", "chainLogoId"],
      "icon-size": [
        "interpolate",
        ["linear"],
        ["zoom"],
        9, 0.45,
        12, 0.75,
        15, 1.1,
        18, 1.4,
      ],
      "icon-anchor": "bottom",
      "icon-offset": [0, -14],
      "icon-allow-overlap": true,
      "icon-ignore-placement": true,
    },
    paint: {},
  });

  ensureBorderLayersOnTop(map);
}

function formatHeatUnits(n: number, estimated = false) {
  const suffix = estimated ? " (est.)" : "";
  return `${Math.round(n).toLocaleString("pt-BR")} un.${suffix}`;
}

function syncStateLabelsPlain(map: maplibregl.Map, stateGeo: any) {
  if (!stateGeo?.features || !map.getSource("state-labels-src")) return;
  const labelFeatures = stateGeo.features
    .filter((f: any) => f?.geometry)
    .map((f: any) => ({
      type: "Feature" as const,
      properties: { sigla: f.properties?.sigla ?? "", heat: 0 },
      geometry: { type: "Point" as const, coordinates: stateCenter(f) },
    }));
  (map.getSource("state-labels-src") as maplibregl.GeoJSONSource).setData({
    type: "FeatureCollection",
    features: labelFeatures,
  });
  if (!map.getLayer("state-labels")) return;
  map.setLayoutProperty("state-labels", "text-field", ["get", "sigla"]);
  map.setLayoutProperty("state-labels", "text-size", 14);
  map.setFilter("state-labels", null);
}

function syncStateLabelsWithHeat(
  map: maplibregl.Map,
  stateGeo: any,
  regions: Array<{ id: string; value: number }>,
  estimated: boolean,
  metric: HeatMetric,
) {
  if (!stateGeo?.features || !map.getSource("state-labels-src")) return;
  const byState = new Map(regions.map((r) => [r.id, r.value]));
  const labelFeatures = stateGeo.features
    .filter((f: any) => f?.geometry)
    .map((f: any) => {
      const sigla = String(f.properties?.sigla ?? "");
      const heat = byState.get(sigla) ?? 0;
      return {
        type: "Feature" as const,
        properties: {
          sigla,
          heat,
          // Raio ∝ √área, então o fator de raio entra ao quadrado.
          area: areaDeg2(f.geometry) * (STATE_BLOB_SCALE[sigla] ?? 1) ** 2,
          label: heat > 0 ? `${sigla}\n${formatStateHeatLabel(heat, estimated, metric)}` : sigla,
        },
        geometry: { type: "Point" as const, coordinates: stateCenter(f) },
      };
    });
  (map.getSource("state-labels-src") as maplibregl.GeoJSONSource).setData({
    type: "FeatureCollection",
    features: labelFeatures,
  });
  if (!map.getLayer("state-labels")) return;
  map.setLayoutProperty("state-labels", "text-field", ["get", "label"]);
  map.setLayoutProperty("state-labels", "text-size", 11);
  map.setFilter("state-labels", [">", ["get", "heat"], 0]);
  map.setPaintProperty("state-labels", "text-halo-color", "#000000");
  map.setPaintProperty("state-labels", "text-halo-width", 1.2);
}

function restoreMunicipiosBase(map: maplibregl.Map, munGeo: any) {
  if (!munGeo || !map.getSource("municipios")) return;
  (map.getSource("municipios") as maplibregl.GeoJSONSource).setData(munGeo);
  if (!map.getLayer("mun-labels")) return;
  map.setLayoutProperty("mun-labels", "text-field", ["get", "name"]);
  map.setLayoutProperty("mun-labels", "text-allow-overlap", false);
  map.setLayoutProperty("mun-labels", "visibility", "visible");
  map.setFilter("mun-labels", ["all", ["has", "name"], ["!=", ["get", "name"], ""]]);
}

function resetStateFill(map: maplibregl.Map, stateGeo: any) {
  if (!stateGeo || !map.getSource("states")) return;
  (map.getSource("states") as maplibregl.GeoJSONSource).setData(stateGeo);
  const lineColor = map.getPaintProperty("state-borders", "line-color");
  map.setPaintProperty("state-fill", "fill-color", (lineColor as string) ?? "#dc2626");
  map.setPaintProperty("state-fill", "fill-opacity", 0.03);
  syncStateLabelsPlain(map, stateGeo);
}

function applyMunicipalityHeat(
  map: maplibregl.Map,
  munGeo: any,
  regions: Array<{ id: string; value: number }> | undefined,
  maxVal: number,
) {
  if (!munGeo?.features || !map.getSource("municipios")) return;

  const heatByIbge = new Map(regions?.map((c) => [c.id, c.value]));

  const enriched = {
    type: "FeatureCollection" as const,
    features: munGeo.features.map((f: any) => {
      const heat = heatByIbge.get(String(f.properties?.cod ?? "")) ?? 0;
      return {
        ...f,
        properties: {
          ...f.properties,
          heat,
        },
      };
    }),
  };

  (map.getSource("municipios") as maplibregl.GeoJSONSource).setData(enriched);

  if (!map.getLayer("mun-heat")) return;

  if (!regions?.length) {
    map.setLayoutProperty("mun-heat", "visibility", "none");
    if (map.getLayer("mun-center-blob")) map.setLayoutProperty("mun-center-blob", "visibility", "none");
    return;
  }

  // Fill invisível (mantido para clique/hover); a cor vai na bolinha central.
  map.setLayoutProperty("mun-heat", "visibility", "visible");
  map.setPaintProperty("mun-heat", "fill-opacity", 0);

  if (map.getSource("mun-centers-src") && map.getLayer("mun-center-blob")) {
    const centers = munGeo.features
      .filter((f: any) => f?.geometry && (heatByIbge.get(String(f.properties?.cod ?? "")) ?? 0) > 0)
      .map((f: any) => ({
        type: "Feature" as const,
        properties: {
          heat: heatByIbge.get(String(f.properties?.cod ?? "")) ?? 0,
          area: areaDeg2(f.geometry),
        },
        geometry: { type: "Point" as const, coordinates: centroid(f.geometry) },
      }));
    (map.getSource("mun-centers-src") as maplibregl.GeoJSONSource).setData({
      type: "FeatureCollection",
      features: centers,
    });
    map.setPaintProperty("mun-center-blob", "circle-color", buildHeatValueColorExpression(maxVal));
    map.setLayoutProperty("mun-center-blob", "visibility", "visible");
  }

  if (map.getLayer("mun-labels")) {
    map.setLayoutProperty("mun-labels", "visibility", "visible");
    map.setLayoutProperty("mun-labels", "text-field", ["get", "name"]);
    map.setLayoutProperty("mun-labels", "text-allow-overlap", false);
    map.setFilter("mun-labels", [
      "all",
      ["has", "name"],
      ["!=", ["get", "name"], ""],
      [">", ["get", "heat"], 0],
    ]);
  }
}

function applyStateHeat(
  map: maplibregl.Map,
  stateGeo: any,
  regions: Array<{ id: string; value: number }> | undefined,
  maxVal: number,
  estimated: boolean,
  metric: HeatMetric,
) {
  if (!stateGeo?.features || !map.getSource("states") || !map.getLayer("state-fill")) return;

  const byState = new Map(
    (regions ?? []).map((r) => [String(r.id).trim().toUpperCase(), Number(r.value) || 0]),
  );

  const enriched = {
    type: "FeatureCollection" as const,
    features: stateGeo.features.map((f: any) => {
      const rawCod = String(f.properties?.codarea ?? "");
      const sigla = String(
        f.properties?.sigla ?? UF_SIGLAS[rawCod] ?? rawCod,
      ).trim().toUpperCase();
      const heat = byState.get(sigla) ?? 0;
      return {
        ...f,
        properties: {
          ...f.properties,
          sigla,
          heat,
        },
      };
    }),
  };

  (map.getSource("states") as maplibregl.GeoJSONSource).setData(enriched);

  if (!regions?.length) {
    resetStateFill(map, stateGeo);
    return;
  }

  map.setLayoutProperty("state-fill", "visibility", "visible");
  map.setPaintProperty("state-fill", "fill-color", buildHeatValueColorExpression(maxVal));
  // Sem preenchimento: só as bolinhas. O fill fica invisível mas continua
  // existindo para clique/hover no estado.
  map.setPaintProperty("state-fill", "fill-opacity", 0);
  if (map.getLayer("state-center-heatmap")) {
    map.setPaintProperty("state-center-heatmap", "circle-color", buildHeatValueColorExpression(maxVal));
  }
  try {
    if (map.getLayer("state-borders")) map.moveLayer("state-fill", "state-borders");
    // Heatmap central e labels sempre no topo, acima do fill/borders.
    if (map.getLayer("state-center-heatmap")) map.moveLayer("state-center-heatmap");
    if (map.getLayer("state-labels")) map.moveLayer("state-labels");
  } catch { /* noop */ }
  syncStateLabelsWithHeat(map, stateGeo, regions ?? [], estimated, metric);
}

function hidePointHeat(map: maplibregl.Map) {
  pointHeatActive = { pharmacy: false, region: false };
  if (map.getLayer("heat-pharmacy-layer")) map.setLayoutProperty("heat-pharmacy-layer", "visibility", "none");
  if (map.getSource("heat-points")) {
    (map.getSource("heat-points") as maplibregl.GeoJSONSource).setData({
      type: "FeatureCollection",
      features: [],
    });
  }
}

function hidePharmacyDetail(map: maplibregl.Map) {
  pharmacyDetailCount = 0;
  pharmacyNationalScaleMax = 1;
  pharmacyColorBreaks = [1, 2, 3];
  for (const id of ["pharmacy-detail-heat", "pharmacy-detail-glow", "pharmacy-detail-dot", "pharmacy-detail-label", "pharmacy-chain-badge"]) {
    if (map.getLayer(id)) map.setLayoutProperty(id, "visibility", "none");
  }
  if (map.getSource("pharmacy-detail")) {
    (map.getSource("pharmacy-detail") as maplibregl.GeoJSONSource).setData({
      type: "FeatureCollection",
      features: [],
    });
  }
}

function formatUnits(n: number) {
  return `${n.toLocaleString("pt-BR")} un.`;
}

function escapeHtml(s: string) {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function applyPharmacyDetail(
  map: maplibregl.Map,
  pharmacies: HeatPayload["pharmacies"],
  estimated: boolean,
  maxVal: number,
) {
  hidePharmacyDetail(map);
  if (!pharmacies.length || !map.getSource("pharmacy-detail")) return;

  const suffix = estimated ? " (est.)" : "";
  const values = pharmacies.map((p) => p.value).filter((v) => v > 0);
  pharmacyNationalScaleMax = Math.max(maxVal, ...values, 1);
  pharmacyColorBreaks = quartileBreaks(values);
  const features = pharmacies
    .filter((p) => p.value > 0)
    .map((p) => {
      const sharePct = p.share != null ? Math.round(p.share * 1000) / 10 : null;
      const tierLabel = p.tier ? TIER_LABEL_PT[p.tier] : null;
      // chainTier vem da tabela chains (autoridade); tier é calculado por CNPJ
      const isChain = (p.chainTier ?? p.tier) === "large";
      const hasLogo = isChain && p.chainId != null && CHAIN_LOGO_IDS.has(p.chainId);
      const props: Record<string, unknown> = {
        heat: p.value,
        name: p.label,
        heatLabel: `${formatUnits(p.value)}${suffix}`,
        address: p.address ?? "",
        coordSuspect: p.coordSuspect ? 1 : 0,
        sharePct: sharePct ?? "",
        tierLabel: tierLabel ?? "",
        chainName: (isChain && p.chainName) ? p.chainName : "",
      };
      if (hasLogo) {
        props.chainLogoId = `chain-logo-${p.chainId}`;
      } else if (isChain && p.chainName) {
        const abbr = p.chainName.split(/\s+/).map((w) => w[0]).join("").toUpperCase().slice(0, 3);
        props.chainLogoId = `chain-abbr-${abbr}`;
      }
      return {
        type: "Feature" as const,
        properties: props,
        geometry: {
          type: "Point" as const,
          coordinates: [p.lng, p.lat],
        },
      };
    });

  pharmacyDetailCount = features.length;

  (map.getSource("pharmacy-detail") as maplibregl.GeoJSONSource).setData({
    type: "FeatureCollection",
    features,
  });

  if (map.getLayer("pharmacy-detail-glow")) {
    map.setFilter("pharmacy-detail-glow", [">", ["get", "heat"], 0]);
  }
  if (map.getLayer("pharmacy-detail-dot")) {
    map.setFilter("pharmacy-detail-dot", [">", ["get", "heat"], 0]);
    updatePharmacyDotColors(map);
  }
  if (map.getLayer("pharmacy-detail-heat")) {
    map.setPaintProperty(
      "pharmacy-detail-heat",
      "heatmap-weight",
      buildHeatmapWeightExpression(pharmacyNationalScaleMax),
    );
  }

  updateHeatZoomVisibility(map);
}

/** Drogarias: só bolinhas coloridas por volume (sem heatmap de densidade). */
function updateHeatZoomVisibility(map: maplibregl.Map) {
  const z = map.getZoom();
  const showMarkers = pharmacyDetailCount > 0;
  const showLabels = z >= ZOOM_PHARMACY_LABELS && pharmacyDetailCount > 0;

  if (map.getLayer("pharmacy-detail-heat")) {
    map.setLayoutProperty("pharmacy-detail-heat", "visibility", "none");
  }
  if (map.getLayer("pharmacy-detail-glow")) {
    map.setLayoutProperty("pharmacy-detail-glow", "visibility", showMarkers ? "visible" : "none");
  }
  if (map.getLayer("pharmacy-detail-dot")) {
    map.setLayoutProperty("pharmacy-detail-dot", "visibility", showMarkers ? "visible" : "none");
  }
  if (map.getLayer("pharmacy-detail-label")) {
    map.setLayoutProperty("pharmacy-detail-label", "visibility", showLabels ? "visible" : "none");
  }
  if (map.getLayer("pharmacy-chain-badge")) {
    map.setLayoutProperty("pharmacy-chain-badge", "visibility", showMarkers ? "visible" : "none");
  }
  if (map.getLayer("heat-pharmacy-layer")) {
    const showRegionHeat = pointHeatActive.region;
    map.setLayoutProperty("heat-pharmacy-layer", "visibility", showRegionHeat ? "visible" : "none");
  }
  ensureBorderLayersOnTop(map);
}

/** Heatmap por centróides municipais — manchas que se fundem (visão regional). */
function applyRegionHeatLayers(
  map: maplibregl.Map,
  cities: HeatRegionItem[],
  metric: HeatMetric,
  maxVal: number,
) {
  hidePointHeat(map);
  if (!map.getSource("heat-points")) return;

  const features = cities
    .map((c) => {
      const heat = metric === "perThousand" ? cityHeatScalar(c, metric) : c.value;
      if (heat <= 0 || c.lat == null || c.lng == null) return null;
      return {
        type: "Feature" as const,
        properties: { heat, label: c.label },
        geometry: {
          type: "Point" as const,
          coordinates: [c.lng, c.lat],
        },
      };
    })
    .filter((f): f is NonNullable<typeof f> => f != null);

  pointHeatActive = { pharmacy: false, region: features.length > 0 };

  (map.getSource("heat-points") as maplibregl.GeoJSONSource).setData({
    type: "FeatureCollection",
    features,
  });

  if (map.getLayer("heat-pharmacy-layer") && features.length > 0) {
    map.setPaintProperty("heat-pharmacy-layer", "heatmap-weight", buildHeatmapWeightExpression(maxVal));
    map.setPaintProperty("heat-pharmacy-layer", "heatmap-color", REGION_HEATMAP_DENSITY_COLORS);
  }

  updateHeatZoomVisibility(map);
}

function applyPointHeatLayers(
  map: maplibregl.Map,
  maxVal: number,
  showPharmacyHeat: boolean,
  pharmacyPoints: HeatPayload["layers"]["pharmacy"],
) {
  hidePointHeat(map);
  if (!map.getSource("heat-points")) return;

  pointHeatActive = { pharmacy: showPharmacyHeat, region: false };

  if (!showPharmacyHeat || pharmacyPoints.length === 0) {
    updateHeatZoomVisibility(map);
    return;
  }

  const features = pharmacyPoints.map((p) => ({
    type: "Feature" as const,
    properties: {
      heat: p.value,
      label: p.label,
    },
    geometry: {
      type: "Point" as const,
      coordinates: [p.lng, p.lat],
    },
  }));

  (map.getSource("heat-points") as maplibregl.GeoJSONSource).setData({
    type: "FeatureCollection",
    features,
  });

  if (map.getLayer("heat-pharmacy-layer")) {
    map.setPaintProperty("heat-pharmacy-layer", "heatmap-weight", buildHeatmapWeightExpression(maxVal));
  }

  updateHeatZoomVisibility(map);
}

function applyHeatVisualization(
  map: maplibregl.Map,
  stateGeo: any,
  munGeo: any,
  payload: HeatPayload | null,
  metric: HeatMetric,
  granularities: HeatGranularity[],
) {
  if (!payload) {
    areaChoroplethActive = false;
    resetStateFill(map, stateGeo);
    restoreMunicipiosBase(map, munGeo);
    if (map.getLayer("mun-heat")) map.setLayoutProperty("mun-heat", "visibility", "none");
    if (map.getLayer("mun-center-blob")) map.setLayoutProperty("mun-center-blob", "visibility", "none");
    hidePointHeat(map);
    hidePharmacyDetail(map);
    updateHeatZoomVisibility(map);
    return;
  }

  const estimated = payload.estimated;

  const maxVal = heatScaleMax(payload, granularities, metric);
  const pharmMax = pharmacyScaleMax(payload);
  const active = new Set(granularities);
  hidePointHeat(map);

  const showPharmacy = active.has("pharmacy");
  const showRegion = active.has("region") && !showPharmacy;
  const showState = active.has("state") && !showPharmacy && !showRegion;
  const showCity = active.has("city") && !showPharmacy && !showRegion && !showState;
  areaChoroplethActive = showState || showCity;

  if (showState) {
    const stateRegions = stateRegionsForMetric(
      payload.layers.state,
      payload.layers.city,
      metric,
    );
    applyStateHeat(map, stateGeo, stateRegions, maxVal, estimated, metric);
  } else {
    resetStateFill(map, stateGeo);
  }

  if (showCity) {
    applyMunicipalityHeat(
      map,
      munGeo,
      payload.layers.city.map((r) => ({
        id: r.id,
        value: metric === "perThousand" ? cityHeatScalar(r, metric) : r.value,
      })),
      maxVal,
    );
  } else {
    restoreMunicipiosBase(map, munGeo);
    if (map.getLayer("mun-heat")) map.setLayoutProperty("mun-heat", "visibility", "none");
    if (map.getLayer("mun-center-blob")) map.setLayoutProperty("mun-center-blob", "visibility", "none");
  }

  if (showRegion) {
    applyRegionHeatLayers(map, payload.layers.city, metric, maxVal);
  } else if (showPharmacy) {
    applyPointHeatLayers(map, pharmMax, true, payload.layers.pharmacy);
  } else {
    hidePointHeat(map);
  }

  if (showPharmacy && payload.pharmacies.length) {
    applyPharmacyDetail(map, payload.pharmacies, payload.estimated, pharmMax);
  } else {
    hidePharmacyDetail(map);
    if (!showRegion) updateHeatZoomVisibility(map);
  }
  ensureChoroplethLayerOrder(map, showState, showCity);
  ensureBorderLayersOnTop(map);
}

/** Estado/cidade logo abaixo dos contornos; preenchimento de área sempre acima dos heatmaps. */
function ensureChoroplethLayerOrder(
  map: maplibregl.Map,
  showState: boolean,
  showCity: boolean,
) {
  const anchor = map.getLayer("state-borders")
    ? "state-borders"
    : map.getLayer("mun-borders")
      ? "mun-borders"
      : undefined;
  if (!anchor) return;
  try {
    if (showState && map.getLayer("state-fill")) {
      map.moveLayer("state-fill", anchor);
    }
    if (showCity && map.getLayer("mun-heat")) {
      map.moveLayer("mun-heat", anchor);
    }
  } catch { /* noop */ }
}

export default function MapView() {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const pharmacyPopupRef = useRef<maplibregl.Popup | null>(null);
  const [selectedState, setSelectedState] = useState<string | null>(null);
  const [baseLayer, setBaseLayer] = useState<BaseLayer>("satellite");
  const [medSearch, setMedSearch] = useState("");
  const [debouncedMedSearch, setDebouncedMedSearch] = useState("");
  const [selectedMedicationId, setSelectedMedicationId] = useState<number | null>(null);
  const [selectedMedicationLabel, setSelectedMedicationLabel] = useState<string | null>(null);
  const [heatGranularities, setHeatGranularities] = useState<HeatGranularity[]>(["state"]);
  const [heatMetric, setHeatMetric] = useState<HeatMetric>("perThousand");
  const [medSuggestionsDismissed, setMedSuggestionsDismissed] = useState(false);
  const [mapZoom, setMapZoom] = useState(BRAZIL_DEFAULT_ZOOM);
  const [viewportCity, setViewportCity] = useState<{ name: string; value: number; ibgeCode: string; prevValue?: number | null; pctChange?: number | null } | null>(null);
  const [pinnedCity, setPinnedCity] = useState<{ name: string; value: number; ibgeCode: string; prevValue?: number | null; pctChange?: number | null } | null>(null);
  const [yearMonth, setYearMonth] = useState<string | undefined>(undefined);
  const [mapMode, setMapMode] = useState<"medication" | "demand">("demand");
  const [showCalcInfo, setShowCalcInfo] = useState(false);

  const citySummary = pinnedCity ?? viewportCity;
  const citySummaryPinned = pinnedCity != null;

  const toggleHeatGranularity = useCallback((id: HeatGranularity) => {
    setHeatGranularities((prev) => {
      if (prev.includes(id)) {
        if (prev.length <= 1) return prev;
        return prev.filter((g) => g !== id);
      }
      // Estado, cidade e drogarias são mutuamente exclusivos.
      return [id];
    });
  }, []);

  const heatGranularityLabel = useMemo(
    () =>
      GRANULARITY_OPTIONS.filter((o) => heatGranularities.includes(o.id))
        .map((o) => o.label)
        .join(" · ") || "—",
    [heatGranularities],
  );

  useEffect(() => {
    const t = setTimeout(() => setDebouncedMedSearch(medSearch.trim()), 300);
    return () => clearTimeout(t);
  }, [medSearch]);

  useEffect(() => {
    setMedSuggestionsDismissed(false);
  }, [medSearch]);

  const { data: availableMonths } = trpc.market.availableMonths.useQuery();

  // Padrão: histórico acumulado (yearMonth = undefined) — soma todos os meses
  // disponíveis, útil para dimensionar mercado histórico e cobertura.
  // O usuário pode trocar para um mês específico para ver a foto do mês.

  const medSearchTrimmed = medSearch.trim();
  const { data: medSuggestions, isFetching: medSuggestionsLoading } = trpc.medications.list.useQuery(
    { search: medSearchTrimmed, limit: 30, offset: 0 },
    { enabled: medSearchTrimmed.length >= 2 && selectedMedicationId == null },
  );
  const showMedDropdown =
    !medSuggestionsDismissed
    && selectedMedicationId == null
    && medSearchTrimmed.length >= 2
    && (medSuggestionsLoading || (medSuggestions?.items.length ?? 0) > 0);

  const heatQueryInput = useMemo(() => {
    if (selectedMedicationId != null) {
      return { medicationId: selectedMedicationId, granularities: heatGranularities, yearMonth };
    }
    if (debouncedMedSearch.length >= 2) {
      return { search: debouncedMedSearch, granularities: heatGranularities, yearMonth };
    }
    return null;
  }, [selectedMedicationId, debouncedMedSearch, heatGranularities, yearMonth]);

  // Mantém a query do medicamento ativa mesmo em modo "demand" — assim, ao voltar
  // para "Por medicamento" o mapa reaparece instantaneamente a partir do cache,
  // sem flicker nem fetch do zero.
  const { data: heatData, isLoading: heatLoading } = trpc.map.medicationHeatmap.useQuery(
    heatQueryInput!,
    { enabled: heatQueryInput != null },
  );

  // Modo "demanda": filtro por princípio ativo via ILIKE contra activeIngredient.
  // Prioridade do filtro, para funcionar em qualquer ordem de interação:
  //   1. Se tem um medicamento SELECIONADO, usa o searchToken da resposta
  //      do medicationHeatmap (ex.: "CLONAZEPAM" para RIVOTRIL). Isso resolve
  //      quando o usuário já tinha algo selecionado antes de trocar para demanda.
  //   2. Caso contrário, usa o texto digitado como está.
  //   3. Vazio → sem filtro, agrega todos os princípios ativos.
  const demandIngredient = useMemo(() => {
    if (
      selectedMedicationId != null
      && heatData
      && "searchToken" in heatData
      && typeof heatData.searchToken === "string"
      && heatData.searchToken.length >= 2
    ) {
      return heatData.searchToken;
    }
    const txt = (debouncedMedSearch ?? "").trim();
    return txt.length >= 2 ? txt : undefined;
  }, [selectedMedicationId, heatData, debouncedMedSearch]);

  const demandIncludePharmacy = mapMode === "demand" && heatGranularities.includes("pharmacy");
  const { data: demandData, isLoading: demandLoading } = trpc.market.demandByRegion.useQuery(
    { activeIngredient: demandIngredient, includePharmacy: demandIncludePharmacy },
    { enabled: mapMode === "demand" },
  );

  const heatPayload = useMemo((): HeatPayload | null => {
    if (mapMode === "demand") {
      if (!demandData) return null;
      const stateLayer = demandData.state ?? [];
      const cityLayer = demandData.city ?? [];
      const pharmacyLayer = demandData.pharmacy ?? [];
      if (!stateLayer.length && !cityLayer.length && !pharmacyLayer.length) return null;
      return {
        granularities: heatGranularities,
        layers: {
          state: stateLayer,
          city: cityLayer,
          pharmacy: pharmacyLayer,
        },
        pharmacies: pharmacyLayer,
        maxValue: demandData.maxValue ?? 0,
        estimated: demandData.estimated ?? false,
      };
    }
    if (!heatData || !("layers" in heatData) || !heatData.layers) return null;
    const layers = heatData.layers;
    const hasData =
      (layers.state?.length ?? 0) > 0
      || (layers.city?.length ?? 0) > 0
      || (layers.pharmacy?.length ?? 0) > 0
      || (heatData.pharmacies?.length ?? 0) > 0;
    if (!hasData) return null;
    return {
      granularities: heatData.granularities as HeatGranularity[],
      layers: {
        state: layers.state ?? [],
        city: layers.city ?? [],
        pharmacy: layers.pharmacy ?? [],
      },
      pharmacies: heatData.pharmacies ?? [],
      maxValue: heatData.maxValue ?? 0,
      estimated: Boolean(heatData.estimated),
    };
  }, [mapMode, heatData, demandData, heatGranularities]);

  const activeMedicationTitle = useMemo(() => {
    if (selectedMedicationLabel) return selectedMedicationLabel;
    if (heatData && "medication" in heatData && heatData.medication) {
      return medicationHeatTitle(heatData.medication);
    }
    return null;
  }, [selectedMedicationLabel, heatData]);

  const heatMax = useMemo(() => {
    if (!heatPayload) return 1;
    return heatScaleMax(heatPayload, heatGranularities, heatMetric);
  }, [heatPayload, heatGranularities, heatMetric]);

  const legendScaleMax = useMemo(() => {
    if (!heatPayload) return 1;
    if (heatGranularities.includes("pharmacy")) return pharmacyScaleMax(heatPayload);
    return heatMax;
  }, [heatPayload, heatGranularities, heatMax]);

  const pharmacyLegendBreaks = useMemo(() => {
    if (!heatPayload || !heatGranularities.includes("pharmacy")) return null;
    return quartileBreaks(pharmacyValues(heatPayload));
  }, [heatPayload, heatGranularities]);

  const baseLayerRef = useRef<BaseLayer>("satellite");
  baseLayerRef.current = baseLayer;
  const geoRef = useRef<{ states: any; mun: any }>({ states: null, mun: null });
  const heatPayloadRef = useRef(heatPayload);
  heatPayloadRef.current = heatPayload;
  const heatMetricRef = useRef(heatMetric);
  heatMetricRef.current = heatMetric;
  const heatGranularitiesRef = useRef(heatGranularities);
  heatGranularitiesRef.current = heatGranularities;

  const resolveCityHeat = useCallback((cod: string, fallbackName: string, heatProp?: number) => {
    const payload = heatPayloadRef.current;
    const metric = heatMetricRef.current;
    const row = payload?.layers.city.find((c) => c.id === cod);
    let value = row?.value ?? (Number.isFinite(heatProp) ? Number(heatProp) : 0);
    if (row && metric === "perThousand") {
      value = cityHeatScalar(row, metric);
    }
    return {
      name: row?.label ?? fallbackName,
      value,
      ibgeCode: row?.id ?? cod,
      prevValue: row?.prevValue ?? null,
      pctChange: row?.pctChange ?? null,
    };
  }, []);

  const refreshViewportCity = useCallback((map: maplibregl.Map) => {
    const payload = heatPayloadRef.current;
    if (!payload) {
      setViewportCity(null);
      return;
    }
    if (map.getZoom() < 5) {
      setViewportCity(null);
      return;
    }
    const center = map.getCenter();
    const hit = pickMunicipalityAtMapPoint(
      map,
      map.project(center),
      center.lng,
      center.lat,
      geoRef.current.mun,
    );
    if (!hit) {
      setViewportCity(null);
      return;
    }
    setViewportCity(resolveCityHeat(hit.cod, hit.name, hit.heat));
  }, [resolveCityHeat]);

  useEffect(() => {
    setPinnedCity(null);
  }, [heatPayload]);

  const applyHeatLayers = useCallback((map: maplibregl.Map) => {
    const { states, mun } = geoRef.current;
    if (!states || !mun) return;
    const paintHeat = () => {
      if (!map.getSource("municipios")) return;
      applyHeatVisualization(
        map,
        states,
        mun,
        heatPayloadRef.current,
        heatMetricRef.current,
        heatGranularitiesRef.current,
      );
    };
    if (map.isStyleLoaded() && map.getSource("municipios")) {
      paintHeat();
    } else {
      map.once("idle", paintHeat);
    }
  }, []);

  const applyNow = useCallback((map: maplibregl.Map) => {
    const { states, mun } = geoRef.current;
    if (!states) return;
    addAllOverlays(map, states, mun, baseLayerRef.current);
  }, []);

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const map = new maplibregl.Map({
      container: containerRef.current,
      style: makeStyle("satellite"),
      center: BRAZIL_CENTER,
      zoom: BRAZIL_DEFAULT_ZOOM,
      minZoom: 1,
      maxZoom: MAP_MAX_ZOOM,
      /** Amplo o bastante para permitir zoom 1; maxBounds apertado bloqueava scroll abaixo de ~4 */
      maxBounds: [[-130, -58], [-12, 28]],
    });

    const _handling = new Set<string>();
    map.on("styleimagemissing", (e: { id: string }) => {
      const id = e.id;
      if (_handling.has(id)) return;
      _handling.add(id);
      if (id.startsWith("chain-logo-")) {
        const chainId = parseInt(id.replace("chain-logo-", ""), 10);
        if (!isNaN(chainId)) {
          map.loadImage(`/chain-logos/${chainId}.png`)
            .then(({ data }) => {
              if (map.hasImage(id)) map.removeImage(id);
              try { map.addImage(id, data as any, { pixelRatio: 2 }); map.triggerRepaint(); } catch (err) {
                console.warn(`[image] addImage falhou id="${id}"`, err);
              }
            })
            .catch((err) => console.warn(`[image] loadImage falhou id="${id}"`, err))
            .finally(() => _handling.delete(id));
        } else {
          _handling.delete(id);
        }
      } else if (id.startsWith("chain-abbr-")) {
        const abbr = id.replace("chain-abbr-", "");
        if (map.hasImage(id)) map.removeImage(id);
        try { map.addImage(id, drawTextBalloon(abbr) as any, { pixelRatio: BALLOON_SCALE }); map.triggerRepaint(); } catch (err) {
          console.warn(`[image] addImage falhou id="${id}"`, err);
        }
        _handling.delete(id);
      } else {
        _handling.delete(id);
      }
    });

    map.on("load", async () => {
      const [states, mun] = await Promise.all([loadGeo(), loadMunicipios()]);
      geoRef.current = { states, mun };
      await addAllOverlays(map, states, mun, baseLayerRef.current);
      applyHeatLayers(map);
      map.once("idle", () => resetMapHome(map));

      pharmacyPopupRef.current = new maplibregl.Popup({
        closeButton: true,
        closeOnClick: true,
        maxWidth: "280px",
      });

      const showPharmacyPopup = (feat: maplibregl.MapGeoJSONFeature) => {
        if (!feat?.geometry || feat.geometry.type !== "Point") return;
        const props = feat.properties as {
          name?: string;
          heatLabel?: string;
          address?: string;
          coordSuspect?: number;
          sharePct?: string | number;
          tierLabel?: string;
        };
        const [lng, lat] = feat.geometry.coordinates as [number, number];
        const addr = props.address?.trim();
        const suspect = props.coordSuspect === 1;
        const sharePct = props.sharePct !== "" && props.sharePct != null ? String(props.sharePct) : "";
        const tierLabel = props.tierLabel?.trim() ?? "";
        const metaBits = [
          sharePct ? `${sharePct}% do município` : "",
          tierLabel,
        ].filter(Boolean).join(" · ");
        pharmacyPopupRef.current
          ?.setLngLat([lng, lat])
          .setHTML(
            `<div class="text-sm"><strong>${escapeHtml(props.name ?? "Drogaria")}</strong><br/>`
            + (addr ? `<span style="font-size:11px">${escapeHtml(addr)}</span><br/>` : "")
            + `<span class="text-red-600 font-medium">${escapeHtml(props.heatLabel ?? "")}</span><br/>`
            + `<span style="opacity:0.75;font-size:11px">Estimativa ponderada (SNGPC município — não é sell-out da loja)</span>`
            + (metaBits
              ? `<br/><span style="opacity:0.75;font-size:11px">${escapeHtml(metaBits)}</span>`
              : "")
            + (suspect
              ? `<br/><span style="font-size:11px;color:#b45309">Localização CNES distante do centro do município — confira o endereço.</span>`
              : "")
            + `</div>`,
          )
          .addTo(map);
      };

      map.on("click", (e) => {
        if (
          map.getLayer("pharmacy-detail-dot")
          && map.getLayoutProperty("pharmacy-detail-dot", "visibility") !== "none"
        ) {
          const pharm = map.queryRenderedFeatures(e.point, { layers: ["pharmacy-detail-dot"] })[0];
          if (pharm) {
            showPharmacyPopup(pharm);
            return;
          }
        }

        const payload = heatPayloadRef.current;
        if (payload) {
          const munHit = pickMunicipalityAtMapPoint(
            map,
            e.point,
            e.lngLat.lng,
            e.lngLat.lat,
            geoRef.current.mun,
          );
          if (munHit) {
            setPinnedCity(resolveCityHeat(munHit.cod, munHit.name, munHit.heat));
            pharmacyPopupRef.current?.remove();
            return;
          }
        }

        const stateFeat = map.queryRenderedFeatures(e.point, { layers: ["state-fill"] })[0];
        const uf = stateFeat?.properties?.sigla;
        if (typeof uf === "string" && uf) setSelectedState(uf);
      });

      map.on("mousemove", (e) => {
        let pointer = false;
        if (
          map.getLayer("pharmacy-detail-dot")
          && map.getLayoutProperty("pharmacy-detail-dot", "visibility") !== "none"
          && map.queryRenderedFeatures(e.point, { layers: ["pharmacy-detail-dot"] }).length > 0
        ) {
          pointer = true;
        } else if (
          heatPayloadRef.current
          && pickMunicipalityAtMapPoint(
            map,
            e.point,
            e.lngLat.lng,
            e.lngLat.lat,
            geoRef.current.mun,
          )
        ) {
          pointer = true;
        } else if (map.queryRenderedFeatures(e.point, { layers: ["state-fill"] }).length > 0) {
          pointer = true;
        }
        map.getCanvas().style.cursor = pointer ? "pointer" : "";
      });
      map.on("mouseleave", () => { map.getCanvas().style.cursor = ""; });

      const onZoom = () => {
        setMapZoom(Math.round(map.getZoom() * 10) / 10);
        updateHeatZoomVisibility(map);
      };
      const onViewportChange = () => {
        onZoom();
        refreshViewportCity(map);
      };
      map.on("zoom", onViewportChange);
      map.on("zoomend", onViewportChange);
      map.on("moveend", () => refreshViewportCity(map));
      onViewportChange();
    });

    mapRef.current = map;
    return () => { map.remove(); mapRef.current = null; };
  }, [applyNow, applyHeatLayers, refreshViewportCity, resolveCityHeat]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    applyHeatLayers(map);
    refreshViewportCity(map);
  }, [heatPayload, heatMetric, heatGranularities, applyHeatLayers, refreshViewportCity]);

  const toggleBase = () => {
    const next: BaseLayer = baseLayer === "streets" ? "satellite" : "streets";
    const map = mapRef.current;
    if (!map) return;
    setBaseLayer(next);
    baseLayerRef.current = next;

    const t = TILE_URLS[next];
    const src = map.getSource("basemap") as maplibregl.RasterTileSource | undefined;
    if (src) {
      src.setTiles(t.tiles);
    }

    const color = next === "satellite" ? "#ffffff" : "#dc2626";
    const mun = munOverlayColors(next);
    try {
      map.setPaintProperty("state-borders", "line-color", color);
      map.setPaintProperty("mun-borders", "line-color", mun.line);
      map.setPaintProperty("mun-labels", "text-color", mun.line);
      map.setPaintProperty("mun-labels", "text-halo-color", mun.labelHalo);

      if (heatPayloadRef.current) {
        applyHeatLayers(map);
      } else {
        map.setPaintProperty("state-fill", "fill-color", color);
        map.setPaintProperty("state-fill", "fill-opacity", 0.03);
        map.setPaintProperty("state-labels", "text-color", color);
      }
    } catch { /* layers may not exist yet */ }
  };

  return (
    <div className="relative h-full">
      <style>{`
        .pharma-map-container .maplibregl-ctrl-bottom-right {
          bottom: 0.35rem;
          right: 0.35rem;
        }
      `}</style>
      <div ref={containerRef} className="pharma-map-container absolute inset-0" />

      {/* Explicação da tela, logo abaixo da barra superior do mapa (canto esquerdo, longe do zoom) */}
      <PageGuide path="/map" variant="floating" className="absolute top-[3.75rem] left-3 z-10 max-w-xl" />

      <div className="absolute top-0 left-0 right-0 z-20 flex h-14 items-center justify-between gap-3 px-4 bg-white dark:bg-card border-b overflow-visible">
        <div className="flex min-w-0 flex-1 items-center gap-2 overflow-visible">
          <h1 className="text-base font-bold flex items-center gap-1.5 text-red-600 shrink-0 whitespace-nowrap">
            <MapIcon className="h-4 w-4 shrink-0" />
            Mapa
          </h1>
          <div className="relative z-30 w-52 sm:w-60 shrink-0">
            <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground pointer-events-none" />
            <input
              value={selectedMedicationLabel ?? medSearch}
              onChange={(e) => {
                setSelectedMedicationId(null);
                setSelectedMedicationLabel(null);
                setMedSearch(e.target.value);
                setMedSuggestionsDismissed(false);
              }}
              onFocus={() => setMedSuggestionsDismissed(false)}
              onKeyDown={(e) => {
                if (e.key !== "Enter") return;
                e.preventDefault();
                setMedSuggestionsDismissed(true);
                setDebouncedMedSearch(medSearch.trim());
              }}
              placeholder={mapMode === "demand" ? "Filtrar princípio ativo (ou deixe vazio p/ todos)" : "Buscar medicamento (ex.: sertralina)"}
              className="w-full pl-8 pr-8 py-1.5 text-sm rounded-md border bg-background focus:outline-none focus:ring-2 focus:ring-ring"
            />
            {(selectedMedicationId || medSearch) && (
              <button
                type="button"
                className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                onClick={() => {
                  setMedSearch("");
                  setSelectedMedicationId(null);
                  setSelectedMedicationLabel(null);
                  heatPayloadRef.current = null;
                  const map = mapRef.current;
                  if (map) applyHeatLayers(map);
                }}
              >
                <X className="h-4 w-4" />
              </button>
            )}
            {showMedDropdown && (
              <ul className="absolute top-full left-0 right-0 mt-1 z-50 max-h-72 overflow-y-auto rounded-md border bg-popover text-sm shadow-lg">
                {medSuggestionsLoading && (medSuggestions?.items.length ?? 0) === 0 && (
                  <li className="px-3 py-2 text-xs text-muted-foreground">Buscando…</li>
                )}
                {medSuggestions?.items.map((m) => {
                  const dose = medicationDoseLabel(m.presentation, m.name);
                  return (
                  <li key={m.id}>
                    <button
                      type="button"
                      className="w-full text-left px-3 py-2 hover:bg-muted"
                      onClick={() => {
                        setSelectedMedicationId(m.id);
                        setSelectedMedicationLabel(medicationHeatTitle(m));
                        setMedSearch("");
                        setMedSuggestionsDismissed(true);
                      }}
                    >
                      <span className="font-medium flex flex-wrap items-baseline gap-x-1.5 gap-y-0">
                        {m.name}
                        {dose && (
                          <span className="text-primary text-xs font-semibold shrink-0">{dose}</span>
                        )}
                      </span>
                      <span className="block text-xs text-muted-foreground truncate">
                        {medicationSuggestionSubtitle(m)}
                      </span>
                      {m.presentation && (
                        <span className="block text-[11px] text-muted-foreground/80 truncate" title={m.presentation}>
                          {m.presentation}
                        </span>
                      )}
                    </button>
                  </li>
                  );
                })}
                {!medSuggestionsLoading
                  && medSuggestions
                  && medSuggestions.total > medSuggestions.items.length && (
                  <li className="px-3 py-1.5 text-[10px] text-muted-foreground border-t">
                    {medSuggestions.items.length} de {medSuggestions.total.toLocaleString("pt-BR")} —
                    refine a busca para ver mais.
                  </li>
                )}
              </ul>
            )}
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <div
              className="flex items-center gap-0.5 p-0.5 rounded-md border bg-muted/40 shrink-0"
              role="group"
              aria-label="Modo do mapa"
            >
              <button
                type="button"
                aria-pressed={mapMode === "demand"}
                title="Mapa de alta demanda — todos os princípios ativos somados, colorido por score composto (volume + crescimento + penetração)"
                onClick={() => setMapMode("demand")}
                className={`px-2.5 py-1 text-xs rounded-md transition-colors ${
                  mapMode === "demand"
                    ? "bg-background shadow-sm font-medium text-foreground ring-1 ring-primary/40"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                Alta demanda
              </button>
              <button
                type="button"
                aria-pressed={mapMode === "medication"}
                title="Mapa de um medicamento específico — busque pelo nome ou princípio ativo"
                onClick={() => setMapMode("medication")}
                className={`px-2.5 py-1 text-xs rounded-md transition-colors ${
                  mapMode === "medication"
                    ? "bg-background shadow-sm font-medium text-foreground ring-1 ring-primary/40"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                Por medicamento
              </button>
            </div>
            <button
              type="button"
              aria-pressed={showCalcInfo}
              onClick={() => setShowCalcInfo(v => !v)}
              title="Como os números deste mapa são calculados"
              className={`inline-flex items-center justify-center w-7 h-7 rounded-md border transition-colors shrink-0 ${
                showCalcInfo
                  ? "bg-primary/10 border-primary/40 text-primary"
                  : "bg-background hover:bg-muted text-muted-foreground"
              }`}
            >
              <Info className="h-3.5 w-3.5" />
            </button>
            <div
              className="flex items-center gap-0.5 p-0.5 rounded-md border bg-muted/40 shrink-0"
              role="group"
              aria-label="Métrica do mapa"
            >
              <button
                type="button"
                aria-pressed={heatMetric === "perThousand"}
                title="Colorir por unidades por 1.000 habitantes (estado e cidade)"
                onClick={() => setHeatMetric("perThousand")}
                className={`px-2.5 py-1 text-xs rounded-md transition-colors ${
                  heatMetric === "perThousand"
                    ? "bg-background shadow-sm font-medium text-foreground ring-1 ring-primary/40"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                / mil hab.
              </button>
              <button
                type="button"
                aria-pressed={heatMetric === "absolute"}
                title="Colorir por volume absoluto (unidades SNGPC)"
                onClick={() => setHeatMetric("absolute")}
                className={`px-2.5 py-1 text-xs rounded-md transition-colors ${
                  heatMetric === "absolute"
                    ? "bg-background shadow-sm font-medium text-foreground ring-1 ring-primary/40"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                Volume
              </button>
            </div>
            <div
              className="flex items-center gap-0.5 p-0.5 rounded-md border bg-muted/40 shrink-0"
              role="group"
              aria-label="Camadas do mapa"
            >
              {GRANULARITY_OPTIONS.map((opt) => {
                const on = heatGranularities.includes(opt.id);
                return (
                  <button
                    key={opt.id}
                    type="button"
                    aria-pressed={on}
                    title={
                      mapMode === "demand" && opt.id === "pharmacy"
                          ? "Drogaria no modo Alta demanda: estimativa por rateio (porte da rede + densidade do bairro), mais grosseira que no modo por medicamento."
                          : on
                            ? "Clique para desativar (precisa manter uma camada)"
                            : "Exclusivo: ativa só esta camada"
                    }
                    onClick={() => toggleHeatGranularity(opt.id)}
                    className={`px-2.5 py-1 text-xs rounded-md transition-colors ${
                      on
                        ? "bg-background shadow-sm font-medium text-foreground ring-1 ring-primary/40"
                        : "text-muted-foreground hover:text-foreground"
                    } disabled:opacity-40 disabled:cursor-not-allowed`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
            {mapMode === "medication" && availableMonths && availableMonths.length > 1 && (() => {
              const sorted = [...availableMonths].sort((a, b) => b.yearMonth.localeCompare(a.yearMonth));
              const firstFullIdx = sorted.findIndex(x => !x.partial);
              const selectedIsPartial = !!yearMonth && sorted.find(x => x.yearMonth === yearMonth)?.partial;
              return (
                <>
                  <select
                    value={yearMonth ?? ""}
                    onChange={(e) => setYearMonth(e.target.value || undefined)}
                    className="rounded-md border bg-background px-2 py-1 text-xs shrink-0"
                    title="Período da venda exibido no mapa. SNGPC registra o que a drogaria vendeu ao paciente naquele mês — não é estoque, não é compra do distribuidor."
                  >
                    <option value="">Histórico acumulado (todos os meses)</option>
                    {sorted.map((item, idx) => {
                      const ms = ["jan","fev","mar","abr","mai","jun","jul","ago","set","out","nov","dez"];
                      const m = parseInt(item.yearMonth.slice(4, 6), 10);
                      const base = `${ms[m - 1] ?? item.yearMonth.slice(4,6)}/${item.yearMonth.slice(0, 4)}`;
                      let label = base;
                      if (item.partial) label = `${base} ⚠ parcial`;
                      else if (idx === firstFullIdx) label = `${base} (mais recente)`;
                      return <option key={item.yearMonth} value={item.yearMonth}>{label}</option>;
                    })}
                  </select>
                  {selectedIsPartial && (
                    <span
                      className="text-[10px] font-medium text-amber-600 dark:text-amber-400 whitespace-nowrap shrink-0"
                      title="Este mês ainda não foi importado por completo (a ANVISA publica em etapas). O mapa pode ficar quase vazio. Escolha outro mês ou 'Histórico acumulado' até o import ser refeito."
                    >
                      ⚠ mês incompleto
                    </span>
                  )}
                </>
              );
            })()}
            {mapMode === "demand" && (
              <div className="flex items-center gap-2 shrink-0 pl-2.5 ml-0.5 border-l border-border">
                {demandLoading ? (
                  <span className="text-xs text-muted-foreground whitespace-nowrap">Carregando demanda…</span>
                ) : demandData?.curMonth ? (
                  <>
                    <span className="text-xs font-semibold text-foreground whitespace-nowrap" title="Mês cheio mais recente usado como base; parciais são ignorados.">
                      Base: {(() => {
                        const ms = ["jan","fev","mar","abr","mai","jun","jul","ago","set","out","nov","dez"];
                        const m = parseInt(demandData.curMonth.slice(4, 6), 10);
                        return `${ms[m - 1] ?? demandData.curMonth.slice(4, 6)}/${demandData.curMonth.slice(0, 4)}`;
                      })()}
                    </span>
                    {demandData.filterIgnored && (
                      <span
                        className="text-[10px] font-medium text-amber-600 dark:text-amber-400 whitespace-nowrap"
                        title={`Nenhum princípio ativo casou com "${demandData.filterIgnored}". Mostrando demanda total (todos os produtos).`}
                      >
                        ⚠ filtro "{demandData.filterIgnored}" sem dados
                      </span>
                    )}
                  </>
                ) : null}
              </div>
            )}
            {mapMode === "medication" && (activeMedicationTitle || (heatLoading && heatQueryInput != null)) && (
              <div
                className="flex max-w-[min(14rem,28vw)] items-center shrink-0 pl-2.5 ml-0.5 border-l border-border"
                title={activeMedicationTitle ?? undefined}
              >
                {heatLoading && !activeMedicationTitle ? (
                  <span className="text-xs text-muted-foreground whitespace-nowrap">Carregando…</span>
                ) : (
                  <span className="text-xs font-semibold text-foreground truncate whitespace-nowrap">
                    {activeMedicationTitle}
                  </span>
                )}
              </div>
            )}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            onClick={toggleBase}
            className="flex items-center gap-1.5 text-xs px-2.5 py-1.5 rounded-md border bg-background hover:bg-muted/80 transition-colors whitespace-nowrap"
          >
            {baseLayer === "streets" ? (
              <><Satellite className="h-3.5 w-3.5" /> Satélite</>
            ) : (
              <><MapPin className="h-3.5 w-3.5" /> Ruas</>
            )}
          </button>
          {selectedState && (
            <button
              type="button"
              onClick={() => {
                setSelectedState(null);
                const m = mapRef.current;
                if (m) resetMapHome(m);
              }}
              className="text-xs px-2.5 py-1.5 rounded-md border bg-background hover:bg-muted/80 transition-colors whitespace-nowrap"
            >
              Voltar ao Brasil
            </button>
          )}
        </div>
      </div>

      <div
        className="absolute top-[3.75rem] right-3 z-10 flex w-[29px] flex-col overflow-hidden rounded-sm border border-black/10 bg-white/95 shadow-sm dark:bg-black/90"
        aria-label="Controles de zoom"
      >
        <button
          type="button"
          className="flex h-[29px] w-full items-center justify-center border-0 bg-transparent text-lg leading-none hover:bg-black/5 dark:hover:bg-white/10"
          aria-label="Aproximar zoom"
          onClick={() => mapRef.current?.zoomIn()}
        >
          +
        </button>
        <div
          className="flex min-h-[22px] items-center justify-center border-y border-black/10 bg-white/95 px-0.5 py-0.5 text-[10px] font-semibold tabular-nums leading-none text-primary dark:bg-black/90"
          aria-live="polite"
          aria-label={`Zoom ${mapZoom.toFixed(1)}`}
        >
          {mapZoom.toFixed(1)}
        </div>
        <button
          type="button"
          className="flex h-[29px] w-full items-center justify-center border-0 border-t border-black/10 bg-transparent text-lg leading-none hover:bg-black/5 dark:hover:bg-white/10"
          aria-label="Afastar zoom"
          onClick={() => mapRef.current?.zoomOut()}
        >
          −
        </button>
        <div className="relative group border-t border-black/10">
          <button
            type="button"
            className="flex h-[29px] w-full items-center justify-center bg-transparent hover:bg-black/5 dark:hover:bg-white/10 focus:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
            aria-label="Legenda dos níveis de zoom"
          >
            <Info className="h-3.5 w-3.5 text-muted-foreground group-hover:text-foreground" aria-hidden />
          </button>
          <div
            role="tooltip"
            className="pointer-events-none absolute top-0 right-full z-50 mr-2 w-[13.5rem] rounded-md border bg-popover px-3 py-2 text-popover-foreground shadow-md opacity-0 invisible translate-x-1 transition-all duration-150 group-hover:opacity-100 group-hover:visible group-hover:translate-x-0 group-focus-within:opacity-100 group-focus-within:visible group-focus-within:translate-x-0"
          >
            <p className="text-[11px] font-medium mb-1.5">Níveis de zoom</p>
            <ul className="space-y-0.5 text-[10px] leading-snug">
              <li className={mapZoom >= ZOOM_MUN_BORDERS ? "text-foreground font-medium" : "text-muted-foreground"}>
                ≥ {ZOOM_MUN_BORDERS} contorno das cidades
              </li>
              <li className={mapZoom >= ZOOM_MUN_LABELS ? "text-foreground font-medium" : "text-muted-foreground"}>
                ≥ {ZOOM_MUN_LABELS} nomes das cidades
              </li>
                <li className={heatGranularities.includes("region") ? "text-foreground font-medium" : "text-muted-foreground"}>
                  Região: heatmap (manchas fundidas)
                </li>
                <li className={heatGranularities.includes("pharmacy") ? "text-foreground font-medium" : "text-muted-foreground"}>
                  Drogarias: bolinhas coloridas (volume est.)
                </li>
                <li className={mapZoom >= ZOOM_PHARMACY_LABELS ? "text-foreground font-medium" : "text-muted-foreground"}>
                  ≥ {ZOOM_PHARMACY_LABELS} rótulos nas drogarias
                </li>
              <li className="text-muted-foreground pt-0.5 border-t mt-1">
                Máx. zoom {MAP_MAX_ZOOM}
              </li>
            </ul>
          </div>
        </div>
      </div>

      {showCalcInfo && (
        <div className="absolute top-16 right-4 z-20 w-[22rem] max-w-[calc(100vw-2rem)] max-h-[calc(100vh-5rem)] overflow-y-auto rounded-md border bg-white dark:bg-card shadow-lg">
          <div className="flex items-center justify-between gap-2 px-3 py-2 border-b sticky top-0 bg-white dark:bg-card">
            <h3 className="text-sm font-semibold flex items-center gap-1.5">
              <Info className="h-4 w-4 text-primary" />
              Como o mapa é calculado
            </h3>
            <button
              type="button"
              onClick={() => setShowCalcInfo(false)}
              className="text-muted-foreground hover:text-foreground"
              aria-label="Fechar"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          <div className="p-3 text-xs leading-relaxed text-foreground space-y-3">
            <div>
              <p className="font-semibold mb-1">📊 De onde vêm os números</p>
              <p className="text-muted-foreground">
                Dos dados públicos da <strong>ANVISA</strong>, que registram tudo
                que as drogarias venderam no balcão (apenas remédios controlados
                e antibióticos). O número no mapa é <strong>quanto de remédio
                foi vendido ao paciente</strong>.
              </p>
              <p className="text-muted-foreground mt-1 italic">
                Não é estoque na prateleira. Não é compra da drogaria junto ao
                distribuidor. É o que saiu para o cliente final.
              </p>
            </div>

            <div>
              <p className="font-semibold mb-1">📅 De qual mês</p>
              <p className="text-muted-foreground">
                O mapa usa o <strong>último mês completo disponível</strong>
                {demandData?.curMonth ? (() => {
                  const ms = ["janeiro","fevereiro","março","abril","maio","junho","julho","agosto","setembro","outubro","novembro","dezembro"];
                  const m = parseInt(demandData.curMonth.slice(4, 6), 10);
                  return <> (hoje: <strong>{ms[m - 1]} de {demandData.curMonth.slice(0, 4)}</strong>)</>;
                })() : null}.
                Se a ANVISA ainda não publicou o mês inteiro, aquele mês é
                ignorado.
              </p>
            </div>

            {mapMode === "demand" ? (
              <>
                <div>
                  <p className="font-semibold mb-1">🗺️ O que o mapa mostra</p>
                  <ul className="text-muted-foreground space-y-1.5 pl-4 list-disc">
                    <li>
                      <strong>Estado:</strong> cor = quanto vendeu no estado inteiro naquele mês.
                    </li>
                    <li>
                      <strong>Cidade:</strong> cor = quanto vendeu na cidade.
                    </li>
                    <li>
                      <strong>Drogaria:</strong> como a ANVISA não divulga loja por loja,
                      a gente <em>distribui</em> o total da cidade entre as drogarias com base no
                      tamanho da rede (grandes recebem mais). É uma <strong>estimativa</strong>,
                      útil pra visão geral, não pra decisão de loja específica.
                    </li>
                  </ul>
                </div>

                <div>
                  <p className="font-semibold mb-1">🎨 Por que as cores mudam</p>
                  <p className="text-muted-foreground mb-1">Dois jeitos de olhar:</p>
                  <ul className="text-muted-foreground space-y-1.5 pl-4 list-disc">
                    <li>
                      <strong>Volume:</strong> cor por número bruto de caixas vendidas.
                      SP geralmente fica <span className="text-red-600 font-medium">vermelho</span> (vende mais).
                    </li>
                    <li>
                      <strong>Por mil habitantes:</strong> ajusta pelo tamanho da população. Estados pequenos com
                      alto consumo aparecem em <span className="text-red-600 font-medium">vermelho</span> — útil pra
                      achar <em>onde o produto vende mais em relação ao mercado local</em>.
                    </li>
                  </ul>
                  <p className="text-[11px] text-muted-foreground mt-1.5">
                    <strong>Escala:</strong>
                    <span className="inline-block w-2 h-2 rounded-full align-middle ml-1 mr-0.5" style={{ backgroundColor: HEAT_QUARTILE_LOW_TO_HIGH[0] }}/> azul (baixa) →
                    <span className="inline-block w-2 h-2 rounded-full align-middle ml-1 mr-0.5" style={{ backgroundColor: HEAT_QUARTILE_LOW_TO_HIGH[1] }}/> amarelo →
                    <span className="inline-block w-2 h-2 rounded-full align-middle ml-1 mr-0.5" style={{ backgroundColor: HEAT_QUARTILE_LOW_TO_HIGH[2] }}/> laranja →
                    <span className="inline-block w-2 h-2 rounded-full align-middle ml-1 mr-0.5" style={{ backgroundColor: HEAT_QUARTILE_LOW_TO_HIGH[3] }}/> vermelho (alta).
                  </p>
                </div>
              </>
            ) : (
              <div>
                <p className="font-semibold mb-1">🗺️ O que o mapa mostra</p>
                <p className="text-muted-foreground">
                  Quanto do <strong>remédio que você buscou</strong> foi vendido em
                  cada estado, cidade ou drogaria. A busca procura pelo
                  <strong> princípio ativo</strong> (ex.: você escolhe "Rivotril" e o
                  sistema busca por "Clonazepam" na base).
                </p>
                <p className="text-muted-foreground mt-1">
                  Se escolher "Histórico acumulado" soma todos os meses. Se escolher um mês específico, mostra só aquele mês.
                </p>
              </div>
            )}

            <div>
              <p className="font-semibold mb-1">📈 Setinha vermelha/verde ("↑ 15% vs mês anterior")</p>
              <p className="text-muted-foreground">
                Só aparece quando você olha <strong>um mês específico</strong>.
                Compara com o mês de antes para mostrar se a venda subiu ou caiu.
                Verde = crescendo, vermelho = caindo.
              </p>
            </div>

            <div>
              <p className="font-semibold mb-1">⚠️ Para a indústria decidir</p>
              <p className="text-muted-foreground">
                Esse número mostra <strong>demanda real</strong> (o que o paciente
                comprou) — bom indicador de onde produzir e enviar mais. Mas:
              </p>
              <ul className="text-muted-foreground space-y-1 pl-4 list-disc mt-1">
                <li>Cobre só controlados e antibióticos (não remédios sem receita).</li>
                <li>Camada drogaria é estimativa, não vale pra decisão sobre uma loja específica.</li>
                <li>Pra ver <em>ranking de prioridade de produção</em> por produto × região, com
                  quantidade sugerida, use a página <strong>Alta demanda</strong> no menu lateral.</li>
              </ul>
            </div>
          </div>
        </div>
      )}

      {(citySummary || heatPayload) && (
        <div className="absolute bottom-4 left-4 z-10 flex flex-col gap-2 max-w-[14rem]">
          {citySummary && heatPayload && (
            <div className="rounded-md border bg-white/95 dark:bg-black/85 px-3 py-2 shadow-sm relative">
              <div className="flex items-start justify-between gap-2">
                <p className="text-[10px] uppercase tracking-wide text-muted-foreground">
                  {citySummaryPinned ? "Município selecionado" : "Município no centro"}
                </p>
                {citySummaryPinned && (
                  <button
                    type="button"
                    className="text-muted-foreground hover:text-foreground -mt-0.5"
                    aria-label="Voltar a seguir o centro do mapa"
                    onClick={() => setPinnedCity(null)}
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
              <p className="text-sm font-semibold text-foreground leading-tight">{citySummary.name}</p>
              <p className="text-xs text-primary font-medium tabular-nums mt-0.5">
                {heatMetric === "perThousand"
                  ? `${formatRatePerThousand(citySummary.value)} un. / mil hab.`
                  : formatHeatUnits(citySummary.value, false)}
              </p>
              <p className="text-[10px] text-muted-foreground leading-tight mt-0.5" title="SNGPC/ANVISA: registra a saída da drogaria para o paciente (sell-out). Não é estoque nem compras do distribuidor.">
                unidades <strong>vendidas</strong> {yearMonth ? "no mês" : "no histórico"} · venda, não estoque
              </p>
              {citySummary.pctChange != null && (
                <p
                  className={`text-[11px] font-semibold tabular-nums mt-0.5 ${
                    citySummary.pctChange > 2
                      ? "text-green-600"
                      : citySummary.pctChange < -2
                      ? "text-red-600"
                      : "text-muted-foreground"
                  }`}
                  title={citySummary.prevValue != null ? `Mês anterior: ${citySummary.prevValue.toLocaleString("pt-BR")} un.` : undefined}
                >
                  {citySummary.pctChange > 0 ? "▲" : citySummary.pctChange < 0 ? "▼" : "▬"}{" "}
                  {fmtDec(Math.abs(citySummary.pctChange), 1)}% vs mês anterior
                </p>
              )}
              {selectedMedicationId != null && citySummary.ibgeCode && (
                <Link
                  href={`/mercado-relativo?medicationId=${selectedMedicationId}&cityIbge=${citySummary.ibgeCode}`}
                  className="text-[11px] text-primary hover:underline mt-1 inline-block"
                >
                  Ver índice por habitante →
                </Link>
              )}
            </div>
          )}
      {heatPayload && (
        <div
          className="rounded-md border bg-white/95 dark:bg-black/85 px-3 py-2 shadow-sm"
          role="img"
          aria-label="Legenda: azul menor, amarelo e laranja intermediários, vermelho maior; quatro faixas"
        >
          <p className="text-xs font-medium text-foreground mb-1">
            {mapMode === "demand"
              ? (heatMetric === "perThousand" ? "Demanda total (un. / mil hab.)" : "Demanda total (unidades)")
              : (heatMetric === "perThousand" ? "Taxa (un. / mil hab.)" : "Volume vendido")}
          </p>
          <p className="text-[10px] text-muted-foreground mb-1 leading-snug">
            {mapMode === "demand" ? (
              <>
                <strong>Alta demanda:</strong> Venda (sell-out SNGPC) do último mês completo,{" "}
                {demandIngredient
                  ? <>só de <em>{demandIngredient}</em></>
                  : <>somando <strong>todos os princípios ativos</strong></>}.
                Use a busca para ver um princípio ativo.
              </>
            ) : (
              <>
                <strong>Venda (sell-out SNGPC):</strong> unidades vendidas ao paciente
                {yearMonth ? " no mês escolhido" : " em todo o histórico"}.
                Não é estoque.
              </>
            )}
          </p>
          <p className="text-[10px] text-muted-foreground mb-2">
            {pharmacyLegendBreaks
              ? "4 cores, cada uma com ~1/4 das lojas"
              : "4 cores, de 0 até o maior valor"}
          </p>
          <ul className="space-y-1" role="list">
            <li className="flex items-center gap-2 text-[11px]">
              <span
                className="w-3 h-3 rounded-full border border-black/10 shrink-0"
                style={{ backgroundColor: HEAT_QUARTILE_LOW_TO_HIGH[3] }}
              />
              <span className="font-medium text-foreground">Alta demanda</span>
              <span className="text-muted-foreground text-[10px]">(top 25%)</span>
            </li>
            <li className="flex items-center gap-2 text-[11px]">
              <span
                className="w-3 h-3 rounded-full border border-black/10 shrink-0"
                style={{ backgroundColor: HEAT_QUARTILE_LOW_TO_HIGH[2] }}
              />
              <span className="font-medium text-foreground">Média-alta</span>
            </li>
            <li className="flex items-center gap-2 text-[11px]">
              <span
                className="w-3 h-3 rounded-full border border-black/10 shrink-0"
                style={{ backgroundColor: HEAT_QUARTILE_LOW_TO_HIGH[1] }}
              />
              <span className="font-medium text-foreground">Média-baixa</span>
            </li>
            <li className="flex items-center gap-2 text-[11px]">
              <span
                className="w-3 h-3 rounded-full border border-black/10 shrink-0"
                style={{ backgroundColor: HEAT_QUARTILE_LOW_TO_HIGH[0] }}
              />
              <span className="font-medium text-foreground">Baixa demanda</span>
              <span className="text-muted-foreground text-[10px]">(bottom 25%)</span>
            </li>
          </ul>
          <div className="mt-2 pt-2 border-t flex justify-between text-[10px] tabular-nums text-muted-foreground">
            {pharmacyLegendBreaks ? (
              <>
                <span>Menor: 0 un.</span>
                <span>Maior: {legendScaleMax.toLocaleString("pt-BR")} un.</span>
              </>
            ) : heatMetric === "perThousand" ? (
              <>
                <span>Menor: 0</span>
                <span title="Topo da escala de cores = percentil 95. Valores acima ficam na cor mais forte.">
                  Topo da escala: {formatRatePerThousand(legendScaleMax)} / mil
                </span>
              </>
            ) : (
              <>
                <span>Menor: 0 un.</span>
                <span title="Topo da escala de cores = percentil 99. Valores acima ficam na cor mais forte.">
                  Topo da escala: {legendScaleMax.toLocaleString("pt-BR")} un.
                </span>
              </>
            )}
          </div>
          {!pharmacyLegendBreaks && (
            <p className="text-[9px] text-muted-foreground mt-1 leading-snug">
              Topo = percentil {heatMetric === "perThousand" ? "95" : "99"}, não o maior valor: quem passa dele fica na
              cor mais forte, para poucos lugares extremos não apagarem as cores do resto.
            </p>
          )}
          {pharmacyLegendBreaks && (
            <p className="text-[9px] tabular-nums text-muted-foreground mt-1 leading-snug">
              Cortes: {pharmacyLegendBreaks.map((b) => Math.round(b).toLocaleString("pt-BR")).join(" · ")} un.
            </p>
          )}
          {heatMetric === "perThousand" && !pharmacyLegendBreaks && (
            <p className="text-[10px] text-muted-foreground mt-1 leading-snug">
              "Por mil hab." vale para estado e cidade. Drogarias seguem em volume estimado.
            </p>
          )}
          {heatGranularities.includes("region") && (
            <p className="text-[10px] text-muted-foreground mt-1.5 leading-snug border-t pt-1">
              Região: mancha de calor que junta municípios vizinhos.
            </p>
          )}
          {heatGranularities.includes("pharmacy") && (
            <p className="text-[10px] text-muted-foreground mt-1.5 leading-snug border-t pt-1">
              Drogarias: a venda da cidade dividida entre as lojas por estimativa (tamanho da rede + bairro).
              Não temos a venda de cada loja.
            </p>
          )}
        </div>
      )}
        </div>
      )}
    </div>
  );
}
