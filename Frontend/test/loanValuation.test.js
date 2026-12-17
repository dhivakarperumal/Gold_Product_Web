import assert from "node:assert/strict";
import test from "node:test";
import { getRateFromTotalValue } from "../src/Admin/Loanmanagements/loanValuation.js";

test("calculates the unit rate from total value and net weight", () => {
  assert.equal(getRateFromTotalValue(1000, 9), 1000 / 9);
});

test("does not calculate a rate for missing, invalid, or non-positive inputs", () => {
  assert.equal(getRateFromTotalValue("", 9), null);
  assert.equal(getRateFromTotalValue(1000, 0), null);
  assert.equal(getRateFromTotalValue(-1, 9), null);
  assert.equal(getRateFromTotalValue("not a value", 9), null);
});
