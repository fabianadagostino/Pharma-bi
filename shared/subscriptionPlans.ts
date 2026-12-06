export const SUBSCRIPTION_PLANS = {
  free: {
    label: "Free",
    medicationsLimit: 2,
    description: "Conta gratuita — sem assinatura",
  },
  starter: {
    label: "Starter",
    medicationsLimit: 5,
    description: "Plano Starter — 5 princípios ativos",
  },
  professional: {
    label: "Professional",
    medicationsLimit: 20,
    description: "Plano Professional — 20 princípios ativos",
  },
  enterprise: {
    label: "Enterprise",
    medicationsLimit: -1,
    description: "Plano Enterprise — ilimitado",
  },
} as const;

export type SubscriptionPlan = keyof typeof SUBSCRIPTION_PLANS;

export const SUBSCRIPTION_PLAN_KEYS = Object.keys(
  SUBSCRIPTION_PLANS
) as SubscriptionPlan[];

export const PAID_SUBSCRIPTION_PLANS = [
  "starter",
  "professional",
  "enterprise",
] as const;

export type PaidSubscriptionPlan = (typeof PAID_SUBSCRIPTION_PLANS)[number];

export function isSubscriptionPlan(value: string): value is SubscriptionPlan {
  return value in SUBSCRIPTION_PLANS;
}

export function resolveSubscriptionPlan(
  plan: string | null | undefined
): SubscriptionPlan {
  if (plan && isSubscriptionPlan(plan)) return plan;
  return "free";
}

const PLAN_TIER_ORDER: Record<SubscriptionPlan, number> = {
  free: 0,
  starter: 1,
  professional: 2,
  enterprise: 3,
};

export type PlanChangeKind = "same" | "upgrade" | "downgrade";

export function planChangeKind(
  current: string | null | undefined,
  target: SubscriptionPlan
): PlanChangeKind {
  const from = PLAN_TIER_ORDER[resolveSubscriptionPlan(current)];
  const to = PLAN_TIER_ORDER[target];
  if (to === from) return "same";
  return to > from ? "upgrade" : "downgrade";
}

export function isPlanAtLeast(
  plan: string | null | undefined,
  minimum: SubscriptionPlan
): boolean {
  return (
    PLAN_TIER_ORDER[resolveSubscriptionPlan(plan)] >= PLAN_TIER_ORDER[minimum]
  );
}

export function canAccessProfessionalPlan(
  user: { plan?: string | null; role?: string | null } | null | undefined
): boolean {
  if (!user) return false;
  if (user.role === "admin") return true;
  return isPlanAtLeast(user.plan, "professional");
}

export function canAccessStarterPlan(
  user: { plan?: string | null; role?: string | null } | null | undefined
): boolean {
  if (!user) return false;
  if (user.role === "admin") return true;
  return isPlanAtLeast(user.plan, "starter");
}
