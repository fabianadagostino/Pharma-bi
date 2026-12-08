/** Número com casas decimais fixas no padrão brasileiro (vírgula decimal): fmtDec(2.9, 1) → "2,9". */
export function fmtDec(n: number, decimals = 1): string {
  return n.toLocaleString("pt-BR", { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
}
