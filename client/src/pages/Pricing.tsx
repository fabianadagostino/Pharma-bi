import { useState, useCallback } from "react";
import { Link } from "wouter";
import { Search, Download, TrendingUp, TrendingDown, BarChart2, Package, Building2, X, PieChart as PieIcon, Map } from "lucide-react";
import { trpc } from "@/lib/trpc";
import {
  BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Cell,
  PieChart, Pie, Legend, AreaChart, Area,
} from "recharts";

function fmt(n: number, decimals = 2) {
  return n.toLocaleString("pt-BR", { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
}
function fmtPmc(n: number) {
  return `R$ ${fmt(n)}`;
}
function fmtK(n: number) {
  if (n >= 1_000_000) return `${fmt(n / 1_000_000, 1)}M`;
  if (n >= 1_000) return `${fmt(n / 1_000, 1)}k`;
  return String(Math.round(n));
}

const COLORS = ["#3b82f6", "#22c55e", "#f59e0b", "#ef4444", "#8b5cf6", "#ec4899", "#06b6d4", "#84cc16"];

function DispersionBadge({ pct }: { pct: number }) {
  const color = pct > 100 ? "bg-red-100 text-red-700" : pct > 50 ? "bg-amber-100 text-amber-700" : "bg-green-100 text-green-700";
  const Icon = pct > 50 ? TrendingUp : TrendingDown;
  return (
    <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-semibold ${color}`}>
      <Icon className="h-3 w-3" />
      {fmt(pct, 1)}% dispersão
    </span>
  );
}

function getInitialSearch() {
  return new URLSearchParams(window.location.search).get("search") ?? "";
}

export default function Pricing() {
  const [search, setSearch] = useState(getInitialSearch);
  const [debouncedSearch, setDebouncedSearch] = useState(() => getInitialSearch().trim());
  const [debounceTimer, setDebounceTimer] = useState<ReturnType<typeof setTimeout> | null>(null);
  const [showSuggestions, setShowSuggestions] = useState(false);

  const handleSearch = useCallback((v: string) => {
    setSearch(v);
    setShowSuggestions(true);
    if (debounceTimer) clearTimeout(debounceTimer);
    const t = setTimeout(() => setDebouncedSearch(v.trim()), 400);
    setDebounceTimer(t);
  }, [debounceTimer]);

  const { data: suggestions } = trpc.medications.list.useQuery(
    { search: search.trim() || undefined, limit: 8, offset: 0 },
    { enabled: search.trim().length >= 2 && showSuggestions },
  );

  const { data: pricing, isLoading } = trpc.pricing.competitorPricing.useQuery(
    { search: debouncedSearch },
    { enabled: debouncedSearch.length >= 2 },
  );

  const { data: mktShare } = trpc.pricing.manufacturerShare.useQuery(
    { search: debouncedSearch },
    { enabled: debouncedSearch.length >= 2 },
  );

  const { data: trend } = trpc.pricing.moleculeTrend.useQuery(
    { search: debouncedSearch },
    { enabled: debouncedSearch.length >= 2 },
  );

  const { data: stateBreakdown } = trpc.pricing.stateBreakdown.useQuery(
    { search: debouncedSearch, limit: 15 },
    { enabled: debouncedSearch.length >= 2 },
  );

  const reportUtils = trpc.pricing.intelligenceReport.useQuery(
    { search: debouncedSearch },
    { enabled: false },
  );

  function downloadReport() {
    reportUtils.refetch().then((res) => {
      if (!res.data?.found) return;
      const r = res.data;
      const fmtYm = (ym: string) => `${ym.slice(4)}/${ym.slice(0, 4)}`;
      const fmtN = (n: number) => n.toLocaleString("pt-BR");
      const fmtPmcV = (n: number) => `R$ ${n.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

      const lines = [
        `RELATÓRIO DE INTELIGÊNCIA DE MERCADO`,
        `Pharma BI · Gerado em: ${new Date(r.generatedAt).toLocaleString("pt-BR")}`,
        ``,
        `PRINCÍPIO ATIVO: ${r.activeIngredient}`,
        ``,
        `─── PREÇOS CMED ───`,
        r.price ? [
          `Produtos: ${r.price.productCount}  |  Fabricantes: ${r.price.manufacturerCount}`,
          `PMC mínimo: ${fmtPmcV(r.price.minPmc)}`,
          `PMC médio:  ${fmtPmcV(r.price.avgPmc)}`,
          `PMC máximo: ${fmtPmcV(r.price.maxPmc)}`,
          `Dispersão:  ${r.price.dispersionPct.toFixed(1)}%`,
        ].join("\n") : "Sem dados CMED.",
        ``,
        `─── VOLUME SNGPC (canal controlado) ───`,
        r.sngpc.latestMonth ? `Referência: ${fmtYm(r.sngpc.latestMonth)}` : "",
        r.sngpc.momPct != null ? `Variação MoM: ${r.sngpc.momPct > 0 ? "+" : ""}${r.sngpc.momPct.toFixed(1)}%` : "",
        r.sngpc.trend.map((t) => `  ${fmtYm(t.yearMonth)}: ${fmtN(t.units)} un.`).join("\n"),
        ``,
        `─── TOP ESTADOS ───`,
        r.states.map((s) => `  ${s.state}: ${fmtN(s.units)} un.`).join("\n"),
        ``,
        `─── TOP FABRICANTES (volume SNGPC) ───`,
        r.manufacturers.map((m) => `  ${m.manufacturer}: ${fmtN(m.units)} un.`).join("\n"),
        ``,
        `─────────────────────────────────────`,
        `Fonte: CMED/ANVISA (preços), SNGPC/ANVISA (movimentação controlados)`,
        `Pharma BI · pharmabi.com.br`,
      ].join("\n");

      const blob = new Blob([lines], { type: "text/plain;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `relatorio_${r.activeIngredient.replace(/\s+/g, "_").toLowerCase()}.txt`;
      a.click();
      URL.revokeObjectURL(url);
    });
  }

  const { data: topDispersion } = trpc.pricing.topDispersion.useQuery({ limit: 20 });

  const { data: exportData } = trpc.pricing.exportCsv.useQuery(
    { search: debouncedSearch },
    { enabled: false },
  );
  const exportUtils = trpc.pricing.exportCsv.useQuery(
    { search: debouncedSearch },
    { enabled: false },
  );

  function downloadCsv() {
    exportUtils.refetch().then((res) => {
      if (!res.data?.found || !res.data.csv) return;
      const blob = new Blob([res.data.csv], { type: "text/csv;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `sngpc_${debouncedSearch.replace(/\s+/g, "_").toLowerCase()}.csv`;
      a.click();
      URL.revokeObjectURL(url);
    });
  }

  const manufacturerChartData = pricing?.found
    ? [...(pricing.byManufacturer ?? [])]
        .slice(0, 12)
        .map((m) => ({
          name: m.manufacturer.length > 20 ? m.manufacturer.slice(0, 20) + "…" : m.manufacturer,
          fullName: m.manufacturer,
          minPmc: m.minPmc,
          maxPmc: m.maxPmc,
        }))
    : [];

  return (
    <div className="p-6 max-w-6xl space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between flex-wrap gap-3">
        <h1 className="text-2xl font-bold flex items-center gap-2">
          <BarChart2 className="h-6 w-6 text-blue-600" />
          Inteligência de Preços
        </h1>
        {debouncedSearch.length >= 2 && (
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={downloadReport}
              className="flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-md border bg-background hover:bg-muted transition-colors"
            >
              <Download className="h-3.5 w-3.5" />
              Relatório .txt
            </button>
            <button
              type="button"
              onClick={downloadCsv}
              className="flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-md border bg-background hover:bg-muted transition-colors"
            >
              <Download className="h-3.5 w-3.5" />
              SNGPC CSV
            </button>
          </div>
        )}
      </div>

      {/* Busca com autocomplete */}
      <div className="relative max-w-sm">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground pointer-events-none" />
        <input
          value={search}
          onChange={(e) => handleSearch(e.target.value)}
          onFocus={() => setShowSuggestions(true)}
          onBlur={() => setTimeout(() => setShowSuggestions(false), 150)}
          placeholder="Buscar por princípio ativo (ex.: sertralina)"
          className="w-full pl-9 pr-8 py-2 text-sm rounded-md border bg-background focus:outline-none focus:ring-2 focus:ring-ring"
        />
        {search && (
          <button
            type="button"
            className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
            onClick={() => { setSearch(""); setDebouncedSearch(""); setShowSuggestions(false); }}
          >
            <X className="h-4 w-4" />
          </button>
        )}
        {showSuggestions && (suggestions?.items.length ?? 0) > 0 && (
          <ul className="absolute top-full left-0 right-0 mt-1 z-20 max-h-56 overflow-auto rounded-md border bg-popover text-sm shadow-md">
            {suggestions!.items.map((m) => (
              <li key={m.id}>
                <button
                  type="button"
                  className="w-full text-left px-3 py-2 hover:bg-muted"
                  onClick={() => {
                    const name = m.activeIngredient ?? m.name;
                    setSearch(name);
                    setDebouncedSearch(name);
                    setShowSuggestions(false);
                  }}
                >
                  <span className="font-medium">{m.name}</span>
                  <span className="block text-xs text-muted-foreground">{m.activeIngredient}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* Resultado da busca */}
      {debouncedSearch.length >= 2 && (
        isLoading ? (
          <p className="text-sm text-muted-foreground">Buscando…</p>
        ) : !pricing?.found ? (
          <div className="rounded-lg border p-6 text-center text-muted-foreground">
            <Package className="h-10 w-10 mx-auto mb-2 opacity-30" />
            <p>Medicamento não encontrado no cadastro CMED.</p>
          </div>
        ) : (pricing.products.length === 0) ? (
          <div className="rounded-lg border p-6 text-center text-muted-foreground">
            <p>{pricing.message}</p>
          </div>
        ) : (
          <div className="space-y-5">
            {/* Sumário */}
            <div className="rounded-xl border bg-card p-4 space-y-3">
              <div className="flex items-center justify-between flex-wrap gap-2">
                <div>
                  <h2 className="text-lg font-semibold">{pricing.activeIngredient}</h2>
                  {pricing.summary && (
                    <DispersionBadge pct={pricing.summary.dispersionPct} />
                  )}
                </div>
                <div className="flex items-center gap-3 flex-wrap">
                  {pricing.summary?.sngpcUnits && (
                    <div className="text-xs text-muted-foreground">
                      Volume SNGPC: <span className="font-semibold text-foreground">{fmtK(pricing.summary.sngpcUnits)} un.</span>
                      {pricing.summary.sngpcLatestMonth && (
                        <span className="ml-1 opacity-60">({pricing.summary.sngpcLatestMonth.slice(0,4)}/{pricing.summary.sngpcLatestMonth.slice(4)})</span>
                      )}
                    </div>
                  )}
                  <Link
                    href={`/mercado-relativo?search=${encodeURIComponent(pricing.activeIngredient)}`}
                    className="inline-flex items-center gap-1 text-xs text-green-600 hover:underline"
                  >
                    <Map className="h-3 w-3" />
                    Ver no mapa
                  </Link>
                </div>
              </div>
              {pricing.summary && (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div className="rounded-md bg-muted/40 p-3">
                    <p className="text-xs text-muted-foreground">PMC mínimo</p>
                    <p className="text-lg font-bold text-green-600">{fmtPmc(pricing.summary.minPmc)}</p>
                  </div>
                  <div className="rounded-md bg-muted/40 p-3">
                    <p className="text-xs text-muted-foreground">PMC médio</p>
                    <p className="text-lg font-bold">{fmtPmc(pricing.summary.avgPmc)}</p>
                  </div>
                  <div className="rounded-md bg-muted/40 p-3">
                    <p className="text-xs text-muted-foreground">PMC máximo</p>
                    <p className="text-lg font-bold text-red-600">{fmtPmc(pricing.summary.maxPmc)}</p>
                  </div>
                  <div className="rounded-md bg-muted/40 p-3">
                    <p className="text-xs text-muted-foreground">Fabricantes</p>
                    <p className="text-lg font-bold">{pricing.summary.manufacturerCount}</p>
                    <p className="text-xs text-muted-foreground">{pricing.summary.productCount} apresentações</p>
                  </div>
                </div>
              )}
            </div>

            {/* Gráfico PMC por fabricante */}
            {manufacturerChartData.length > 0 && (
              <div className="rounded-xl border bg-card p-4">
                <h3 className="text-sm font-semibold mb-3 flex items-center gap-1.5">
                  <Building2 className="h-4 w-4" />
                  PMC por fabricante (mín–máx)
                </h3>
                <ResponsiveContainer width="100%" height={Math.max(180, manufacturerChartData.length * 32)}>
                  <BarChart
                    data={manufacturerChartData}
                    layout="vertical"
                    margin={{ left: 8, right: 32, top: 4, bottom: 4 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" horizontal={false} />
                    <XAxis type="number" tickFormatter={(v) => `R$${fmt(v, 0)}`} tick={{ fontSize: 11 }} />
                    <YAxis type="category" dataKey="name" tick={{ fontSize: 11 }} width={160} />
                    <Tooltip
                      formatter={(v, _n, props) => [
                        `${fmtPmc(Number(v))} (${(props.payload as { fullName?: string }).fullName ?? ""})`,
                        _n === "minPmc" ? "PMC mín" : "PMC máx",
                      ]}
                    />
                    <Bar dataKey="minPmc" name="PMC mín" fill="#22c55e" radius={[0, 2, 2, 0]} />
                    <Bar dataKey="maxPmc" name="PMC máx" fill="#3b82f6" radius={[0, 2, 2, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}

            {/* Market share SNGPC por fabricante */}
            {mktShare?.found && mktShare.shares.length > 0 && (
              <div className="rounded-xl border bg-card p-4">
                <h3 className="text-sm font-semibold mb-1 flex items-center gap-1.5">
                  <PieIcon className="h-4 w-4" />
                  Share de volume SNGPC por fabricante
                  <span className="text-xs font-normal text-muted-foreground ml-1">
                    ({mktShare.totalUnits.toLocaleString("pt-BR")} un. totais)
                  </span>
                </h3>
                <p className="text-xs text-muted-foreground mb-3">
                  Volume agregado SNGPC (canal controlado/antimicrobianos).
                </p>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-center">
                  <ResponsiveContainer width="100%" height={200}>
                    <PieChart>
                      <Pie
                        data={mktShare.shares.slice(0, 8).map((s) => ({
                          name: s.manufacturer.length > 22 ? s.manufacturer.slice(0, 22) + "…" : s.manufacturer,
                          value: s.units,
                        }))}
                        cx="50%"
                        cy="50%"
                        innerRadius={50}
                        outerRadius={80}
                        paddingAngle={2}
                        dataKey="value"
                      >
                        {mktShare.shares.slice(0, 8).map((_, idx) => (
                          <Cell key={idx} fill={COLORS[idx % COLORS.length]} />
                        ))}
                      </Pie>
                      <Tooltip formatter={(v) => [fmtK(Number(v)) + " un.", "Volume"]} />
                      <Legend iconSize={10} wrapperStyle={{ fontSize: 11 }} />
                    </PieChart>
                  </ResponsiveContainer>
                  <div className="space-y-1 text-xs">
                    {mktShare.shares.slice(0, 8).map((s, idx) => (
                      <div key={s.manufacturer} className="flex items-center gap-2">
                        <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ background: COLORS[idx % COLORS.length] }} />
                        <span className="flex-1 truncate">{s.manufacturer}</span>
                        <span className="tabular-nums font-semibold">{s.sharePct.toFixed(1)}%</span>
                        <span className="tabular-nums text-muted-foreground">{fmtK(s.units)} un.</span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {/* Distribuição por estado */}
            {stateBreakdown?.found && stateBreakdown.states.length > 0 && (
              <div className="rounded-xl border bg-card overflow-hidden">
                <div className="px-4 py-3 border-b flex items-center gap-1.5">
                  <h3 className="text-sm font-semibold">Volume SNGPC por estado</h3>
                  <span className="text-xs text-muted-foreground ml-auto">mês mais recente</span>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead className="bg-muted/40 text-xs text-muted-foreground">
                      <tr>
                        <th className="text-left px-4 py-2">UF</th>
                        <th className="text-right px-4 py-2">Unidades</th>
                        <th className="text-right px-4 py-2">MoM %</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y">
                      {stateBreakdown.states.map((s) => (
                        <tr key={s.state} className="hover:bg-muted/30">
                          <td className="px-4 py-1.5 font-medium">{s.state}</td>
                          <td className="px-4 py-1.5 text-right tabular-nums">{s.units.toLocaleString("pt-BR")}</td>
                          <td className="px-4 py-1.5 text-right tabular-nums">
                            {s.momPct != null ? (
                              <span className={s.momPct > 0 ? "text-green-600" : s.momPct < 0 ? "text-red-600" : ""}>
                                {s.momPct > 0 ? "+" : ""}{s.momPct.toFixed(1)}%
                              </span>
                            ) : "—"}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* Tendência de volume SNGPC */}
            {trend?.found && trend.trend.length > 1 && (
              <div className="rounded-xl border bg-card p-4">
                <h3 className="text-sm font-semibold mb-3 flex items-center gap-1.5">
                  <TrendingUp className="h-4 w-4 text-blue-500" />
                  Tendência de volume SNGPC
                  <span className="text-xs font-normal text-muted-foreground ml-1">
                    {trend.trend.length} meses
                  </span>
                </h3>
                <ResponsiveContainer width="100%" height={160}>
                  <AreaChart data={trend.trend.map((r) => ({
                    mes: `${r.yearMonth.slice(4)}/${r.yearMonth.slice(0, 4)}`,
                    units: r.units,
                  }))} margin={{ left: 0, right: 8, top: 4, bottom: 4 }}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} />
                    <XAxis dataKey="mes" tick={{ fontSize: 10 }} interval="preserveStartEnd" />
                    <YAxis tickFormatter={(v) => fmtK(v)} tick={{ fontSize: 10 }} width={48} />
                    <Tooltip formatter={(v) => [fmtK(Number(v)) + " un.", "Volume SNGPC"]} />
                    <Area
                      type="monotone"
                      dataKey="units"
                      stroke="#3b82f6"
                      fill="#3b82f620"
                      strokeWidth={2}
                      dot={false}
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            )}

            {/* Tabela de produtos */}
            <div className="rounded-xl border bg-card overflow-hidden">
              <div className="px-4 py-3 border-b">
                <h3 className="text-sm font-semibold">Todos os produtos ({pricing.products.length})</h3>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-muted/40 text-xs text-muted-foreground">
                    <tr>
                      <th className="text-left px-4 py-2">Nome</th>
                      <th className="text-left px-4 py-2">Fabricante</th>
                      <th className="text-left px-4 py-2">Apresentação</th>
                      <th className="text-right px-4 py-2">PF</th>
                      <th className="text-right px-4 py-2">PMC</th>
                      <th className="text-left px-4 py-2">Tarja</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {pricing.products.map((p) => (
                      <tr key={p.id} className="hover:bg-muted/30">
                        <td className="px-4 py-2 font-medium">{p.name}</td>
                        <td className="px-4 py-2 text-muted-foreground text-xs">{p.manufacturer}</td>
                        <td className="px-4 py-2 text-xs text-muted-foreground max-w-[200px] truncate">{p.presentation}</td>
                        <td className="px-4 py-2 text-right tabular-nums">
                          {p.pfSemImpostos != null ? fmtPmc(p.pfSemImpostos) : "—"}
                        </td>
                        <td className="px-4 py-2 text-right tabular-nums font-semibold text-blue-600">
                          {fmtPmc(p.cmedPmc)}
                        </td>
                        <td className="px-4 py-2 text-xs">
                          {p.tarja?.replace("Tarja ", "") ?? "—"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )
      )}

      {/* Top dispersão — mostrado quando não há busca */}
      {debouncedSearch.length < 2 && topDispersion && topDispersion.length > 0 && (
        <div className="space-y-3">
          <h2 className="text-base font-semibold flex items-center gap-2">
            <TrendingUp className="h-4 w-4 text-amber-500" />
            Maior dispersão de preço CMED (oportunidade competitiva)
          </h2>
          <p className="text-xs text-muted-foreground">
            Moléculas com maior diferença entre o PMC mínimo e máximo entre fabricantes.
            Alta dispersão indica espaço para concorrência de preço.
          </p>
          <div className="rounded-xl border bg-card overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-muted/40 text-xs text-muted-foreground">
                  <tr>
                    <th className="text-left px-4 py-2">#</th>
                    <th className="text-left px-4 py-2">Princípio Ativo</th>
                    <th className="text-right px-4 py-2">PMC mín</th>
                    <th className="text-right px-4 py-2">PMC máx</th>
                    <th className="text-right px-4 py-2">Dispersão</th>
                    <th className="text-right px-4 py-2">Fabricantes</th>
                    <th className="px-4 py-2"></th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {topDispersion.map((r, i) => (
                    <tr key={r.activeIngredient} className="hover:bg-muted/30">
                      <td className="px-4 py-2 text-muted-foreground tabular-nums">{i + 1}</td>
                      <td className="px-4 py-2 font-medium">{r.activeIngredient}</td>
                      <td className="px-4 py-2 text-right tabular-nums text-green-600">{fmtPmc(r.minPmc)}</td>
                      <td className="px-4 py-2 text-right tabular-nums text-red-600">{fmtPmc(r.maxPmc)}</td>
                      <td className="px-4 py-2 text-right">
                        <DispersionBadge pct={r.dispersionPct} />
                      </td>
                      <td className="px-4 py-2 text-right tabular-nums text-muted-foreground">{r.manufacturerCount}</td>
                      <td className="px-4 py-2">
                        <button
                          type="button"
                          className="text-xs text-primary hover:underline"
                          onClick={() => handleSearch(r.activeIngredient)}
                        >
                          Ver →
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
