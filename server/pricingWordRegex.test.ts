import { describe, expect, it } from "vitest";
import { wordRegex } from "./routers/pricing";

// Mesmo comportamento esperado do ~* do Postgres (case-insensitive).
const m = (term: string, text: string) => new RegExp(wordRegex(term), "i").test(text);

describe("wordRegex", () => {
  it("casa o princípio ativo como palavra inteira", () => {
    expect(m("DIPIRONA", "DIPIRONA MONOIDRATADA")).toBe(true);
    expect(m("DIPIRONA", "CAFEÍNA ANIDRA;DIPIRONA MONOIDRATADA")).toBe(true);
    expect(m("SERTRALINA", "CLORIDRATO DE SERTRALINA")).toBe(true);
  });
  it("não mistura medicamentos diferentes", () => {
    expect(m("CITALOPRAM", "OXALATO DE ESCITALOPRAM")).toBe(false);
    expect(m("OFLOXACINO", "CLORIDRATO DE CIPROFLOXACINO")).toBe(false);
    expect(m("ANLODIPINO", "BESILATO DE LEVANLODIPINO")).toBe(false);
  });
});
