import {
  boolean,
  customType,
  doublePrecision,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";

export {
  SUBSCRIPTION_PLANS,
  SUBSCRIPTION_PLAN_KEYS,
  isSubscriptionPlan,
  resolveSubscriptionPlan,
  type SubscriptionPlan,
} from "../shared/subscriptionPlans";

export const pointType = customType<{ data: string }>({
  dataType() {
    return "geometry(Point,4326)";
  },
});

// ---------------------------------------------------------------------------
// users
// ---------------------------------------------------------------------------

export const users = pgTable("users", {
  id: serial("id").primaryKey(),
  openId: text("openId").notNull().unique(),
  name: text("name"),
  email: text("email"),
  passwordHash: text("passwordHash"),
  phone: text("phone"),
  role: text("role", { enum: ["user", "admin"] }).default("user").notNull(),
  plan: text("plan", { enum: ["free", "starter", "professional", "enterprise"] }).default("free").notNull(),
  planExpiresAt: timestamp("planExpiresAt", { withTimezone: true, mode: "string" }),
  planSource: text("planSource", { enum: ["granted", "stripe"] }),
  locale: text("locale", { enum: ["en", "pt", "es"] }),
  emailVerifiedAt: timestamp("emailVerifiedAt", { withTimezone: true, mode: "string" }),
  emailOptOut: boolean("emailOptOut").default(false).notNull(),
  onboardingCompletedAt: timestamp("onboardingCompletedAt", { withTimezone: true, mode: "string" }),
  createdAt: timestamp("createdAt", { withTimezone: true, mode: "string" }).defaultNow().notNull(),
  updatedAt: timestamp("updatedAt", { withTimezone: true, mode: "string" }).defaultNow().notNull(),
  lastSignedIn: timestamp("lastSignedIn", { withTimezone: true, mode: "string" }).defaultNow().notNull(),
});

export type User = typeof users.$inferSelect;
export type InsertUser = typeof users.$inferInsert;

// ---------------------------------------------------------------------------
// passwordResetTokens / emailVerificationTokens
// ---------------------------------------------------------------------------

export const passwordResetTokens = pgTable("passwordResetTokens", {
  id: serial("id").primaryKey(),
  userId: integer("userId").notNull(),
  tokenHash: text("tokenHash").notNull().unique(),
  expiresAt: timestamp("expiresAt", { withTimezone: true, mode: "string" }).notNull(),
  usedAt: timestamp("usedAt", { withTimezone: true, mode: "string" }),
  createdAt: timestamp("createdAt", { withTimezone: true, mode: "string" }).defaultNow().notNull(),
});

export const emailVerificationTokens = pgTable("emailVerificationTokens", {
  id: serial("id").primaryKey(),
  userId: integer("userId").notNull(),
  tokenHash: text("tokenHash").notNull().unique(),
  expiresAt: timestamp("expiresAt", { withTimezone: true, mode: "string" }).notNull(),
  usedAt: timestamp("usedAt", { withTimezone: true, mode: "string" }),
  createdAt: timestamp("createdAt", { withTimezone: true, mode: "string" }).defaultNow().notNull(),
});

// ---------------------------------------------------------------------------
// organizations (multi-tenant B2B)
// ---------------------------------------------------------------------------

export const organizations = pgTable("organizations", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  slug: text("slug").notNull().unique(),
  plan: text("plan", { enum: ["free", "starter", "professional", "enterprise"] }).default("free").notNull(),
  medicationsLimit: integer("medicationsLimit").default(2).notNull(),
  createdAt: timestamp("createdAt", { withTimezone: true, mode: "string" }).defaultNow().notNull(),
});

export type Organization = typeof organizations.$inferSelect;

export const orgMembers = pgTable("orgMembers", {
  id: serial("id").primaryKey(),
  orgId: integer("orgId").notNull(),
  userId: integer("userId").notNull(),
  role: text("role", { enum: ["owner", "admin", "analyst", "viewer"] }).default("viewer").notNull(),
  createdAt: timestamp("createdAt", { withTimezone: true, mode: "string" }).defaultNow().notNull(),
});

// ---------------------------------------------------------------------------
// medications (normalização: a peça mais crítica)
// ---------------------------------------------------------------------------

export const medications = pgTable(
  "medications",
  {
    id: serial("id").primaryKey(),
    ean: text("ean"),
    anvisaReg: text("anvisaReg"),
    name: text("name").notNull(),
    activeIngredient: text("activeIngredient").notNull(),
    presentation: text("presentation"),
    manufacturer: text("manufacturer").notNull(),
    category: text("category"),
    atcCode: text("atcCode"),
    therapeuticClass: text("therapeuticClass"),
    cmedPmc: numeric("cmedPmc", { precision: 10, scale: 2 }),
    pfSemImpostos: numeric("pfSemImpostos", { precision: 10, scale: 2 }),
    pmcSemImpostos: numeric("pmcSemImpostos", { precision: 10, scale: 2 }),
    /** PMC com PIS/COFINS e ICMS 0% (coluna "PMC 0 %" da CMED): menor teto na drogaria. */
    pmcIcms0: numeric("pmcIcms0", { precision: 10, scale: 2 }),
    /** PMC na maior alíquota de ICMS da lista (coluna "PMC 23 %"): maior teto na drogaria. */
    pmcIcmsMax: numeric("pmcIcmsMax", { precision: 10, scale: 2 }),
    isControlled: boolean("isControlled").default(false).notNull(),
    tarja: text("tarja"),
    regimenPreco: text("regimenPreco"),
    ggremCode: text("ggremCode"),
    tpiProduto: text("tpiProduto"),
    hospitalRestriction: boolean("hospitalRestriction").default(false),
    labCnpj: text("labCnpj"),
    createdAt: timestamp("createdAt", { withTimezone: true, mode: "string" }).defaultNow().notNull(),
    updatedAt: timestamp("updatedAt", { withTimezone: true, mode: "string" }).defaultNow().notNull(),
  },
  (t) => ({
    activeIngredientIdx: index("medications_active_ingredient_idx").on(t.activeIngredient),
    manufacturerIdx: index("medications_manufacturer_idx").on(t.manufacturer),
  }),
);

export type Medication = typeof medications.$inferSelect;

export const orgMedications = pgTable("orgMedications", {
  id: serial("id").primaryKey(),
  orgId: integer("orgId").notNull(),
  medicationId: integer("medicationId").notNull(),
  createdAt: timestamp("createdAt", { withTimezone: true, mode: "string" }).defaultNow().notNull(),
});

// ---------------------------------------------------------------------------
// pharmacies
// ---------------------------------------------------------------------------

export const chains = pgTable("chains", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  cnpjRoot: text("cnpjRoot"),
  tier: text("tier", { enum: ["large", "regional", "independent"] }),
  createdAt: timestamp("createdAt", { withTimezone: true, mode: "string" }).defaultNow().notNull(),
});

export type Chain = typeof chains.$inferSelect;

export const pharmacies = pgTable(
  "pharmacies",
  {
    id: serial("id").primaryKey(),
    cnpj: text("cnpj").notNull().unique(),
    name: text("name").notNull(),
    chainId: integer("chainId"),
    address: text("address"),
    neighborhood: text("neighborhood"),
    cityIbge: text("cityIbge").notNull(),
    state: text("state").notNull(),
    lat: doublePrecision("lat"),
    lng: doublePrecision("lng"),
    geom: pointType("geom"),
    source: text("source"),
    createdAt: timestamp("createdAt", { withTimezone: true, mode: "string" }).defaultNow().notNull(),
  },
  (t) => ({
    cityIbgeIdx: index("pharmacies_city_ibge_idx").on(t.cityIbge),
    stateIdx: index("pharmacies_state_idx").on(t.state),
    chainIdx: index("pharmacies_chain_idx").on(t.chainId),
  }),
);

export type Pharmacy = typeof pharmacies.$inferSelect;

// ---------------------------------------------------------------------------
// stock_snapshots (séries temporais de estoque)
// ---------------------------------------------------------------------------

export const stockSnapshots = pgTable(
  "stockSnapshots",
  {
    id: serial("id").primaryKey(),
    ts: timestamp("ts", { withTimezone: true, mode: "string" }).notNull(),
    pharmacyId: integer("pharmacyId").notNull(),
    medicationId: integer("medicationId").notNull(),
    quantity: integer("quantity"),
    daysOfStock: numeric("daysOfStock", { precision: 5, scale: 1 }),
    source: text("source"),
  },
  (t) => ({
    tsIdx: index("stock_snapshots_ts_idx").on(t.ts),
    medicationIdx: index("stock_snapshots_medication_idx").on(t.medicationId),
  }),
);

// ---------------------------------------------------------------------------
// sales (séries temporais de sell-out)
// ---------------------------------------------------------------------------

export const sales = pgTable(
  "sales",
  {
    id: serial("id").primaryKey(),
    ts: timestamp("ts", { withTimezone: true, mode: "string" }).notNull(),
    pharmacyId: integer("pharmacyId").notNull(),
    medicationId: integer("medicationId").notNull(),
    quantity: integer("quantity").notNull(),
    revenue: numeric("revenue", { precision: 12, scale: 2 }),
    avgPrice: numeric("avgPrice", { precision: 10, scale: 2 }),
    source: text("source"),
  },
  (t) => ({
    tsIdx: index("sales_ts_idx").on(t.ts),
    medicationIdx: index("sales_medication_idx").on(t.medicationId),
  }),
);

// ---------------------------------------------------------------------------
// alerts
// ---------------------------------------------------------------------------

export const alerts = pgTable(
  "alerts",
  {
    id: serial("id").primaryKey(),
    type: text("type", {
      enum: ["stockout_predicted", "demand_spike", "demand_drop", "competitor_gain", "price_change"],
    }).notNull(),
    medicationId: integer("medicationId"),
    regionKey: text("regionKey"),
    severity: text("severity", { enum: ["low", "medium", "high", "critical"] }).default("medium").notNull(),
    payload: jsonb("payload"),
    acknowledged: boolean("acknowledged").default(false).notNull(),
    createdAt: timestamp("createdAt", { withTimezone: true, mode: "string" }).defaultNow().notNull(),
  },
  (t) => ({
    typeIdx: index("alerts_type_idx").on(t.type),
    medicationIdx: index("alerts_medication_idx").on(t.medicationId),
  }),
);

export type Alert = typeof alerts.$inferSelect;

// ---------------------------------------------------------------------------
// municipalities (referência IBGE)
// ---------------------------------------------------------------------------

export const municipalities = pgTable(
  "municipalities",
  {
    ibgeCode: text("ibgeCode").primaryKey(),
    name: text("name").notNull(),
    state: text("state").notNull(),
    population: integer("population"),
    idh: numeric("idh", { precision: 4, scale: 3 }),
    lat: doublePrecision("lat"),
    lng: doublePrecision("lng"),
  },
  (t) => ({
    stateIdx: index("municipalities_state_idx").on(t.state),
  }),
);

// ---------------------------------------------------------------------------
// emailLog (dedup de e-mails transacionais)
// ---------------------------------------------------------------------------

export const emailLog = pgTable("emailLog", {
  id: serial("id").primaryKey(),
  dedupeKey: text("dedupeKey").notNull().unique(),
  recipientEmail: text("recipientEmail").notNull(),
  subject: text("subject"),
  sentAt: timestamp("sentAt", { withTimezone: true, mode: "string" }).defaultNow().notNull(),
});

// ---------------------------------------------------------------------------
// sngpcData (dados do SNGPC/ANVISA — controlados)
// ---------------------------------------------------------------------------

export const sngpcData = pgTable(
  "sngpcData",
  {
    id: serial("id").primaryKey(),
    yearMonth: text("yearMonth").notNull(),
    cityIbge: text("cityIbge").notNull(),
    state: text("state").notNull(),
    activeIngredient: text("activeIngredient").notNull(),
    totalUnits: integer("totalUnits"),
    totalPharmacies: integer("totalPharmacies"),
    source: text("source"),
    importedAt: timestamp("importedAt", { withTimezone: true, mode: "string" }).defaultNow().notNull(),
  },
  (t) => ({
    yearMonthIdx: index("sngpc_year_month_idx").on(t.yearMonth),
    cityIdx: index("sngpc_city_idx").on(t.cityIbge),
    activeIngIdx: index("sngpc_active_ing_idx").on(t.activeIngredient),
  }),
);
