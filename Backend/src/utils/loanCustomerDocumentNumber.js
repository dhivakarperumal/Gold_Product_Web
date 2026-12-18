const DOCUMENT_NUMBER_RULES = {
  aadhaar: {
    label: 'Aadhaar Card',
    normalize: (value) => value.replace(/[\s-]/g, ''),
    pattern: /^\d{12}$/,
    example: '12 digits'
  },
  pan: {
    label: 'PAN Card',
    normalize: (value) => value.replace(/\s/g, ''),
    pattern: /^[A-Z]{5}\d{4}[A-Z]$/,
    example: 'ABCDE1234F'
  },
  voter_id: {
    label: 'Voter ID Card',
    normalize: (value) => value.replace(/\s/g, ''),
    pattern: /^[A-Z]{3}\d{7}$/,
    example: 'ABC1234567'
  },
  driving_license: {
    label: 'Driving Licence',
    normalize: (value) => value.replace(/\s/g, ''),
    pattern: /^[A-Z0-9/-]{5,20}$/,
    example: '5-20 letters or numbers'
  },
  passport: {
    label: 'Passport',
    normalize: (value) => value.replace(/\s/g, ''),
    pattern: /^[A-Z]\d{7}$/,
    example: 'A1234567'
  },
  ration_card: {
    label: 'Ration Card',
    normalize: (value) => value.replace(/\s/g, ''),
    pattern: /^[A-Z0-9/-]{5,30}$/,
    example: '5-30 letters or numbers'
  },
  other: {
    label: 'Government ID',
    normalize: (value) => value.replace(/\s+/g, ' '),
    pattern: /^[A-Z0-9][A-Z0-9 ./-]{1,49}$/,
    example: '2-50 letters or numbers'
  }
};

function normalizeLoanCustomerDocumentNumber(documentType, value) {
  const rule = DOCUMENT_NUMBER_RULES[documentType];
  if (!rule) return { error: 'Select a supported KYC document type' };
  if (typeof value !== 'string') {
    return { error: `Enter the ${rule.label} number` };
  }
  const documentNumber = rule.normalize(value.trim().toUpperCase());
  if (!documentNumber) return { error: `Enter the ${rule.label} number` };
  if (documentNumber.length > 100 || !rule.pattern.test(documentNumber)) {
    return { error: `Enter a valid ${rule.label} number (${rule.example})` };
  }
  return { documentNumber };
}

module.exports = { normalizeLoanCustomerDocumentNumber };
