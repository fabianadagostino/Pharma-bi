import { useCallback, useMemo, useState } from "react";
import { trpc } from "@/lib/trpc";
import { PageInfoButton, PageInfoPanel, PageInfoSection } from "@/components/PageInfo";
import { Factory, Download, TrendingUp, TrendingDown, Minus } from "lucide-react";
import { PageHeader } from "@/components/PageHeader";

const UFS = [
  "AC","AL","AM","AP","BA","CE","DF","ES","GO","MA","MG","MS","MT","PA","PB","PE","PI","PR","RJ","RN","RO","RR","RS","SC","SE","SP","TO",
];

function fmtYM(ym: string | null | undefined) {
  if (!ym || ym.length < 6) return ym ?? "—";
  const months = ["jan","fev","mar","abr","mai","jun","jul","ago","set","out","nov","dez"];
  const m = parseInt(ym.slice(4, 6), 10);
  return `${months[m - 1] ?? ym.slice(4,6)}/${ym.slice(0,4)}`;
}

function fmtNum(n: number | null | undefined) {
  if (n == null) return "—";
  return n.toLocaleString("pt-BR");
}

function abrevIngrediente(name: string): string {
  const s = name.trim().toUpperCase()
    .replace(/^(CLORIDRATO|OXALATO|SULFATO|FOSFATO|TARTARATO|MALEATO|FUMARATO|BROMIDRATO|BENZOATO|ACETATO|NITRATO|CARBONATO|CITRATO|LACTATO|VALERATO|DECANOATO|HEMIFUMARATO|UNDECILATO|ENANTATO|ESTEARATO|GLUCONATO|SUCCINATO) DE /i, "")
    .replace(/^(ACIDO|ÁCIDO) /i, "")
    .trim();
  return s || name.trim().toUpperCase();
}

/** Painel "Como a página funciona" da Alta demanda. */
function HighDemandInfo({ onClose }: { onClose: () => void }) {
  const b = (t: string) => <strong className="font-medium text-foreground">{t}</strong>;
  return (
    <PageInfoPanel title="Como a página funciona" onClose={onClose}>
      <p className="text-foreground/90 leading-relaxed">
        Ranking de pares {b("princípio ativo × estado")} (ou × município) pela {b("venda (sell-out SNGPC)")}: unidades
        que as drogarias dispensaram ao paciente no último mês completo. Só controlados e antibióticos. Não é estoque
        nem compra do distribuidor.
      </p>
      <PageInfoSection title="Score (0–100)">
        <p>
          50% volume do mês + 30% crescimento contra o mês anterior + 20% penetração (unidades por mil habitantes).
          Cada parte é comparada com o P95 do recorte, ou seja, com os 5% maiores valores da lista.
        </p>
      </PageInfoSection>
      <PageInfoSection title="Produção sugerida">
        <p>
          Projeção do próximo mês: média dos últimos 3 meses ajustada pela tendência recente, limitada a 1,5× o mês
          atual para não extrapolar. É um ponto de partida: a decisão final cruza com sell-in, contratos de rede e
          sazonalidade do princípio ativo.
        </p>
      </PageInfoSection>
      <PageInfoSection title="Correção de dados">
        <p>
          Valores impossíveis na fonte (erros de digitação da ANVISA) são substituídos pela mediana dos outros meses
          daquele item.
        </p>
      </PageInfoSection>
      <PageInfoSection title="Filtros e exportação">
        <p>
          Escolha Estado ou Município, filtre por UF e por princípio ativo. O botão de exportar baixa a lista em CSV
          (abre no Excel).
        </p>
      </PageInfoSection>
    </PageInfoPanel>
  );
}

export default function HighDemand() {
  const [granularity, setGranularity] = useState<"state" | "city">("state");
  const [state, setState] = useState<string>("");
  const [ingredient, setIngredient] = useState<string>("");
  const [limit, setLimit] = useState<number>(50);
  const [showInfo, setShowInfo] = useState(false);
  const closeInfo = useCallback(() => setShowInfo(false), []);

  const { data, isLoading } = trpc.market.productionPriority.useQuery({
    granularity,
    state: state || undefined,
    activeIngredient: ingredient.trim().length >= 2 ? ingredient.trim() : undefined,
    limit,
  });

  const items = data?.found ? data.items : [];
  const scoreMax = useMemo(() => Math.max(...items.map(i => i.score), 1), [items]);

  function exportCSV() {
    if (!items.length) return;
    const header = [
      "principio_ativo","regiao","estado","unidades_mes_atual","unidades_mes_anterior",
      "variacao_mom_pct","media_3m","taxa_por_1000hab","populacao","producao_sugerida_proximo_mes","score",
    ];
    const rows = items.map(i => [
      i.activeIngredient,
      i.regionLabel,
      i.state,
      i.curUnits,
      i.prevUnits,
      i.momPct ?? "",
      i.avg3m,
      i.ratePerThousand ?? "",
      i.population ?? "",
      i.projectedNextMonth,
      i.score,
    ]);
    const csv = [header, ...rows].map(r =>
      r.map(c => {
        const s = String(c ?? "");
        return s.includes(",") || s.includes(";") || s.includes('"') ? `"${s.replace(/"/g, '""')}"` : s;
      }).join(";")
    ).join("\n");
    const blob = new Blob(["﻿" + csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `alta-demanda-${data?.curMonth ?? "export"}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="p-6 space-y-4 max-w-[1400px]">
      <PageHeader>
        <h1 className="text-2xl font-bold flex items-center gap-2">
          <Factory className="h-6 w-6" />
          Alta demanda · Prioridade de produção
          <PageInfoButton open={showInfo} onToggle={() => setShowInfo(v => !v)} label="Como a página funciona" />
        </h1>
        {showInfo && <HighDemandInfo onClose={closeInfo} />}
        {data?.found && (
          <span className="text-xs text-muted-foreground">
            Base: {fmtYM(data.curMonth)}
            {data.prevMonth && ` (vs ${fmtYM(data.prevMonth)})`} · média móvel 3M
          </span>
        )}
      </PageHeader>

      {/* Filtros */}
      <div className="flex items-center gap-2 flex-wrap bg-card border rounded-md px-3 py-2">
        <div className="flex items-center gap-0.5 p-0.5 rounded-md border bg-muted/40">
          <button
            type="button"
            aria-pressed={granularity === "state"}
            onClick={() => setGranularity("state")}
            className={`px-2.5 py-1 text-xs rounded-md ${
              granularity === "state"
                ? "bg-background shadow-sm font-medium text-foreground ring-1 ring-primary/40"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            Estado
          </button>
          <button
            type="button"
            aria-pressed={granularity === "city"}
            onClick={() => setGranularity("city")}
            className={`px-2.5 py-1 text-xs rounded-md ${
              granularity === "city"
                ? "bg-background shadow-sm font-medium text-foreground ring-1 ring-primary/40"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            Município
          </button>
        </div>

        <select
          value={state}
          onChange={(e) => setState(e.target.value)}
          className="rounded-md border bg-background px-2 py-1 text-xs"
          title="Filtrar por UF"
        >
          <option value="">Todas UFs</option>
          {UFS.map(u => <option key={u} value={u}>{u}</option>)}
        </select>

        <input
          type="text"
          value={ingredient}
          onChange={(e) => setIngredient(e.target.value)}
          placeholder="Filtrar princípio ativo (mín. 2 letras)…"
          className="rounded-md border bg-background px-2 py-1 text-xs flex-1 min-w-[200px]"
        />

        <select
          value={limit}
          onChange={(e) => setLimit(Number(e.target.value))}
          className="rounded-md border bg-background px-2 py-1 text-xs"
          title="Quantidade de linhas"
        >
          <option value={25}>Top 25</option>
          <option value={50}>Top 50</option>
          <option value={100}>Top 100</option>
          <option value={250}>Top 250</option>
        </select>

        <button
          type="button"
          onClick={exportCSV}
          disabled={!items.length}
          className="ml-auto inline-flex items-center gap-1.5 text-xs px-2.5 py-1 rounded-md border bg-background hover:bg-muted disabled:opacity-40"
        >
          <Download className="h-3.5 w-3.5" /> Exportar CSV
        </button>
      </div>

      {/* Tabela */}
      <div className="bg-card border rounded-lg overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-muted/50 text-muted-foreground uppercase tracking-wide text-[10px]">
              <tr>
                <th className="px-3 py-2 text-left">#</th>
                <th className="px-3 py-2 text-left">Princípio ativo</th>
                <th className="px-3 py-2 text-left">{granularity === "state" ? "UF" : "Município / UF"}</th>
                <th className="px-3 py-2 text-right">{data?.found ? fmtYM(data.curMonth) : "Mês atual"}</th>
                <th className="px-3 py-2 text-right">MoM</th>
                <th className="px-3 py-2 text-right">Média 3M</th>
                <th className="px-3 py-2 text-right">/ mil hab</th>
                <th className="px-3 py-2 text-right text-foreground">Produção sugerida</th>
                <th className="px-3 py-2 text-right">Score</th>
              </tr>
            </thead>
            <tbody>
              {isLoading && (
                <tr><td colSpan={9} className="text-center py-6 text-muted-foreground">Carregando…</td></tr>
              )}
              {!isLoading && !items.length && (
                <tr><td colSpan={9} className="text-center py-6 text-muted-foreground">
                  {data?.message ?? "Sem resultados para este recorte."}
                </td></tr>
              )}
              {items.map((r, i) => (
                <tr key={`${r.regionKey}-${r.activeIngredient}`} className="border-t hover:bg-muted/30">
                  <td className="px-3 py-1.5 text-muted-foreground tabular-nums">{i + 1}</td>
                  <td className="px-3 py-1.5 font-medium" title={r.activeIngredient}>
                    {abrevIngrediente(r.activeIngredient)}
                  </td>
                  <td className="px-3 py-1.5">
                    {granularity === "state"
                      ? r.state
                      : <>{r.regionLabel} <span className="text-muted-foreground">({r.state})</span></>}
                  </td>
                  <td className="px-3 py-1.5 text-right tabular-nums">{fmtNum(r.curUnits)}</td>
                  <td className="px-3 py-1.5 text-right tabular-nums">
                    {r.momPct == null ? (
                      <span
                        className="text-muted-foreground"
                        title={`Mês anterior com só ${fmtNum(r.prevUnits)} un.: variação % não é confiável`}
                      >
                        novo
                      </span>
                    ) : (
                    <span className={
                      r.momPct > 5 ? "text-green-600 font-medium" :
                      r.momPct < -5 ? "text-red-600 font-medium" :
                      "text-muted-foreground"
                    }>
                      {r.momPct > 5 ? <TrendingUp className="inline h-3 w-3 mr-0.5" /> :
                       r.momPct < -5 ? <TrendingDown className="inline h-3 w-3 mr-0.5" /> :
                       <Minus className="inline h-3 w-3 mr-0.5" />}
                      {r.momPct > 0 ? "+" : ""}{r.momPct.toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%
                    </span>
                    )}
                  </td>
                  <td className="px-3 py-1.5 text-right tabular-nums text-muted-foreground">{fmtNum(r.avg3m)}</td>
                  <td className="px-3 py-1.5 text-right tabular-nums text-muted-foreground">
                    {r.ratePerThousand != null ? r.ratePerThousand.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : "—"}
                  </td>
                  <td className="px-3 py-1.5 text-right tabular-nums font-semibold text-foreground">
                    {fmtNum(r.projectedNextMonth)}
                  </td>
                  <td className="px-3 py-1.5 text-right">
                    <div className="flex items-center gap-1.5 justify-end">
                      <div className="w-12 h-1.5 rounded-full bg-muted overflow-hidden">
                        <div
                          className="h-full rounded-full"
                          style={{
                            width: `${(r.score / scoreMax) * 100}%`,
                            backgroundColor:
                              r.score >= 70 ? "hsl(152,60%,40%)" :
                              r.score >= 40 ? "hsl(40,80%,50%)" :
                              "hsl(0,60%,55%)",
                          }}
                        />
                      </div>
                      <span className="tabular-nums font-semibold w-7 text-right">{r.score}</span>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {data?.found && (
        <p className="text-[11px] text-muted-foreground">
          {items.length} de {data.totalCandidates} candidatos. Meses usados na base:{" "}
          {data.baseMonths.map(fmtYM).join(", ")}.
        </p>
      )}
    </div>
  );
}
