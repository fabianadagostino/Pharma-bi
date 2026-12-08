import { useState } from "react";
import { useLocation } from "wouter";
import {
  ArrowRight, ArrowLeft, X, Pill, CheckCircle2, BarChart3, Zap,
} from "lucide-react";
import { trpc } from "@/lib/trpc";
import { cn } from "@/lib/utils";

const STEPS = [
  {
    icon: Pill,
    color: "text-primary",
    bg: "bg-primary/10",
    title: "Bem-vindo ao Pharma BI AI",
    subtitle: "Onde e quanto cada medicamento vende no Brasil",
    body: "Cada tela tem, no topo, uma explicação curta de como usá-la. Usamos dados públicos: a venda das drogarias ao paciente (SNGPC/ANVISA), a tabela de preços (CMED) e a população (IBGE). A venda do SNGPC cobre controlados e antibióticos e chega por cidade e mês. Não temos estoque nem venda por loja.",
    cta: null as { label: string; href: string } | null,
  },
];

export default function OnboardingModal({ onClose }: { onClose: () => void }) {
  const [step, setStep] = useState(0);
  const [, setLocation] = useLocation();
  const utils = trpc.useContext();

  const complete = trpc.user.completeOnboarding.useMutation({
    onSuccess: () => void utils.auth.me.invalidate(),
  });

  const current = STEPS[step]!;
  const isLast = step === STEPS.length - 1;

  function finish(href?: string) {
    complete.mutate(undefined, {
      onSuccess: () => {
        onClose();
        if (href) setLocation(href);
      },
    });
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-sm">
      <div className="relative bg-card border rounded-2xl shadow-2xl w-full max-w-lg overflow-hidden">

        {/* Fechar */}
        <button
          type="button"
          onClick={() => finish()}
          className="absolute top-4 right-4 text-muted-foreground hover:text-foreground transition-colors z-10"
          title="Pular tutorial"
        >
          <X className="h-4 w-4" />
        </button>

        {/* Conteúdo */}
        <div className="p-8">
          {/* Ícone */}
          <div className={cn("w-14 h-14 rounded-2xl flex items-center justify-center mb-6", current.bg)}>
            <current.icon className={cn("h-7 w-7", current.color)} />
          </div>

          {/* Texto */}
          {STEPS.length > 1 && (
            <p className="text-xs font-semibold uppercase tracking-widest text-muted-foreground mb-1">
              {step + 1} de {STEPS.length}
            </p>
          )}
          <h2 className="text-xl font-bold mb-1">{current.title}</h2>
          <p className="text-sm font-medium text-muted-foreground mb-4">{current.subtitle}</p>
          <p className="text-sm text-muted-foreground leading-relaxed">{current.body}</p>
        </div>

        {/* Features rápidas no step 0 */}
        {step === 0 && (
          <div className="px-8 pb-2 grid grid-cols-3 gap-3">
            {[
              { icon: BarChart3, label: "Venda mês a mês" },
              { icon: Zap, label: "Alertas automáticos" },
              { icon: CheckCircle2, label: "+5 mil cidades" },
            ].map(({ icon: Icon, label }) => (
              <div key={label} className="flex flex-col items-center gap-1 p-3 rounded-xl bg-muted/50 text-center">
                <Icon className="h-4 w-4 text-primary" />
                <span className="text-xs text-muted-foreground leading-tight">{label}</span>
              </div>
            ))}
          </div>
        )}

        {/* Dots + navegação */}
        <div className="flex items-center justify-between px-8 py-5 border-t">
          {/* Dots */}
          <div className="flex gap-1.5">
            {STEPS.length > 1 && STEPS.map((_, i) => (
              <button
                key={i}
                type="button"
                onClick={() => setStep(i)}
                className={cn(
                  "rounded-full transition-all",
                  i === step
                    ? "w-5 h-2 bg-primary"
                    : "w-2 h-2 bg-muted-foreground/30 hover:bg-muted-foreground/50",
                )}
              />
            ))}
          </div>

          {/* Botões */}
          <div className="flex items-center gap-2">
            {step > 0 && (
              <button
                type="button"
                onClick={() => setStep(s => s - 1)}
                className="flex items-center gap-1.5 px-4 py-2 rounded-lg border text-sm font-medium hover:bg-muted transition-colors"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                Anterior
              </button>
            )}

            {isLast ? (
              <button
                type="button"
                disabled={complete.isPending}
                onClick={() => finish(current.cta?.href)}
                className="flex items-center gap-1.5 px-5 py-2 rounded-lg bg-primary text-primary-foreground text-sm font-medium hover:bg-primary/90 disabled:opacity-60 transition-colors"
              >
                <CheckCircle2 className="h-3.5 w-3.5" />
                {complete.isPending ? "Salvando…" : "Começar"}
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setStep(s => s + 1)}
                className="flex items-center gap-1.5 px-5 py-2 rounded-lg bg-primary text-primary-foreground text-sm font-medium hover:bg-primary/90 transition-colors"
              >
                Próximo
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* CTA rápido (não-último step) */}
        {!isLast && current.cta && (
          <div className="px-8 pb-5 -mt-2">
            <button
              type="button"
              onClick={() => finish(current.cta!.href)}
              className="text-xs text-muted-foreground hover:text-primary underline-offset-2 hover:underline transition-colors"
            >
              {current.cta.label} agora →
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
