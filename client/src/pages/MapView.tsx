import { useEffect, useRef, useState } from "react";
import { Map as MapIcon, Layers, Satellite, MapPin } from "lucide-react";
import maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { trpc } from "@/lib/trpc";

const BRAZIL_CENTER: [number, number] = [-49.5, -14.5];
const BRAZIL_ZOOM = 4;

const IBGE_STATES_GEOJSON =
  "https://servicodados.ibge.gov.br/api/v3/malhas/paises/BR?formato=application/vnd.geo+json&qualidade=minima&intrarregiao=UF";

type BaseLayer = "streets" | "satellite";

const BASE_LAYERS: Record<BaseLayer, { tiles: string[]; attribution: string; maxzoom: number }> = {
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

function makeStyle(layer: BaseLayer): maplibregl.StyleSpecification {
  const src = BASE_LAYERS[layer];
  return {
    version: 8,
    sources: {
      basemap: { type: "raster", tiles: src.tiles, tileSize: 256, attribution: src.attribution, maxzoom: src.maxzoom },
    },
    layers: [{ id: "basemap-tiles", type: "raster", source: "basemap", minzoom: 0, maxzoom: src.maxzoom }],
  };
}

const UF_NAMES: Record<string, string> = {
  "11": "RO", "12": "AC", "13": "AM", "14": "RR", "15": "PA", "16": "AP", "17": "TO",
  "21": "MA", "22": "PI", "23": "CE", "24": "RN", "25": "PB", "26": "PE", "27": "AL",
  "28": "SE", "29": "BA",
  "31": "MG", "32": "ES", "33": "RJ", "35": "SP",
  "41": "PR", "42": "SC", "43": "RS",
  "50": "MS", "51": "MT", "52": "GO", "53": "DF",
};

export default function MapView() {
  const mapContainer = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const [selectedState, setSelectedState] = useState<string | null>(null);
  const [baseLayer, setBaseLayer] = useState<BaseLayer>("streets");
  const statesGeoRef = useRef<any>(null);

  const { data: stateData } = trpc.dashboard.summary.useQuery();

  useEffect(() => {
    if (!mapContainer.current || mapRef.current) return;

    const map = new maplibregl.Map({
      container: mapContainer.current,
      style: makeStyle("streets"),
      center: BRAZIL_CENTER,
      zoom: BRAZIL_ZOOM,
      maxBounds: [[-80, -35], [-30, 10]],
    });

    map.addControl(new maplibregl.NavigationControl(), "top-right");

    map.on("load", async () => {
      const geo = await loadStatesGeo();
      addOverlayLayers(map, geo);

      map.on("click", "state-fill", (e) => {
        const uf = e.features?.[0]?.properties?.sigla;
        if (uf) setSelectedState(uf);
      });
      map.on("mouseenter", "state-fill", () => {
        map.getCanvas().style.cursor = "pointer";
      });
      map.on("mouseleave", "state-fill", () => {
        map.getCanvas().style.cursor = "";
      });
    });

    mapRef.current = map;
    return () => { map.remove(); mapRef.current = null; };
  }, []);

  async function loadStatesGeo() {
    if (statesGeoRef.current) return statesGeoRef.current;
    try {
      const res = await fetch(IBGE_STATES_GEOJSON);
      if (!res.ok) throw new Error(`IBGE ${res.status}`);
      const geo = await res.json();
      if (!geo?.features) throw new Error("GeoJSON sem features");
      for (const f of geo.features) {
        const coduf = f.properties?.codarea ?? "";
        if (!f.properties) f.properties = {};
        f.properties.sigla = UF_NAMES[coduf] ?? coduf;
      }
      statesGeoRef.current = geo;
      return geo;
    } catch (err) {
      console.error("Erro ao carregar estados IBGE:", err);
      return null;
    }
  }

  function addOverlayLayers(map: maplibregl.Map, geo: any) {
    if (!geo || map.getSource("states")) return;

    map.addSource("states", { type: "geojson", data: geo });

    map.addLayer({
      id: "state-fill",
      type: "fill",
      source: "states",
      paint: {
        "fill-color": "#F50505",
        "fill-opacity": 0.06,
      },
    });

    map.addLayer({
      id: "state-borders",
      type: "line",
      source: "states",
      paint: {
        "line-color": "#F50505",
        "line-width": 1.8,
        "line-opacity": 0.8,
      },
    });

    // Labels centrais com sigla do estado em vermelho
    const labelFeatures: any[] = [];
    if (Array.isArray(geo.features)) {
      for (const f of geo.features) {
        if (!f?.geometry) continue;
        const center = centroid(f.geometry);
        labelFeatures.push({
          type: "Feature",
          properties: { sigla: f.properties?.sigla ?? "" },
          geometry: { type: "Point", coordinates: center },
        });
      }
    }

    map.addSource("state-labels-src", {
      type: "geojson",
      data: { type: "FeatureCollection", features: labelFeatures },
    });

    map.addLayer({
      id: "state-labels",
      type: "symbol",
      source: "state-labels-src",
      layout: {
        "text-field": ["get", "sigla"],
        "text-size": 14,
        "text-allow-overlap": true,
      },
      paint: {
        "text-color": "#F50505",
        "text-halo-color": "rgba(255,255,255,0.85)",
        "text-halo-width": 2,
      },
    });
  }

  function centroid(geometry: any): [number, number] {
    if (!geometry?.coordinates) return [0, 0];
    const coords: number[][] = [];
    try {
      if (geometry.type === "Polygon") {
        const ring = geometry.coordinates[0];
        if (Array.isArray(ring)) for (const c of ring) coords.push(c);
      } else if (geometry.type === "MultiPolygon") {
        for (const poly of geometry.coordinates) {
          const ring = poly?.[0];
          if (Array.isArray(ring)) for (const c of ring) coords.push(c);
        }
      }
    } catch { /* ignore */ }
    if (coords.length === 0) return [0, 0];
    let sx = 0, sy = 0;
    for (const c of coords) { sx += c[0]; sy += c[1]; }
    return [sx / coords.length, sy / coords.length];
  }

  const toggleBaseLayer = () => {
    const next: BaseLayer = baseLayer === "streets" ? "satellite" : "streets";
    const map = mapRef.current;
    if (!map) return;

    const center = map.getCenter();
    const zoom = map.getZoom();

    map.setStyle(makeStyle(next));
    map.once("style.load", async () => {
      map.setCenter(center);
      map.setZoom(zoom);
      const geo = await loadStatesGeo();
      addOverlayLayers(map, geo);
    });
    setBaseLayer(next);
  };

  return (
    <div>
      <div className="flex items-center justify-between mb-4">
        <h1 className="text-2xl font-bold flex items-center gap-2">
          <MapIcon className="h-6 w-6" />
          Mapa de Cobertura
        </h1>
        {selectedState && (
          <button
            onClick={() => {
              setSelectedState(null);
              mapRef.current?.flyTo({ center: BRAZIL_CENTER, zoom: BRAZIL_ZOOM });
            }}
            className="text-sm px-3 py-1.5 rounded-md border hover:bg-muted transition-colors"
          >
            Voltar ao Brasil
          </button>
        )}
      </div>

      <div className="flex gap-4 h-[calc(100vh-180px)]">
        <div className="flex-1 bg-card border rounded-lg overflow-hidden relative">
          <div ref={mapContainer} className="absolute inset-0" />

          {/* Botão satélite sobre o mapa */}
          <button
            onClick={toggleBaseLayer}
            className="absolute top-3 right-14 z-10 flex items-center gap-1.5 text-sm px-3 py-1.5 rounded-md bg-white/90 dark:bg-black/80 border shadow-sm hover:bg-white dark:hover:bg-black transition-colors"
          >
            {baseLayer === "streets" ? (
              <><Satellite className="h-4 w-4" /> Satélite</>
            ) : (
              <><MapPin className="h-4 w-4" /> Ruas</>
            )}
          </button>
        </div>

        {/* Painel lateral */}
        <div className="w-72 bg-card border rounded-lg p-4 overflow-y-auto hidden lg:block">
          <h2 className="font-semibold mb-3 flex items-center gap-2">
            <Layers className="h-4 w-4" />
            {selectedState ? `Estado: ${selectedState}` : "Visão Nacional"}
          </h2>

          {selectedState ? (
            <div className="space-y-3 text-sm">
              <div className="p-3 bg-muted/50 rounded-md">
                <p className="text-muted-foreground mb-1">Farmácias</p>
                <p className="text-xl font-bold">0</p>
                <p className="text-xs text-muted-foreground mt-1">
                  Importe dados de farmácias para ver cobertura
                </p>
              </div>
              <div className="p-3 bg-muted/50 rounded-md">
                <p className="text-muted-foreground mb-1">Municípios cobertos</p>
                <p className="text-xl font-bold">0 / —</p>
              </div>
            </div>
          ) : (
            <div className="space-y-3 text-sm">
              <div className="p-3 bg-muted/50 rounded-md">
                <p className="text-muted-foreground mb-1">Medicamentos CMED</p>
                <p className="text-xl font-bold">
                  {(stateData?.totalMedications ?? 0).toLocaleString("pt-BR")}
                </p>
              </div>
              <div className="p-3 bg-muted/50 rounded-md">
                <p className="text-muted-foreground mb-1">Farmácias rastreadas</p>
                <p className="text-xl font-bold">
                  {(stateData?.totalPharmacies ?? 0).toLocaleString("pt-BR")}
                </p>
              </div>
              <p className="text-xs text-muted-foreground mt-4">
                Clique em um estado para ver detalhes.
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
