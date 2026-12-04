const {
  createMetal,
  deleteMetal,
  getMetalById,
  listMetals,
  updateMetal
} = require('../modules/metalModule');
const {
  isValidMetalImage,
  removeMetalImage
} = require('../middleware/metalImageUpload');

const VALID_STATUSES = new Set(['Active', 'Inactive']);

function normalizeMetal(body) {
  const name = String(body.name || '').trim();
  const rawPurityOptions = Array.isArray(body.purityOptions)
    ? body.purityOptions
    : (body.purity ? [{ purity: body.purity, price: '' }] : []);
  const purityOptions = [];
  const description = String(body.description || '').trim();
  const image = body.image == null || body.image === '' ? null : String(body.image);
  const status = body.status == null || body.status === '' ? 'Active' : String(body.status).trim();

  if (!name) return { error: 'Metal name is required' };
  if (name.length > 100 || rawPurityOptions.length > 50) {
    return { error: 'Metal name is too long or there are too many purity options' };
  }
  for (const option of rawPurityOptions) {
    const purity = String(option?.purity || '').trim();
    const rawPrice = option?.price == null ? '' : String(option.price).trim();
    if (!purity && !rawPrice) continue;
    if (!purity) return { error: 'Enter a purity for each price' };
    if (purity.length > 50) return { error: 'Purity must be 50 characters or fewer' };
    if (rawPrice && (!Number.isFinite(Number(rawPrice)) || Number(rawPrice) < 0)) {
      return { error: 'Purity price must be a non-negative number' };
    }
    purityOptions.push({ purity, price: rawPrice ? Number(rawPrice) : null });
  }
  if (image && !(
    /^\/uploads\/metals\/[0-9a-f-]{36}\.(?:png|jpg)$/i.test(image)
    || (/^data:image\/(?:png|jpeg);base64,/.test(image) && image.length <= 800_000)
  )) {
    return { error: 'Metal image path is invalid' };
  }
  if (!VALID_STATUSES.has(status)) {
    return { error: 'Status must be Active or Inactive' };
  }
  return {
    metal: {
      name,
      purity: purityOptions[0]?.purity || '',
      purityOptions,
      description,
      image,
      status
    }
  };
}

async function getMetals(req, res, next) {
  try {
    return res.json(await listMetals());
  } catch (error) {
    return next(error);
  }
}

async function getManagedMetals(req, res, next) {
  try {
    return res.json(await listMetals({
      includeAudit: true,
      createdBy: req.adminUser.user_id
    }));
  } catch (error) {
    return next(error);
  }
}

async function postMetal(req, res, next) {
  const { metal, error } = normalizeMetal(req.body || {});
  if (error) return res.status(400).json({ message: error });

  try {
    return res.status(201).json(await createMetal({
      ...metal,
      createdBy: req.adminUser.user_id,
      updatedBy: req.adminUser.user_id
    }));
  } catch (createError) {
    return next(createError);
  }
}

async function postMetalImage(req, res, next) {
  if (!req.file) return res.status(400).json({ message: 'Choose a PNG or JPG image' });

  try {
    if (!isValidMetalImage(req.file.path, req.file.mimetype)) {
      await removeMetalImage(`/uploads/metals/${req.file.filename}`);
      return res.status(400).json({ message: 'The uploaded file is not a valid PNG or JPG image' });
    }
    return res.status(201).json({ image: `/uploads/metals/${req.file.filename}` });
  } catch (error) {
    return next(error);
  }
}

async function putMetal(req, res, next) {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id < 1) {
    return res.status(400).json({ message: 'Metal ID is invalid' });
  }

  const { metal, error } = normalizeMetal(req.body || {});
  if (error) return res.status(400).json({ message: error });

  try {
    const ownerUserId = req.adminUser.user_id;
    const existingMetal = await getMetalById(id, { createdBy: ownerUserId });
    if (!existingMetal) return res.status(404).json({ message: 'Metal not found' });
    const updated = await updateMetal(id, {
      ...metal,
      updatedBy: ownerUserId,
      ownerUserId
    });
    if (!updated) return res.status(404).json({ message: 'Metal not found' });
    if (existingMetal.image && existingMetal.image !== updated.image) {
      await removeMetalImage(existingMetal.image);
    }
    return res.json(updated);
  } catch (updateError) {
    return next(updateError);
  }
}

async function removeMetal(req, res, next) {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id < 1) {
    return res.status(400).json({ message: 'Metal ID is invalid' });
  }

  try {
    const ownerUserId = req.adminUser.user_id;
    const metal = await getMetalById(id, { createdBy: ownerUserId });
    if (!metal) return res.status(404).json({ message: 'Metal not found' });
    const deleted = await deleteMetal(id, ownerUserId);
    if (!deleted) return res.status(404).json({ message: 'Metal not found' });
    await removeMetalImage(metal.image);
    return res.json({ message: 'Metal deleted successfully' });
  } catch (error) {
    return next(error);
  }
}

module.exports = {
  getMetals,
  getManagedMetals,
  postMetal,
  postMetalImage,
  putMetal,
  removeMetal
};
