import { useState } from "react";
import { Settings as SettingsIcon, User, Bell, Shield, Check, Lock } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { PageHeader } from "@/components/PageHeader";

function PlanBadge({ plan }: { plan: string }) {
  const colors: Record<string, string> = {
    free: "bg-gray-100 text-gray-700",
    starter: "bg-blue-100 text-blue-700",
    professional: "bg-purple-100 text-purple-700",
    enterprise: "bg-amber-100 text-amber-700",
  };
  return (
    <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold capitalize ${colors[plan] ?? colors.free}`}>
      {plan}
    </span>
  );
}

export default function Settings() {
  const utils = trpc.useContext();
  const { data: me, isLoading } = trpc.user.me.useQuery();
  const updatePrefs = trpc.user.updatePreferences.useMutation({
    onSuccess: () => { void utils.user.me.invalidate(); setSaved(true); setTimeout(() => setSaved(false), 2500); },
  });

  const [saved, setSaved] = useState(false);
  const [name, setName] = useState<string | null>(null);
  const [emailOptOut, setEmailOptOut] = useState<boolean | null>(null);

  const changePassword = trpc.user.changePassword.useMutation({
    onSuccess: () => { setPwSaved(true); setCurrentPw(""); setNewPw(""); setConfirmPw(""); setTimeout(() => setPwSaved(false), 3000); },
    onError: (e) => setPwError(e.message),
  });
  const [currentPw, setCurrentPw] = useState("");
  const [newPw, setNewPw] = useState("");
  const [confirmPw, setConfirmPw] = useState("");
  const [pwSaved, setPwSaved] = useState(false);
  const [pwError, setPwError] = useState<string | null>(null);

  const displayName = name ?? me?.name ?? "";
  const displayOptOut = emailOptOut ?? me?.emailOptOut ?? false;

  function handleSave() {
    updatePrefs.mutate({
      name: name !== null ? name : undefined,
      emailOptOut: emailOptOut !== null ? emailOptOut : undefined,
    });
  }

  if (isLoading) {
    return (
      <div className="flex items-center justify-center h-64">
        <p className="text-muted-foreground">Carregando…</p>
      </div>
    );
  }

  if (!me) return null;

  return (
    <div className="p-6 max-w-2xl space-y-6">
      <PageHeader>
        <h1 className="text-2xl font-bold flex items-center gap-2">
          <SettingsIcon className="h-6 w-6" />
          Configurações
        </h1>
      </PageHeader>

      {/* Perfil */}
      <section className="bg-card border rounded-lg p-5 space-y-4">
        <h2 className="text-sm font-semibold flex items-center gap-1.5">
          <User className="h-4 w-4" />
          Perfil
        </h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs text-muted-foreground mb-1">Nome</label>
            <input
              value={displayName}
              onChange={(e) => setName(e.target.value)}
              placeholder="Seu nome"
              className="w-full px-3 py-2 text-sm rounded-md border bg-background focus:outline-none focus:ring-2 focus:ring-ring"
            />
          </div>
          <div>
            <label className="block text-xs text-muted-foreground mb-1">Email</label>
            <input
              value={me.email ?? "—"}
              readOnly
              className="w-full px-3 py-2 text-sm rounded-md border bg-muted/40 text-muted-foreground cursor-default"
            />
          </div>
        </div>
      </section>

      {/* Conta */}
      <section className="bg-card border rounded-lg p-5 space-y-3">
        <h2 className="text-sm font-semibold flex items-center gap-1.5">
          <Shield className="h-4 w-4" />
          Conta e plano
        </h2>
        <div className="grid grid-cols-2 gap-3 text-sm">
          <div>
            <p className="text-xs text-muted-foreground mb-0.5">Plano atual</p>
            <PlanBadge plan={me.plan} />
          </div>
          <div>
            <p className="text-xs text-muted-foreground mb-0.5">Perfil</p>
            <span className="text-sm font-medium capitalize">{me.role}</span>
          </div>
          {me.planExpiresAt && (
            <div className="col-span-2">
              <p className="text-xs text-muted-foreground mb-0.5">Plano expira em</p>
              <p className="text-sm">{new Date(me.planExpiresAt).toLocaleDateString("pt-BR")}</p>
            </div>
          )}
          <div className="col-span-2">
            <p className="text-xs text-muted-foreground mb-0.5">Membro desde</p>
            <p className="text-sm">{new Date(me.createdAt).toLocaleDateString("pt-BR")}</p>
          </div>
        </div>
      </section>

      {/* Notificações */}
      <section className="bg-card border rounded-lg p-5 space-y-4">
        <h2 className="text-sm font-semibold flex items-center gap-1.5">
          <Bell className="h-4 w-4" />
          Notificações por email
        </h2>
        <label className="flex items-center gap-3 cursor-pointer">
          <input
            type="checkbox"
            checked={!displayOptOut}
            onChange={(e) => setEmailOptOut(!e.target.checked)}
            className="rounded h-4 w-4"
          />
          <div>
            <p className="text-sm font-medium">Receber digest de alertas</p>
            <p className="text-xs text-muted-foreground mt-0.5">
              Alertas de demanda (spikes, quedas) e oportunidades de mercado serão enviados para{" "}
              <span className="font-medium">{me.email}</span>.
            </p>
          </div>
        </label>
      </section>

      {/* Salvar preferências */}
      <div className="flex items-center gap-3">
        <button
          type="button"
          disabled={updatePrefs.isPending}
          onClick={handleSave}
          className="px-4 py-2 rounded-md bg-primary text-primary-foreground text-sm font-medium hover:bg-primary/90 disabled:opacity-60 transition-colors"
        >
          {updatePrefs.isPending ? "Salvando…" : "Salvar preferências"}
        </button>
        {saved && (
          <span className="flex items-center gap-1.5 text-sm text-green-600">
            <Check className="h-4 w-4" />
            Salvo com sucesso
          </span>
        )}
      </div>

      {/* Alterar senha */}
      <section className="bg-card border rounded-lg p-5 space-y-4">
        <h2 className="text-sm font-semibold flex items-center gap-1.5">
          <Lock className="h-4 w-4" />
          Alterar senha
        </h2>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div>
            <label htmlFor="current-pw" className="block text-xs text-muted-foreground mb-1">Senha atual</label>
            <input
              id="current-pw"
              type="password"
              value={currentPw}
              onChange={(e) => { setCurrentPw(e.target.value); setPwError(null); }}
              className="w-full px-3 py-2 text-sm rounded-md border bg-background focus:outline-none focus:ring-2 focus:ring-ring"
            />
          </div>
          <div>
            <label htmlFor="new-pw" className="block text-xs text-muted-foreground mb-1">Nova senha</label>
            <input
              id="new-pw"
              type="password"
              value={newPw}
              onChange={(e) => { setNewPw(e.target.value); setPwError(null); }}
              className="w-full px-3 py-2 text-sm rounded-md border bg-background focus:outline-none focus:ring-2 focus:ring-ring"
            />
          </div>
          <div>
            <label htmlFor="confirm-pw" className="block text-xs text-muted-foreground mb-1">Confirmar nova senha</label>
            <input
              id="confirm-pw"
              type="password"
              value={confirmPw}
              onChange={(e) => { setConfirmPw(e.target.value); setPwError(null); }}
              className="w-full px-3 py-2 text-sm rounded-md border bg-background focus:outline-none focus:ring-2 focus:ring-ring"
            />
          </div>
        </div>
        {pwError && <p className="text-sm text-red-600">{pwError}</p>}
        <div className="flex items-center gap-3">
          <button
            type="button"
            disabled={changePassword.isPending || !currentPw || !newPw || !confirmPw}
            onClick={() => {
              setPwError(null);
              if (newPw !== confirmPw) { setPwError("As senhas não coincidem."); return; }
              changePassword.mutate({ currentPassword: currentPw, newPassword: newPw });
            }}
            className="px-4 py-2 rounded-md bg-primary text-primary-foreground text-sm font-medium hover:bg-primary/90 disabled:opacity-60 transition-colors"
          >
            {changePassword.isPending ? "Alterando…" : "Alterar senha"}
          </button>
          {pwSaved && (
            <span className="flex items-center gap-1.5 text-sm text-green-600">
              <Check className="h-4 w-4" />
              Senha alterada com sucesso
            </span>
          )}
        </div>
      </section>
    </div>
  );
}
