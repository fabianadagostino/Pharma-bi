/**
 * Agrupa apresentações CMED "equivalentes" para comparar preço entre fabricantes.
 *
 * A CMED escreve: DOSE FORMA EMBALAGEM X QUANTIDADE, ex.:
 *   "500 MG/ML SOL OR CT FR GOT PLAS OPC X 20 ML"
 *   "100 MG/ML SUS GOT OR CX 50 FR GOT PLAS PE OPC X 30 ML"   (caixa com 50 frascos)
 *   "50 MG COM REV CT BL AL PLAS PVC TRANS X 30"
 * O material da embalagem (PLAS, AMB, OPC, PVC...) varia entre fabricantes e é
 * ignorado; contam dose, forma farmacêutica, nº de unidades na caixa (CX N) e quantidade.
 */

export interface PresentationGroup {
  /** Chave estável para agrupar (igual para apresentações equivalentes). */
  key: string;
  /** Texto legível, ex.: "500 mg/ml · solução oral gotas · 20 ml". */
  label: string;
}

/** Palavras que marcam o início da embalagem (fim da forma farmacêutica). */
const PACKAGING = new Set([
  "CT", "CX", "FR", "BL", "ENV", "BG", "AMP", "FA", "SER", "TB", "BS", "STR",
  "POT", "POTE", "BISN", "FLAC", "CART", "KIT", "SACH", "EMB", "VD", "AL",
]);

const FORM_LABELS: Record<string, string> = {
  "COM": "comprimido",
  "COM REV": "comprimido revestido",
  "COM REV LIB PROL": "comprimido rev. liberação prolongada",
  "COM LIB PROL": "comprimido liberação prolongada",
  "COM EFERV": "comprimido efervescente",
  "COM MAST": "comprimido mastigável",
  "COM ORODISP": "comprimido orodispersível",
  "COM SUBL": "comprimido sublingual",
  "CAP": "cápsula",
  "CAP DURA": "cápsula dura",
  "CAP MOLE": "cápsula mole",
  "SOL OR": "solução oral",
  "SOL INJ": "solução injetável",
  "SUS OR": "suspensão oral",
  "SUS INJ": "suspensão injetável",
  "SUS": "suspensão",
  "PO INJ": "pó injetável",
  "PO SOL OR": "pó para solução oral",
  "COM REV LIB RETARD": "comprimido rev. liberação retardada",
  "CAP DURA LIB RETARD": "cápsula dura liberação retardada",
  "CAP DURA LIB PROL": "cápsula dura liberação prolongada",
  "SOL OFT": "colírio",
  "SOL": "solução",
  "SOL CAPI": "solução capilar",
  "SOL INJ SC": "solução injetável SC",
  "SOL INJ IM": "solução injetável IM",
  "SOL INJ IV": "solução injetável IV",
  "SOL INJ IV/IM": "solução injetável IV/IM",
  "SOL INJ SC/IV": "solução injetável SC/IV",
  "PO SUS OR": "pó para suspensão oral",
  "PO LIOF INJ": "pó liofilizado injetável",
  "PO LIOF SOL INJ": "pó liofilizado injetável",
  "CREM": "creme",
  "CREM VAG": "creme vaginal",
  "SUS SPR NAS": "spray nasal",
  "COM SUS": "comprimido para suspensão",
  "ADES TRANSD": "adesivo transdérmico",
  "XPE": "xarope",
  "CREM DERM": "creme",
  "POM DERM": "pomada",
  "GEL": "gel",
  "EMU": "emulsão",
};

/** Uma dose: "500 MG", "500 MG/ML", "25 MG/0.5ML", "(10 + 0.4) MG/G", "20 MCG/DIA". */
const ONE_DOSE = String.raw`(?:\(\s*[\d.]+(?:\s*\+\s*[\d.]+)*\s*\)|[\d.]+)\s*(?:MCG|MG|G|UI|ML|%)(?:\s*\/\s*(?:[\d.]+\s*)?(?:ML|G|DOSE|GOTA|L|DIA))?`;
/** Dose simples ou associação ("500 MG + 50 MG"). */
const DOSE_RE = new RegExp(String.raw`^${ONE_DOSE}(?:\s*\+\s*${ONE_DOSE})*(?=\s|$)`);

/** Dose canônica para a chave: sem espaços, gramas convertidas em mg ("1 G" = "1000 MG"). */
function canonicalDose(dose: string): string {
  return dose
    .replace(/\s+/g, "")
    .replace(/([\d.]+)G(?![A-Z])(?!\/)/g, (_, n: string) => `${+(Number(n) * 1000).toFixed(6)}MG`);
}

function normalize(raw: string): string {
  return raw
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toUpperCase()
    .replace(/(\d),(\d)/g, "$1.$2")
    .replace(/\s+/g, " ")
    .trim();
}

function fmtNum(n: string): string {
  return n.replace(/\./g, ",");
}

export function presentationGroup(presentation: string | null | undefined): PresentationGroup {
  const s = normalize(presentation ?? "");
  if (!s) return { key: "?", label: "apresentação não informada" };

  const dose = s.match(DOSE_RE);
  let rest = dose ? s.slice(dose[0].length).trim() : s;

  // Forma farmacêutica: palavras até a primeira palavra de embalagem.
  const formWords: string[] = [];
  for (const w of rest.split(" ")) {
    if (PACKAGING.has(w) || /^\d/.test(w) || w === "X") break;
    if (w !== "GOT") formWords.push(w);
  }
  const gotas = /\bGOT\b/.test(s);
  const formKey = formWords.join(" ");
  rest = rest.slice(formWords.join(" ").length);

  // Caixa com várias unidades: "CX 50 FR ...", "CT 100 BG ...", "CT 4 SER ...".
  // "CT BL ... X 30" (sem número logo após) = uma unidade.
  const cx = s.match(/\b(?:CX|CT)\s+(\d+)\s+[A-Z]/);
  const multiplier = cx ? Number(cx[1]) : 1;

  // Quantidade: primeiro "X n [unidade]".
  const qty = rest.match(/\bX\s*(\d+(?:\.\d+)?)\s*(ML|G|L|DOSES?)?\b/);

  if (!dose || !qty) {
    // Formato fora do padrão: fica num grupo só dele.
    return { key: `raw:${s}`, label: (presentation ?? "").trim().toLowerCase() };
  }

  const doseText = fmtNum(dose[0].toLowerCase().replace(/\s*\/\s*/g, "/").replace(/(\d)([a-z%])/g, "$1 $2"));
  const formText = (FORM_LABELS[formKey] ?? formKey.toLowerCase()) + (gotas ? " gotas" : "");
  const qtyUnit = qty[2] ? qty[2].toLowerCase() : "un.";
  const qtyText = `${multiplier > 1 ? `${multiplier} × ` : ""}${fmtNum(qty[1])} ${qtyUnit}`;

  return {
    key: [canonicalDose(dose[0]), formKey, gotas ? "GOT" : "", multiplier, qty[1], qty[2] ?? ""].join("|"),
    label: [doseText, formText, qtyText].filter(Boolean).join(" · "),
  };
}
