# Pharma BI — Funcionamento do app

Documento de referência para operação, fontes de dados e limitações conhecidas.

## Visão geral

O Pharma BI é uma plataforma B2B de inteligência de mercado farmacêutico no Brasil. A aplicação web agrega:

- **Catálogo de medicamentos** (CMED/ANVISA)
- **Rede de farmácias** (CNES/Ministério da Saúde)
- **Movimentação municipal de controlados/antimicrobianos** (SNGPC/ANVISA)
- **Geografia** (municípios IBGE + mapas MapLibre)

Tudo que a interface exibe em produção vem do **PostgreSQL** local. APIs públicas servem apenas para **importação e sincronização**; se uma API cair, os dados da última carga continuam disponíveis (até rodar uma nova sincronização).

---

## Stack resumida

| Camada | Tecnologia |
|--------|------------|
| Frontend | React 18, TypeScript, Vite, Tailwind, Shadcn/Radix |
| API | tRPC + Zod, sessão JWT em cookie httpOnly |
| Backend | Node/Express |
| Banco | PostgreSQL + PostGIS (geometrias de farmácias) |
| Mapas | MapLibre GL JS, GeoJSON de estados/municípios |

Servidor de desenvolvimento: `pnpm run dev` → **http://localhost:3002** (porta configurável via `PORT`).

---

## Autenticação e segurança

- Login local (e-mail/senha); rotas da API usam procedures `authenticatedProcedure`.
- Mutações sensíveis exigem **token CSRF** (double-submit cookie).
- O mapa e o dashboard só carregam dados após login.

---

## Módulos da interface

### Dashboard

Resumo com totais de medicamentos, farmácias e alertas. Alimentado por agregações no Postgres (`dashboard` router). Farmácias só contam após sincronização CNES.

### Medicamentos

- Listagem paginada com busca por **termos separados** (ex.: `sertralina 50 mg` → princípio ativo + dose na apresentação).
- Filtros por categoria e fabricante.
- Dados principais da tabela `medications` (origem CMED).

### Mapa de cobertura

Busca de medicamento + **zona de calor** em três granularidades:

| Nível | Visualização | Base de dados |
|-------|----------------|---------------|
| **Estado** | Preenchimento por UF | SNGPC somado por estado |
| **Região** | Heatmap (manchas que se fundem) | Centróides municipais + volume/taxa SNGPC |
| **Cidade** | Polígonos municipais (IBGE) | SNGPC por município |
| **Farmácias** | Bolinhas por coordenada | **Estimativa ponderada**: SNGPC municipal repartido por peso (porte da rede via raiz CNPJ + densidade do bairro) |

**Importante:**

- **Estado**, **região**, **cidade** e **farmácias** são **mutuamente exclusivos** (só uma camada por vez).
- **Região** usa o heatmap clássico (densidade visual) para leitura agregada no zoom nacional/estadual.
- Na camada **farmácias**, só **bolinhas** coloridas por volume estimado em **quartis** (~25% das lojas em cada cor). Sem heatmap de densidade.
- Rateio: `w = porte(rede) × (1 + ln(1 + peers_no_bairro))`, normalizado para somar o SNGPC do município. Porte: large ≥50 lojas da mesma raiz CNPJ, regional ≥10, independent &lt;10 (pesos 1,6 / 1,25 / 1,0).
- Estado e cidade refletem **vendas SNGPC** agregadas (controlados, antimicrobianos e GLP-1, conforme regras Anvisa).
- Farmácia **não é sell-out real por loja**; continua estimativa a partir do SNGPC municipal + CNES.
- Redes: `pnpm run backfill:pharmacy-chains` popula `chains` + `pharmacies.chainId` pela raiz CNPJ (a sync CNES sozinha não preenche rede).
- Medicamentos **sem linha no SNGPC importado** não exibem calor (ex.: dipirona OTC até haver import SNGPC ou outra fonte).

A busca no mapa dispara após ~300 ms de pausa na digitação (mín. 2 caracteres) ou ao escolher um item na lista.

**Métrica no mapa:** botões **Volume** e **/ mil hab.** na barra superior reescalam o calor de **estado** e **cidade** (unidades SNGPC ÷ população × 1.000). Camada **farmácias** permanece em volume estimado. O box do município e a legenda acompanham a métrica. Link **Mercado relativo** no box para índices e comparação com pares.

**Cores (polígonos e bolinhas):** 4 faixas de **25%** do máximo da camada — **vermelho → amarelo → verde → azul** (menor → maior). Estado/cidade usam o pico da camada ativa; **bolinhas de farmácia** usam o pico entre as lojas da busca. Contornos de UF e município ficam **por cima** do preenchimento e das farmácias em todos os zooms (branco no satélite).

**Métrica padrão:** **/ mil hab.** (unidades SNGPC ÷ população × 1.000); dá para alternar para **Volume** na barra.

**Barra do mapa:** uma linha (busca, métrica, camadas). Nome do medicamento escolhido aparece à direita dos filtros, após **Farmácias**, separado por uma linha vertical.

### Alertas

Estrutura prevista no schema; evolução futura da plataforma.

### Mercado relativo (`/mercado-relativo`)

Análise de **penetração SNGPC por habitante** para um medicamento (busca → princípio ativo no SNGPC). Complementa o mapa de volume absoluto.

| Métrica | Significado |
|--------|-------------|
| **Taxa** | `unidades SNGPC ÷ população × 1.000` (un. / mil hab.) no período agregado na base. |
| **Índice Brasil (ou UF)** | Taxa local ÷ taxa média do recorte (filtro UF ou país) × 100. Acima de 100 = mais movimento que a média do recorte; abaixo = menos. |
| **Índice vs pares** | Taxa local ÷ **mediana** de municípios **parecidos** × 100. Grupo de pares: **mesma UF** + **faixa de população** (&lt;20k, 20–50k, 50–100k, 100–500k, 500k+) + **faixa de IDH** (quando `municipalities.idh` estiver preenchido). Se o grupo tiver **menos de 3** municípios com taxa, cai para mediana da **UF**; se ainda assim não houver base, usa a média do recorte. |

**Uso para indústria:** o índice vs pares ajuda a achar **oportunidade de distribuição** em cidades com perfil semelhante, sem tratar todo município como se devesse ter a mesma taxa nacional. **Não** é modelo epidemiológico de “demanda clínica” (estresse, prevalência); é benchmarking contextual sobre o que o SNGPC já revela no canal controlado.

**Gráfico de oportunidade:** 15 municípios com **menor índice vs pares** (no topo, quem mais fica abaixo da mediana do grupo).

**População:** `pnpm run backfill:mun-population` (IBGE SIDRA, estimativa residente). Sem população, taxa e índices ficam em branco.

**IDH (opcional):** coluna `municipalities.idh`; quando vazia, os pares usam só UF + faixa de população. Pode ser carregado depois via script/planilha Atlas IDHM.

**API:** `market.relativeDemand` (tRPC, autenticado). Link no mapa: “Ver índice por habitante” no box do município (com medicamento selecionado).

Na interface, o bloco expansível **“Como funcionam os índices”** no topo da página resume taxa, índice do recorte, índice vs pares, gráfico e limitações para o usuário final.

---

## Fontes de dados e scripts

### CMED (medicamentos)

- **O quê:** PMC, EAN, princípio ativo, apresentação, fabricante, tarja, etc.
- **Como importar:**

  ```bash
  node scripts/import-cmed.mjs /caminho/lista_pmc.xlsx
  ```

- **Tabela:** `medications`

### IBGE (municípios)

- **O quê:** código IBGE 7 dígitos, nome, UF (centroide lat/lng opcional; `population`, `idh` via backfill).
- **Como importar:**

  ```bash
  node scripts/import-ibge-municipios.mjs
  pnpm run backfill:mun-population    # estimativa populacional (SIDRA)
  pnpm run backfill:mun-centroids     # após GeoJSON municipal
  ```

- **Tabela:** `municipalities`
- **Malha no mapa (contorno/nome das cidades):** arquivo local `client/public/geo/br-municipios.geojson` (~21 MB). Se estiver vazio ou corrompido:

  ```bash
  pnpm run geo:fetch-municipios
  ```

### CNES (farmácias)

- **O quê:** estabelecimentos tipo **43 (Farmácia)** ativos — CNPJ, nome, endereço, bairro, município, lat/lng.
- **API:** [Dados Abertos MS — CNES](https://apidadosabertos.saude.gov.br/cnes/estabelecimentos) (`codigo_tipo_unidade=43`, `status=1`, paginação 20/pg).
- **CSV anual (carga em massa alternativa):** [Portal CKAN — Estabelecimentos](https://dadosabertos.saude.gov.br/dataset/cnes_estabelecimentos_cadastrados).

Comandos:

```bash
pnpm run sync:cnes-pharmacies                    # sincronização completa via API
pnpm run sync:cnes-pharmacies -- --max-pages 5   # amostra
pnpm run cron:sync-cnes-pharmacies               # mesmo job com log em logs/cnes-sync.log
pnpm run backfill:pharmacy-chains                # chains + chainId pela raiz CNPJ (porte)
```

- **Tabela:** `pharmacies` (campo `neighborhood` / bairro desde migration `0003`); `chains` via backfill de raiz CNPJ
- **Persistência:** upsert por `cnpj`; geometria `geom` (Point 4326) quando há coordenadas.
- **Localização no mapa:** vem do CNES (`latitude`/`longitude` do estabelecimento). Esse cadastro às vezes traz **GPS errado** (campo no meio do mato, lat/lng invertidos, etc.). A app valida limites do Brasil, corrige inversão na sync (`pnpm run backfill:pharmacy-coords`) e **oculta** pontos a mais de ~45 km do centróide do município (IBGE). Rode `pnpm run backfill:mun-centroids` após baixar o GeoJSON municipal.

**Agendamento mensal (crontab):** dia **5**, **03:00** — ver `scripts/cron/crontab.example`.

### SNGPC (mapa de calor por medicamento)

- **O quê:** vendas de industrializados sujeitos à escrituração (arquivos mensais Anvisa).
- **URL mensal:** `https://dados.anvisa.gov.br/dados/SNGPC/Industrializados/EDA_Industrializados_YYYYMM.csv`
- **Agregação no app:** município + princípio ativo + competência (`yearMonth`).

```bash
# Mês completo (arquivo grande, ~1 GB)
pnpm run import:sngpc 202611

# Um princípio ativo (mais rápido, ex. testes)
pnpm run import:sngpc 202611 -- --ingredient SERTRALINA
```

- **Tabela:** `sngpcData`
- **Lacuna histórica Anvisa:** anos 2022–2025 não publicados em série aberta; há 2014–2021 e de 02/2026 em diante.

---

## Banco de dados e migrations

```bash
cp .env.example .env   # PG_DATABASE_URL, JWT_SECRET
pnpm run db:migrate:pg
```

Migrations versionadas em `drizzle-pg/migrations/`. Controle em `_migrations`.

Tabelas principais: `users`, `medications`, `pharmacies`, `municipalities`, `sngpcData`, `alerts`, `organizations`, etc. (ver `drizzle-pg/schema.ts`).

---

## Variáveis de ambiente

| Variável | Uso |
|----------|-----|
| `PG_DATABASE_URL` | Conexão Postgres (obrigatória) |
| `JWT_SECRET` | Assinatura do token de sessão |
| `PORT` | Porta HTTP (padrão 3002) |
| `NODE_ENV` | `development` ativa Vite HMR embutido no Express |

---

## Convenções de código (resumo)

- Routers tRPC por domínio: `auth`, `dashboard`, `medications`, `map`, `market`, `alerts`.
- Acesso ao banco nas rotas de medicamentos/map: `getPgDb()` + schema Drizzle em `drizzle-pg/schema.ts` (evitar `getAppBundle()` para tabelas tipadas).
- Commits em português, Conventional Commits.

---

## Operação e troubleshooting

| Sintoma | Causa provável | Ação |
|---------|----------------|------|
| Mapa sem calor | Sem SNGPC para o princípio ativo | Importar mês SNGPC ou testar com **sertralina** se já importado |
| Mercado relativo sem taxa | Sem população em `municipalities` | `pnpm run backfill:mun-population` |
| Índice vs pares = índice Brasil | Poucos municípios no grupo de pares | Normal em cidades isoladas; ver coluna “Grupo de pares” e fallback no doc acima |
| `0 farmácias` no dashboard | CNES nunca sincronizado | `pnpm run sync:cnes-pharmacies` |
| Busca `X 50 mg` vazia | Dose/apresentação não existe na CMED | Conferir doses disponíveis na base |
| localhost não abre | `pnpm run dev` parado | Subir dev server; login em `/login` |
| Cron não roda (WSL) | Serviço `cron` inativo | `sudo service cron start` ou agendar no SO |

Logs da sync CNES agendada: `logs/cnes-sync.log`.

---

## Roadmap implícito (não implementado)

- **Fase 2 — histórico SNGPC:** importar vários meses (`pnpm run import:sngpc YYYYMM`) e usar tendência municipal antes do rateio (o parâmetro `months` da API já existe).
- **Fase 3 — calibração B2B:** sell-out/estoque por farmácia (`stockSnapshots`) para calibrar pesos de rede e extrapolar.
- Import SNGPC automatizado mensal (cron, similar ao CNES).
- Billing Stripe e planos (`starter` / `professional` já previstos no schema de usuários).
- TimescaleDB para séries temporais de estoque/vendas.

---

## Referências externas

- [CNES — Portal DATASUS](https://cnes.datasus.gov.br/)
- [API Dados Abertos Saúde](https://apidadosabertos.saude.gov.br/)
- [SNGPC — Dados Abertos Anvisa](https://dados.anvisa.gov.br/dados/SNGPC/Industrializados/)
- [CMED — ANVISA](https://www.gov.br/anvisa/pt-br/assuntos/medicamentos/cmed)

Documento atualizado conforme o comportamento do repositório em dezembro/2026. Para detalhes técnicos de contribuição, ver também `CLAUDE.md` na raiz do projeto.