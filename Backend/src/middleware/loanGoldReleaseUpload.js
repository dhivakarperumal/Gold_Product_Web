const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const multer = require('multer');

const documentDirectory = path.resolve(__dirname, '../../uploads/.private/loan-gold-release');
fs.mkdirSync(documentDirectory, { recursive: true });

const formatSignatures = [
  {
    mimeType: 'application/pdf',
    extension: '.pdf',
    matches: (signature) => signature.subarray(0, 5).toString() === '%PDF-'
  },
  {
    mimeType: 'image/png',
    extension: '.png',
    matches: (signature) => signature.length >= 8
      && signature.equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  },
  {
    mimeType: 'image/jpeg',
    extension: '.jpg',
    matches: (signature) => signature.length >= 3
      && signature[0] === 0xff
      && signature[1] === 0xd8
      && signature[2] === 0xff
  }
];
const formats = Object.fromEntries(
  formatSignatures.map(({ mimeType, extension }) => [mimeType, extension])
);

const uploadLoanGoldReleaseDocument = multer({
  storage: multer.diskStorage({
    destination: documentDirectory,
    filename: (req, file, callback) => callback(null, `${crypto.randomUUID()}${formats[file.mimetype]}`)
  }),
  limits: { fileSize: 10 * 1024 * 1024, files: 1 },
  fileFilter: (req, file, callback) => {
    if (!Object.hasOwn(formats, file.mimetype)) {
      callback(new Error('Upload the signed form as a PDF, JPG, or PNG file'));
      return;
    }
    callback(null, true);
  }
});

function getLoanGoldReleaseDocumentFormat(filePath) {
  const header = Buffer.alloc(8);
  const descriptor = fs.openSync(filePath, 'r');
  try {
    const bytesRead = fs.readSync(descriptor, header, 0, header.length, 0);
    const signature = header.subarray(0, bytesRead);
    return formatSignatures.find(({ matches }) => matches(signature)) || null;
  } finally {
    fs.closeSync(descriptor);
  }
}

function isValidLoanGoldReleaseDocument(filePath, mimeType) {
  return getLoanGoldReleaseDocumentFormat(filePath)?.mimeType === mimeType;
}

async function normalizeLoanGoldReleaseDocument(file) {
  const format = getLoanGoldReleaseDocumentFormat(file.path);
  if (!format) return false;
  if (file.mimetype !== format.mimeType) {
    const filename = `${path.parse(file.filename).name}${format.extension}`;
    const normalizedPath = path.join(path.dirname(file.path), filename);
    await fs.promises.rename(file.path, normalizedPath);
    file.filename = filename;
    file.path = normalizedPath;
    file.mimetype = format.mimeType;
  }
  return true;
}

function getLoanGoldReleaseDocumentPath(reference) {
  if (typeof reference !== 'string') return null;
  const match = reference.match(/^\/api\/loans\/gold-release-documents\/([0-9a-f-]{36}\.(?:pdf|png|jpg))$/i);
  return match ? path.join(documentDirectory, match[1]) : null;
}

async function removeLoanGoldReleaseDocument(reference) {
  const filePath = getLoanGoldReleaseDocumentPath(reference);
  if (!filePath) return;
  try {
    await fs.promises.unlink(filePath);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
}

module.exports = {
  getLoanGoldReleaseDocumentPath,
  isValidLoanGoldReleaseDocument,
  normalizeLoanGoldReleaseDocument,
  removeLoanGoldReleaseDocument,
  uploadLoanGoldReleaseDocument
};
