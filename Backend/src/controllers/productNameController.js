const {
  createProductName,
  listProductNames,
  updateProductName
} = require('../modules/productNameModule');

const PRODUCT_NAME_STATUSES = new Set(['Active', 'Inactive']);

function normalizeProductName(body) {
  const nameEnglish = typeof body?.name_english === 'string' ? body.name_english.trim() : '';
  const nameTamil = typeof body?.name_tamil === 'string' ? body.name_tamil.trim() : '';
  const status = body?.status || 'Active';
  if (!nameEnglish || !nameTamil) {
    return { error: 'English and Tamil product names are required' };
  }
  if (nameEnglish.length > 150 || nameTamil.length > 150) {
    return { error: 'Product names must be 150 characters or fewer' };
  }
  if (!PRODUCT_NAME_STATUSES.has(status)) {
    return { error: 'Product name status must be Active or Inactive' };
  }
  return { productName: { nameEnglish, nameTamil, status } };
}

async function getProductNames(req, res, next) {
  try {
    return res.json(await listProductNames(req.adminUser.user_id));
  } catch (error) {
    return next(error);
  }
}

async function postProductName(req, res, next) {
  const { productName, error } = normalizeProductName(req.body);
  if (error) return res.status(400).json({ message: error });
  try {
    const created = await createProductName({
      ...productName,
      userId: req.adminUser.user_id
    });
    return res.status(201).json(created);
  } catch (createError) {
    if (createError.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({ message: 'This English or Tamil product name already exists for this shop.' });
    }
    return next(createError);
  }
}

async function putProductName(req, res, next) {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id < 1) {
    return res.status(400).json({ message: 'Product name ID is invalid' });
  }
  const { productName, error } = normalizeProductName(req.body);
  if (error) return res.status(400).json({ message: error });
  try {
    const updated = await updateProductName(id, {
      ...productName,
      userId: req.adminUser.user_id
    });
    if (!updated) return res.status(404).json({ message: 'Product name not found' });
    return res.json(updated);
  } catch (updateError) {
    if (updateError.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({ message: 'This English or Tamil product name already exists for this shop.' });
    }
    return next(updateError);
  }
}

module.exports = {
  getProductNames,
  normalizeProductName,
  postProductName,
  putProductName
};
