import { useEffect, type ReactNode } from "react";
import { Info, X } from "lucide-react";

/** Botão "ⓘ <título>" que abre/fecha o painel lateral de explicação da página. */
export function PageInfoButton({
  open,
  onToggle,
  label,
}: {
  open: boolean;
  onToggle: () => void;
  label: string;
}) {
  return (
    <button
      type="button"
      aria-pressed={open}
      onClick={onToggle}
      className={`ml-2 inline-flex items-center gap-1.5 h-8 px-3 rounded-md border text-sm font-semibold transition-colors ${
        open
          ? "bg-primary/10 border-primary/40 text-foreground"
          : "bg-background hover:bg-muted text-foreground"
      }`}
    >
      <Info className="h-4 w-4 text-primary" aria-hidden />
      {label}
    </button>
  );
}

/** Painel lateral direito fixo, com rolagem interna; fecha no X ou com Esc. */
export function PageInfoPanel({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <aside
      className="fixed top-[120px] lg:top-16 right-4 z-40 w-[24rem] max-w-[calc(100vw-2rem)] max-h-[calc(100vh-136px)] lg:max-h-[calc(100vh-80px)] overflow-y-auto rounded-md border bg-white dark:bg-card shadow-lg text-sm"
      aria-label={title}
    >
      <div className="flex items-center justify-between gap-2 px-4 py-2.5 border-b sticky top-0 bg-white dark:bg-card">
        <h3 className="text-sm font-semibold flex items-center gap-1.5 text-foreground">
          <Info className="h-4 w-4 text-primary" aria-hidden />
          {title}
        </h3>
        <button
          type="button"
          onClick={onClose}
          className="text-muted-foreground hover:text-foreground"
          aria-label="Fechar"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
      <div className="px-4 pb-4 pt-3 space-y-4 text-muted-foreground">{children}</div>
    </aside>
  );
}

/** Bloco de explicação dentro do painel: título em caixa alta + texto. */
export function PageInfoSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="space-y-1.5">
      <h4 className="text-xs font-semibold uppercase tracking-wide text-foreground">{title}</h4>
      <div className="leading-relaxed space-y-1.5">{children}</div>
    </div>
  );
}
