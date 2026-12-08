import { useState } from "react";
import { Shield, RefreshCw, Database, Users, Bell, Mail, AlertTriangle, Check, ChevronDown } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { PageHeader } from "@/components/PageHeader";

function StatCard({ label, value, sub }: { label: string; value: string | number; sub?: string }) {
  return (
    <div className="bg-card border rounded-lg p-4">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="text-2xl font-bold tabular-nums mt-1">{typeof value === "number" ? value.toLocaleString("pt-BR") : value}</p>
      {sub && <p className="text-xs text-muted-foreground mt-0.5">{sub}</p>}
    </div>
  );
}

export default function Admin() {
  const utils = trpc.useContext();
  const { data: stats, isLoading } = trpc.admin.stats.useQuery();
  const { data: months } = trpc.admin.sngpcMonths.useQuery();
  const { data: userList } = trpc.admin.users.useQuery({ limit: 20, offset: 0 });
  const [showUsers, setShowUsers] = useState(false);
  const [alertMsg, setAlertMsg] = useState<string | null>(null);
  const [planMsg, setPlanMsg] = useState<string | null>(null);
  const [broadcastMsg, setBroadcastMsg] = useState<string | null>(null);

  const broadcastDigest = trpc.admin.broadcastDigest.useMutation({
    onSuccess: (r) => {
      setBroadcastMsg(r.ok
        ? `Enviado para ${r.sent} usuários (${r.skipped} já receberam hoje)`
        : r.message ?? "Erro");
    },
  });

  const regenerate = trpc.admin.regenerateAlerts.useMutation({
    onSuccess: (r) => {
      setAlertMsg(r.ok
        ? `${r.generated} alertas gerados para ${r.yearMonth} (${r.referenceMonths} meses de referência)`
        : r.message ?? "Erro");
      void utils.admin.stats.invalidate();
    },
  });

  const setUserPlan = trpc.admin.setUserPlan.useMutation({
    onSuccess: () => {
      setPlanMsg("Plano atualizado");
      void utils.admin.users.invalidate();
      setTimeout(() => setPlanMsg(null), 2500);
    },
  });

  if (isLoading) {
    return (
      <div className="flex items-center justify-center h-64">
        <p className="text-muted-foreground">Carregando…</p>
      </div>
    );
  }

  return (
    <div className="p-6 max-w-5xl space-y-6">
      <PageHeader>
        <h1 className="text-2xl font-bold flex items-center gap-2">
          <Shield className="h-6 w-6 text-amber-600" />
          Painel Admin
        </h1>
      </PageHeader>

      {/* KPIs */}
      {stats && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <StatCard label="Linhas SNGPC" value={stats.sngpc.rows ?? 0} sub={`${stats.sngpc.months ?? 0} meses`} />
          <StatCard label="Municípios SNGPC" value={stats.sngpc.cities ?? 0} sub={`${stats.sngpc.ingredients ?? 0} ingredientes`} />
          <StatCard label="Usuários" value={stats.users.total ?? 0} sub={`${stats.users.paid ?? 0} pagantes`} />
          <StatCard label="Alertas" value={stats.alerts.total ?? 0} sub={`${stats.alerts.unread ?? 0} não lidos · ${stats.alerts.critical ?? 0} críticos`} />
        </div>
      )}

      {/* SNGPC range */}
      {stats?.sngpc.first_month && (
        <div className="text-xs text-muted-foreground">
          Dados SNGPC: <span className="font-medium text-foreground">{stats.sngpc.first_month}</span> → <span className="font-medium text-foreground">{stats.sngpc.last_month}</span>
        </div>
      )}

      {/* Ações */}
      <section className="bg-card border rounded-lg p-5 space-y-3">
        <h2 className="text-sm font-semibold flex items-center gap-1.5">
          <Bell className="h-4 w-4" />
          Alertas SNGPC
        </h2>
        <p className="text-xs text-muted-foreground">
          Recalcula demand_spike / demand_drop a partir do mês mais recente no banco.
        </p>
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            disabled={regenerate.isPending}
            onClick={() => { setAlertMsg(null); regenerate.mutate(); }}
            className="flex items-center gap-1.5 px-4 py-2 rounded-md bg-primary text-primary-foreground text-sm font-medium hover:bg-primary/90 disabled:opacity-60 transition-colors"
          >
            <RefreshCw className={`h-4 w-4 ${regenerate.isPending ? "animate-spin" : ""}`} />
            {regenerate.isPending ? "Recalculando…" : "Regenerar alertas"}
          </button>
          <button
            type="button"
            disabled={broadcastDigest.isPending}
            onClick={() => { setBroadcastMsg(null); broadcastDigest.mutate(); }}
            className="flex items-center gap-1.5 px-4 py-2 rounded-md border bg-background text-sm font-medium hover:bg-muted disabled:opacity-60 transition-colors"
          >
            <Mail className={`h-4 w-4 ${broadcastDigest.isPending ? "animate-pulse" : ""}`} />
            {broadcastDigest.isPending ? "Enviando…" : "Enviar digest para todos"}
          </button>
          {alertMsg && (
            <span className={`text-sm flex items-center gap-1 ${alertMsg.startsWith("Erro") || alertMsg.startsWith("Dados") ? "text-red-600" : "text-green-600"}`}>
              {alertMsg.startsWith("Erro") || alertMsg.startsWith("Dados") ? <AlertTriangle className="h-4 w-4" /> : <Check className="h-4 w-4" />}
              {alertMsg}
            </span>
          )}
          {broadcastMsg && (
            <span className="text-sm flex items-center gap-1 text-green-600">
              <Check className="h-4 w-4" />
              {broadcastMsg}
            </span>
          )}
        </div>
      </section>

      {/* Meses SNGPC */}
      {months && months.length > 0 && (
        <section className="bg-card border rounded-lg overflow-hidden">
          <div className="px-5 py-3 border-b flex items-center gap-2">
            <Database className="h-4 w-4" />
            <h2 className="text-sm font-semibold">Meses SNGPC importados ({months.length})</h2>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-muted/40 text-xs text-muted-foreground">
                <tr>
                  <th className="text-left px-5 py-2">Mês</th>
                  <th className="text-right px-5 py-2">Municípios</th>
                  <th className="text-right px-5 py-2">Ingredientes</th>
                  <th className="text-right px-5 py-2">Total unidades</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {months.slice(0, 24).map((m) => (
                  <tr key={m.yearMonth} className="hover:bg-muted/30">
                    <td className="px-5 py-2 font-medium tabular-nums">
                      {m.yearMonth.slice(4)}/{m.yearMonth.slice(0, 4)}
                    </td>
                    <td className="px-5 py-2 text-right tabular-nums">{Number(m.cities).toLocaleString("pt-BR")}</td>
                    <td className="px-5 py-2 text-right tabular-nums">{Number(m.ingredients).toLocaleString("pt-BR")}</td>
                    <td className="px-5 py-2 text-right tabular-nums">{Number(m.total_units).toLocaleString("pt-BR")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Usuários */}
      <section className="bg-card border rounded-lg overflow-hidden">
        <button
          type="button"
          className="w-full px-5 py-3 border-b flex items-center gap-2 text-left hover:bg-muted/30"
          onClick={() => setShowUsers(v => !v)}
        >
          <Users className="h-4 w-4" />
          <h2 className="text-sm font-semibold flex-1">Usuários ({userList?.total ?? "…"})</h2>
          <ChevronDown className={`h-4 w-4 transition-transform ${showUsers ? "rotate-180" : ""}`} />
        </button>
        {showUsers && userList && (
          <>
            {planMsg && (
              <div className="px-5 py-2 bg-green-50 dark:bg-green-950/30 text-sm text-green-700 border-b flex items-center gap-1.5">
                <Check className="h-4 w-4" />
                {planMsg}
              </div>
            )}
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-muted/40 text-xs text-muted-foreground">
                  <tr>
                    <th className="text-left px-5 py-2">Email</th>
                    <th className="text-left px-5 py-2">Nome</th>
                    <th className="text-left px-5 py-2">Plano</th>
                    <th className="text-left px-5 py-2">Role</th>
                    <th className="text-left px-5 py-2">Desde</th>
                    <th className="px-5 py-2"></th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {userList.items.map((u) => (
                    <tr key={u.id} className="hover:bg-muted/30">
                      <td className="px-5 py-2 text-xs">{u.email ?? "—"}</td>
                      <td className="px-5 py-2 font-medium">{u.name ?? "—"}</td>
                      <td className="px-5 py-2">
                        <select
                          value={u.plan}
                          onChange={(e) => setUserPlan.mutate({ userId: u.id, plan: e.target.value as "free" | "starter" | "professional" | "enterprise" })}
                          className="text-xs rounded border bg-background px-2 py-1"
                        >
                          {["free", "starter", "professional", "enterprise"].map((p) => (
                            <option key={p} value={p}>{p}</option>
                          ))}
                        </select>
                      </td>
                      <td className="px-5 py-2 text-xs capitalize">{u.role}</td>
                      <td className="px-5 py-2 text-xs text-muted-foreground">
                        {new Date(u.createdAt).toLocaleDateString("pt-BR")}
                      </td>
                      <td className="px-5 py-2">
                        {u.emailOptOut && (
                          <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                            <Mail className="h-3 w-3" /> opt-out
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>
    </div>
  );
}
