import { Bell } from "lucide-react";
import { trpc } from "@/lib/trpc";

export default function Alerts() {
  const { data, isLoading } = trpc.alerts.list.useQuery();

  return (
    <div className="p-6">
      <h1 className="text-2xl font-bold mb-6 flex items-center gap-2">
        <Bell className="h-6 w-6" />
        Alertas
      </h1>

      {isLoading ? (
        <p className="text-muted-foreground">Carregando...</p>
      ) : data?.items.length === 0 ? (
        <div className="bg-card border rounded-lg p-8 text-center text-muted-foreground">
          <Bell className="h-12 w-12 mx-auto mb-4 opacity-30" />
          <p className="text-lg mb-2">Nenhum alerta ativo</p>
          <p className="text-sm">
            Alertas de ruptura, picos de demanda e mudanças competitivas aparecerão aqui.
          </p>
        </div>
      ) : (
        <div className="bg-card border rounded-lg">
          <p className="p-4 text-sm text-muted-foreground">
            {data?.total ?? 0} alertas
          </p>
        </div>
      )}
    </div>
  );
}
