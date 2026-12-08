/**
 * Nome-chave do princípio ativo para buscar no SNGPC (como palavra inteira).
 *
 * A CMED escreve o princípio ativo com o sal ("BROMIDRATO DE CITALOPRAM", "OXALATO DE
 * ESCITALOPRAM") e às vezes com combinações ("A;B" ou "A + B"). O SNGPC usa grafias
 * parecidas, mas nem sempre iguais. A chave é o nome da molécula, sem o sal:
 *   "BROMIDRATO DE CITALOPRAM"            → "CITALOPRAM"
 *   "ÁCIDO ACETILSALICÍLICO"              → "ACIDO ACETILSALICILICO"  (ácido + nome)
 *   "PANTOPRAZOL SÓDICO SESQUI-HIDRATADO" → "PANTOPRAZOL"
 *   "CARBONATO DE LÍTIO"                  → "LITIO"
 *   "VALPROATO DE SÓDIO"                  → "VALPROATO"   (não é sal + molécula)
 * Combinações usam o primeiro componente.
 * Antes, a chave era só a primeira palavra: "BROMIDRATO", "OXALATO" ou "ACIDO" somavam
 * remédios diferentes.
 */
const SALTS = [
  "CLORIDRATO", "DICLORIDRATO", "BROMIDRATO", "HIDROBROMETO", "IODIDRATO", "OXALATO", "MALEATO",
  "SUCCINATO", "CITRATO", "FOSFATO", "DIFOSFATO", "SULFATO", "ACETATO", "BESILATO", "MESILATO",
  "TOSILATO", "FUMARATO", "HEMIFUMARATO", "TARTARATO", "HEMITARTARATO", "BITARTARATO", "NITRATO",
  "LACTATO", "GLUCONATO", "CLORETO", "BROMETO", "IODETO", "PROPIONATO", "DIPROPIONATO", "VALERATO",
  "ESTOLATO", "ESTEARATO", "PALMITATO", "DECANOATO", "ENANTATO", "HICLATO", "MALATO", "PAMOATO",
  "CARBONATO", "DIMESILATO", "ESILATO", "BUTILBROMETO", "METILBROMETO",
];
const SALT_RE = new RegExp(`^(?:${SALTS.join("|")})\\s+(?:DE\\s+)?`);

export function primaryIngredientToken(activeIngredient: string): string {
  const plain = activeIngredient.normalize("NFD").replace(/\p{M}/gu, "").toUpperCase().trim();
  const first = plain.split(/\s*(?:;|\+)\s*/)[0]!.trim();
  const core = first.replace(SALT_RE, "").trim() || first;
  const words = core.split(/\s+/);
  if (words[0] === "ACIDO" && words[1]) return `${words[0]} ${words[1]}`;
  return words[0] ?? core;
}
