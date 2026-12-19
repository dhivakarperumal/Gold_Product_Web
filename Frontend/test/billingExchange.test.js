import assert from "node:assert/strict";
import test from "node:test";
import { getExchangeAmount, getExchangeNetWeight, getExchangeRate } from "../src/Admin/Pages/billingExchange.js";

test("calculates unit rate from entered amount and net weight", () => {
  const exchange = { weight: "20", wastage_weight: "2", exchange_amount: "90000" };
  assert.equal(getExchangeNetWeight(exchange), 18);
  assert.equal(getExchangeAmount(exchange), 90000);
  assert.equal(getExchangeRate(exchange), 5000);
});

test("keeps existing saved exchanges compatible with their saved rate", () => {
  const legacyExchange = { weight: "10", wastage_weight: "1", rate_per_unit: "4000" };
  assert.equal(getExchangeAmount(legacyExchange), 36000);
  assert.equal(getExchangeRate(legacyExchange), 4000);
});

test("returns no exchange amount or rate for incomplete input", () => {
  const exchange = { weight: "0", wastage_weight: "0", exchange_amount: "" };
  assert.equal(getExchangeAmount(exchange), 0);
  assert.equal(getExchangeRate(exchange), 0);
});
