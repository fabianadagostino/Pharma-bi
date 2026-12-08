import { fmtDec } from "@/lib/numero";
/** Formato padrão dos valores: 1,2M / 35K / 980. */
export function fmtCompact(n: number) {
  if (n >= 1_000_000) return `${fmtDec(n / 1_000_000, 1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(0)}K`;
  return n.toLocaleString("pt-BR");
}

/**
 * Lista de barras horizontais: nome em cima, valor à direita e barra fina embaixo.
 * Formato padrão dos gráficos de ranking (Dashboard, Mercado relativo).
 */
export function HBarList({
  data,
  color = "hsl(0,98%,48%)",
  formatValue = fmtCompact,
}: {
  data: { label: string; value: number; fullLabel?: string; color?: string; sub?: string }[];
  color?: string;
  formatValue?: (n: number) => string;
}) {
  const max = Math.max(...data.map((d) => d.value), 1);
  return (
    <div className="space-y-2">
      {data.map((d, i) => (
        <div key={i} title={d.fullLabel ?? d.label}>
          <div className="flex items-baseline justify-between gap-2 text-xs mb-0.5">
            <span className="font-medium truncate">{d.label}</span>
            <span className="tabular-nums text-muted-foreground whitespace-nowrap">
              {formatValue(d.value)}{d.sub ? <span className="ml-1 text-[10px]">{d.sub}</span> : null}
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
