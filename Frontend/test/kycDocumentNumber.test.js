import assert from "node:assert/strict";
import test from "node:test";
import { normalizeKycDocumentNumber } from "../src/Admin/Loanmanagements/kycDocumentNumber.js";

test("normalizes document numbers independently for each KYC type", () => {
  assert.deepEqual(normalizeKycDocumentNumber("aadhaar", "1234-5678-9012"), {
    documentNumber: "123456789012"
  });
  assert.deepEqual(normalizeKycDocumentNumber("pan", "abcde1234f"), {
    documentNumber: "ABCDE1234F"
  });
  assert.deepEqual(normalizeKycDocumentNumber("voter_id", "abc1234567"), {
    documentNumber: "ABC1234567"
  });
  assert.deepEqual(normalizeKycDocumentNumber("driving_license", "TN-0123456789"), {
    documentNumber: "TN-0123456789"
  });
  assert.deepEqual(normalizeKycDocumentNumber("passport", "a1234567"), {
    documentNumber: "A1234567"
  });
  assert.deepEqual(normalizeKycDocumentNumber("ration_card", "TN/123456"), {
    documentNumber: "TN/123456"
  });
  assert.deepEqual(normalizeKycDocumentNumber("other", "ID 12345"), {
    documentNumber: "ID 12345"
  });
});

test("returns a type-specific validation error for invalid document numbers", () => {
  assert.match(normalizeKycDocumentNumber("aadhaar", "12345").error, /12 digits/);
  assert.match(normalizeKycDocumentNumber("pan", "ABCDE12345").error, /ABCDE1234F/);
  assert.match(normalizeKycDocumentNumber("passport", "12345678").error, /A1234567/);
});
