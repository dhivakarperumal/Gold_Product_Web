import assert from "node:assert/strict";
import test from "node:test";
import { amountInWords } from "../src/Admin/Loanmanagements/loanAmountWords.js";

test("formats Indian currency amounts in English and Tamil", () => {
  assert.deepEqual(amountInWords(150000), {
    english: "Rupees One Lakh Fifty Thousand Only",
    tamil: "ஒரு லட்சம், ஐம்பது ஆயிரம் ரூபாய் மட்டும்"
  });
});

test("includes paise in both language formats", () => {
  assert.deepEqual(amountInWords(150000.5), {
    english: "Rupees One Lakh Fifty Thousand and Fifty Paise Only",
    tamil: "ஒரு லட்சம், ஐம்பது ஆயிரம் ரூபாய் மற்றும் ஐம்பது பைசா மட்டும்"
  });
});

test("returns a placeholder for invalid or unsupported amounts", () => {
  assert.deepEqual(amountInWords(-1), { english: "—", tamil: "—" });
  assert.deepEqual(amountInWords(Number.MAX_SAFE_INTEGER), { english: "—", tamil: "—" });
});
