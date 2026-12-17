import assert from "node:assert/strict";
import test from "node:test";
import { getLoanPrintWeights } from "../src/Admin/Loanmanagements/loanWeights.js";

test("print weights correct legacy duplicated pledge weights without changing saved values", () => {
  const loan = {
    gross_weight: "40.000",
    stone_weight: "0.000",
    net_gold_weight: "40.000",
    pledged_products: JSON.stringify([
      { gross_weight: "20.000", stone_weight: "0.000" },
      { gross_weight: "20.000", stone_weight: "0.000" }
    ])
  };

  assert.deepEqual(getLoanPrintWeights(loan), {
    gross_weight: 20,
    stone_weight: 0,
    net_gold_weight: "20.000"
  });
  assert.equal(loan.gross_weight, "40.000");
  assert.equal(loan.net_gold_weight, "40.000");
});

test("print weights preserve valid aggregate weights", () => {
  assert.deepEqual(getLoanPrintWeights({
    gross_weight: "30.000",
    stone_weight: "2.000",
    net_gold_weight: "28.000",
    pledged_products: JSON.stringify([
      { gross_weight: "10.000", stone_weight: "0.000" },
      { gross_weight: "20.000", stone_weight: "2.000" }
    ])
  }), {
    gross_weight: "30.000",
    stone_weight: "2.000",
    net_gold_weight: "28.000"
  });
});
