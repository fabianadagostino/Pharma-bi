/** Encurta a razão social do fabricante (tira LTDA, S.A., INDÚSTRIA etc.) para caber em gráficos. */
export function abrevFabricante(name: string): string {
  return name.trim()
    .replace(/\s*&\s*CIA.*/i, "")
    .replace(/ (LTDA|S\.?A\.?|S\/A|IND\.|INDÚSTRIA|INDUSTRIA|FARMACÊUTICA|FARMACEUTICA|LABORATÓRIO|LABORATORIO|LABORATORIOS|DO BRASIL|BRASIL|PRODUTOS|PROD\.|HEALTHCARE|PHARMA|QUÍMICA|QUIMICA|BIOCIÊNCIAS|BIOTICS|SCIENCES).*/i, "")
    .trim()
    .replace(/,\s*$/, "")
    .trim();
}
