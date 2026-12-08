import { useState, useCallback } from "react";
import { fmtDec } from "@/lib/numero";
import { Link } from "wouter";
import { Search, Download, TrendingUp, TrendingDown, BarChart2, Package, Building2, X, PieChart as PieIcon, Map } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { abrevFabricante } from "@/lib/fabricante";
import { PageInfoButton, PageInfoPanel, PageInfoSection } from "@/components/PageInfo";
import {
  XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Cell,
  PieChart, Pie, AreaChart, Area,
} from "recharts";
import { PageHeader } from "@/components/PageHeader";

function fmt(n: number, decimals = 2) {
  return n.toLocaleString("pt-BR", { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
}
function fmtPmc(n: number) {
  return `R$ ${fmt(n)}`;
}
/** Faixa de preço (menor–maior PMC) por fabricante, no mesmo formato das listas de barras do Dashboard. */
function PmcRangeList({ data, color = "hsl(0,98%,48%)" }: {
  data: { name: string; fullName: string; minPmc: number; maxPmc: number }[];
  color?: string;
}) {
  const max = Math.max(...data.map((d) => d.maxPmc), 1);
  return (
    <div className="space-y-2">
      {data.map((d) => {
        const left = (d.minPmc / max) * 100;
        const width = ((d.maxPmc - d.minPmc) / max) * 100;
        const single = d.minPmc === d.maxPmc;
        return (
          <div key={d.fullName} title={d.fullName}>
            <div className="flex items-baseline justify-between gap-2 text-xs mb-0.5">
              <span className="font-medium truncate">{d.name}</span>
              <span className="tabular-nums text-muted-foreground whitespace-nowrap">
                {single ? fmtPmc(d.minPmc) : `${fmtPmc(d.minPmc)} – ${fmtPmc(d.maxPmc)}`}
              </span>
            </div>
            <div className="relative w-full h-2 rounded-sm overflow-hidden bg-muted/30">
              <div
                className="absolute h-full rounded-sm"
                // Ponto único (ou faixa estreita) no máximo da escala ficava fora da barra: recua os 4px da marca.
                style={{ left: `max(0px, min(${left}%, calc(100% - 4px)))`, width: `${width}%`, backgroundColor: color, minWidth: 4 }}
              />
            </div>
          </div>
        );
      })}
    </div>
  );
}

function fmtK(n: number) {
  if (n >= 1_000_000) return `${fmt(n / 1_000_000, 1)}M`;
  if (n >= 1_000) return `${fmt(n / 1_000, 1)}k`;
  return String(Math.round(n));
}

const COLORS = ["#3b82f6", "#22c55e", "#f59e0b", "#ef4444", "#8b5cf6", "#ec4899", "#06b6d4", "#84cc16"];

function DispersionBadge({ pct, showLabel = true }: { pct: number; showLabel?: boolean }) {
  const color = pct > 100 ? "bg-red-100 text-red-700" : pct > 50 ? "bg-amber-100 text-amber-700" : "bg-green-100 text-green-700";
  const Icon = pct > 50 ? TrendingUp : TrendingDown;
  return (
    <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-semibold ${color}`}>
      <Icon className="h-3 w-3" />
      {fmt(pct, 1)}%{showLabel ? " dispersão" : ""}
    </span>
  );
}

function getInitialSearch() {
  return new URLSearchParams(window.location.search).get("search") ?? "";
}

/** Painel "Como a página funciona" da Inteligência de Preços. */
function PricingInfo({ onClose }: { onClose: () => void }) {
  const b = (t: string) => <strong className="font-medium text-foreground">{t}</strong>;
  return (
    <PageInfoPanel title="Como a página funciona" onClose={onClose}>
      <p className="text-foreground/90 leading-relaxed">
        Compara preços e volume de venda de um princípio ativo entre fabricantes. Os {b("preços")} vêm da tabela
        CMED (ANVISA), que define o teto legal de preço de cada apresentação. Não é o preço praticado na drogaria.
        O {b("volume")} vem do SNGPC: unidades dispensadas pelas drogarias, só de controlados e antibióticos.
      </p>
      <PageInfoSection title="Sem busca: maior dispersão">
        <p>
          Princípios ativos com maior diferença de preço entre fabricantes {b("na mesma apresentação")} (a vendida
          por mais fabricantes, mostrada abaixo do nome). {b("Dispersão")} = quanto o PMC mais caro está acima do
          mais barato: (máx − mín) ÷ mín. Ex.: 100% = o mais caro custa o dobro.
        </p>
        <p>Dispersões altas costumam ser medicamento de referência/marca contra genérico.</p>
        <p>Verde: até 50%. Amarelo: 50% a 100%. Vermelho: acima de 100%.</p>
      </PageInfoSection>
      <PageInfoSection title="PF e PMC">
        <p>{b("PF")} (preço fábrica, sem impostos): {b("teto legal")} do preço que a indústria cobra da farmácia ou do distribuidor, definido pela CMED/Anvisa.</p>
        <p>
          {b("PMC")} (preço máximo ao consumidor): {b("teto legal")} para a venda da farmácia ao paciente, definido pela
          CMED/Anvisa. A farmácia pode vender abaixo, nunca acima.
        </p>
        <p>
          {b("Impostos")}: a tabela CMED traz o PMC sem impostos e o PMC com PIS/COFINS em cada alíquota de ICMS. Esta
          página compara fabricantes pelo {b("PMC sem impostos")}, que não depende do estado. A coluna {b("Teto na drogaria")}
          mostra a faixa com impostos, de ICMS 0% a ICMS 23%; o teto que vale é o da alíquota do estado da drogaria.
          Ex.: Sonrisal 10 comprimidos tem PMC sem impostos de R$ 12,65 e teto na drogaria de R$ 13,75 a R$ 17,85.
        </p>
        <p>
          Etiqueta {b("preço livre")} (ao lado do PF): o produto está no regime de preço liberado da CMED. A empresa
          define o preço fábrica sem a fórmula de reajuste da CMED. O PMC continua sendo o teto na drogaria.
        </p>
      </PageInfoSection>
      <PageInfoSection title="Apresentação">
        <p>
          Os preços vêm da CMED exatamente como publicados, um por apresentação registrada. O agrupamento de
          apresentações iguais é feito pelo sistema, lendo o texto da apresentação; nenhum preço é estimado.
        </p>
        <p>
          Ao buscar um princípio ativo, a página abre na apresentação com mais fabricantes (ex.: “500 mg/ml ·
          solução oral gotas · 20 ml”). Troque na lista para comparar outra.
        </p>
        <p>
          Apresentações iguais têm a mesma dose, forma e quantidade; o material da embalagem (plástico, vidro,
          âmbar) é ignorado. “242 × 20 ml” é uma caixa com 242 frascos, normalmente de uso hospitalar.
        </p>
        <p>
          “Todas as apresentações” mistura tamanhos de embalagem: a dispersão vira 1 frasco contra uma caixa de
          centenas e não serve para comparar preço.
        </p>
      </PageInfoSection>
      <PageInfoSection title="Resumo e faixa de teto legal por fabricante">
        <p>
          Menor, médio e maior PMC da apresentação escolhida, e quantos fabricantes a vendem. O gráfico mostra a
          faixa de PMC de cada fabricante.
        </p>
      </PageInfoSection>
      <PageInfoSection title="Portfólio por fabricante (CMED)">
        <p>
          Quantas apresentações cada fabricante tem registradas na tabela CMED para o princípio ativo.
          Mede o tamanho do portfólio, {b("não a venda")}: o SNGPC informa só princípio ativo, cidade e
          unidades, sem fabricante. Por isso não existe participação de venda por fabricante nesta base.
        </p>
      </PageInfoSection>
      <PageInfoSection title="Volume por estado e tendência">
        <p>
          Unidades vendidas por UF no mês mais recente completo, com a variação contra o mês anterior (MoM), e a
          evolução mês a mês no Brasil.
        </p>
      </PageInfoSection>
      <PageInfoSection title="Downloads">
        <p>{b("Relatório .txt:")} resumo de preços e volume do princípio ativo.</p>
        <p>{b("SNGPC CSV:")} os dados de venda em planilha.</p>
      </PageInfoSection>
    </PageInfoPanel>
  );
}

export default function Pricing() {
  const [search, setSearch] = useState(getInitialSearch);
  const [debouncedSearch, setDebouncedSearch] = useState(() => getInitialSearch().trim());
  const [debounceTimer, setDebounceTimer] = useState<ReturnType<typeof setTimeout> | null>(null);
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [showInfo, setShowInfo] = useState(false);
  const closeInfo = useCallback(() => setShowInfo(false), []);

  const handleSearch = useCallback((v: string) => {
    setSearch(v);
    setShowSuggestions(true);
    if (debounceTimer) clearTimeout(debounceTimer);
    const t = setTimeout(() => { setDebouncedSearch(v.trim()); setPresentationKey(undefined); }, 400);
    setDebounceTimer(t);
  }, [debounceTimer]);

  /** Abre direto o princípio ativo (sem esperar escolher na lista de sugestões). */
  const openIngredient = useCallback((name: string, presentation?: string) => {
    if (debounceTimer) clearTimeout(debounceTimer);
    setSearch(name);
    setDebouncedSearch(name);
    setPresentationKey(presentation);
    setShowSuggestions(false);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }, [debounceTimer]);

  const { data: suggestions } = trpc.medications.list.useQuery(
    { search: search.trim() || undefined, limit: 8, offset: 0 },
    { enabled: search.trim().length >= 2 && showSuggestions },
  );

  // Apresentação escolhida (undefined = a que tem mais fabricantes; "all" = todas).
  const [presentationKey, setPresentationKey] = useState<string | undefined>(
    () => new URLSearchParams(window.location.search).get("apresentacao") ?? undefined,
  );

  const { data: pricing, isLoading } = trpc.pricing.competitorPricing.useQuery(
    { search: debouncedSearch, presentation: presentationKey },
    { enabled: debouncedSearch.length >= 2, keepPreviousData: true },
  );

  // Faixa do teto na drogaria com impostos (colunas "PMC 0 %" e "PMC 23 %" da CMED) nos produtos exibidos.
  const taxRange = (() => {
    if (!pricing?.found) return null;
    const lo = pricing.products.map((p) => p.pmcIcms0).filter((v): v is number => v != null && v > 0);
    const hi = pricing.products.map((p) => p.pmcIcmsMax).filter((v): v is number => v != null && v > 0);
    return lo.length && hi.length ? { min: Math.min(...lo), max: Math.max(...hi) } : null;
  })();
  const selectedPresentationLabel = !pricing?.found
    ? ""
    : pricing.selectedPresentation === "all"
      ? "todas as apresentações (não comparável)"
      : pricing.presentations.find((p) => p.key === pricing.selectedPresentation)?.label ?? "";

  const { data: portfolio } = trpc.pricing.manufacturerPortfolio.useQuery(
    { search: debouncedSearch },
    { enabled: debouncedSearch.length >= 2 },
  );
  // Até 7 fabricantes + "Outros", para as fatias somarem 100%.
  const portfolioSlices = (() => {
    if (!portfolio?.found) return [];
    const top = portfolio.items.slice(0, 7).map((i) => ({ name: i.manufacturer, value: i.presentations, pct: i.sharePct }));
    const rest = portfolio.items.slice(7);
    if (rest.length) {
      const value = rest.reduce((a, i) => a + i.presentations, 0);
      top.push({ name: `Outros (${rest.length} fabricantes)`, value, pct: Math.round((value / portfolio.totalPresentations) * 1000) / 10 });
    }
    return top;
  })();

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
        // Mesmos números da tela: só a apresentação escolhida (não mistura 1 frasco com caixa de 242).
        pricing?.found && pricing.summary ? [
          `Apresentação: ${selectedPresentationLabel}`,
          `Produtos: ${pricing.summary.productCount}  |  Fabricantes: ${pricing.summary.manufacturerCount}`,
          ...(pricing.summary.manufacturerCount > 1 ? [
            `Menor teto legal (PMC sem impostos): ${fmtPmcV(pricing.summary.minPmc)}`,
            `Teto legal médio (PMC sem impostos): ${fmtPmcV(pricing.summary.avgPmc)}`,
            `Maior teto legal (PMC sem impostos): ${fmtPmcV(pricing.summary.maxPmc)}`,
            `Dispersão (variação): ${fmtDec(pricing.summary.dispersionPct, 1)}%`,
          ] : [
            `Teto legal (PMC sem impostos): ${fmtPmcV(pricing.summary.maxPmc)} (um só fabricante: sem comparação)`,
          ]),
          taxRange ? `Teto na drogaria com PIS/COFINS e ICMS: ${fmtPmcV(taxRange.min)} (ICMS 0%) a ${fmtPmcV(taxRange.max)} (ICMS 23%), conforme o estado.` : "",
          `PMC = teto legal de venda ao consumidor definido pela CMED. O preço praticado costuma ser menor e não está nesta base.`,
        ].join("\n") : "Sem dados CMED.",
        ``,
        `─── VOLUME SNGPC (canal controlado) ───`,
        r.sngpc.latestMonth ? `Referência: ${fmtYm(r.sngpc.latestMonth)}` : "",
        r.sngpc.momPct != null ? `Variação MoM: ${r.sngpc.momPct > 0 ? "+" : ""}${fmtDec(r.sngpc.momPct, 1)}%` : "",
        r.sngpc.trend.map((t) => `  ${fmtYm(t.yearMonth)}: ${fmtN(t.units)} un.`).join("\n"),
        ``,
        `─── TOP ESTADOS ───`,
        r.states.map((s) => `  ${s.state}: ${fmtN(s.units)} un.`).join("\n"),
        ``,
        `─── PORTFÓLIO POR FABRICANTE (CMED, nº de apresentações; não é venda) ───`,
        r.manufacturers.map((m) => `  ${m.manufacturer}: ${fmtN(m.units)} apresentações`).join("\n"),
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
          name: abrevFabricante(m.manufacturer),
          fullName: m.manufacturer,
          minPmc: m.minPmc,
          maxPmc: m.maxPmc,
        }))
    : [];

  return (
    <div className="p-6 max-w-6xl space-y-6">
      {/* Header */}
      <PageHeader>
        <h1 className="text-2xl font-bold flex items-center gap-2">
          <BarChart2 className="h-6 w-6 text-blue-600" />
          Inteligência de Preços
          <PageInfoButton open={showInfo} onToggle={() => setShowInfo(v => !v)} label="Como a página funciona" />
        </h1>
        {showInfo && <PricingInfo onClose={closeInfo} />}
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
      </PageHeader>

      {/* Busca com autocomplete */}
      <div className="relative max-w-sm">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground pointer-events-none" />
        <input
          value={search}
          onChange={(e) => handleSearch(e.target.value)}
          onFocus={() => setShowSuggestions(true)}
          onBlur={() => setTimeout(() => setShowSuggestions(false), 150)}
          onKeyDown={(e) => {
            if (e.key === "Escape") { setShowSuggestions(false); return; }
            if (e.key !== "Enter") return;
            // Enter: busca o que foi digitado na hora e fecha as sugestões.
            e.preventDefault();
            if (debounceTimer) clearTimeout(debounceTimer);
            const term = search.trim();
            if (term !== debouncedSearch) setPresentationKey(undefined);
            setDebouncedSearch(term);
            setShowSuggestions(false);
          }}
          placeholder="Buscar por princípio ativo (ex.: sertralina)"
          className="w-full pl-9 pr-8 py-2 text-sm rounded-md border bg-background focus:outline-none focus:ring-2 focus:ring-ring"
        />
        {search && (
          <button
            type="button"
            className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
            onClick={() => { setSearch(""); setDebouncedSearch(""); setPresentationKey(undefined); setShowSuggestions(false); }}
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
                    setPresentationKey(undefined);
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
                  {pricing.summary && (pricing.summary.manufacturerCount > 1 ? (
                    <DispersionBadge pct={pricing.summary.dispersionPct} />
                  ) : (
                    <span
                      className="inline-flex items-center rounded-full px-2 py-0.5 text-xs font-semibold bg-muted text-muted-foreground"
                      title="Só um fabricante tem esta apresentação: não há outro teto legal para comparar."
                    >
                      sem comparação · 1 fabricante
                    </span>
                  ))}
                </div>
                <div className="flex items-center gap-3 flex-wrap">
                  {pricing.summary?.sngpcUnits && (
                    <div className="text-xs text-muted-foreground">
                      Venda SNGPC no mês: <span className="font-semibold text-foreground">{fmtK(pricing.summary.sngpcUnits)} un.</span>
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
              {pricing.presentations.length > 0 && (
                <div className="space-y-1">
                  <label className="flex flex-wrap items-center gap-2 text-sm">
                    <span className="text-muted-foreground">Apresentação:</span>
                    <select
                      value={pricing.selectedPresentation}
                      onChange={(e) => setPresentationKey(e.target.value)}
                      className="rounded-md border bg-background px-3 py-1.5 text-sm max-w-full"
                    >
                      {pricing.presentations.map((p) => (
                        <option key={p.key} value={p.key}>
                          {p.label} — {p.manufacturerCount} {p.manufacturerCount === 1 ? "fabricante" : "fabricantes"}
                        </option>
                      ))}
                      <option value="all">Todas as apresentações ({pricing.presentations.length}) — não comparável</option>
                    </select>
                  </label>
                  <p className="text-[11px] text-muted-foreground leading-snug">
                    {pricing.selectedPresentation === "all"
                      ? "Mistura doses, formas e tamanhos de embalagem: a dispersão compara, por exemplo, 1 frasco com uma caixa de 200 frascos. Use só como visão geral."
                      : "Preços, dispersão, gráfico e tabela comparam só esta apresentação (mesma dose, forma e quantidade) entre fabricantes. A lista vem ordenada pela que tem mais fabricantes."}
                  </p>
                </div>
              )}
              {pricing.summary && (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div className="rounded-md bg-muted/40 p-3">
                    <p className="text-xs text-muted-foreground" title="PMC sem impostos (sem PIS/COFINS e sem ICMS), como na tabela CMED. É a base para comparar fabricantes; o teto na drogaria soma os impostos do estado.">Menor teto legal <span className="text-[10px]">(sem impostos)</span></p>
                    {pricing.summary.manufacturerCount > 1
                      ? <p className="text-lg font-bold text-green-600">{fmtPmc(pricing.summary.minPmc)}</p>
                      : <p className="text-lg font-bold text-muted-foreground" title="Só um fabricante nesta apresentação: não há menor para comparar.">—</p>}
                  </div>
                  <div className="rounded-md bg-muted/40 p-3">
                    <p className="text-xs text-muted-foreground" title="PMC sem impostos (sem PIS/COFINS e sem ICMS), como na tabela CMED. É a base para comparar fabricantes; o teto na drogaria soma os impostos do estado.">Teto legal médio <span className="text-[10px]">(sem impostos)</span></p>
                    {pricing.summary.manufacturerCount > 1
                      ? <p className="text-lg font-bold">{fmtPmc(pricing.summary.avgPmc)}</p>
                      : <p className="text-lg font-bold text-muted-foreground" title="Só um fabricante nesta apresentação: não há média entre fabricantes.">—</p>}
                  </div>
                  <div className="rounded-md bg-muted/40 p-3">
                    <p className="text-xs text-muted-foreground" title="PMC sem impostos (sem PIS/COFINS e sem ICMS), como na tabela CMED. É a base para comparar fabricantes; o teto na drogaria soma os impostos do estado.">Maior teto legal <span className="text-[10px]">(sem impostos)</span></p>
                    <p className={`text-lg font-bold ${pricing.summary.manufacturerCount > 1 ? "text-red-600" : ""}`}>{fmtPmc(pricing.summary.maxPmc)}</p>
                  </div>
                  <div className="rounded-md bg-muted/40 p-3">
                    <p className="text-xs text-muted-foreground">Fabricantes</p>
                    <p className="text-lg font-bold">{pricing.summary.manufacturerCount}</p>
                    <p className="text-xs text-muted-foreground">{pricing.summary.productCount} {pricing.summary.productCount === 1 ? "produto" : "produtos"}</p>
                  </div>
                </div>
              )}
              {pricing.summary && (
                <p className="text-[11px] text-muted-foreground leading-snug">
                  Cada fabricante tem seu próprio teto legal (PMC) definido pela CMED. Os cartões mostram o PMC{" "}
                  <strong className="font-medium text-foreground">sem impostos</strong>, para comparar fabricantes sem o efeito do
                  ICMS de cada estado.{taxRange && (
                    <> Com PIS/COFINS e ICMS, o teto na drogaria desta apresentação vai de{" "}
                    <strong className="font-medium text-foreground">{fmtPmc(taxRange.min)}</strong> (ICMS 0%) a{" "}
                    <strong className="font-medium text-foreground">{fmtPmc(taxRange.max)}</strong> (ICMS 23%), conforme o estado.</>
                  )} O preço praticado na farmácia costuma ser menor e não está nesta base. Menor e maior comparam os
                  fabricantes desta apresentação.
                </p>
              )}
            </div>

            {/* Gráfico PMC por fabricante */}
            {manufacturerChartData.length > 0 && (
              <div className="rounded-xl border bg-card p-4">
                <h3 className="text-sm font-semibold mb-3 flex items-center gap-1.5">
                  <Building2 className="h-4 w-4" />
                  Faixa de teto legal por fabricante
                </h3>
                <PmcRangeList data={manufacturerChartData} />
                <p className="text-[11px] text-muted-foreground mt-3 leading-snug">
                  Preço máximo ao consumidor (PMC, teto legal da tabela CMED) das apresentações de cada fabricante. O trecho vermelho
                  vai do menor ao maior PMC; quando é só um ponto, o fabricante tem um único preço. Passe o mouse para ver o nome completo.
                </p>
              </div>
            )}

            {/* Portfólio CMED por fabricante (não é venda: o SNGPC não informa fabricante) */}
            {portfolio?.found && portfolioSlices.length > 0 && (
              <div className="rounded-xl border bg-card p-4">
                <h3 className="text-sm font-semibold mb-1 flex items-center gap-1.5">
                  <PieIcon className="h-4 w-4" />
                  Portfólio por fabricante (CMED)
                  <span className="text-xs font-normal text-muted-foreground ml-1">
                    ({portfolio.totalPresentations.toLocaleString("pt-BR")} {portfolio.totalPresentations === 1 ? "apresentação" : "apresentações"} · {portfolio.manufacturerCount} {portfolio.manufacturerCount === 1 ? "fabricante" : "fabricantes"})
                  </span>
                </h3>
                <p className="text-xs text-muted-foreground mb-3">
                  Quantas apresentações cada fabricante tem registradas na tabela CMED para este princípio ativo, em
                  todas as apresentações. <strong className="font-medium text-foreground">Não é venda:</strong> o SNGPC
                  não informa o fabricante, só o princípio ativo.
                </p>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-center">
                  <ResponsiveContainer width="100%" height={200}>
                    <PieChart>
                      <Pie
                        data={portfolioSlices}
                        cx="50%"
                        cy="50%"
                        innerRadius={50}
                        outerRadius={80}
                        paddingAngle={2}
                        dataKey="value"
                        nameKey="name"
                      >
                        {portfolioSlices.map((_, idx) => (
                          <Cell key={idx} fill={COLORS[idx % COLORS.length]} />
                        ))}
                      </Pie>
                      <Tooltip formatter={(v, n) => [`${Number(v).toLocaleString("pt-BR")} apresentações`, String(n)]} />
                    </PieChart>
                  </ResponsiveContainer>
                  <div className="space-y-1 text-xs">
                    {portfolioSlices.map((s, idx) => (
                      <div key={s.name} className="flex items-center gap-2" title={s.name}>
                        <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ background: COLORS[idx % COLORS.length] }} />
                        <span className="flex-1 truncate">{s.name}</span>
                        <span className="tabular-nums font-semibold">{fmtDec(s.pct, 1)}%</span>
                        <span className="tabular-nums text-muted-foreground">{s.value} apres.</span>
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
                  <span className="text-xs text-muted-foreground ml-auto">último mês completo{stateBreakdown.yearMonth ? ` (${stateBreakdown.yearMonth.slice(4)}/${stateBreakdown.yearMonth.slice(0, 4)}) vs anterior` : ""}</span>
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
                                {s.momPct > 0 ? "+" : ""}{fmtDec(s.momPct, 1)}%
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
                      <th className="text-left px-4 py-2" title="Preço fábrica sem impostos: teto legal do preço que a indústria cobra da farmácia ou do distribuidor, definido pela CMED/Anvisa.">PF<span className="block text-[10px] font-normal whitespace-nowrap">preço fábrica, sem impostos</span></th>
                      <th className="text-left px-4 py-2" title="Preço máximo ao consumidor sem impostos (sem PIS/COFINS e sem ICMS), como na tabela CMED. Base para comparar fabricantes.">PMC (teto legal)<span className="block text-[10px] font-normal whitespace-nowrap">sem impostos</span></th>
                      <th className="text-left px-4 py-2" title="Teto legal na drogaria com PIS/COFINS e ICMS, das colunas da própria tabela CMED: de ICMS 0% a ICMS 23%. Vale a alíquota do estado da drogaria. A drogaria pode vender abaixo, nunca acima.">Teto na drogaria<span className="block text-[10px] font-normal whitespace-nowrap">com impostos, conforme ICMS</span></th>
                      <th className="text-left px-4 py-2">Tarja</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {pricing.products.map((p) => (
                      <tr key={p.id} className="hover:bg-muted/30">
                        <td className="px-4 py-2 font-medium">{p.name}</td>
                        <td className="px-4 py-2 text-muted-foreground text-xs">{p.manufacturer}</td>
                        <td className="px-4 py-2 text-xs text-muted-foreground max-w-[200px] truncate">{p.presentation}</td>
                        <td className="px-4 py-2 text-right tabular-nums whitespace-nowrap">
                          {p.pfSemImpostos != null ? fmtPmc(p.pfSemImpostos) : "—"}
                          {p.regimenPreco === "Liberado" && (
                            <span
                              className="ml-1.5 rounded px-1 py-0.5 text-[10px] font-medium bg-amber-100 text-amber-800 align-middle"
                              title="Preço livre: a empresa define o preço fábrica sem a fórmula de reajuste da CMED (regime de preço liberado). O PMC continua sendo o teto na drogaria."
                            >
                              preço livre
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-2 text-right tabular-nums font-semibold text-blue-600 whitespace-nowrap">
                          {fmtPmc(p.cmedPmc)}
                        </td>
                        <td className="px-4 py-2 text-right tabular-nums text-xs text-muted-foreground whitespace-nowrap">
                          {p.pmcIcms0 != null && p.pmcIcmsMax != null ? `${fmtPmc(p.pmcIcms0)} – ${fmtPmc(p.pmcIcmsMax)}` : "—"}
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
            Maior dispersão do teto legal (PMC) entre fabricantes
          </h2>
          <p className="text-xs text-muted-foreground">
            Princípios ativos com maior diferença de PMC entre fabricantes <strong className="font-medium text-foreground">na mesma
            apresentação</strong> (mesma dose, forma e quantidade), usando a apresentação vendida por mais fabricantes.
            Alta dispersão indica espaço para concorrência de preço.
          </p>
          <div className="rounded-xl border bg-card overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-muted/40 text-xs text-muted-foreground">
                  <tr>
                    <th className="text-left px-4 py-2">#</th>
                    <th className="text-left px-4 py-2">Princípio Ativo</th>
                    <th className="text-right px-4 py-2" title="Cada fabricante tem seu próprio teto legal de venda ao consumidor (PMC), definido pela CMED/Anvisa. A farmácia pode vender abaixo, nunca acima.">Menor teto legal</th>
                    <th className="text-right px-4 py-2" title="Cada fabricante tem seu próprio teto legal de venda ao consumidor (PMC), definido pela CMED/Anvisa. A farmácia pode vender abaixo, nunca acima.">Maior teto legal</th>
                    <th className="text-right px-4 py-2">Dispersão (variação)</th>
                    <th className="text-right px-4 py-2">Fabricantes</th>
                    <th className="px-4 py-2"></th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {topDispersion.map((r, i) => (
                    <tr key={r.activeIngredient} className="hover:bg-muted/30">
                      <td className="px-4 py-2 text-muted-foreground tabular-nums">{i + 1}</td>
                      <td className="px-4 py-2">
                        <div className="font-medium">{r.activeIngredient}</div>
                        <div className="text-xs text-muted-foreground">{r.presentationLabel}</div>
                      </td>
                      <td className="px-4 py-2 text-right tabular-nums text-green-600">{fmtPmc(r.minPmc)}</td>
                      <td className="px-4 py-2 text-right tabular-nums text-red-600">{fmtPmc(r.maxPmc)}</td>
                      <td className="px-4 py-2 text-right">
                        <DispersionBadge pct={r.dispersionPct} showLabel={false} />
                      </td>
                      <td className="px-4 py-2 text-right tabular-nums text-muted-foreground">{r.manufacturerCount}</td>
                      <td className="px-4 py-2">
                        <button
                          type="button"
                          className="text-xs text-primary hover:underline"
                          onClick={() => openIngredient(r.activeIngredient, r.presentationKey)}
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
