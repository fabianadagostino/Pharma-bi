import { describe, expect, it } from "vitest";
import { primaryIngredientToken as t } from "../shared/ingredientToken";

describe("primaryIngredientToken", () => {
  it("tira o sal e fica com a molécula", () => {
    expect(t("BROMIDRATO DE CITALOPRAM")).toBe("CITALOPRAM");
    expect(t("OXALATO DE ESCITALOPRAM")).toBe("ESCITALOPRAM");
    expect(t("CLORIDRATO DE SERTRALINA")).toBe("SERTRALINA");
    expect(t("CARBONATO DE LÍTIO")).toBe("LITIO");
    expect(t("BESILATO DE ANLODIPINO")).toBe("ANLODIPINO");
  });
  it("ácido fica com o nome", () => {
    expect(t("ÁCIDO ACETILSALICÍLICO")).toBe("ACIDO ACETILSALICILICO");
    expect(t("ACIDO VALPROICO")).toBe("ACIDO VALPROICO");
  });
  it("sufixos e combinações", () => {
    expect(t("PANTOPRAZOL SÓDICO SESQUI-HIDRATADO")).toBe("PANTOPRAZOL");
    expect(t("AMOXICILINA TRI-HIDRATADA + CLAVULANATO DE POTÁSSIO")).toBe("AMOXICILINA");
    expect(t("ACIDO ACETILSALICILICO;ACIDO CITRICO;BICARBONATO DE SÓDIO")).toBe("ACIDO ACETILSALICILICO");
    expect(t("VALPROATO DE SÓDIO")).toBe("VALPROATO");
    expect(t("CLONAZEPAM")).toBe("CLONAZEPAM");
  });
});
