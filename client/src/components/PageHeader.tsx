import { createContext, useContext, type ReactNode } from "react";
import { createPortal } from "react-dom";

/** Elemento da barra fixa do topo (criado no AppLayout). */
export const PageHeaderSlotContext = createContext<HTMLElement | null>(null);

/**
 * Cabeçalho da página: renderizado na barra fixa do topo do AppLayout
 * (altura h-14 e linha inferior alinhadas com a área da logo no menu lateral),
 * então continua visível ao rolar a página.
 */
export function PageHeader({ children }: { children: ReactNode }) {
  const slot = useContext(PageHeaderSlotContext);
  if (!slot) return null;
  return createPortal(
    <div className="flex w-full min-w-0 items-center justify-between gap-3">{children}</div>,
    slot,
  );
}
