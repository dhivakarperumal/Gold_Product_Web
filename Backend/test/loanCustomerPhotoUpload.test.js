const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const {
  getLoanCustomerPhotoPath,
  isValidLoanCustomerPhoto
} = require('../src/middleware/loanCustomerPhotoUpload');

test('accepts WebP customer photo references', () => {
  assert.match(
    getLoanCustomerPhotoPath('/api/loan-customers/photos/27d248e2-50a3-4f3b-aba8-6735bafb40a3.webp'),
    /\.webp$/i
  );
});

test('validates the WebP signature for customer photos', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'loan-customer-photo-'));
  const validImage = path.join(directory, 'valid.webp');
  const invalidImage = path.join(directory, 'invalid.webp');

  try {
    await fs.writeFile(validImage, Buffer.from('RIFF0000WEBP', 'ascii'));
    await fs.writeFile(invalidImage, Buffer.from('RIFF0000NOPE', 'ascii'));

    assert.equal(isValidLoanCustomerPhoto(validImage, 'image/webp'), true);
    assert.equal(isValidLoanCustomerPhoto(invalidImage, 'image/webp'), false);
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
});
