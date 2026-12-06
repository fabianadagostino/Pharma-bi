import { trpc } from "@/lib/trpc";
import { LayoutDashboard, Pill, Building2, Bell } from "lucide-react";

function StatCard({
  label,
  value,
  icon: Icon,
}: {
  label: string;
  value: string | number;
  icon: React.ComponentType<{ className?: string }>;
}) {
  return (
    <div className="bg-card border rounded-lg p-6">
      <div className="flex items-center gap-3 mb-2">
        <Icon className="h-5 w-5 text-primary" />
        <span className="text-sm text-muted-foreground">{label}</span>
      </div>
      <p className="text-3xl font-bold">{value}</p>
    </div>
  );
}

export default function Dashboard() {
  const { data, isLoading } = trpc.dashboard.summary.useQuery();

  if (isLoading) {
    return (
      <div className="flex items-center justify-center h-64">
        <p className="text-muted-foreground">Carregando...</p>
      </div>
    );
  }

  return (
    <div>
      <h1 className="text-2xl font-bold mb-6 flex items-center gap-2">
        <LayoutDashboard className="h-6 w-6" />
        Dashboard
      </h1>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 mb-8">
        <StatCard label="Medicamentos" value={data?.totalMedications ?? 0} icon={Pill} />
        <StatCard label="Farmácias" value={data?.totalPharmacies ?? 0} icon={Building2} />
        <StatCard label="Alertas ativos" value={data?.activeAlerts ?? 0} icon={Bell} />
        <StatCard
          label="Última atualização"
          value={data?.lastUpdate ? new Date(data.lastUpdate).toLocaleDateString("pt-BR") : "—"}
          icon={LayoutDashboard}
        />
      </div>

      <div className="bg-card border rounded-lg p-8 text-center text-muted-foreground">
        <p className="text-lg mb-2">Importe dados para começar</p>
        <p className="text-sm">
          Use os scripts de ingestão para importar dados do CMED/SNGPC e popule o dashboard.
        </p>
      </div>
    </div>
  );
}
