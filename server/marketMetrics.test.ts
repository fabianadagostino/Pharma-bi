import { describe, expect, it } from "vitest";
import {
  buildClusterMedianRates,
  buildStateMedianRates,
  peerClusterKey,
  resolvePeerReferenceRate,
} from "../shared/marketMetrics";

describe("peer index", () => {
  it("usa mediana do cluster quando há 3+ pares", () => {
    const rows = [
      { state: "SP", population: 120_000, idh: null, ratePerThousand: 4 },
      { state: "SP", population: 130_000, idh: null, ratePerThousand: 6 },
      { state: "SP", population: 110_000, idh: null, ratePerThousand: 8 },
      { state: "GO", population: 1_500_000, idh: null, ratePerThousand: 10 },
    ];
    const { medians: clusterMedians, sizes: clusterSizes } = buildClusterMedianRates(rows);
    const { medians: stateMedians, sizes: stateSizes } = buildStateMedianRates(rows);
    const key = peerClusterKey("SP", 120_000, null);
    expect(clusterSizes.get(key)).toBe(3);
    const ref = resolvePeerReferenceRate(
      "SP",
      120_000,
      null,
      clusterMedians,
      clusterSizes,
      stateMedians,
      stateSizes,
      5,
    );
    expect(ref.source).toBe("cluster");
    expect(ref.rate).toBe(6);
  });
});