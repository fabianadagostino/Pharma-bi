import { Link, useLocation } from "wouter";
import { trpc } from "@/lib/trpc";
import OnboardingModal from "./OnboardingModal";
import PageGuide, { SELF_PLACED_GUIDES } from "./PageGuide";
import { PageHeaderSlotContext } from "./PageHeader";
import {
  LayoutDashboard,
  Map,
  Scale,
  Pill,
  Bell,
  LogOut,
  Menu,
  X,
  TrendingUp,
  Factory,
  Settings,
  Shield,
  Sun,
  Moon,
} from "lucide-react";
import { useState, useEffect } from "react";
import { useTheme } from "next-themes";
import { cn } from "@/lib/utils";

const NAV_ITEMS = [
  { href: "/dashboard", label: "Dashboard", icon: LayoutDashboard },
  { href: "/map", label: "Mapa", icon: Map },
  { href: "/alta-demanda", label: "Alta demanda", icon: Factory },
  { href: "/mercado-relativo", label: "Mercado relativo", icon: Scale },
  { href: "/precos", label: "Preços CMED", icon: TrendingUp },
  { href: "/medications", label: "Medicamentos", icon: Pill },
  { href: "/alerts", label: "Alertas", icon: Bell },
  { href: "/settings", label: "Configurações", icon: Settings },
];

const ADMIN_ITEMS = [
  { href: "/admin", label: "Admin", icon: Shield },
];

export default function AppLayout({ children }: { children: React.ReactNode }) {
  const [location] = useLocation();
  const [mobileOpen, setMobileOpen] = useState(false);
  const meQuery = trpc.auth.me.useQuery();
  const { theme, setTheme } = useTheme();
  const user = meQuery.data;
  const [showOnboarding, setShowOnboarding] = useState(false);
  const [headerSlot, setHeaderSlot] = useState<HTMLDivElement | null>(null);

  useEffect(() => {
    if (user && user.onboardingCompleted === false) {
      setShowOnboarding(true);
    }
  }, [user?.onboardingCompleted]);
  const { data: alertsSummary } = trpc.alerts.summary.useQuery(undefined, {
    refetchInterval: 60_000,
  });
  const unreadAlerts = alertsSummary?.totalUnread ?? 0;

  if (!user && !meQuery.isLoading) {
    window.location.href = "/login";
    return null;
  }

  return (
    <div className="flex h-screen">
      {/* Sidebar */}
      <aside
        className={cn(
          "fixed inset-y-0 left-0 z-50 w-52 bg-card border-r transform transition-transform lg:relative lg:translate-x-0",
          mobileOpen ? "translate-x-0" : "-translate-x-full"
        )}
      >
        <div className="flex items-center justify-between px-4 h-14 border-b shrink-0">
          <Link href="/" className="flex items-center gap-2 font-semibold text-lg">
            <Pill className="h-6 w-6 text-primary" />
            <span>Pharma BI AI</span>
          </Link>
          <button className="lg:hidden" onClick={() => setMobileOpen(false)}>
            <X className="h-5 w-5" />
          </button>
        </div>

        <nav className="p-4 space-y-1 overflow-y-auto">
          {NAV_ITEMS.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              onClick={() => setMobileOpen(false)}
              className={cn(
                "flex items-center gap-3 px-3 py-2 rounded-md text-sm font-medium transition-colors",
                location === item.href
                  ? "bg-primary/10 text-primary"
                  : "text-muted-foreground hover:bg-accent hover:text-foreground"
              )}
            >
              <item.icon className="h-4 w-4" />
              <span className="flex-1">{item.label}</span>
              {item.href === "/alerts" && unreadAlerts > 0 && (
                <span
                  className="rounded-full bg-red-500 w-2 h-2 shrink-0"
                  aria-label={`${unreadAlerts} alertas não lidos`}
                  title={`${unreadAlerts.toLocaleString("pt-BR")} não lidos`}
                />
              )}
            </Link>
          ))}
          {user?.role === "admin" && (
            <>
              <div className="pt-2 pb-1 px-3">
                <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">Admin</p>
              </div>
              {ADMIN_ITEMS.map((item) => (
                <Link
                  key={item.href}
                  href={item.href}
                  onClick={() => setMobileOpen(false)}
                  className={cn(
                    "flex items-center gap-3 px-3 py-2 rounded-md text-sm font-medium transition-colors",
                    location === item.href
                      ? "bg-amber-500/10 text-amber-700 dark:text-amber-400"
                      : "text-muted-foreground hover:bg-accent hover:text-foreground"
                  )}
                >
                  <item.icon className="h-4 w-4" />
                  {item.label}
                </Link>
              ))}
            </>
          )}
        </nav>

        <div className="absolute bottom-0 left-0 right-0 p-4 border-t">
          <div className="flex items-center gap-3">
            <div className="flex-1 min-w-0">
              <p className="text-sm font-medium truncate">{user?.name}</p>
              <p className="text-xs text-muted-foreground truncate">{user?.email}</p>
            </div>
            <button
              onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
              className="text-muted-foreground hover:text-foreground"
              title={theme === "dark" ? "Modo claro" : "Modo escuro"}
            >
              {theme === "dark" ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>
            <button
              onClick={() => window.location.href = "/login"}
              className="text-muted-foreground hover:text-foreground"
              title="Sair"
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </div>
      </aside>

      {/* Overlay mobile */}
      {mobileOpen && (
        <div
          className="fixed inset-0 bg-black/50 z-40 lg:hidden"
          onClick={() => setMobileOpen(false)}
        />
      )}

      {/* Main content */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="h-14 border-b flex items-center px-4 lg:hidden shrink-0">
          <button onClick={() => setMobileOpen(true)}>
            <Menu className="h-5 w-5" />
          </button>
          <span className="ml-3 font-semibold">Pharma BI AI</span>
        </header>
        {/* Barra do cabeçalho da página (PageHeader): mesma altura (h-14) e linha da área da logo;
            fica fora do <main>, então não rola. Some quando a página não usa PageHeader (ex.: Mapa). */}
        <div
          ref={setHeaderSlot}
          className="h-14 shrink-0 border-b bg-white dark:bg-card flex items-center px-6 empty:hidden"
        />
        {/* Email opt-in nudge */}
        {user?.emailOptOut === true && (
          <div className="bg-blue-50 dark:bg-blue-950/30 border-b border-blue-200 dark:border-blue-800 px-4 py-2 text-xs text-blue-800 dark:text-blue-200 flex items-center justify-between gap-3">
            <span>
              <span className="font-semibold">Receba alertas por email.</span>{" "}
              Ative as notificações nas configurações para ser notificado quando houver spikes ou quedas de demanda.
            </span>
            <a
              href="/settings"
              className="shrink-0 text-xs font-semibold text-blue-700 dark:text-blue-300 hover:underline"
            >
              Ativar →
            </a>
          </div>
        )}
        {!SELF_PLACED_GUIDES.has(location) && <PageGuide path={location} />}
        <main className="flex-1 overflow-auto">
          <PageHeaderSlotContext.Provider value={headerSlot}>{children}</PageHeaderSlotContext.Provider>
        </main>
      </div>

      {showOnboarding && (
        <OnboardingModal onClose={() => setShowOnboarding(false)} />
      )}
    </div>
  );
}
