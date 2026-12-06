import { Pill } from "lucide-react";
import { trpc } from "@/lib/trpc";

export default function Medications() {
  const { data, isLoading } = trpc.medications.list.useQuery();

  return (
    <div>
      <h1 className="text-2xl font-bold mb-6 flex items-center gap-2">
        <Pill className="h-6 w-6" />
        Medicamentos
      </h1>

      {isLoading ? (
        <p className="text-muted-foreground">Carregando...</p>
      ) : data?.items.length === 0 ? (
        <div className="bg-card border rounded-lg p-8 text-center text-muted-foreground">
          <Pill className="h-12 w-12 mx-auto mb-4 opacity-30" />
          <p className="text-lg mb-2">Nenhum medicamento cadastrado</p>
          <p className="text-sm">
            Importe a tabela CMED da ANVISA para popular o catálogo de medicamentos.
          </p>
        </div>
      ) : (
        <div className="bg-card border rounded-lg">
          <p className="p-4 text-sm text-muted-foreground">
            {data?.total ?? 0} medicamentos encontrados
          </p>
        </div>
      )}
    </div>
  );
}
