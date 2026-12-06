/** Extrai dose legível (ex.: "100 mg") da apresentação CMED ou do nome comercial. */
export function medicationDoseLabel(
  presentation: string | null | undefined,
  name?: string | null | undefined,
): string | null {
  for (const text of [presentation, name]) {
    if (!text) continue;
    const normalized = text.replace(/,/g, ".");
    const match =
      normalized.match(/(?:^|[^\d.])(\d+(?:\.\d+)?)\s*(mg|mcg|µg|g|ml|ui)\b/i)
      ?? normalized.match(/^\s*(\d+(?:\.\d+)?)\s*(MG|MCG|G|ML|UI)\b/);
    if (match) {
      const unit = match[2].toLowerCase();
      return `${match[1]} ${unit}`;
    }
  }
  return null;
}

export function medicationSuggestionSubtitle(item: {
  activeIngredient?: string | null;
  manufacturer?: string | null;
}): string {
  const ingredient = (item.activeIngredient ?? "").split(";")[0]?.trim();
  const parts = [ingredient, item.manufacturer].filter((p) => p && p.length > 0);
  return parts.join(" · ");
}