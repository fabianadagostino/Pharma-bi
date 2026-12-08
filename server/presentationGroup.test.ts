import { describe, expect, it } from "vitest";
import { presentationGroup } from "@shared/presentationGroup";

const g = (s: string) => presentationGroup(s);

describe("presentationGroup", () => {
  it("ignora material da embalagem: mesmo frasco de gotas de fabricantes diferentes", () => {
    const a = g("500 MG/ML SOL OR CT FR GOT PLAS OPC X 20 ML");
    const b = g("500 MG/ML SOL OR CT FR GOT PLAS AMB X 20 ML");
    const c = g("500 MG/ML SOL OR CT FR GOT PLAS PEAD/PEBD OPC X 20 ML");
    expect(a.key).toBe(b.key);
    expect(a.key).toBe(c.key);
    expect(a.label).toBe("500 mg/ml · solução oral gotas · 20 ml");
  });

  it("separa quantidades diferentes", () => {
    expect(g("500 MG/ML SOL OR CT FR GOT PLAS OPC X 10 ML").key)
      .not.toBe(g("500 MG/ML SOL OR CT FR GOT PLAS OPC X 20 ML").key);
    expect(g("50 MG COM REV CT BL AL PLAS PVC TRANS X 10").key)
      .not.toBe(g("50 MG COM REV CT BL AL PLAS PVC TRANS X 30").key);
  });

  it("separa caixa com vários frascos (uso hospitalar) do frasco avulso", () => {
    const caixa = g("500 MG/ML SOL OR CX 242 FR GOT PLAS OPC X 20 ML");
    expect(caixa.key).not.toBe(g("500 MG/ML SOL OR CT FR GOT PLAS OPC X 20 ML").key);
    expect(caixa.label).toBe("500 mg/ml · solução oral gotas · 242 × 20 ml");
  });

  it("comprimidos: rótulo em unidades e ignora PVC/PVDC/OPC/TRANS", () => {
    const a = g("50 MG COM REV CT BL AL PLAS PVC TRANS X 30");
    const b = g("50 MG COM REV CT BL AL PLAS PVC/PVDC OPC X 30");
    expect(a.key).toBe(b.key);
    expect(a.label).toBe("50 mg · comprimido revestido · 30 un.");
  });

  it("aceita dose colada e espaços duplos", () => {
    expect(g("500MG COM CT BL  AL PLAS TRANS X 30").key)
      .toBe(g("500 MG COM CT BL AL PLAS TRANS X 30").key);
    expect(g("50MG/ML SUS OR CT FR PLAS OPC GOT X 30 ML").key)
      .toBe(g("50 MG/ML  SUS OR CT FR PLAS OPC GOT X 30 ML").key);
  });

  it("separa formas farmacêuticas diferentes com a mesma dose", () => {
    expect(g("600 MG CAP MOLE CT BL AL PLAS PVC/PVDC TRANS X 10").key)
      .not.toBe(g("600 MG COM REV CT BL AL PLAS TRANS X 10").key);
    expect(g("600 MG COM REV LIB PROL CT BL AL PLAS PVC/PVDC/PE TRANS X 12").label)
      .toBe("600 mg · comprimido rev. liberação prolongada · 12 un.");
  });

  it("detecta caixa com várias bisnagas escrita como CT 100 BG", () => {
    const r = g("20 MG/G CREM DERM CT 100 BG AL X 30 G");
    expect(r.key).not.toBe(g("20 MG/G CREM DERM CT BG AL X 30 G").key);
    expect(r.label).toBe("20 mg/g · creme · 100 × 30 g");
  });

  it("1 g e 1000 mg são a mesma dose", () => {
    expect(g("1 G COM CT BL AL PLAS TRANS X 10").key).toBe(g("1000 MG COM CT BL AL PLAS TRANS X 10").key);
    expect(g("1 G COM CT BL AL PLAS TRANS X 10").label).toBe("1 g · comprimido · 10 un.");
  });

  it("lê dose de associação", () => {
    const r = g("500 MG + 50 MG COM REV CT BL AL PLAS TRANS X 20");
    expect(r.key.startsWith("raw:")).toBe(false);
    expect(r.label).toBe("500 mg + 50 mg · comprimido revestido · 20 un.");
    expect(g("(10 + 0,4) MG/G CREM DERM CT BG AL X 40G").label).toBe("(10 + 0,4) mg/g · creme · 40 g");
  });

  it("formato fora do padrão vira grupo próprio", () => {
    const r = g("KIT SEM DOSE");
    expect(r.key.startsWith("raw:")).toBe(true);
  });
});
