import { Map as MapIcon } from "lucide-react";

export default function MapView() {
  return (
    <div>
      <h1 className="text-2xl font-bold mb-6 flex items-center gap-2">
        <MapIcon className="h-6 w-6" />
        Mapa de Disponibilidade
      </h1>

      <div className="bg-card border rounded-lg overflow-hidden" style={{ height: "calc(100vh - 200px)" }}>
        <div className="flex items-center justify-center h-full text-muted-foreground">
          <div className="text-center">
            <MapIcon className="h-16 w-16 mx-auto mb-4 opacity-30" />
            <p className="text-lg mb-2">Mapa de calor</p>
            <p className="text-sm">
              O mapa interativo com heatmap de disponibilidade será renderizado aqui.
              <br />
              Integração com MapLibre GL + geometrias municipais do IBGE.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
