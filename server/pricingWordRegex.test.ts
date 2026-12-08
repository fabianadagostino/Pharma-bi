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
  it("ignora acentos (a coluna é comparada sem acento no banco)", () => {
    const plain = (t: string) => t.normalize("NFD").replace(/\p{M}/gu, "");
    expect(new RegExp(wordRegex("ÁCIDO ACETILSALICÍLICO"), "i").test(plain("ACIDO ACETILSALICILICO"))).toBe(true);
    expect(new RegExp(wordRegex("ACIDO ACETILSALICILICO"), "i").test(plain("ÁCIDO ACETILSALICÍLICO;CAFEÍNA"))).toBe(true);
  });

  it("não mistura medicamentos diferentes", () => {
    expect(m("CITALOPRAM", "OXALATO DE ESCITALOPRAM")).toBe(false);
    expect(m("OFLOXACINO", "CLORIDRATO DE CIPROFLOXACINO")).toBe(false);
    expect(m("ANLODIPINO", "BESILATO DE LEVANLODIPINO")).toBe(false);
  });
});
