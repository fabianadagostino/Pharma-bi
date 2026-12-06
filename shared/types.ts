export interface AuthUser {
  id: number;
  openId: string;
  name: string | null;
  email: string | null;
  role: string;
  plan: string;
  planExpiresAt: string | null;
  planSource: string | null;
  emailVerified: boolean;
  orgId: number | null;
  orgRole: string | null;
}
