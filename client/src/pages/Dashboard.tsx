import { trpc } from "@/lib/trpc";
import {
  LayoutDashboard,
  Pill,
  Building2,
  Bell,
  Clock,
  TrendingUp,
  TrendingDown,
  Minus,
  MapPin,
  Database,
  AlertTriangle,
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
  LineChart,
  Line,
  Area,
  AreaChart,
} from "recharts";
import { Link } from "wouter";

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
  "hsl(0, 98%, 48%)",
  "hsl(0, 100%, 40%)",
  "hsl(0, 0%, 40%)",
  "hsl(0, 0%, 55%)",
  "hsl(0, 0%, 65%)",
  "hsl(0, 0%, 75%)",
  "hsl(15, 90%, 50%)",
  "hsl(30, 80%, 50%)",
];

const ALERT_TYPE_LABELS: Record<string, string> = {
  demand_spike: "Alta de demanda",
  demand_drop: "Queda de demanda",
  stockout_predicted: "Risco de ruptura",
  competitor_gain: "Concorrente em alta",
  price_change: "Mudança de preço",
};

const SEVERITY_COLORS: Record<string, string> = {
  critical: "hsl(0, 98%, 40%)",
  high: "hsl(20, 90%, 48%)",
  medium: "hsl(40, 90%, 50%)",
  low: "hsl(220, 60%, 55%)",
};

function fmt(n: number) {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(0)}K`;
  return n.toLocaleString("pt-BR");
}

function formatYearMonth(ym: string) {
  if (!ym || ym.length < 6) return ym;
  const months = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
  const m = parseInt(ym.slice(4, 6), 10);
  return `${months[m - 1]}/${ym.slice(2, 4)}`;
}

function StatCard({
  label,
  value,
  sub,
  icon: Icon,
  trend,
}: {
  label: string;
  value: string | number;
  sub?: string;
  icon: React.ComponentType<{ className?: string }>;
  trend?: "up" | "down" | "neutral";
}) {
  return (
    <div className="bg-card border rounded-lg p-5">
      <div className="flex items-center gap-2 mb-1">
        <Icon className="h-4 w-4 text-primary" />
        <span className="text-xs text-muted-foreground font-medium uppercase tracking-wide">{label}</span>
      </div>
      <p className="text-3xl font-bold tabular-nums mt-1">
        {typeof value === "number" ? fmt(value) : value}
      </p>
      {(sub || trend) && (
        <div className="flex items-center gap-1 mt-1">
          {trend === "up" && <TrendingUp className="h-3.5 w-3.5 text-green-600" />}
          {trend === "down" && <TrendingDown className="h-3.5 w-3.5 text-red-500" />}
          {trend === "neutral" && <Minus className="h-3.5 w-3.5 text-muted-foreground" />}
          {sub && <span className="text-xs text-muted-foreground">{sub}</span>}
        </div>
      )}
    </div>
  );
}

export default function Dashboard() {
  const { data: summary, isLoading } = trpc.dashboard.summary.useQuery();
  const { data: categories } = trpc.dashboard.topCategories.useQuery();
  const { data: manufacturers } = trpc.dashboard.topManufacturers.useQuery();
  const { data: monthlyTrend } = trpc.dashboard.monthlyTrend.useQuery();
  const { data: topIngredients } = trpc.dashboard.topIngredients.useQuery();
  const { data: alertsSummary } = trpc.dashboard.alertsSummary.useQuery();
  const { data: topStates } = trpc.dashboard.topStates.useQuery();
  const { data: topMovers } = trpc.pricing.topMovers.useQuery({ limit: 10 });
  const { data: topOpportunities } = trpc.dashboard.topOpportunities.useQuery();

  if (isLoading) {
    return (
      <div className="flex items-center justify-center h-64">
        <p className="text-muted-foreground">Carregando…</p>
      </div>
    );
  }

  const pieData = (categories ?? []).map((c) => ({
    name: CATEGORY_LABELS[c.category ?? ""] ?? c.category ?? "Outros",
    value: c.total,
  }));

  const barData = (manufacturers ?? []).map((m) => ({
    name: m.manufacturer.length > 25 ? m.manufacturer.substring(0, 22) + "…" : m.manufacturer,
    total: m.total,
  }));

  const trendData = (monthlyTrend ?? []).map((r) => ({
    month: formatYearMonth(r.yearMonth),
    units: r.units,
    municipalities: r.municipalities,
  }));

  const ingredientData = (topIngredients ?? []).slice(0, 12).map((r) => ({
    name: r.activeIngredient.length > 22 ? r.activeIngredient.slice(0, 20) + "…" : r.activeIngredient,
    units: r.units,
  }));

  const statesData = (topStates ?? []).map((r) => ({
    state: r.state,
    units: r.current_units,
    pct: r.pct_change,
  }));

  const sngpc = summary?.sngpc;
  const hasTrend = trendData.length >= 2;
  const lastTrend = hasTrend ? trendData[trendData.length - 1] : null;
  const prevTrend = hasTrend ? trendData[trendData.length - 2] : null;
  const momPct = lastTrend && prevTrend && prevTrend.units > 0
    ? (((lastTrend.units / prevTrend.units) - 1) * 100).toFixed(1)
    : null;

  return (
    <div className="p-6 space-y-6 max-w-[1400px]">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold flex items-center gap-2">
          <LayoutDashboard className="h-6 w-6" />
          Dashboard
        </h1>
        {sngpc?.latestMonth && (
          <span className="text-xs text-muted-foreground">
            SNGPC ref. {formatYearMonth(sngpc.latestMonth)} ·{" "}
            {sngpc.monthsCovered} {sngpc.monthsCovered === 1 ? "mês" : "meses"} de histórico
          </span>
        )}
      </div>

      {/* KPIs principais */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        <StatCard
          label="Medicamentos"
          value={summary?.totalMedications ?? 0}
          sub="cadastro CMED"
          icon={Pill}
        />
        <StatCard
          label="Farmácias"
          value={summary?.totalPharmacies ?? 0}
          sub="CNES cadastradas"
          icon={Building2}
        />
        <StatCard
          label="Alertas abertos"
          value={summary?.activeAlerts ?? 0}
          sub="não reconhecidos"
          icon={Bell}
          trend={summary && summary.activeAlerts > 0 ? "down" : "neutral"}
        />
        <StatCard
          label="Unidades SNGPC"
          value={sngpc?.totalUnits ?? 0}
          sub="histórico total"
          icon={TrendingUp}
          trend={momPct ? (parseFloat(momPct) > 0 ? "up" : "down") : "neutral"}
        />
        <StatCard
          label="Municípios SNGPC"
          value={sngpc?.municipalitiesCovered ?? 0}
          sub="com dados"
          icon={MapPin}
        />
        <StatCard
          label="Princípios ativos"
          value={sngpc?.activeIngredients ?? 0}
          sub="monitorados"
          icon={Database}
        />
      </div>

      {/* Alerta de dados insuficientes */}
      {sngpc && sngpc.monthsCovered < 3 && (
        <div className="rounded-md bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 px-4 py-3 text-sm text-amber-800 dark:text-amber-300 flex items-start gap-2">
          <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" />
          <div>
            <strong>Histórico limitado:</strong> apenas {sngpc.monthsCovered} {sngpc.monthsCovered === 1 ? "mês" : "meses"} de SNGPC importado.
            Execute <code className="font-mono text-xs">node scripts/import-sngpc-history.mjs</code> para importar 18 meses automaticamente.
            Tendências e alertas melhoram com mais histórico.
          </div>
        </div>
      )}

      {/* Tendência mensal + alertas */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {/* Tendência mensal */}
        <div className="lg:col-span-2 bg-card border rounded-lg p-5">
          <div className="flex items-center justify-between mb-1">
            <h2 className="text-sm font-semibold">Tendência mensal SNGPC (unidades totais)</h2>
            {momPct && (
              <span className={`text-xs font-semibold tabular-nums ${parseFloat(momPct) > 0 ? "text-green-600" : "text-red-500"}`}>
                {parseFloat(momPct) > 0 ? "▲" : "▼"} {Math.abs(parseFloat(momPct))}% vs mês anterior
              </span>
            )}
          </div>
          {trendData.length > 0 ? (
            <ResponsiveContainer width="100%" height={200}>
              <AreaChart data={trendData} margin={{ left: 0, right: 8, top: 8, bottom: 0 }}>
                <defs>
                  <linearGradient id="unitsGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="hsl(0,98%,48%)" stopOpacity={0.2} />
                    <stop offset="95%" stopColor="hsl(0,98%,48%)" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" opacity={0.3} />
                <XAxis dataKey="month" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} tickFormatter={(v) => fmt(v)} width={52} />
                <Tooltip formatter={(v) => [Number(v).toLocaleString("pt-BR") + " un.", "Unidades"]} />
                <Area
                  type="monotone"
                  dataKey="units"
                  stroke="hsl(0,98%,48%)"
                  fill="url(#unitsGrad)"
                  strokeWidth={2}
                  dot={trendData.length <= 6}
                />
              </AreaChart>
            </ResponsiveContainer>
          ) : (
            <div className="h-[200px] flex items-center justify-center text-sm text-muted-foreground">
              Sem dados de tendência. Importe mais meses do SNGPC.
            </div>
          )}
        </div>

        {/* Alertas abertos */}
        <div className="bg-card border rounded-lg p-5">
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-sm font-semibold">Alertas abertos</h2>
            <Link href="/alerts" className="text-xs text-primary hover:underline">Ver todos →</Link>
          </div>
          {(alertsSummary ?? []).length > 0 ? (
            <div className="space-y-2 overflow-y-auto max-h-[220px]">
              {(alertsSummary ?? []).map((a, i) => (
                <div key={i} className="flex items-center justify-between gap-2 text-sm">
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className="w-2 h-2 rounded-full shrink-0"
                      style={{ background: SEVERITY_COLORS[a.severity] ?? "#999" }}
                    />
                    <span className="truncate text-xs">
                      {ALERT_TYPE_LABELS[a.type] ?? a.type}
                    </span>
                  </div>
                  <span className="text-xs font-semibold tabular-nums shrink-0">{a.cnt.toLocaleString("pt-BR")}</span>
                </div>
              ))}
            </div>
          ) : (
            <div className="h-[180px] flex flex-col items-center justify-center gap-2 text-sm text-muted-foreground">
              <Bell className="h-8 w-8 opacity-20" />
              <span>Sem alertas abertos</span>
              {(!sngpc || sngpc.monthsCovered < 2) && (
                <span className="text-xs text-center">Alertas gerados automaticamente com 2+ meses de SNGPC</span>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Top ingredientes + estados */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Top princípios ativos no mês mais recente */}
        <div className="bg-card border rounded-lg p-5">
          <h2 className="text-sm font-semibold mb-3">
            Top 12 princípios ativos
            {sngpc?.latestMonth && <span className="text-xs text-muted-foreground font-normal ml-1">({formatYearMonth(sngpc.latestMonth)})</span>}
          </h2>
          {ingredientData.length > 0 ? (
            <ResponsiveContainer width="100%" height={260}>
              <BarChart data={ingredientData} layout="vertical" margin={{ left: 8, right: 16 }}>
                <CartesianGrid strokeDasharray="3 3" horizontal={false} />
                <XAxis type="number" tick={{ fontSize: 10 }} tickFormatter={fmt} />
                <YAxis type="category" dataKey="name" width={150} tick={{ fontSize: 10 }} />
                <Tooltip formatter={(v) => [Number(v).toLocaleString("pt-BR") + " un.", "Unidades"]} />
                <Bar dataKey="units" fill="hsl(0,98%,48%)" radius={[0, 3, 3, 0]} />
              </BarChart>
            </ResponsiveContainer>
          ) : (
            <p className="text-sm text-muted-foreground">Sem dados SNGPC.</p>
          )}
        </div>

        {/* Top estados por volume */}
        <div className="bg-card border rounded-lg p-5">
          <h2 className="text-sm font-semibold mb-3">Top estados por volume</h2>
          {statesData.length > 0 ? (
            <ResponsiveContainer width="100%" height={260}>
              <BarChart data={statesData} layout="vertical" margin={{ left: 8, right: 32 }}>
                <CartesianGrid strokeDasharray="3 3" horizontal={false} />
                <XAxis type="number" tick={{ fontSize: 10 }} tickFormatter={fmt} />
                <YAxis type="category" dataKey="state" width={30} tick={{ fontSize: 11 }} />
                <Tooltip
                  formatter={(v, _n, props) => {
                    const pct = props.payload?.pct;
                    return [
                      `${Number(v).toLocaleString("pt-BR")} un.${pct != null ? ` (${pct > 0 ? "▲" : "▼"} ${Math.abs(pct)}% MoM)` : ""}`,
                      "Unidades",
                    ];
                  }}
                />
                <Bar dataKey="units" radius={[0, 3, 3, 0]}>
                  {statesData.map((entry, i) => (
                    <Cell
                      key={i}
                      fill={
                        entry.pct != null && entry.pct > 10
                          ? "hsl(152,45%,38%)"
                          : entry.pct != null && entry.pct < -10
                            ? "hsl(0,98%,48%)"
                            : "hsl(0,0%,50%)"
                      }
                    />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          ) : (
            <p className="text-sm text-muted-foreground">Sem dados.</p>
          )}
        </div>
      </div>

      {/* Top Movers — crescimento e queda mês a mês */}
      {topMovers && (topMovers.gainers.length > 0 || topMovers.losers.length > 0) && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="bg-card border rounded-lg p-5">
            <h2 className="text-sm font-semibold mb-1 flex items-center gap-1.5">
              <TrendingUp className="h-4 w-4 text-green-600" />
              Maior crescimento (MoM)
              {topMovers.currentMonth && (
                <span className="text-xs text-muted-foreground font-normal ml-auto">
                  {topMovers.prevMonth?.slice(4)}/{topMovers.prevMonth?.slice(0,4)} → {topMovers.currentMonth.slice(4)}/{topMovers.currentMonth.slice(0,4)}
                </span>
              )}
            </h2>
            <div className="mt-2 space-y-1">
              {topMovers.gainers.slice(0, 8).map((r) => (
                <div key={r.activeIngredient} className="flex items-center gap-2 text-xs py-0.5">
                  <span className="flex-1 truncate font-medium">{r.activeIngredient}</span>
                  <span className="tabular-nums text-green-600 font-semibold">+{r.momPct.toFixed(1)}%</span>
                  <span className="tabular-nums text-muted-foreground w-20 text-right">{r.currentUnits.toLocaleString("pt-BR")} un.</span>
                </div>
              ))}
            </div>
          </div>
          <div className="bg-card border rounded-lg p-5">
            <h2 className="text-sm font-semibold mb-1 flex items-center gap-1.5">
              <TrendingDown className="h-4 w-4 text-red-600" />
              Maior queda (MoM)
            </h2>
            <div className="mt-2 space-y-1">
              {topMovers.losers.slice(0, 8).map((r) => (
                <div key={r.activeIngredient} className="flex items-center gap-2 text-xs py-0.5">
                  <span className="flex-1 truncate font-medium">{r.activeIngredient}</span>
                  <span className="tabular-nums text-red-600 font-semibold">{r.momPct.toFixed(1)}%</span>
                  <span className="tabular-nums text-muted-foreground w-20 text-right">{r.currentUnits.toLocaleString("pt-BR")} un.</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Categorias e fabricantes */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="bg-card border rounded-lg p-5">
          <h2 className="text-sm font-semibold mb-3">Distribuição por Categoria (CMED)</h2>
          {pieData.length > 0 ? (
            <ResponsiveContainer width="100%" height={260}>
              <PieChart>
                <Pie
                  data={pieData}
                  cx="50%"
                  cy="50%"
                  innerRadius={55}
                  outerRadius={95}
                  paddingAngle={2}
                  dataKey="value"
                  nameKey="name"
                >
                  {pieData.map((_, i) => <Cell key={i} fill={PIE_COLORS[i % PIE_COLORS.length]} />)}
                </Pie>
                <Legend />
                <Tooltip formatter={(v) => Number(v).toLocaleString("pt-BR")} />
              </PieChart>
            </ResponsiveContainer>
          ) : (
            <p className="text-sm text-muted-foreground">Sem dados</p>
          )}
        </div>

        <div className="bg-card border rounded-lg p-5">
          <h2 className="text-sm font-semibold mb-3">Top 10 Fabricantes (CMED)</h2>
          {barData.length > 0 ? (
            <ResponsiveContainer width="100%" height={260}>
              <BarChart data={barData} layout="vertical" margin={{ left: 10, right: 20 }}>
                <CartesianGrid strokeDasharray="3 3" horizontal={false} />
                <XAxis type="number" />
                <YAxis type="category" dataKey="name" width={160} tick={{ fontSize: 11 }} />
                <Tooltip formatter={(v) => Number(v).toLocaleString("pt-BR")} />
                <Bar dataKey="total" fill="hsl(0,98%,48%)" radius={[0, 4, 4, 0]} />
              </BarChart>
            </ResponsiveContainer>
          ) : (
            <p className="text-sm text-muted-foreground">Sem dados</p>
          )}
        </div>
      </div>

      {/* Top oportunidades competitivas */}
      {topOpportunities && topOpportunities.length > 0 && (
        <div className="bg-card border rounded-lg p-5">
          <h2 className="text-sm font-semibold mb-1 flex items-center gap-1.5">
            <TrendingUp className="h-4 w-4 text-amber-500" />
            Melhores oportunidades competitivas
            <span className="text-xs font-normal text-muted-foreground ml-1">
              alto volume SNGPC + alta dispersão de preço CMED
            </span>
          </h2>
          <div className="mt-3 space-y-1">
            {topOpportunities.map((r) => (
              <div key={r.activeIngredient} className="flex items-center gap-2 text-xs py-0.5">
                <span className="flex-1 truncate font-medium">{r.activeIngredient}</span>
                <span className="tabular-nums text-amber-600 font-semibold">{r.dispersionPct.toFixed(0)}% disp.</span>
                <span className="tabular-nums text-muted-foreground w-20 text-right">{r.totalUnits.toLocaleString("pt-BR")} un.</span>
                <span className="text-muted-foreground">·</span>
                <a
                  href={`/precos?search=${encodeURIComponent(r.activeIngredient)}`}
                  className="text-blue-600 hover:underline"
                >
                  Ver →
                </a>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
