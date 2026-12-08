import { useEffect, useState } from "react";
import { cn } from "@/lib/utils";
import {
  LayoutDashboard, Map, TrendingUp, Pill, Bell, Factory, Scale, Info, ChevronDown, ChevronUp,
  type LucideIcon,
} from "lucide-react";

type Guide = { icon: LucideIcon; title: string; subtitle: string; body: string };

// Explicação curta de cada tela, mostrada no topo da própria página.
export const PAGE_GUIDES: Record<string, Guide> = {
  "/dashboard": {
    icon: LayoutDashboard,
    title: "Dashboard",
    subtitle: "O resumo do mercado em uma tela",
    body: "Veja a venda total mês a mês, quais princípios ativos mais subiram e mais caíram em relação ao mês anterior e quantos alertas estão abertos.",
  },
  "/map": {
    icon: Map,
    title: "Mapa",
    subtitle: "Onde cada medicamento vende mais",
    body: "Veja no mapa o volume de venda (unidades vendidas ao paciente) por estado e cidade. Busque um medicamento ou princípio ativo e escolha o mês. Azul = vende menos, vermelho = vende mais.",
  },
  "/alta-demanda": {
    icon: Factory,
    title: "Alta demanda",
    subtitle: "O que produzir e para onde mandar",
    body: "Ranking de princípio ativo × estado (ou cidade) pela venda do último mês, pelo crescimento e pela venda por habitante. Mostra também uma sugestão de quantidade para o próximo mês.",
  },
  "/mercado-relativo": {
    icon: Scale,
    title: "Mercado relativo",
    subtitle: "Onde ainda há espaço para vender",
    body: "Compara a venda por mil habitantes de cada cidade com a média do estado e de cidades parecidas. Cidade abaixo da média pode ser oportunidade.",
  },
  "/precos": {
    icon: TrendingUp,
    title: "Preços CMED",
    subtitle: "Preço e concorrentes de cada molécula",
    body: "Busque uma molécula e veja o teto legal de preço (PMC, definido pela CMED) de cada fabricante, sem impostos e com a faixa por ICMS do estado, junto com a venda mês a mês e por estado. O preço praticado costuma ser menor. Dá para exportar em CSV.",
  },
  "/medications": {
    icon: Pill,
    title: "Medicamentos",
    subtitle: "Catálogo de preços da CMED",
    body: "Todas as apresentações (dose e embalagem) da tabela CMED/ANVISA. Busque por nome, princípio ativo, fabricante ou EAN e filtre pela categoria (genérico, similar, novo…). Mostra o teto legal de preço (PMC) sem e com impostos; o escudo vermelho marca controlados. Não mostra venda nem estoque.",
  },
  "/alerts": {
    icon: Bell,
    title: "Alertas",
    subtitle: "Avisos quando a venda muda muito",
    body: "Todo mês avisamos quando a venda de uma cidade dispara, despenca ou indica risco de ruptura: a cidade parou de vender, mas o estado não, sinal de falta do produto nas drogarias.",
  },
};

const storageKey = (path: string) => `pageGuide:collapsed:${path}`;

// Páginas que posicionam a própria explicação (o layout não a desenha acima delas).
export const SELF_PLACED_GUIDES = new Set(["/map"]);

/**
 * Explicação compacta da tela. Pode ser recolhida (lembrado por página).
 * "strip": faixa de largura total no topo. "floating": cartão sobreposto (ex.: sobre o mapa).
 */
export default function PageGuide({
  path,
  variant = "strip",
  className,
}: {
  path: string;
  variant?: "strip" | "floating";
  className?: string;
}) {
  const guide = PAGE_GUIDES[path];
  const [collapsed, setCollapsed] = useState(false);

  useEffect(() => {
    setCollapsed(localStorage.getItem(storageKey(path)) === "1");
  }, [path]);

  if (!guide) return null;

  function toggle() {
    const next = !collapsed;
    setCollapsed(next);
    localStorage.setItem(storageKey(path), next ? "1" : "0");
  }

  const Icon = guide.icon;
  const box =
    variant === "floating"
      ? "rounded-md border bg-white/95 dark:bg-card/95 shadow-sm"
      : "shrink-0 border-b bg-primary/5";

  if (collapsed) {
    return (
      <div className={cn(box, variant === "floating" ? "px-3 py-1.5" : "px-6 py-1.5", className)}>
        <button
          type="button"
          onClick={toggle}
          className="flex items-center gap-1.5 text-xs text-muted-foreground hover:text-primary transition-colors"
        >
          <Info className="h-3.5 w-3.5" />
          Como usar esta página
          <ChevronDown className="h-3 w-3" />
        </button>
      </div>
    );
  }

  return (
    <div className={cn(box, variant === "floating" ? "px-3 py-2.5" : "px-6 py-2.5", "flex items-start gap-3", className)}>
      <div className="mt-0.5 w-7 h-7 shrink-0 rounded-lg bg-primary/10 flex items-center justify-center">
        <Icon className="h-4 w-4 text-primary" />
      </div>
      <p className="flex-1 text-xs text-muted-foreground leading-relaxed">
        <span className="font-semibold text-foreground">{guide.subtitle}.</span> {guide.body}
      </p>
      <button
        type="button"
        onClick={toggle}
        className="shrink-0 flex items-center gap-1 text-xs text-muted-foreground hover:text-primary transition-colors"
        title="Recolher explicação"
      >
        Recolher
        <ChevronUp className="h-3 w-3" />
      </button>
    </div>
  );
}
