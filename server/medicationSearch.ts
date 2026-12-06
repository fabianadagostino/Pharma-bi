import { sql, ilike, or, and } from "drizzle-orm";
import { medications } from "../drizzle-pg/schema";

export function escapeIlike(value: string): string {
  return value.replace(/[\\%_]/g, (char) => `\\${char}`);
}

/** Quebra "sertralina 50mg" em tokens que podem cair em colunas diferentes. */
export function medicationSearchTokens(raw: string): string[] {
  const normalized = raw
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/(\d+(?:[.,]\d+)?)\s*(mg|mcg|µg|g|ml|ui)\b/gi, "$1 $2");
  return [...new Set(normalized.split(/\s+/).filter((token) => token.length > 0))];
}

function tokenMatches(token: string) {
  if (/^\d+(?:[.,]\d+)?$/.test(token)) {
    const number = token.replace(",", "[.,]");
    const leadingDose = `^\\s*${number}([^0-9]|$)`;
    const doseWithUnit = `(^|[^0-9])${number}\\s*(mg|mcg|µg|g|ml|ui)\\M`;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const onDose = (column: any) =>
      sql`(${column} ~* ${leadingDose} OR ${column} ~* ${doseWithUnit})`;
    const doseMatch = or(
      onDose(medications.name),
      onDose(medications.activeIngredient),
      onDose(medications.presentation),
    );
    if (/^\d{8,}$/.test(token)) {
      return or(doseMatch, ilike(medications.ean, `%${token}%`));
    }
    return doseMatch;
  }

  const pattern = `%${escapeIlike(token)}%`;
  return or(
    ilike(medications.name, pattern),
    ilike(medications.activeIngredient, pattern),
    ilike(medications.presentation, pattern),
    ilike(medications.manufacturer, pattern),
  );
}

export function medicationSearchWhere(search: string | undefined) {
  const tokens = medicationSearchTokens(search ?? "");
  if (tokens.length === 0) return undefined;
  return and(...tokens.map((token) => tokenMatches(token)));
}