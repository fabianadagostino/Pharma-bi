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
import { useCallback, useState } from "react";
import { PageInfoButton, PageInfoPanel, PageInfoSection } from "@/components/PageInfo";
import { abrevFabricante } from "@/lib/fabricante";

/** Painel "Como a página funciona" do Dashboard. */
function DashboardInfo({ onClose }: { onClose: () => void }) {
  return (
    <PageInfoPanel title="Como a página funciona" onClose={onClose}>
      <p className="text-foreground/90 leading-relaxed">
        Um resumo do mercado em uma tela. A <strong className="font-medium text-foreground">venda</strong> vem do
        SNGPC (ANVISA): unidades que saíram da drogaria para o paciente (sell-out), por cidade e mês. Cobre só
        controlados e antibióticos. Não é estoque.
      </p>
      <PageInfoSection title="Cartões do topo">
        <p><strong className="font-medium text-foreground">Medicamentos:</strong> apresentações na tabela de preços CMED.</p>
        <p><strong className="font-medium text-foreground">Drogarias:</strong> estabelecimentos cadastrados no CNES.</p>
        <p><strong className="font-medium text-foreground">Alertas abertos:</strong> alertas ainda não marcados como lidos.</p>
        <p><strong className="font-medium text-foreground">Unidades SNGPC:</strong> total de unidades vendidas em todo o histórico importado.</p>
        <p><strong className="font-medium text-foreground">Municípios e princípios ativos:</strong> quantos aparecem com venda registrada.</p>
      </PageInfoSection>
      <PageInfoSection title="Alertas por tipo">
        <p>Quantos alertas abertos existem de cada tipo e gravidade. Detalhes e regras na página Alertas.</p>
      </PageInfoSection>
      <PageInfoSection title="Top princípios ativos e estados">
        <p>Os que mais venderam no mês de referência mostrado no topo da página.</p>
      </PageInfoSection>
      <PageInfoSection title="Maior crescimento e maior queda">
        <p>Variação da venda de cada princípio ativo em relação ao mês anterior (MoM = mês contra mês).</p>
      </PageInfoSection>
      <PageInfoSection title="Categorias e fabricantes (CMED)">
        <p>Quantas apresentações cada categoria e cada fabricante têm na tabela CMED. É tamanho de portfólio, não venda.</p>
      </PageInfoSection>
      <PageInfoSection title="Melhores oportunidades competitivas">
        <p>
          Princípios ativos que vendem muito e têm grande diferença de preço entre fabricantes, comparando a mesma
          apresentação (mesma dose, forma e quantidade). Muita diferença de preço indica espaço para competir por preço.
        </p>
      </PageInfoSection>
      <PageInfoSection title="Tendência mensal">
        <p>Total de unidades vendidas por mês. Meses ainda incompletos na fonte da ANVISA não aparecem; o mês de referência é o último mês completo.</p>
      </PageInfoSection>
    </PageInfoPanel>
  );
}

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

function abrevIngrediente(name: string): string {
  const s = name.trim().toUpperCase()
    .replace(/^(CLORIDRATO|OXALATO|SULFATO|FOSFATO|TARTARATO|MALEATO|FUMARATO|BROMIDRATO|BENZOATO|ACETATO|NITRATO|CARBONATO|CITRATO|LACTATO|VALERATO|DECANOATO|HEMIFUMARATO|UNDECILATO|ENANTATO|ESTEARATO|GLUCONATO|SUCCINATO) DE /i, "")
    .replace(/^(ACIDO|ÁCIDO) /i, "")
    .trim();
  return s || name.trim().toUpperCase();
}

function HBarList({ data, color = "hsl(0,98%,48%)" }: {
  data: { label: string; value: number; fullLabel?: string; color?: string; sub?: string }[];
  color?: string;
}) {
  const max = Math.max(...data.map((d) => d.value), 1);
  return (
    <div className="space-y-2">
      {data.map((d, i) => (
        <div key={i} title={d.fullLabel ?? d.label}>
          <div className="flex items-baseline justify-between gap-2 text-xs mb-0.5">
            <span className="font-medium">{d.label}</span>
            <span className="tabular-nums text-muted-foreground whitespace-nowrap">
              {fmt(d.value)}{d.sub ? <span className="ml-1 text-[10px]">{d.sub}</span> : null}
            </span>
          </div>
          <div className="w-full h-2 rounded-sm overflow-hidden bg-muted/30">
            <div
              className="h-full rounded-sm transition-[width]"
              style={{ width: `${(d.value / max) * 100}%`, backgroundColor: d.color ?? color, minWidth: 4 }}
            />
          </div>
        </div>
      ))}
    </div>
  );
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
    <div className="bg-card border rounded-lg px-3 py-2">
      <div className="flex items-center gap-1.5">
        <Icon className="h-3.5 w-3.5 text-primary" />
        <span className="text-[10px] text-muted-foreground font-medium uppercase tracking-wide truncate">{label}</span>
      </div>
      <p className="text-xl font-bold tabular-nums leading-tight">
        {typeof value === "number" ? fmt(value) : value}
      </p>
      {(sub || trend) && (
        <div className="flex items-center gap-1">
          {trend === "up" && <TrendingUp className="h-3 w-3 text-green-600" />}
          {trend === "down" && <TrendingDown className="h-3 w-3 text-red-500" />}
          {trend === "neutral" && <Minus className="h-3 w-3 text-muted-foreground" />}
          {sub && <span className="text-[10px] text-muted-foreground truncate">{sub}</span>}
        </div>
      )}
    </div>
  );
}

export default function Dashboard() {
  const [showInfo, setShowInfo] = useState(false);
  const closeInfo = useCallback(() => setShowInfo(false), []);
  const { data: summary, isLoading } = trpc.dashboard.summary.useQuery();
  const { data: categories } = trpc.dashboard.topCategories.useQuery();
  const { data: manufacturers } = trpc.dashboard.topManufacturers.useQuery();
  const { data: monthlyTrend } = trpc.dashboard.monthlyTrend.useQuery();
  const { data: topIngredients } = trpc.dashboard.topIngredients.useQuery();
  const { data: alertsSummary } = trpc.dashboard.alertsSummary.useQuery();
  // Um item por tipo de alerta (total + quantos são críticos), em vez de um por tipo × gravidade.
  const alertsByType = (() => {
    const order = ["critical", "high", "medium", "low"];
    const map = new Map<string, { type: string; total: number; critical: number; worst: string }>();
    for (const a of alertsSummary ?? []) {
      const g = map.get(a.type) ?? { type: a.type, total: 0, critical: 0, worst: a.severity };
      g.total += a.cnt;
      if (a.severity === "critical") g.critical += a.cnt;
      if (order.indexOf(a.severity) < order.indexOf(g.worst)) g.worst = a.severity;
      map.set(a.type, g);
    }
    return [...map.values()].sort((x, y) => y.total - x.total);
  })();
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
    name: r.activeIngredient,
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
          <PageInfoButton open={showInfo} onToggle={() => setShowInfo(v => !v)} label="Como a página funciona" />
        </h1>
        {showInfo && <DashboardInfo onClose={closeInfo} />}
        {sngpc?.latestMonth && (
          <span className="text-xs text-muted-foreground">
            SNGPC ref. {formatYearMonth(sngpc.latestMonth)} ·{" "}
            {sngpc.monthsCovered} {sngpc.monthsCovered === 1 ? "mês" : "meses"} de histórico
          </span>
        )}
      </div>

      {/* KPIs principais */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-8 gap-3">
        <StatCard
          label="Medicamentos"
          value={summary?.totalMedications ?? 0}
          sub="cadastro CMED"
          icon={Pill}
        />
        <StatCard
          label="Drogarias"
          value={summary?.totalPharmacies ?? 0}
          sub="CNES cadastradas"
          icon={Building2}
        />
        <StatCard
          label="Alertas abertos"
          value={summary?.activeAlerts ?? 0}
          sub="não lidos"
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

        {/* Alertas abertos — detalhamento por tipo */}
        <div className="bg-card border rounded-lg px-3 py-2 col-span-2">
          <div className="flex items-center gap-1.5 mb-1">
            <Bell className="h-3.5 w-3.5 text-primary" />
            <span className="text-[10px] text-muted-foreground font-medium uppercase tracking-wide truncate">Alertas por tipo</span>
          </div>
          {alertsByType.length > 0 ? (
            <div className="space-y-1">
              {alertsByType.map((g) => (
                <div key={g.type} className="min-w-0 text-[11px] leading-tight">
                  <div className="flex items-center justify-between gap-1">
                    <div className="flex items-center gap-1 min-w-0">
                      <span
                        className="w-1.5 h-1.5 rounded-full shrink-0"
                        style={{ background: SEVERITY_COLORS[g.worst] ?? "#999" }}
                      />
                      <span className="truncate">{ALERT_TYPE_LABELS[g.type] ?? g.type}</span>
                      {g.critical > 0 && (
                        <span className="text-primary font-medium whitespace-nowrap shrink-0">
                          · {g.critical.toLocaleString("pt-BR")} críticos
                        </span>
                      )}
                    </div>
                    <span className="font-semibold tabular-nums shrink-0">{g.total.toLocaleString("pt-BR")}</span>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-[11px] text-muted-foreground">Sem alertas</p>
          )}
        </div>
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

      {/* Top ingredientes + estados */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {/* Top princípios ativos — lista CSS com barras */}
        <div className="bg-card border rounded-lg p-5 lg:col-span-2">
          <h2 className="text-sm font-semibold mb-3">
            Top 12 princípios ativos
            {sngpc?.latestMonth && <span className="text-xs text-muted-foreground font-normal ml-1">({formatYearMonth(sngpc.latestMonth)})</span>}
          </h2>
          {ingredientData.length > 0 ? (
            <HBarList
              data={ingredientData.map((d) => ({ label: abrevIngrediente(d.name), value: d.units, fullLabel: d.name }))}
              color="hsl(0,98%,48%)"
            />
          ) : (
            <p className="text-sm text-muted-foreground">Sem dados SNGPC.</p>
          )}
          <p className="text-[11px] text-muted-foreground mt-3 leading-snug">Os princípios ativos com mais unidades vendidas ao paciente no mês, somando o Brasil inteiro.</p>
        </div>

        {/* Top estados por volume */}
        <div className="bg-card border rounded-lg p-5">
          <h2 className="text-sm font-semibold mb-3">Top estados por volume</h2>
          {statesData.length > 0 ? (
            <HBarList
              data={statesData.map((d) => ({
                label: d.state,
                value: d.units,
                fullLabel: d.state,
                color: d.pct != null && d.pct > 10 ? "hsl(152,45%,38%)" : d.pct != null && d.pct < -10 ? "hsl(0,98%,48%)" : "hsl(0,0%,50%)",
                sub: d.pct != null ? `${d.pct > 0 ? "▲" : "▼"} ${Math.abs(d.pct)}%` : undefined,
              }))}
            />
          ) : (
            <p className="text-sm text-muted-foreground">Sem dados.</p>
          )}
          <p className="text-[11px] text-muted-foreground mt-3 leading-snug">Unidades vendidas por estado no mês. ▲▼ = variação sobre o mês anterior; verde subiu mais de 10%, vermelho caiu mais de 10%.</p>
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
            <p className="text-[11px] text-muted-foreground mt-3 leading-snug">Princípios ativos cuja venda no Brasil inteiro mais subiu em relação ao mês anterior, e quantas unidades venderam no mês.</p>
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
            <p className="text-[11px] text-muted-foreground mt-3 leading-snug">Princípios ativos cuja venda no Brasil inteiro mais caiu em relação ao mês anterior, e quantas unidades venderam no mês.</p>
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
          <p className="text-[11px] text-muted-foreground mt-3 leading-snug">Quantas apresentações de cada categoria existem na tabela de preços CMED. Não é venda.</p>
        </div>

        <div className="bg-card border rounded-lg p-5">
          <h2 className="text-sm font-semibold mb-3">Top 10 Fabricantes (CMED)</h2>
          {barData.length > 0 ? (
            <HBarList
              data={barData.map((d) => ({ label: abrevFabricante(d.name), value: d.total, fullLabel: d.name }))}
              color="hsl(0,98%,48%)"
            />
          ) : (
            <p className="text-sm text-muted-foreground">Sem dados</p>
          )}
          <p className="text-[11px] text-muted-foreground mt-3 leading-snug">Fabricantes com mais apresentações na tabela CMED (tamanho do portfólio, não venda).</p>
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
                <span className="flex-1 truncate" title={r.presentationLabel}>
                  <span className="font-medium">{r.activeIngredient}</span>
                  <span className="text-muted-foreground"> · {r.presentationLabel}</span>
                </span>
                <span className="tabular-nums text-amber-600 font-semibold">{r.dispersionPct.toFixed(0)}% disp.</span>
                <span className="tabular-nums text-muted-foreground w-20 text-right">{r.totalUnits.toLocaleString("pt-BR")} un.</span>
                <span className="text-muted-foreground">·</span>
                <a
                  href={`/precos?search=${encodeURIComponent(r.activeIngredient)}&apresentacao=${encodeURIComponent(r.presentationKey)}`}
                  className="text-blue-600 hover:underline"
                >
                  Ver →
                </a>
              </div>
            ))}
          </div>
          <p className="text-[11px] text-muted-foreground mt-3 leading-snug">Princípios ativos que vendem muito e têm grande diferença de preço entre fabricantes na mesma apresentação (mesma dose, forma e quantidade; disp. = quanto o mais caro custa acima do mais barato). Espaço para competir por preço.</p>
        </div>
      )}

      {/* Tendência mensal SNGPC */}
      <div className="bg-card border rounded-lg p-5">
        <div className="flex items-center justify-between mb-1">
          <h2 className="text-sm font-semibold">Tendência mensal SNGPC (unidades totais)</h2>
          {momPct && (
            <span className={`text-xs font-semibold tabular-nums ${parseFloat(momPct) > 0 ? "text-green-600" : "text-red-500"}`}>
              {parseFloat(momPct) > 0 ? "▲" : "▼"} {Math.abs(parseFloat(momPct))}% vs mês anterior
            </span>
          )}
        </div>
        {trendData.length > 0 ? (
          <ResponsiveContainer width="100%" height={240}>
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
          <div className="h-[240px] flex items-center justify-center text-sm text-muted-foreground">
            Sem dados de tendência. Importe mais meses do SNGPC.
          </div>
        )}
        <p className="text-[11px] text-muted-foreground mt-3 leading-snug">Total de unidades vendidas por mês no Brasil. Meses ainda incompletos na fonte da ANVISA não aparecem.</p>
      </div>
    </div>
  );
}
