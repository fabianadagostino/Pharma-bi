import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "wouter";
import { Search, Scale, MapPin, X, ArrowRight, ArrowDown, ArrowUp, Info, TrendingUp } from "lucide-react";
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  Cell,
  AreaChart,
  Area,
  ReferenceLine,
} from "recharts";
import { trpc } from "@/lib/trpc";
import { PageInfoButton, PageInfoPanel } from "@/components/PageInfo";
import {
  medicationDoseLabel,
  medicationSuggestionSubtitle,
} from "@shared/medicationDisplay";
import {
  formatRatePerThousand,
  formatRelativeIndex,
} from "@shared/marketMetrics";

const UF_OPTIONS = [
  "AC", "AL", "AM", "AP", "BA", "CE", "DF", "ES", "GO", "MA", "MG", "MS", "MT",
  "PA", "PB", "PE", "PI", "PR", "RJ", "RN", "RO", "RR", "RS", "SC", "SE", "SP", "TO",
] as const;

type CityRow = {
  ibgeCode: string;
  name: string;
  state: string;
  units: number;
  population: number | null;
  ratePerThousand: number | null;
  index: number | null;
  peerIndex: number | null;
  peerClusterLabel: string | null;
};

function readInitialUrl(): {
  medicationId: number | null;
  search: string;
  cityIbge: string | null;
  state: string;
} {
  const p = new URLSearchParams(window.location.search);
  const medicationIdRaw = p.get("medicationId");
  const medicationId = medicationIdRaw ? Number(medicationIdRaw) : null;
  return {
    medicationId: Number.isFinite(medicationId) ? medicationId : null,
    search: p.get("search") ?? "",
    cityIbge: p.get("cityIbge"),
    state: p.get("state")?.toUpperCase() ?? "",
  };
}

function medicationTitle(med: { name: string; presentation?: string | null }) {
  const dose = medicationDoseLabel(med.presentation, med.name);
  return dose ? `${med.name} · ${dose}` : med.name;
}

/** Painel lateral "Como funcionam os índices". */
function IndicesInformativo({ referenceLabel, onClose }: { referenceLabel: string; onClose: () => void }) {
  return (
    <PageInfoPanel title="Como funcionam os índices" onClose={onClose}>
        <p className="text-foreground/90 leading-relaxed">
          Esta página usa dados do <strong className="font-medium text-foreground">SNGPC</strong> (movimentação
          de medicamentos sujeitos a controle no varejo), agregados por município e princípio ativo do
          medicamento buscado. Não é sell-out completo de todas as drogarias nem prescrição individual.
        </p>

        <div className="space-y-2">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-foreground">Taxa (un. / mil hab.)</h3>
          <p className="leading-relaxed">
            Volume SNGPC do município ÷ população (IBGE) × 1.000. Mede intensidade de movimentação no canal
            controlado em relação ao tamanho da cidade.
          </p>
        </div>

        <div className="space-y-2">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-foreground">
            Índice {referenceLabel} (= 100)
          </h3>
          <p className="leading-relaxed">
            Compara a taxa do município com a <strong className="font-medium text-foreground">média do recorte</strong>
            {" "}(Brasil inteiro ou UF selecionada no filtro). Exemplo: índice 150 = 50% acima da média do
            recorte; índice 80 = 20% abaixo. Útil para visão nacional ou estadual.
          </p>
        </div>

        <div className="space-y-2">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-foreground">Índice vs pares (= 100)</h3>
          <p className="leading-relaxed">
            Compara com a <strong className="font-medium text-foreground">mediana</strong> de municípios
            &quot;parecidos&quot;: mesma UF, mesma faixa de população (&lt;20 mil, 20–50 mil, 50–100 mil, 100–500 mil,
            500 mil+) e, quando disponível, faixa de IDH. Abaixo de 100 = menos movimentação que a mediana
            desse grupo — candidato a <strong className="font-medium text-foreground">oportunidade de abastecimento</strong>
            {" "}em cidades de perfil semelhante, sem exigir a mesma taxa que uma metrópole ou outra região.
          </p>
          <p className="text-xs leading-relaxed">
            Se o grupo tiver menos de 3 municípios com dado, usamos a mediana da UF; se ainda assim não houver
            base, a média do recorte ({referenceLabel}).
          </p>
        </div>

        <div className="space-y-2">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-foreground">Gráfico de oportunidade</h3>
          <p className="leading-relaxed">
            Mostra os 15 municípios com <strong className="font-medium text-foreground">menor índice vs pares</strong>
            (no topo, quem mais fica abaixo da mediana do grupo). Barras verdes: índice vs pares &lt; 100.
          </p>
        </div>

    </PageInfoPanel>
  );
}

function CompareCard({ row, referenceLabel }: { row: CityRow | null; referenceLabel: string }) {
  if (!row) {
    return (
      <div className="rounded-lg border bg-muted/30 p-4 text-sm text-muted-foreground">
        Selecione um município
      </div>
    );
  }
  return (
    <div className="rounded-lg border bg-card p-4 space-y-2">
      <p className="font-semibold text-foreground leading-tight">
        {row.name}
        <span className="text-muted-foreground font-normal text-sm"> · {row.state}</span>
      </p>
      <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-sm">
        <dt className="text-muted-foreground">Volume SNGPC</dt>
        <dd className="text-right font-medium tabular-nums">{row.units.toLocaleString("pt-BR")} un.</dd>
        <dt className="text-muted-foreground">População</dt>
        <dd className="text-right tabular-nums">
          {row.population ? row.population.toLocaleString("pt-BR") : "—"}
        </dd>
        <dt className="text-muted-foreground">Taxa</dt>
        <dd className="text-right tabular-nums">{formatRatePerThousand(row.ratePerThousand)} / mil hab.</dd>
        <dt className="text-muted-foreground">Índice ({referenceLabel}=100)</dt>
        <dd className="text-right tabular-nums">{formatRelativeIndex(row.index)}</dd>
        <dt className="text-muted-foreground">Índice vs pares (=100)</dt>
        <dd className="text-right font-semibold text-primary tabular-nums">
          {formatRelativeIndex(row.peerIndex)}
        </dd>
        {row.peerClusterLabel && (
          <>
            <dt className="text-muted-foreground col-span-2 text-[11px] leading-snug pt-1">
              Grupo de pares: {row.peerClusterLabel}
            </dt>
          </>
        )}
      </dl>
    </div>
  );
}

export default function RelativeMarket() {
  const initial = useMemo(() => readInitialUrl(), []);
  const [showInfo, setShowInfo] = useState(false);
  const closeInfo = useCallback(() => setShowInfo(false), []);
  const [medSearch, setMedSearch] = useState(initial.search);
  const [debouncedMedSearch, setDebouncedMedSearch] = useState(initial.search.trim());
  const [selectedMedicationId, setSelectedMedicationId] = useState<number | null>(initial.medicationId);
  const [selectedMedicationLabel, setSelectedMedicationLabel] = useState<string | null>(null);
  const [suggestionsDismissed, setSuggestionsDismissed] = useState(Boolean(initial.medicationId));
  const [stateFilter, setStateFilter] = useState(initial.state);
  const [compareA, setCompareA] = useState(initial.cityIbge ?? "3550308");
  const [compareB, setCompareB] = useState("5208707");
  const [sortBy, setSortBy] = useState<"peer" | "index" | "units" | "rate">("peer");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("asc");
  const [timeSeriesCity, setTimeSeriesCity] = useState<{ ibge: string; name: string } | null>(null);

  useEffect(() => {
    const t = setTimeout(() => setDebouncedMedSearch(medSearch.trim()), 300);
    return () => clearTimeout(t);
  }, [medSearch]);

  const queryInput = useMemo(() => {
    if (selectedMedicationId != null) {
      return {
        medicationId: selectedMedicationId,
        state: stateFilter || undefined,
      };
    }
    if (debouncedMedSearch.length >= 2) {
      return {
        search: debouncedMedSearch,
        state: stateFilter || undefined,
      };
    }
    return null;
  }, [selectedMedicationId, debouncedMedSearch, stateFilter]);

  const { data, isLoading, isFetching } = trpc.market.relativeDemand.useQuery(queryInput!, {
    enabled: queryInput != null,
  });

  const { data: medSuggestions } = trpc.medications.list.useQuery(
    { search: debouncedMedSearch || undefined, limit: 8, offset: 0 },
    { enabled: debouncedMedSearch.length >= 2 && !selectedMedicationId },
  );

  // Série temporal — Brasil ou município selecionado
  const timeSeriesInput = useMemo(() => {
    if (!queryInput) return null;
    return {
      ...queryInput,
      cityIbge: timeSeriesCity?.ibge,
    };
  }, [queryInput, timeSeriesCity]);

  const { data: tsData } = trpc.market.timeSeries.useQuery(timeSeriesInput!, {
    enabled: timeSeriesInput != null,
  });

  useEffect(() => {
    if (data?.found && data.medication && !selectedMedicationLabel && selectedMedicationId) {
      setSelectedMedicationLabel(medicationTitle(data.medication));
    }
  }, [data, selectedMedicationId, selectedMedicationLabel]);

  const municipalities = useMemo(
    () => (data?.found ? data.municipalities : []) as CityRow[],
    [data],
  );

  const byIbge = useMemo(() => new Map(municipalities.map((m) => [m.ibgeCode, m])), [municipalities]);

  const referenceLabel =
    data?.found && data.referenceScope?.startsWith("state:")
      ? data.referenceScope.slice(6)
      : "Brasil";

  const sortedRows = useMemo(() => {
    const rows = [...municipalities];
    const sign = sortDir === "asc" ? 1 : -1;
    rows.sort((a, b) => {
      let cmp = 0;
      if (sortBy === "units") cmp = a.units - b.units;
      else if (sortBy === "rate") cmp = (a.ratePerThousand ?? 0) - (b.ratePerThousand ?? 0);
      else if (sortBy === "index") cmp = (a.index ?? 0) - (b.index ?? 0);
      else cmp = (a.peerIndex ?? 0) - (b.peerIndex ?? 0);
      return cmp * sign;
    });
    return rows;
  }, [municipalities, sortBy, sortDir]);

  /** Menor índice vs pares no topo — abaixo da mediana do grupo similar. */
  const chartData = useMemo(() => {
    const lowest = [...municipalities]
      .filter((m) => m.peerIndex != null && m.population != null && m.population > 0)
      .sort((a, b) => (a.peerIndex ?? 0) - (b.peerIndex ?? 0))
      .slice(0, 15);
    return lowest.map((m) => ({
      name: `${m.name.length > 18 ? `${m.name.slice(0, 16)}…` : m.name} (${m.state})`,
      peerIndex: Math.round(m.peerIndex!),
      rate: Number((m.ratePerThousand ?? 0).toFixed(2)),
      index: m.index != null ? Math.round(m.index) : null,
      units: m.units,
      peerClusterLabel: m.peerClusterLabel,
    }));
  }, [municipalities]);

  const syncUrl = useCallback(() => {
    const params = new URLSearchParams();
    if (selectedMedicationId != null) params.set("medicationId", String(selectedMedicationId));
    else if (debouncedMedSearch.length >= 2) params.set("search", debouncedMedSearch);
    if (stateFilter) params.set("state", stateFilter);
    if (compareA) params.set("cityIbge", compareA);
    const q = params.toString();
    const next = q ? `?${q}` : "";
    window.history.replaceState(null, "", `/mercado-relativo${next}`);
  }, [selectedMedicationId, debouncedMedSearch, stateFilter, compareA]);

  useEffect(() => {
    syncUrl();
  }, [syncUrl]);

  return (
    <div className="p-4 md:p-6 max-w-7xl mx-auto space-y-6">
      <header className="space-y-1">
        <h1 className="text-2xl font-bold flex items-center gap-2 text-foreground">
          <Scale className="h-6 w-6 text-primary" />
          Mercado relativo
          <PageInfoButton open={showInfo} onToggle={() => setShowInfo(v => !v)} label="Como funcionam os índices" />
        </h1>
        <p className="text-sm text-muted-foreground max-w-3xl">
          Penetração do SNGPC por habitante e comparação com a média do país/UF e com municípios de perfil
          semelhante.
        </p>
      </header>

      {showInfo && <IndicesInformativo referenceLabel={referenceLabel} onClose={closeInfo} />}

      <div className="flex flex-wrap gap-3 items-end">
        <div className="relative flex-1 min-w-[16rem] max-w-md">
          <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <input
            value={selectedMedicationLabel ?? medSearch}
            onChange={(e) => {
              setSelectedMedicationId(null);
              setSelectedMedicationLabel(null);
              setMedSearch(e.target.value);
              setSuggestionsDismissed(false);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                setSuggestionsDismissed(true);
                setDebouncedMedSearch(medSearch.trim());
              }
            }}
            placeholder="Buscar medicamento (ex.: sertralina)"
            className="w-full pl-8 pr-8 py-2 text-sm rounded-md border bg-background"
          />
          {(selectedMedicationId || medSearch) && (
            <button
              type="button"
              className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
              onClick={() => {
                setMedSearch("");
                setSelectedMedicationId(null);
                setSelectedMedicationLabel(null);
              }}
            >
              <X className="h-4 w-4" />
            </button>
          )}
          {!suggestionsDismissed
            && !selectedMedicationId
            && debouncedMedSearch.length >= 2
            && (medSuggestions?.items.length ?? 0) > 0 && (
            <ul className="absolute top-full left-0 right-0 mt-1 z-20 max-h-56 overflow-auto rounded-md border bg-popover text-sm shadow-md">
              {medSuggestions!.items.map((m) => (
                <li key={m.id}>
                  <button
                    type="button"
                    className="w-full text-left px-3 py-2 hover:bg-muted"
                    onClick={() => {
                      setSelectedMedicationId(m.id);
                      setSelectedMedicationLabel(medicationTitle(m));
                      setMedSearch("");
                      setSuggestionsDismissed(true);
                    }}
                  >
                    <span className="font-medium flex flex-wrap items-baseline gap-x-1.5 gap-y-0">
                      {m.name}
                      {medicationDoseLabel(m.presentation, m.name) && (
                        <span className="text-primary text-xs font-semibold shrink-0">
                          {medicationDoseLabel(m.presentation, m.name)}
                        </span>
                      )}
                    </span>
                    <span className="block text-xs text-muted-foreground truncate">
                      {medicationSuggestionSubtitle(m)}
                    </span>
                    {m.presentation && (
                      <span className="block text-[11px] text-muted-foreground/80 truncate" title={m.presentation}>
                        {m.presentation}
                      </span>
                    )}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        <label className="text-sm flex flex-col gap-1">
          <span className="text-muted-foreground">UF</span>
          <select
            value={stateFilter}
            onChange={(e) => setStateFilter(e.target.value)}
            className="rounded-md border bg-background px-3 py-2 text-sm min-w-[5rem]"
          >
            <option value="">Brasil</option>
            {UF_OPTIONS.map((uf) => (
              <option key={uf} value={uf}>{uf}</option>
            ))}
          </select>
        </label>

        <Link
          href="/map"
          className="text-sm text-primary hover:underline inline-flex items-center gap-1 py-2"
        >
          <MapPin className="h-4 w-4" />
          Mapa de cobertura
        </Link>
      </div>

      {!queryInput && (
        <p className="text-muted-foreground text-sm">Digite ao menos 2 caracteres para buscar um medicamento.</p>
      )}

      {queryInput && (isLoading || isFetching) && (
        <p className="text-muted-foreground text-sm">Carregando índices…</p>
      )}

      {data && !data.found && (
        <p className="text-destructive text-sm">{data.message}</p>
      )}

      {data?.found && (
        <>
          {data.message && (
            <p className="text-amber-700 dark:text-amber-400 text-sm border border-amber-200 dark:border-amber-900 rounded-md px-3 py-2 bg-amber-50 dark:bg-amber-950/40">
              {data.message}
            </p>
          )}

          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-lg border bg-card p-4">
              <p className="text-xs text-muted-foreground uppercase tracking-wide">Princípio ativo</p>
              <p className="text-sm font-medium mt-1">{data.activeIngredient}</p>
              {data.latestMonth && (
                <p className="text-xs text-muted-foreground mt-1">SNGPC agregado · ref. mês {data.latestMonth}</p>
              )}
            </div>
            <div className="rounded-lg border bg-card p-4">
              <p className="text-xs text-muted-foreground uppercase tracking-wide">Taxa de referência</p>
              <p className="text-2xl font-bold tabular-nums mt-1">
                {formatRatePerThousand(data.national.ratePerThousand)}
              </p>
              <p className="text-xs text-muted-foreground">un. / 1.000 hab. ({referenceLabel})</p>
            </div>
            <div className="rounded-lg border bg-card p-4">
              <p className="text-xs text-muted-foreground uppercase tracking-wide">Municípios com índice</p>
              <p className="text-2xl font-bold mt-1">{(data.stats?.withIndex ?? 0).toLocaleString("pt-BR")}</p>
            </div>
            <div className="rounded-lg border bg-card p-4">
              <p className="text-xs text-muted-foreground uppercase tracking-wide">População IBGE</p>
              <p className="text-2xl font-bold mt-1">{data.populationYear}</p>
              <p className="text-xs text-muted-foreground">estimativa residente</p>
            </div>
          </div>

          {chartData.length > 0 && (
            <div className="rounded-lg border bg-card p-4">
              <p className="text-sm font-medium mb-1">Oportunidade vs municípios parecidos</p>
              <p className="text-xs text-muted-foreground mb-3">
                15 municípios com menor índice vs pares (&lt;100 = abaixo da mediana do grupo). No topo, quem
                mais fica para trás em relação a cidades similares.
              </p>
              <div className="h-72">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={chartData} layout="vertical" margin={{ left: 8, right: 16 }}>
                    <CartesianGrid strokeDasharray="3 3" opacity={0.3} />
                    <XAxis type="number" domain={[0, "auto"]} />
                    <YAxis type="category" dataKey="name" width={140} tick={{ fontSize: 11 }} />
                    <Tooltip
                      content={({ active, payload }) => {
                        if (!active || !payload?.[0]?.payload) return null;
                        const p = payload[0].payload as typeof chartData[number];
                        return (
                          <div className="rounded-md border bg-popover px-2.5 py-2 text-xs shadow-md">
                            <p className="font-medium text-foreground">{p.name}</p>
                            <p className="tabular-nums mt-1 font-medium">
                              Índice pares: {formatRelativeIndex(p.peerIndex)}
                            </p>
                            <p className="tabular-nums text-muted-foreground">
                              Taxa: {formatRatePerThousand(p.rate)} un. / mil hab.
                            </p>
                            <p className="tabular-nums text-muted-foreground">
                              Índice {referenceLabel}: {formatRelativeIndex(p.index)}
                            </p>
                            {p.peerClusterLabel && (
                              <p className="text-muted-foreground text-[10px] mt-1">{p.peerClusterLabel}</p>
                            )}
                            <p className="tabular-nums text-muted-foreground">
                              {p.units.toLocaleString("pt-BR")} un. no período
                            </p>
                          </div>
                        );
                      }}
                    />
                    <Bar dataKey="peerIndex" radius={[0, 4, 4, 0]}>
                      {chartData.map((entry) => (
                        <Cell
                          key={entry.name}
                          fill={
                            entry.peerIndex < 100
                              ? "hsl(152, 45%, 38%)"
                              : "hsl(210, 55%, 45%)"
                          }
                        />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          )}

          {/* Série temporal */}
          {tsData?.found && tsData.series.length > 1 && (
            <div className="rounded-lg border bg-card p-4">
              <div className="flex items-center justify-between mb-3 flex-wrap gap-2">
                <h2 className="text-sm font-semibold flex items-center gap-1.5">
                  <TrendingUp className="h-4 w-4 text-primary" />
                  Evolução mensal
                </h2>
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-xs text-muted-foreground">Visão:</span>
                  <button
                    type="button"
                    onClick={() => setTimeSeriesCity(null)}
                    className={`text-xs px-2.5 py-1 rounded-md border transition-colors ${
                      !timeSeriesCity ? "bg-primary text-primary-foreground" : "bg-background hover:bg-muted"
                    }`}
                  >
                    Brasil
                  </button>
                  {municipalities.slice(0, 5).map((m) => (
                    <button
                      key={m.ibgeCode}
                      type="button"
                      onClick={() => setTimeSeriesCity(prev =>
                        prev?.ibge === m.ibgeCode ? null : { ibge: m.ibgeCode, name: m.name }
                      )}
                      className={`text-xs px-2.5 py-1 rounded-md border transition-colors ${
                        timeSeriesCity?.ibge === m.ibgeCode ? "bg-primary text-primary-foreground" : "bg-background hover:bg-muted"
                      }`}
                    >
                      {m.name.length > 15 ? `${m.name.slice(0, 13)}…` : m.name}
                    </button>
                  ))}
                </div>
              </div>
              <p className="text-xs text-muted-foreground mb-3">
                {timeSeriesCity ? `Município: ${timeSeriesCity.name}` : "Brasil inteiro"} ·{" "}
                {tsData.series.length} meses · princípio ativo: {tsData.activeIngredient}
              </p>
              <ResponsiveContainer width="100%" height={200}>
                <AreaChart data={tsData.series.map(r => ({
                  month: (() => {
                    const ym = r.yearMonth;
                    const ms = ["jan","fev","mar","abr","mai","jun","jul","ago","set","out","nov","dez"];
                    return `${ms[parseInt(ym.slice(4,6),10)-1]}/${ym.slice(2,4)}`;
                  })(),
                  units: r.units,
                  momPct: r.momPct,
                }))} margin={{ left: 0, right: 8, top: 8, bottom: 0 }}>
                  <defs>
                    <linearGradient id="tsGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="hsl(0,98%,48%)" stopOpacity={0.2} />
                      <stop offset="95%" stopColor="hsl(0,98%,48%)" stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" opacity={0.3} />
                  <XAxis dataKey="month" tick={{ fontSize: 11 }} />
                  <YAxis
                    tick={{ fontSize: 11 }}
                    tickFormatter={(v) => v >= 1000 ? `${(v/1000).toFixed(0)}K` : v}
                    width={48}
                  />
                  <Tooltip
                    content={({ active, payload }) => {
                      if (!active || !payload?.[0]?.payload) return null;
                      const p = payload[0].payload as { month: string; units: number; momPct: number | null };
                      return (
                        <div className="rounded-md border bg-popover px-2.5 py-2 text-xs shadow-md">
                          <p className="font-medium">{p.month}</p>
                          <p className="tabular-nums">{p.units.toLocaleString("pt-BR")} un.</p>
                          {p.momPct != null && (
                            <p className={`tabular-nums ${p.momPct > 0 ? "text-green-600" : "text-red-500"}`}>
                              {p.momPct > 0 ? "▲" : "▼"} {Math.abs(p.momPct)}% vs mês anterior
                            </p>
                          )}
                        </div>
                      );
                    }}
                  />
                  <Area
                    type="monotone"
                    dataKey="units"
                    stroke="hsl(0,98%,48%)"
                    fill="url(#tsGrad)"
                    strokeWidth={2}
                    dot={{ r: 3, fill: "hsl(0,98%,48%)" }}
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          )}

          <section className="rounded-lg border bg-card p-4 space-y-3">
            <h2 className="text-sm font-semibold">Comparar municípios</h2>
            <div className="grid gap-3 md:grid-cols-[1fr_auto_1fr] items-center">
              <select
                value={compareA}
                onChange={(e) => setCompareA(e.target.value)}
                className="rounded-md border bg-background px-3 py-2 text-sm"
              >
                {municipalities.map((m) => (
                  <option key={m.ibgeCode} value={m.ibgeCode}>
                    {m.name} ({m.state})
                  </option>
                ))}
              </select>
              <ArrowRight className="h-5 w-5 text-muted-foreground mx-auto hidden md:block" />
              <select
                value={compareB}
                onChange={(e) => setCompareB(e.target.value)}
                className="rounded-md border bg-background px-3 py-2 text-sm"
              >
                {municipalities.map((m) => (
                  <option key={m.ibgeCode} value={m.ibgeCode}>
                    {m.name} ({m.state})
                  </option>
                ))}
              </select>
            </div>
            <div className="grid md:grid-cols-2 gap-4">
              <CompareCard row={byIbge.get(compareA) ?? null} referenceLabel={referenceLabel} />
              <CompareCard row={byIbge.get(compareB) ?? null} referenceLabel={referenceLabel} />
            </div>
          </section>

          <section className="rounded-lg border bg-card overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-b">
              <h2 className="text-sm font-semibold">Todos os municípios</h2>
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <label className="flex items-center gap-2">
                  Ordenar por
                  <select
                    value={sortBy}
                    onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
                    className="rounded border bg-background px-2 py-1 text-xs"
                  >
                    <option value="peer">Índice vs pares</option>
                    <option value="index">Índice {referenceLabel}</option>
                    <option value="rate">Taxa / mil hab.</option>
                    <option value="units">Volume absoluto</option>
                  </select>
                </label>
                <button
                  type="button"
                  onClick={() => setSortDir((d) => (d === "desc" ? "asc" : "desc"))}
                  className="inline-flex items-center gap-1 rounded border bg-background px-2 py-1 hover:bg-muted transition-colors"
                  title={sortDir === "desc" ? "Maior valor no topo — clique para menor primeiro" : "Menor valor no topo — clique para maior primeiro"}
                >
                  {sortDir === "desc" ? (
                    <>
                      <ArrowDown className="h-3.5 w-3.5" />
                      Maior primeiro
                    </>
                  ) : (
                    <>
                      <ArrowUp className="h-3.5 w-3.5" />
                      Menor primeiro
                    </>
                  )}
                </button>
              </div>
            </div>
            <div className="overflow-x-auto max-h-[28rem]">
              <table className="w-full text-sm">
                <thead className="bg-muted/50 sticky top-0 z-10">
                  <tr className="text-left text-xs text-muted-foreground">
                    <th className="px-3 py-2 font-medium">Município</th>
                    <th className="px-3 py-2 font-medium">UF</th>
                    <th className="px-3 py-2 font-medium text-right">Unidades</th>
                    <th className="px-3 py-2 font-medium text-right">Pop.</th>
                    <th className="px-3 py-2 font-medium text-right">/ mil hab.</th>
                    <th className="px-3 py-2 font-medium text-right">Índice {referenceLabel}</th>
                    <th className="px-3 py-2 font-medium text-right">Índice pares</th>
                    <th className="px-3 py-2 font-medium hidden lg:table-cell">Grupo de pares</th>
                  </tr>
                </thead>
                <tbody>
                  {sortedRows.map((m) => (
                    <tr key={m.ibgeCode} className="border-t hover:bg-muted/30">
                      <td className="px-3 py-2">
                        <button
                          type="button"
                          className="text-left hover:text-primary hover:underline"
                          title="Ver série temporal deste município"
                          onClick={() => setTimeSeriesCity(prev =>
                            prev?.ibge === m.ibgeCode ? null : { ibge: m.ibgeCode, name: m.name }
                          )}
                        >
                          {m.name}
                          {timeSeriesCity?.ibge === m.ibgeCode && (
                            <span className="ml-1 text-primary text-[10px]">▲</span>
                          )}
                        </button>
                      </td>
                      <td className="px-3 py-2">{m.state}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{m.units.toLocaleString("pt-BR")}</td>
                      <td className="px-3 py-2 text-right tabular-nums">
                        {m.population ? m.population.toLocaleString("pt-BR") : "—"}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums">
                        {formatRatePerThousand(m.ratePerThousand)}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums">
                        {formatRelativeIndex(m.index)}
                      </td>
                      <td className="px-3 py-2 text-right font-medium tabular-nums text-primary">
                        {formatRelativeIndex(m.peerIndex)}
                      </td>
                      <td className="px-3 py-2 text-[11px] text-muted-foreground hidden lg:table-cell max-w-[12rem] truncate">
                        {m.peerClusterLabel ?? "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <p className="text-xs text-muted-foreground leading-relaxed max-w-3xl">
            Use o informativo{" "}
            <span className="font-medium text-foreground">Como funcionam os índices</span>{" "}
            no topo da página para metodologia e limitações.
          </p>
        </>
      )}
    </div>
  );
}