import { describe, expect, it } from "vitest";
import {
  allocateWeightedShares,
  buildRootStoreCounts,
  chainTierFromStoreCount,
  cnpjRoot,
  computeCityPharmacyShares,
  pharmacyWeight,
  TIER_WEIGHTS,
} from "../shared/pharmacyShare";

describe("cnpjRoot / tier", () => {
  it("extrai raiz de 8 dígitos", () => {
    expect(cnpjRoot("12.345.678/0001-90")).toBe("12345678");
    expect(cnpjRoot("12345678000190")).toBe("12345678");
  });

  it("classifica porte por nº de lojas", () => {
    expect(chainTierFromStoreCount(1)).toBe("independent");
    expect(chainTierFromStoreCount(10)).toBe("regional");
    expect(chainTierFromStoreCount(50)).toBe("large");
  });
});

describe("allocateWeightedShares", () => {
  it("soma exatamente o total da cidade", () => {
    const m = allocateWeightedShares(100, [
      { id: "a", weight: 1 },
      { id: "b", weight: 1 },
      { id: "c", weight: 1 },
    ]);
    expect([...m.values()].reduce((s, v) => s + v, 0)).toBe(100);
  });

  it("loja única recebe o total", () => {
    const m = allocateWeightedShares(77, [{ id: "only", weight: 2.5 }]);
    expect(m.get("only")).toBe(77);
  });

  it("peso maior recebe mais unidades", () => {
    const m = allocateWeightedShares(100, [
      { id: "big", weight: 3 },
      { id: "small", weight: 1 },
    ]);
    expect(m.get("big")!).toBeGreaterThan(m.get("small")!);
    expect((m.get("big") ?? 0) + (m.get("small") ?? 0)).toBe(100);
  });
});

describe("computeCityPharmacyShares", () => {
  it("rede grande recebe mais que independente no mesmo bairro", () => {
    const roots = new Map([
      ["11111111", 80],
      ["22222222", 1],
    ]);
    const shares = computeCityPharmacyShares(
      1000,
      [
        { id: 1, cnpj: "11111111000100", neighborhood: "Centro" },
        { id: 2, cnpj: "22222222000100", neighborhood: "Centro" },
      ],
      roots,
    );
    const big = shares.find((s) => s.id === "1")!;
    const small = shares.find((s) => s.id === "2")!;
    expect(big.tier).toBe("large");
    expect(small.tier).toBe("independent");
    expect(big.value).toBeGreaterThan(small.value);
    expect(big.value + small.value).toBe(1000);
  });

  it("bairro mais denso eleva o peso", () => {
    const wDense = pharmacyWeight(8, 1);
    const wSparse = pharmacyWeight(1, 1);
    expect(wDense).toBeGreaterThan(wSparse);
    expect(wSparse).toBeCloseTo(TIER_WEIGHTS.independent * (1 + Math.log1p(1)), 8);
  });

  it("buildRootStoreCounts agrupa pela raiz", () => {
    const counts = buildRootStoreCounts([
      { cnpj: "12345678000101" },
      { cnpj: "12345678000202" },
      { cnpj: "99999999000100" },
    ]);
    expect(counts.get("12345678")).toBe(2);
    expect(counts.get("99999999")).toBe(1);
  });
});
