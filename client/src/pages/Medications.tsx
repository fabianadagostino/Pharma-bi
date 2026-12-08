import { useCallback, useState } from "react";
import { Pill, Search, ChevronLeft, ChevronRight, Shield, X, TrendingUp, Map } from "lucide-react";
import { Link } from "wouter";
import { trpc } from "@/lib/trpc";
import { PageInfoButton, PageInfoPanel, PageInfoSection } from "@/components/PageInfo";
import { PageHeader } from "@/components/PageHeader";

const CATEGORY_LABELS: Record<string, string> = {
  generic: "Genérico",
  similar: "Similar",
  new: "Novo",
  biological: "Biológico",
  specific: "Específico",
  phytotherapic: "Fitoterápico",
  radiopharmaceutical: "Radiofármaco",
  advanced_therapy: "Terapia Avançada",
};

const PAGE_SIZE = 25;

/** Painel "Como a página funciona" de Medicamentos. */
function MedicationsInfo({ onClose }: { onClose: () => void }) {
  const b = (t: string) => <strong className="font-medium text-foreground">{t}</strong>;
  return (
    <PageInfoPanel title="Como a página funciona" onClose={onClose}>
      <p className="text-foreground/90 leading-relaxed">
        Catálogo de todas as apresentações de medicamentos da {b("tabela de preços CMED")} (ANVISA). Cada linha é uma
        apresentação (dose e embalagem). Não mostra venda nem estoque.
      </p>
      <PageInfoSection title="Busca e categoria">
        <p>Busque por nome comercial, princípio ativo, fabricante ou código de barras (EAN).</p>
        <p>
          A categoria é a classificação regulatória da ANVISA: genérico, similar, novo, biológico, específico,
          fitoterápico etc. O número ao lado de cada uma é quantas apresentações existem.
        </p>
      </PageInfoSection>
      <PageInfoSection title="PMC – teto legal (R$)">
        <p>
          Preço máximo ao consumidor: o {b("teto legal")} de venda na farmácia, definido pela CMED/Anvisa. A farmácia
          pode vender abaixo, nunca acima; o preço praticado costuma ser menor.
        </p>
        <p>
          A coluna PMC mostra o valor {b("sem impostos")} (sem PIS/COFINS e sem ICMS), como na tabela CMED. A coluna{" "}
          {b("Teto na drogaria")} soma os impostos: vai de ICMS 0% a ICMS 23%, e vale a alíquota do estado da drogaria.
        </p>
        <p>Etiqueta {b("preço livre")}: o produto está no regime de preço liberado da CMED. A empresa define o preço fábrica sem a fórmula de reajuste da CMED; o PMC continua sendo o teto na drogaria.</p>
      </PageInfoSection>
      <PageInfoSection title="Escudo vermelho">
        <p>Medicamento controlado: tarja preta ou tarja vermelha “sob restrição” na tabela CMED. São esses, junto com os antibióticos, que aparecem na venda do SNGPC.</p>
      </PageInfoSection>
      <PageInfoSection title="Explorar">
        <p>{b("Preços:")} compara preços e venda do princípio ativo entre fabricantes.</p>
        <p>{b("Mapa:")} mostra onde o princípio ativo vende, por estado e cidade.</p>
      </PageInfoSection>
    </PageInfoPanel>
  );
}

export default function Medications() {
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [category, setCategory] = useState<string | undefined>();
  const [page, setPage] = useState(0);
  const [showInfo, setShowInfo] = useState(false);
  const closeInfo = useCallback(() => setShowInfo(false), []);

  // Debounce
  const [timer, setTimer] = useState<ReturnType<typeof setTimeout>>();
  const handleSearch = (val: string) => {
    setSearch(val);
    if (timer) clearTimeout(timer);
    setTimer(
      setTimeout(() => {
        setDebouncedSearch(val);
        setPage(0);
      }, 300),
    );
  };

  const { data, isLoading } = trpc.medications.list.useQuery({
    search: debouncedSearch || undefined,
    category,
    limit: PAGE_SIZE,
    offset: page * PAGE_SIZE,
  });

  const { data: categories } = trpc.medications.categories.useQuery();

  const totalPages = data ? Math.ceil(data.total / PAGE_SIZE) : 0;

  return (
    <div className="p-6">
      <PageHeader>
        <h1 className="text-2xl font-bold flex items-center gap-2">
          <Pill className="h-6 w-6" />
          Medicamentos
          <PageInfoButton open={showInfo} onToggle={() => setShowInfo(v => !v)} label="Como a página funciona" />
        </h1>
        {showInfo && <MedicationsInfo onClose={closeInfo} />}
      </PageHeader>

      {/* Barra de busca e filtros */}
      <div className="flex flex-col sm:flex-row gap-3 mb-4">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <input
            type="text"
            placeholder="Buscar por nome, princípio ativo, fabricante ou EAN..."
            value={search}
            onChange={(e) => handleSearch(e.target.value)}
            className="w-full pl-9 pr-3 py-2 rounded-md border bg-background text-sm focus:outline-none focus:ring-2 focus:ring-ring"
          />
          {search && (
            <button
              onClick={() => { setSearch(""); setDebouncedSearch(""); setPage(0); }}
              className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
        <select
          value={category ?? ""}
          onChange={(e) => { setCategory(e.target.value || undefined); setPage(0); }}
          className="px-3 py-2 rounded-md border bg-background text-sm min-w-[180px]"
        >
          <option value="">Todas as categorias</option>
          {categories?.map((c: { category: string | null; total: number }) => (
            <option key={c.category!} value={c.category!}>
              {CATEGORY_LABELS[c.category!] ?? c.category} ({c.total})
            </option>
          ))}
        </select>
      </div>

      {/* Contagem */}
      {data && (
        <p className="text-sm text-muted-foreground mb-3">
          {data.total.toLocaleString("pt-BR")} medicamentos
          {debouncedSearch && ` para "${debouncedSearch}"`}
          {category && ` em ${CATEGORY_LABELS[category] ?? category}`}
        </p>
      )}

      {/* Tabela */}
      {isLoading ? (
        <div className="bg-card border rounded-lg p-8 text-center text-muted-foreground">
          Carregando...
        </div>
      ) : data?.items.length === 0 ? (
        <div className="bg-card border rounded-lg p-8 text-center text-muted-foreground">
          <Pill className="h-12 w-12 mx-auto mb-4 opacity-30" />
          <p className="text-lg mb-2">Nenhum medicamento encontrado</p>
          <p className="text-sm">Tente ajustar os filtros de busca.</p>
        </div>
      ) : (
        <div className="bg-card border rounded-lg overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b bg-muted/50">
                <th className="text-left p-3 font-medium">Nome</th>
                <th className="text-left p-3 font-medium hidden md:table-cell">Princípio Ativo</th>
                <th className="text-left p-3 font-medium hidden lg:table-cell">Fabricante</th>
                <th className="text-left p-3 font-medium">Categoria</th>
                <th className="text-right p-3 font-medium" title="Preço máximo ao consumidor sem impostos (sem PIS/COFINS e sem ICMS), como na tabela CMED.">PMC – teto legal (R$)<span className="block text-[10px] font-normal text-muted-foreground">sem impostos</span></th>
                <th className="text-right p-3 font-medium hidden md:table-cell" title="Teto legal na drogaria com PIS/COFINS e ICMS, das colunas da tabela CMED: de ICMS 0% a ICMS 23%. Vale a alíquota do estado da drogaria.">Teto na drogaria (R$)<span className="block text-[10px] font-normal text-muted-foreground">com impostos, conforme ICMS</span></th>
                <th className="text-center p-3 font-medium w-10"></th>
                <th className="p-3 font-medium text-xs text-muted-foreground hidden xl:table-cell">Explorar</th>
              </tr>
            </thead>
            <tbody>
              {data?.items.map((med: any) => (
                <tr key={med.id} className="border-b last:border-0 hover:bg-muted/30 transition-colors">
                  <td className="p-3">
                    <div className="font-medium">{med.name}</div>
                    <div className="text-xs text-muted-foreground mt-0.5 hidden sm:block">
                      {med.presentation}
                    </div>
                  </td>
                  <td className="p-3 hidden md:table-cell text-muted-foreground">
                    {med.activeIngredient}
                  </td>
                  <td className="p-3 hidden lg:table-cell text-muted-foreground">
                    {med.manufacturer}
                  </td>
                  <td className="p-3">
                    <span className="inline-block px-2 py-0.5 rounded-full text-xs bg-muted">
                      {CATEGORY_LABELS[med.category ?? ""] ?? med.category ?? "—"}
                    </span>
                  </td>
                  <td className="p-3 text-right font-mono whitespace-nowrap">
                    {med.cmedPmc
                      ? Number(med.cmedPmc).toLocaleString("pt-BR", { minimumFractionDigits: 2 })
                      : "—"}
                    {med.regimenPreco === "Liberado" && (
                      <span
                        className="ml-1.5 rounded px-1 py-0.5 text-[10px] font-sans font-medium bg-amber-100 text-amber-800 align-middle"
                        title="Preço livre: a empresa define o preço fábrica sem a fórmula de reajuste da CMED (regime de preço liberado). O PMC continua sendo o teto na drogaria."
                      >
                        preço livre
                      </span>
                    )}
                  </td>
                  <td className="p-3 text-right font-mono text-xs text-muted-foreground whitespace-nowrap hidden md:table-cell">
                    {med.pmcIcms0 && med.pmcIcmsMax
                      ? `${Number(med.pmcIcms0).toLocaleString("pt-BR", { minimumFractionDigits: 2 })} – ${Number(med.pmcIcmsMax).toLocaleString("pt-BR", { minimumFractionDigits: 2 })}`
                      : "—"}
                  </td>
                  <td className="p-3 text-center">
                    {med.isControlled && (
                      <span title="Controlado">
                        <Shield className="h-4 w-4 text-destructive inline-block" />
                      </span>
                    )}
                  </td>
                  <td className="p-3 hidden xl:table-cell">
                    <div className="flex items-center gap-1.5">
                      {med.activeIngredient && (
                        <>
                          <Link
                            href={`/precos?search=${encodeURIComponent(med.activeIngredient)}`}
                            className="inline-flex items-center gap-1 text-xs text-blue-600 hover:underline"
                            title="Ver preços"
                          >
                            <TrendingUp className="h-3 w-3" />
                            Preços
                          </Link>
                          <span className="text-muted-foreground">·</span>
                          <Link
                            href={`/mercado-relativo?search=${encodeURIComponent(med.activeIngredient)}`}
                            className="inline-flex items-center gap-1 text-xs text-green-600 hover:underline"
                            title="Ver no mapa"
                          >
                            <Map className="h-3 w-3" />
                            Mapa
                          </Link>
                        </>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Paginação */}
      {totalPages > 1 && (
        <div className="flex items-center justify-between mt-4 text-sm">
          <button
            onClick={() => setPage((p) => Math.max(0, p - 1))}
            disabled={page === 0}
            className="flex items-center gap-1 px-3 py-1.5 rounded-md border disabled:opacity-30 hover:bg-muted transition-colors"
          >
            <ChevronLeft className="h-4 w-4" /> Anterior
          </button>
          <span className="text-muted-foreground">
            Página {page + 1} de {totalPages.toLocaleString("pt-BR")}
          </span>
          <button
            onClick={() => setPage((p) => Math.min(totalPages - 1, p + 1))}
            disabled={page >= totalPages - 1}
            className="flex items-center gap-1 px-3 py-1.5 rounded-md border disabled:opacity-30 hover:bg-muted transition-colors"
          >
            Próxima <ChevronRight className="h-4 w-4" />
          </button>
        </div>
      )}
    </div>
  );
}
