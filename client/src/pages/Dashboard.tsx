import { trpc } from "@/lib/trpc";
import {
  LayoutDashboard,
  Pill,
  Building2,
  Bell,
  Clock,
} from "lucide-react";
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  PieChart,
  Pie,
  Cell,
  Legend,
} from "recharts";

const CATEGORY_LABELS: Record<string, string> = {
  generic: "Genérico",
  similar: "Similar",
  new: "Novo",
  biological: "Biológico",
  specific: "Específico",
  phytotherapic: "Fitoterápico",
  radiopharmaceutical: "Radiofármaco",
  advanced_therapy: "Terapia Avançada",
};

const PIE_COLORS = [
  "hsl(0, 98%, 48%)",    // primary red
  "hsl(0, 100%, 40%)",   // darker red
  "hsl(0, 0%, 40%)",     // gray
  "hsl(0, 0%, 55%)",
  "hsl(0, 0%, 65%)",
  "hsl(0, 0%, 75%)",
  "hsl(15, 90%, 50%)",
  "hsl(30, 80%, 50%)",
];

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
      <p className="text-3xl font-bold">
        {typeof value === "number" ? value.toLocaleString("pt-BR") : value}
      </p>
    </div>
  );
}

export default function Dashboard() {
  const { data: summary, isLoading } = trpc.dashboard.summary.useQuery();
  const { data: categories } = trpc.dashboard.topCategories.useQuery();
  const { data: manufacturers } = trpc.dashboard.topManufacturers.useQuery();

  if (isLoading) {
    return (
      <div className="flex items-center justify-center h-64">
        <p className="text-muted-foreground">Carregando...</p>
      </div>
    );
  }

  const pieData = (categories ?? []).map((c: { category: string | null; total: number }) => ({
    name: CATEGORY_LABELS[c.category ?? ""] ?? c.category ?? "Outros",
    value: c.total,
  }));

  const barData = (manufacturers ?? []).map((m: { manufacturer: string; total: number }) => ({
    name: m.manufacturer.length > 25 ? m.manufacturer.substring(0, 22) + "..." : m.manufacturer,
    total: m.total,
  }));

  return (
    <div className="p-6">
      <h1 className="text-2xl font-bold mb-6 flex items-center gap-2">
        <LayoutDashboard className="h-6 w-6" />
        Dashboard
      </h1>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 mb-8">
        <StatCard label="Medicamentos" value={summary?.totalMedications ?? 0} icon={Pill} />
        <StatCard label="Farmácias" value={summary?.totalPharmacies ?? 0} icon={Building2} />
        <StatCard label="Alertas" value={summary?.activeAlerts ?? 0} icon={Bell} />
        <StatCard
          label="Atualizado em"
          value={
            summary?.lastUpdate
              ? new Date(summary.lastUpdate).toLocaleDateString("pt-BR")
              : "—"
          }
          icon={Clock}
        />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Categorias (pizza) */}
        <div className="bg-card border rounded-lg p-6">
          <h2 className="text-lg font-semibold mb-4">Distribuição por Categoria</h2>
          {pieData.length > 0 ? (
            <ResponsiveContainer width="100%" height={300}>
              <PieChart>
                <Pie
                  data={pieData}
                  cx="50%"
                  cy="50%"
                  innerRadius={60}
                  outerRadius={110}
                  paddingAngle={2}
                  dataKey="value"
                  nameKey="name"
                >
                  {pieData.map((_: unknown, i: number) => (
                    <Cell key={i} fill={PIE_COLORS[i % PIE_COLORS.length]} />
                  ))}
                </Pie>
                <Legend />
                <Tooltip
                  formatter={(value) => Number(value).toLocaleString("pt-BR")}
                />
              </PieChart>
            </ResponsiveContainer>
          ) : (
            <p className="text-muted-foreground text-sm">Sem dados</p>
          )}
        </div>

        {/* Top fabricantes (barras) */}
        <div className="bg-card border rounded-lg p-6">
          <h2 className="text-lg font-semibold mb-4">Top 10 Fabricantes</h2>
          {barData.length > 0 ? (
            <ResponsiveContainer width="100%" height={300}>
              <BarChart
                data={barData}
                layout="vertical"
                margin={{ left: 10, right: 20 }}
              >
                <CartesianGrid strokeDasharray="3 3" horizontal={false} />
                <XAxis type="number" />
                <YAxis
                  type="category"
                  dataKey="name"
                  width={160}
                  tick={{ fontSize: 11 }}
                />
                <Tooltip
                  formatter={(value) => Number(value).toLocaleString("pt-BR")}
                />
                <Bar
                  dataKey="total"
                  fill="hsl(0, 98%, 48%)"
                  radius={[0, 4, 4, 0]}
                />
              </BarChart>
            </ResponsiveContainer>
          ) : (
            <p className="text-muted-foreground text-sm">Sem dados</p>
          )}
        </div>
      </div>
    </div>
  );
}
