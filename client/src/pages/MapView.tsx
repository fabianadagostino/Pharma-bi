import { useEffect, useRef, useState, useCallback } from "react";
import { Map as MapIcon, Layers, Satellite, MapPin } from "lucide-react";
import maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { trpc } from "@/lib/trpc";

const BRAZIL_CENTER: [number, number] = [-49.5, -14.5];
const BRAZIL_ZOOM = 3.1;

type BaseLayer = "streets" | "satellite";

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
  _munCache = await res.json();
  return _munCache;
}

const ALL_OVERLAY_LAYERS = ["state-labels", "state-borders", "state-fill", "mun-borders"];
const ALL_OVERLAY_SOURCES = ["state-labels-src", "states", "municipios"];

function clearOverlays(map: maplibregl.Map) {
  for (const id of ALL_OVERLAY_LAYERS) {
    try { if (map.getLayer(id)) map.removeLayer(id); } catch { /* noop */ }
  }
  for (const id of ALL_OVERLAY_SOURCES) {
    try { if (map.getSource(id)) map.removeSource(id); } catch { /* noop */ }
  }
}

function addAllOverlays(map: maplibregl.Map, stateGeo: any, munGeo: any, base: BaseLayer) {
  clearOverlays(map);

  const color = base === "satellite" ? "#ffffff" : "#dc2626";

  if (stateGeo?.features) {
    map.addSource("states", { type: "geojson", data: stateGeo });

    map.addLayer({
      id: "state-fill",
      type: "fill",
      source: "states",
      paint: { "fill-color": color, "fill-opacity": 0.03 },
    });

    map.addLayer({
      id: "state-borders",
      type: "line",
      source: "states",
      paint: { "line-color": color, "line-width": 1.8, "line-opacity": 0.9 },
    });

    const labelFeatures = stateGeo.features
      .filter((f: any) => f?.geometry)
      .map((f: any) => ({
        type: "Feature",
        properties: { sigla: f.properties?.sigla ?? "" },
        geometry: { type: "Point", coordinates: centroid(f.geometry) },
      }));

    map.addSource("state-labels-src", {
      type: "geojson",
      data: { type: "FeatureCollection", features: labelFeatures },
    });

    map.addLayer({
      id: "state-labels",
      type: "symbol",
      source: "state-labels-src",
      layout: { "text-field": ["get", "sigla"], "text-size": 14, "text-allow-overlap": true },
      paint: { "text-color": color },
    });
  }

  if (munGeo?.features) {
    map.addSource("municipios", { type: "geojson", data: munGeo });
    map.addLayer({
      id: "mun-borders",
      type: "line",
      source: "municipios",
      minzoom: 5,
      paint: { "line-color": color, "line-width": 0.6, "line-opacity": 0.7 },
    });
  }
}

export default function MapView() {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const [selectedState, setSelectedState] = useState<string | null>(null);
  const [baseLayer, setBaseLayer] = useState<BaseLayer>("satellite");

  const { data: stateData } = trpc.dashboard.summary.useQuery();

  const baseLayerRef = useRef<BaseLayer>("satellite");
  baseLayerRef.current = baseLayer;
  const geoRef = useRef<{ states: any; mun: any }>({ states: null, mun: null });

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
      zoom: BRAZIL_ZOOM,
      maxBounds: [[-80, -35], [-30, 10]],
    });

    map.addControl(new maplibregl.NavigationControl(), "top-right");

    map.on("load", async () => {
      const [states, mun] = await Promise.all([loadGeo(), loadMunicipios()]);
      geoRef.current = { states, mun };
      addAllOverlays(map, states, mun, baseLayerRef.current);

      map.on("click", "state-fill", (e) => {
        const uf = e.features?.[0]?.properties?.sigla;
        if (uf) setSelectedState(uf);
      });
      map.on("mouseenter", "state-fill", () => { map.getCanvas().style.cursor = "pointer"; });
      map.on("mouseleave", "state-fill", () => { map.getCanvas().style.cursor = ""; });
    });

    mapRef.current = map;
    return () => { map.remove(); mapRef.current = null; };
  }, [applyNow]);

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
    try {
      map.setPaintProperty("state-borders", "line-color", color);
      map.setPaintProperty("state-fill", "fill-color", color);
      map.setPaintProperty("state-labels", "text-color", color);
      map.setPaintProperty("mun-borders", "line-color", color);
    } catch { /* layers may not exist yet */ }
  };

  return (
    <div className="relative h-full">
      {/* Mapa ocupa tudo */}
      <div ref={containerRef} className="absolute inset-0" />

      {/* Info bar sobre o mapa, alinhada com o header */}
      <div className="absolute top-0 left-0 right-0 z-10 flex items-center justify-between h-14 px-4 bg-white dark:bg-card border-b">
        <div className="flex items-center gap-4">
          <h1 className="text-lg font-bold flex items-center gap-2 text-red-600">
            <MapIcon className="h-5 w-5" />
            Mapa de Cobertura
          </h1>
          <div className="flex items-center gap-3 text-sm">
            <Layers className="h-4 w-4 text-muted-foreground" />
            <span className="font-semibold">{selectedState ? `Estado: ${selectedState}` : "Visão Nacional"}</span>
            <span className="text-muted-foreground">|</span>
            <span className="text-muted-foreground">
              {(stateData?.totalMedications ?? 0).toLocaleString("pt-BR")} medicamentos
            </span>
            <span className="text-muted-foreground">·</span>
            <span className="text-muted-foreground">
              {(stateData?.totalPharmacies ?? 0).toLocaleString("pt-BR")} farmácias
            </span>
          </div>
        </div>
        {selectedState && (
          <button
            onClick={() => {
              setSelectedState(null);
              mapRef.current?.flyTo({ center: BRAZIL_CENTER, zoom: BRAZIL_ZOOM });
            }}
            className="text-sm px-3 py-1.5 rounded-md border bg-white/90 dark:bg-black/80 hover:bg-white dark:hover:bg-black transition-colors"
          >
            Voltar ao Brasil
          </button>
        )}
      </div>

      {/* Botão de alternar base */}
      <button
        onClick={toggleBase}
        className="absolute top-[4.5rem] right-3 z-10 flex items-center gap-1.5 text-sm px-3 py-1.5 rounded-md bg-white/90 dark:bg-black/80 border shadow-sm hover:bg-white dark:hover:bg-black transition-colors"
      >
        {baseLayer === "streets" ? (
          <><Satellite className="h-4 w-4" /> Satélite</>
        ) : (
          <><MapPin className="h-4 w-4" /> Ruas</>
        )}
      </button>
    </div>
  );
}
