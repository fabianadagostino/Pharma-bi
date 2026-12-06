#!/usr/bin/env node
/**
 * Baixa malha municipal simplificada (IBGE, via geodata-br) para o mapa.
 * Uso: node scripts/fetch-br-municipios-geojson.mjs
 */
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const OUT = join(__dirname, "../client/public/geo/br-municipios.geojson");
const URL =
  "https://raw.githubusercontent.com/tbrugz/geodata-br/master/geojson/geojs-100-mun.json";

console.log("Baixando", URL, "…");
const res = await fetch(URL);
if (!res.ok) throw new Error(`HTTP ${res.status}`);
const raw = await res.json();

const features = (raw.features ?? [])
  .filter((f) => f?.geometry?.type === "Polygon" || f?.geometry?.type === "MultiPolygon")
  .map((f) => {
    const props = f.properties ?? {};
    const cod = String(props.id ?? props.cod ?? "").trim();
    const name = String(props.name ?? props.nome ?? "").trim();
    return {
      type: "Feature",
      properties: { cod, name },
      geometry: f.geometry,
    };
  });

const geo = { type: "FeatureCollection", features };
await mkdir(dirname(OUT), { recursive: true });
await writeFile(OUT, JSON.stringify(geo));
console.log(`Salvo ${features.length} municípios em ${OUT} (${(JSON.stringify(geo).length / 1e6).toFixed(1)} MB JSON)`);