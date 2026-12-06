# Pharma BI — CLAUDE.md

Plataforma SaaS B2B de inteligência de mercado farmacêutico para o Brasil.
Agrega dados de estoque e sell-out de medicamentos de farmácias e entrega
inteligência acionável para indústrias farmacêuticas.

## Stack

- Frontend: React 18 + TypeScript + Vite (SPA), Tailwind CSS + Shadcn/Radix.
- Data fetching: TanStack React Query via tRPC.
- Backend: Node/Express + tRPC server.
- ORM/DB: Drizzle ORM sobre PostgreSQL + PostGIS (TimescaleDB planejado para séries temporais).
- Validação: Zod.
- Mapas: MapLibre GL JS + geometrias municipais IBGE.
- Gráficos: Recharts.
- Auth: JWT (jose, HS256) em cookie httpOnly; login local email/senha.
- Billing: Stripe (planejado).
- Package manager: pnpm.

## Organização de código

- `server/_core` — bootstrap, contexto tRPC, auth, CSRF, rate limiting, logger.
- `server/routers` — API por domínio (auth, dashboard, medications, alerts).
- `server/db-pg.ts` / `server/appDb.ts` — acesso ao Postgres.
- `drizzle-pg/schema.ts` — schema do banco (users, organizations, medications, pharmacies, stock, sales, alerts, municipalities, sngpcData).
- `drizzle-pg/migrations/` — migrations SQL versionadas.
- `client/src/pages` — composição por tela.
- `client/src/components` — blocos reutilizáveis.
- `client/src/lib` / `client/src/hooks` — infraestrutura e integração.
- `shared/` — constantes/tipos compartilhados entre client e server.
- `scripts/` — ingestão de dados (CMED, SNGPC, IBGE), backfill, migrations auxiliares.

## Convenções

- tRPC procedures: `publicProcedure`, `protectedProcedure`, `adminProcedure`, `starterProcedure`, `professionalProcedure`.
- Toda mutação/input passa por validação Zod.
- Rotas sensíveis (login, registro) exigem CSRF (double-submit cookie).
- Commits e PRs em português, Conventional Commits.

## Domínio

### Fontes de dados públicas
- **CMED (ANVISA):** tabela mensal de preços de todos os medicamentos do Brasil (EAN, fabricante, PMC).
- **SNGPC (ANVISA):** movimentação de controlados e antimicrobianos por município.
- **DataSUS / SINAN:** notificações de doenças (proxy de demanda).
- **IBGE:** municípios, população, IDH, faixa etária.
- **Receita Federal (QSA):** CNPJs de farmácias (CNAE 47.71-7).

### Normalização de medicamentos
Peça mais crítica: match por EAN (CMED), fallback por trigram + princípio ativo + apresentação.
Classificação ATC da OMS para agrupar por classe terapêutica.

## Dev local

```bash
pnpm install
cp .env.example .env   # ajustar PG_DATABASE_URL e JWT_SECRET
pnpm run dev            # servidor + vite HMR na porta 3002
```
