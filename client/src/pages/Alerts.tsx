import { useState } from "react";
import { Bell, AlertTriangle, TrendingUp, TrendingDown, Check, CheckCheck, RefreshCw, ChevronDown, ChevronUp, Mail, Info } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { Link } from "wouter";

type AlertType = "demand_spike" | "demand_drop" | "stockout_predicted" | "competitor_gain" | "price_change";
type Severity = "critical" | "high" | "medium" | "low";

const ALERT_TYPE_LABELS: Record<AlertType, string> = {
  demand_spike: "Alta de demanda",
  demand_drop: "Queda de demanda",
  stockout_predicted: "Risco de ruptura",
  competitor_gain: "Concorrente em alta",
  price_change: "Mudança de preço",
};

const ALERT_TYPE_ICONS: Record<AlertType, React.ComponentType<{ className?: string }>> = {
  demand_spike: TrendingUp,
  demand_drop: TrendingDown,
  stockout_predicted: AlertTriangle,
  competitor_gain: TrendingUp,
  price_change: AlertTriangle,
};

const SEVERITY_COLORS: Record<Severity, string> = {
  critical: "bg-red-100 text-red-800 dark:bg-red-950/50 dark:text-red-300 border-red-200",
  high: "bg-orange-100 text-orange-800 dark:bg-orange-950/50 dark:text-orange-300 border-orange-200",
  medium: "bg-amber-100 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300 border-amber-200",
  low: "bg-blue-100 text-blue-800 dark:bg-blue-950/50 dark:text-blue-300 border-blue-200",
};

const SEVERITY_DOT: Record<Severity, string> = {
  critical: "bg-red-500",
  high: "bg-orange-500",
  medium: "bg-amber-500",
  low: "bg-blue-500",
};

const SEVERITY_LABELS: Record<Severity, string> = {
  critical: "Crítico",
  high: "Alto",
  medium: "Médio",
  low: "Baixo",
};

function formatYM(ym: string) {
  if (!ym || ym.length < 6) return ym;
  const ms = ["jan","fev","mar","abr","mai","jun","jul","ago","set","out","nov","dez"];
  const m = parseInt(ym.slice(4, 6), 10);
  return `${ms[m - 1]}/${ym.slice(0, 4)}`;
}

function AlertCard({
  item,
  onAcknowledge,
}: {
  item: {
    id: number;
    type: string;
    severity: string;
    acknowledged: boolean;
    createdAt: string;
    municipalityName?: string | null;
    payload?: Record<string, unknown> | null;
  };
  onAcknowledge: (id: number) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const type = item.type as AlertType;
  const severity = item.severity as Severity;
  const Icon = ALERT_TYPE_ICONS[type] ?? AlertTriangle;
  const p = item.payload ?? {};

  const isStateLevelAlert = type === "competitor_gain";

  const cityLabel = isStateLevelAlert
    ? (p.state ? `Estado: ${p.state}` : null)
    : item.municipalityName
      ? `${item.municipalityName} (${p.state ?? ""})`
      : p.state ? `${p.cityIbge ?? ""}  — ${p.state}` : null;

  const ratio = p.ratio ? parseFloat(String(p.ratio)) : null;
  const ratioLabel = ratio != null
    ? `${ratio.toFixed(1)}× ${type === "demand_spike" ? "acima" : "abaixo"} da média`
    : type === "competitor_gain" && p.momPct != null
      ? `+${Number(p.momPct).toFixed(1)}% MoM em ${p.cityCount ?? "?"} cidades`
      : type === "stockout_predicted" && p.cityPct != null && p.statePct != null
      ? `cidade ${Number(p.cityPct) > 0 ? "+" : ""}${Number(p.cityPct).toFixed(0)}% vs estado ${Number(p.statePct) > 0 ? "+" : ""}${Number(p.statePct).toFixed(0)}% — possível falta no PDV`
      : null;

  return (
    <div className={`rounded-lg border p-4 ${item.acknowledged ? "opacity-50" : ""} ${SEVERITY_COLORS[severity] ?? ""}`}>
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-3 min-w-0">
          <span className={`w-2 h-2 rounded-full mt-1.5 shrink-0 ${SEVERITY_DOT[severity] ?? "bg-gray-400"}`} />
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 flex-wrap">
              <Icon className="h-3.5 w-3.5 shrink-0" />
              <span className="font-semibold text-sm">{ALERT_TYPE_LABELS[type] ?? type}</span>
              <span className="text-xs opacity-75">{SEVERITY_LABELS[severity]}</span>
            </div>
            {!!p.activeIngredient && (
              <p className="text-sm font-medium mt-0.5">{String(p.activeIngredient)}</p>
            )}
            {cityLabel && (
              <p className="text-xs opacity-75 mt-0.5">{cityLabel}</p>
            )}
            {ratioLabel && (
              <p className="text-xs mt-0.5">{ratioLabel}</p>
            )}
          </div>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            className="text-xs opacity-60 hover:opacity-100 p-1"
            onClick={() => setExpanded(e => !e)}
            title="Ver detalhes"
          >
            {expanded ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
          </button>
          {!item.acknowledged && (
            <button
              type="button"
              className="text-xs p-1 opacity-60 hover:opacity-100"
              title="Marcar como lido"
              onClick={() => onAcknowledge(item.id)}
            >
              <Check className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>

      {expanded && (
        <div className="mt-3 pt-3 border-t border-black/10 text-xs space-y-1">
          {!!p.yearMonth && <p><span className="opacity-70">Período:</span> {formatYM(String(p.yearMonth))}</p>}
          {/* demand_spike / demand_drop */}
          {p.units != null && <p><span className="opacity-70">Unidades vendidas (mês):</span> {Number(p.units).toLocaleString("pt-BR")}</p>}
          {p.avgUnits != null && type !== "competitor_gain" && type !== "stockout_predicted" && (
            <p><span className="opacity-70">Média histórica:</span> {Number(p.avgUnits).toLocaleString("pt-BR", { maximumFractionDigits: 0 })}</p>
          )}
          {/* competitor_gain */}
          {type === "competitor_gain" && p.stateUnits != null && (
            <p><span className="opacity-70">Volume estado:</span> {Number(p.stateUnits).toLocaleString("pt-BR")} un.</p>
          )}
          {type === "competitor_gain" && p.avgUnits != null && (
            <p><span className="opacity-70">Média histórica estado:</span> {Number(p.avgUnits).toLocaleString("pt-BR", { maximumFractionDigits: 0 })} un.</p>
          )}
          {type === "competitor_gain" && p.cityCount != null && p.avgCities != null && (
            <p><span className="opacity-70">Cidades:</span> {Number(p.cityCount)} atual vs {Number(p.avgCities).toFixed(0)} média — concentração regional</p>
          )}
          {/* stockout_predicted — proxy de ruptura no PDV */}
          {type === "stockout_predicted" && (
            <>
              {p.curUnits != null && p.prevUnits != null && (
                <p>
                  <span className="opacity-70">Cidade (sell-out):</span>{" "}
                  {Number(p.prevUnits).toLocaleString("pt-BR")} → {Number(p.curUnits).toLocaleString("pt-BR")} un.{" "}
                  <span className="text-red-600 font-semibold">
                    ({Number(p.cityPct) > 0 ? "+" : ""}{Number(p.cityPct).toFixed(1)}%)
                  </span>
                </p>
              )}
              {p.statePct != null && (
                <p>
                  <span className="opacity-70">Estado (demanda regional):</span>{" "}
                  <span className={Number(p.statePct) >= 0 ? "text-green-600" : ""}>
                    {Number(p.statePct) > 0 ? "+" : ""}{Number(p.statePct).toFixed(1)}%
                  </span>{" "}
                  — demanda{" "}
                  {Number(p.statePct) >= 0 ? "estável/subindo" : "em queda moderada"}
                </p>
              )}
              {p.prevYearMonth && p.yearMonth && (
                <p className="opacity-70">Comparação: {formatYM(String(p.prevYearMonth))} → {formatYM(String(p.yearMonth))}</p>
              )}
              <p className="opacity-70 italic">
                Proxy: queda local sem queda regional sugere falta de produto na gôndola, não queda de demanda. Confirme com drogaria ou sell-in.
              </p>
            </>
          )}
          {/* links cruzados */}
          {!!p.activeIngredient && !!p.cityIbge && (
            <div className="mt-2">
              <Link
                href={`/mercado-relativo?search=${encodeURIComponent(String(p.activeIngredient))}&cityIbge=${p.cityIbge}`}
                className="inline-flex items-center gap-1 text-xs underline opacity-80 hover:opacity-100"
              >
                Ver no Mercado Relativo →
              </Link>
            </div>
          )}
          {!!p.activeIngredient && isStateLevelAlert && (
            <div className="mt-2">
              <Link
                href={`/precos?search=${encodeURIComponent(String(p.activeIngredient))}`}
                className="inline-flex items-center gap-1 text-xs underline opacity-80 hover:opacity-100"
              >
                Ver preços e tendência →
              </Link>
            </div>
          )}
          <p className="opacity-50">Criado em: {new Date(item.createdAt).toLocaleString("pt-BR")}</p>
        </div>
      )}
    </div>
  );
}

export default function Alerts() {
  const utils = trpc.useContext();
  const [typeFilter, setTypeFilter] = useState<AlertType | "">("");
  const [severityFilter, setSeverityFilter] = useState<Severity | "">("");
  const [showAcknowledged, setShowAcknowledged] = useState(false);
  const [page, setPage] = useState(0);
  const PAGE_SIZE = 30;

  const { data, isLoading, refetch } = trpc.alerts.list.useQuery({
    type: typeFilter || undefined,
    severity: severityFilter || undefined,
    acknowledged: showAcknowledged ? undefined : false,
    limit: PAGE_SIZE,
    offset: page * PAGE_SIZE,
  });

  const { data: summary } = trpc.alerts.summary.useQuery();

  const acknowledge = trpc.alerts.acknowledge.useMutation({
    onSuccess: () => { void utils.alerts.list.invalidate(); void utils.alerts.summary.invalidate(); void utils.dashboard.alertsSummary.invalidate(); },
  });

  const acknowledgeAll = trpc.alerts.acknowledgeAll.useMutation({
    onSuccess: () => { void utils.alerts.list.invalidate(); void utils.alerts.summary.invalidate(); void utils.dashboard.alertsSummary.invalidate(); },
  });

  const sendDigest = trpc.alerts.sendDigest.useMutation();
  const [digestMsg, setDigestMsg] = useState<string | null>(null);

  const total = data?.total ?? 0;
  const hasMore = (page + 1) * PAGE_SIZE < total;

  return (
    <div className="p-6 max-w-5xl space-y-6">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <h1 className="text-2xl font-bold flex items-center gap-2">
          <Bell className="h-6 w-6" />
          Alertas
          {summary && summary.totalUnread > 0 && (
            <span className="ml-1 inline-flex items-center justify-center rounded-full bg-red-500 text-white text-xs font-bold w-6 h-6">
              {summary.totalUnread > 99 ? "99+" : summary.totalUnread}
            </span>
          )}
        </h1>
        <div className="flex gap-2">
          <button
            type="button"
            className="text-xs flex items-center gap-1.5 px-3 py-1.5 rounded-md border bg-background hover:bg-muted transition-colors"
            onClick={() => void refetch()}
            title="Atualizar"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Atualizar
          </button>
          {summary && summary.totalUnread > 0 && (
            <button
              type="button"
              className="text-xs flex items-center gap-1.5 px-3 py-1.5 rounded-md border bg-background hover:bg-muted transition-colors"
              onClick={() => void acknowledgeAll.mutateAsync({})}
            >
              <CheckCheck className="h-3.5 w-3.5" />
              Marcar todos como lido
            </button>
          )}
          <button
            type="button"
            className="text-xs flex items-center gap-1.5 px-3 py-1.5 rounded-md border bg-background hover:bg-muted transition-colors"
            disabled={sendDigest.isPending}
            onClick={() => {
              sendDigest.mutate(undefined, {
                onSuccess: (r) => setDigestMsg(r.ok ? `Email enviado para ${r.to} (${r.count} alertas)` : (r.message ?? "Não enviado")),
              });
            }}
          >
            <Mail className="h-3.5 w-3.5" />
            {sendDigest.isPending ? "Enviando…" : "Receber por email"}
          </button>
        </div>
      </div>

      {digestMsg && (
        <div className="rounded-md bg-blue-50 dark:bg-blue-950/30 border border-blue-200 px-4 py-2 text-sm text-blue-800 dark:text-blue-200 flex justify-between items-center">
          <span>{digestMsg}</span>
          <button type="button" onClick={() => setDigestMsg(null)} className="ml-2 opacity-60 hover:opacity-100">×</button>
        </div>
      )}

      <div className="rounded-md bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-800 px-4 py-3 text-xs text-blue-900 dark:text-blue-200 flex items-start gap-2">
        <Info className="h-4 w-4 mt-0.5 shrink-0" />
        <div className="leading-snug space-y-1">
          <p>
            Os alertas comparam a <strong>Venda (sell-out SNGPC)</strong> de cada cidade × princípio ativo
            no mês mais recente com os meses anteriores.
          </p>
          <ul className="list-disc pl-4 space-y-0.5">
            <li><strong>Alta de demanda:</strong> a cidade vendeu mais de 1,6× a média dos 3 meses anteriores.</li>
            <li><strong>Queda de demanda:</strong> a cidade vendeu menos de 40% da média dos 3 meses anteriores.</li>
            <li>
              <strong>Risco de ruptura:</strong> a venda <em>na cidade</em> caiu 40% ou mais, mas no <em>estado</em> ficou
              estável ou subiu. Se as pessoas da região continuam comprando e só aquela cidade parou, o mais provável
              é falta do produto nas drogarias (ruptura), e não queda de procura. É um indício, não uma confirmação:
              vale checar com as drogarias ou com o distribuidor.
            </li>
          </ul>
        </div>
      </div>

      {/* Resumo por tipo */}
      {summary && summary.byType.length > 0 && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          {Object.entries(
            summary.byType.reduce((acc, r) => {
              acc[r.type] = (acc[r.type] ?? 0) + r.unread;
              return acc;
            }, {} as Record<string, number>),
          )
            .filter(([, v]) => v > 0)
            .map(([type, unread]) => (
              <button
                key={type}
                type="button"
                className={`rounded-lg border p-3 text-left transition-colors hover:bg-muted/50 ${typeFilter === type ? "ring-2 ring-primary" : ""}`}
                onClick={() => setTypeFilter(f => f === type ? "" : type as AlertType)}
              >
                <p className="text-xs text-muted-foreground">{ALERT_TYPE_LABELS[type as AlertType] ?? type}</p>
                <p className="text-xl font-bold tabular-nums">{unread}</p>
              </button>
            ))}
        </div>
      )}

      {/* Filtros */}
      <div className="flex flex-wrap gap-2 items-center text-sm">
        <select
          value={typeFilter}
          onChange={e => { setTypeFilter(e.target.value as AlertType | ""); setPage(0); }}
          className="rounded-md border bg-background px-3 py-1.5 text-sm"
        >
          <option value="">Todos os tipos</option>
          {(Object.entries(ALERT_TYPE_LABELS) as [AlertType, string][]).map(([k, v]) => (
            <option key={k} value={k}>{v}</option>
          ))}
        </select>
        <select
          value={severityFilter}
          onChange={e => { setSeverityFilter(e.target.value as Severity | ""); setPage(0); }}
          className="rounded-md border bg-background px-3 py-1.5 text-sm"
        >
          <option value="">Todas as severidades</option>
          {(Object.entries(SEVERITY_LABELS) as [Severity, string][]).map(([k, v]) => (
            <option key={k} value={k}>{v}</option>
          ))}
        </select>
        <label
          className="flex items-center gap-1.5 text-sm cursor-pointer"
          title="Por padrão a lista mostra só alertas ainda não lidos. Marque para incluir também os que você já marcou como lido (✓) — eles aparecem esmaecidos."
        >
          <input
            type="checkbox"
            checked={showAcknowledged}
            onChange={e => { setShowAcknowledged(e.target.checked); setPage(0); }}
            className="rounded"
          />
          Mostrar também os já lidos
        </label>
        <span className="text-muted-foreground text-xs ml-auto">{total.toLocaleString("pt-BR")} alertas</span>
      </div>

      {isLoading ? (
        <p className="text-muted-foreground text-sm">Carregando…</p>
      ) : (data?.items.length ?? 0) === 0 ? (
        <div className="bg-card border rounded-lg p-10 text-center text-muted-foreground">
          <Bell className="h-12 w-12 mx-auto mb-4 opacity-20" />
          <p className="text-lg font-medium mb-1">Nenhum alerta encontrado</p>
          <p className="text-sm">
            {total === 0
              ? "Alertas são gerados automaticamente com 2+ meses de dados SNGPC."
              : "Nenhum alerta corresponde aos filtros selecionados."}
          </p>
        </div>
      ) : (
        <div className="space-y-2">
          {(data?.items ?? []).map((item) => (
            <AlertCard
              key={item.id}
              item={item as Parameters<typeof AlertCard>[0]["item"]}
              onAcknowledge={(id) => void acknowledge.mutateAsync({ id })}
            />
          ))}
          {(hasMore || page > 0) && (
            <div className="flex items-center justify-between pt-2">
              <button
                type="button"
                disabled={page === 0}
                onClick={() => setPage(p => p - 1)}
                className="text-xs px-3 py-1.5 rounded-md border bg-background hover:bg-muted disabled:opacity-40"
              >
                ← Anterior
              </button>
              <span className="text-xs text-muted-foreground">
                {page * PAGE_SIZE + 1}–{Math.min((page + 1) * PAGE_SIZE, total)} de {total}
              </span>
              <button
                type="button"
                disabled={!hasMore}
                onClick={() => setPage(p => p + 1)}
                className="text-xs px-3 py-1.5 rounded-md border bg-background hover:bg-muted disabled:opacity-40"
              >
                Próximo →
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
