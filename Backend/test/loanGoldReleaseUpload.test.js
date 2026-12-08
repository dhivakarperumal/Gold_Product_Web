const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const {
  isValidLoanGoldReleaseDocument,
  normalizeLoanGoldReleaseDocument
} = require('../src/middleware/loanGoldReleaseUpload');

test('normalizes an allowed image when its extension and declared MIME do not match its signature', async () => {
  const directory = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'loan-gold-release-'));
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);
  const filename = '123e4567-e89b-12d3-a456-426614174000.jpg';
  const file = {
    filename,
    path: path.join(directory, filename),
    mimetype: 'image/jpeg'
  };

  try {
    await fs.promises.writeFile(file.path, png);

    assert.equal(isValidLoanGoldReleaseDocument(file.path, file.mimetype), false);
    assert.equal(await normalizeLoanGoldReleaseDocument(file), true);
    assert.equal(file.filename, '123e4567-e89b-12d3-a456-426614174000.png');
    assert.equal(file.mimetype, 'image/png');
    assert.deepEqual(await fs.promises.readFile(file.path), png);
  } finally {
    await fs.promises.rm(directory, { recursive: true, force: true });
  }
});

test('does not normalize a release document with an unsupported file signature', async () => {
  const directory = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'loan-gold-release-'));
  const file = {
    filename: '123e4567-e89b-12d3-a456-426614174000.jpg',
    path: path.join(directory, '123e4567-e89b-12d3-a456-426614174000.jpg'),
    mimetype: 'image/jpeg'
  };

  try {
    await fs.promises.writeFile(file.path, 'not an image');
    assert.equal(await normalizeLoanGoldReleaseDocument(file), false);
    assert.equal(fs.existsSync(file.path), true);
  } finally {
    await fs.promises.rm(directory, { recursive: true, force: true });
  }
});
