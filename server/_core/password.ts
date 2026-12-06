import { createHash, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { isPasswordLongEnough } from "../../shared/passwordPolicy";

const KEY_LEN = 64;

export { isPasswordLongEnough };

export function passwordVersion(passwordHash: string | null | undefined): string {
  if (!passwordHash) return "none";
  return createHash("sha256").update(passwordHash).digest("hex").slice(0, 16);
}

export function hashPassword(password: string): string {
  const salt = randomBytes(16).toString("hex");
  const hash = scryptSync(password, salt, KEY_LEN).toString("hex");
  return `${salt}:${hash}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const [salt, hash] = stored.split(":");
  if (!salt || !hash) return false;
  const hashBuffer = Buffer.from(hash, "hex");
  const derived = scryptSync(password, salt, KEY_LEN);
  if (hashBuffer.length !== derived.length) return false;
  return timingSafeEqual(hashBuffer, derived);
}
