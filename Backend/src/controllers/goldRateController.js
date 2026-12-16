const {
  activateRateBatch,
  createRateBatch,
  deleteRateBatch,
  getConfiguredRateSpecs,
  getCurrentGoldRates,
  listRateBatches,
  listRateHistory,
  RATE_SPECS,
  updateRateBatch
} = require('../modules/goldRateModule');

const MAKING_TYPES = new Set(['Percentage', 'Fixed Amount']);

function numericValue(value) {
  if (typeof value !== 'number' && typeof value !== 'string') return NaN;
  if (typeof value === 'string' && !value.trim()) return NaN;
  return Number(value);
}

function validDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.valueOf()) && date.toISOString().slice(0, 10) === value;
}

function rateSpecKey(metalType, purity) {
  return `${String(metalType).toLowerCase()}::${String(purity).toLowerCase()}`;
}

function normalizeBatch(body, configuredRateSpecs = RATE_SPECS) {
  if (!validDate(body.rate_date)) return { error: 'Enter a valid rate date' };
  if (typeof body.effective_from !== 'string' || Number.isNaN(new Date(body.effective_from).valueOf())) {
    return { error: 'Enter a valid effective date and time' };
  }
  if (!MAKING_TYPES.has(body.making_charge_type)) return { error: 'Select a valid making charge type' };
  const makingChargeValue = numericValue(body.making_charge_value);
  const wastagePercentage = numericValue(body.wastage_percentage);
  if (!Number.isFinite(makingChargeValue) || makingChargeValue < 0 || makingChargeValue > 10000000) {
    return { error: 'Making charge must be between 0 and 10000000' };
  }
  if (!Number.isFinite(wastagePercentage) || wastagePercentage < 0 || wastagePercentage > 100) {
    return { error: 'Wastage percentage must be between 0 and 100' };
  }
  if (!body.rates || typeof body.rates !== 'object') {
    return { error: 'Enter at least one rate' };
  }
  if (!Array.isArray(configuredRateSpecs) || configuredRateSpecs.length === 0) {
    return { error: 'Add an active metal with at least one purity before updating daily rates' };
  }
  const rateSpecs = configuredRateSpecs.map((spec) => ({
    ...spec,
    key: spec.key || rateSpecKey(spec.metal_type, spec.purity)
  }));
  if (Array.isArray(body.rates)) {
    if (body.rates.length > rateSpecs.length) {
      return { error: 'Rates must match the configured metal purities' };
    }
    const submittedKeys = new Set();
    for (const rate of body.rates) {
      const key = rateSpecKey(rate?.metal_type, rate?.purity);
      if (submittedKeys.has(key) || !rateSpecs.some((spec) => (
        rateSpecKey(spec.metal_type, spec.purity) === key
      ))) {
        return { error: 'Rates must match the configured metal purities' };
      }
      submittedKeys.add(key);
    }
  }
  const rates = {};
  const submittedRateSpecs = [];
  for (const spec of rateSpecs) {
    const submittedRate = Array.isArray(body.rates)
      ? body.rates.find((rate) => rateSpecKey(rate?.metal_type, rate?.purity)
        === rateSpecKey(spec.metal_type, spec.purity))
      : null;
    const rawValue = Array.isArray(body.rates)
      ? submittedRate?.rate_per_unit ?? submittedRate?.rate_per_gram ?? submittedRate?.value
      : body.rates[spec.key];
    if (rawValue == null || (typeof rawValue === 'string' && !rawValue.trim())) continue;
    const value = numericValue(rawValue);
    if (!Number.isFinite(value) || value <= 0 || value > 1000000000) {
      return { error: `Enter a valid positive rate for ${`${spec.metal_type} ${spec.purity}`}` };
    }
    rates[spec.key] = value;
    submittedRateSpecs.push(spec);
  }
  if (!submittedRateSpecs.length) {
    return { error: 'Enter at least one valid rate' };
  }
  const reason = typeof body.reason === 'string' && body.reason.trim()
    ? body.reason.trim()
    : 'Daily market price update';
  if (reason.length > 500) {
    return { error: 'A reason must not exceed 500 characters' };
  }
  return {
    batch: {
      rate_date: body.rate_date,
      effective_from: new Date(body.effective_from).toISOString().slice(0, 19).replace('T', ' '),
      making_charge_type: body.making_charge_type,
      making_charge_value: makingChargeValue,
      wastage_percentage: wastagePercentage,
      rates,
      rateSpecs: submittedRateSpecs,
      reason
    }
  };
}

function sendBatchError(res, error) {
  if (error === 'NOT_FOUND') return res.status(404).json({ message: 'Rate set not found' });
  if (error === 'NOT_DRAFT') return res.status(409).json({ message: 'Only a complete draft rate set can be changed or activated' });
  if (error === 'CONFLICT') return res.status(409).json({ message: 'This rate set was changed by another administrator. Refresh and try again.' });
  return null;
}

async function getCurrent(req, res, next) {
  try {
    return res.json(await getCurrentGoldRates(req.adminUser.user_id));
  } catch (error) {
    return next(error);
  }
}

async function getHistory(req, res, next) {
  try {
    const userId = req.adminUser.user_id;
    const history = await listRateHistory({ userId });
    return res.json({
      history,
      batches: await listRateBatches({ limit: 100, userId })
    });
  } catch (error) {
    return next(error);
  }
}

async function postRates(req, res, next) {
  try {
    const rateSpecs = await getConfiguredRateSpecs(req.adminUser.user_id);
    const normalized = normalizeBatch(req.body || {}, rateSpecs);
    if (normalized.error) return res.status(400).json({ message: normalized.error });
    const batch = await createRateBatch(normalized.batch, req.adminUser.user_id);
    return res.status(201).json(batch);
  } catch (error) {
    if (error.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({ message: 'A rate set already exists for this date and metal type' });
    }
    return next(error);
  }
}

async function putRates(req, res, next) {
  try {
    const rateSpecs = await getConfiguredRateSpecs(req.adminUser.user_id);
    const normalized = normalizeBatch(req.body || {}, rateSpecs);
    if (normalized.error) return res.status(400).json({ message: normalized.error });
    const expectedVersion = numericValue((req.body || {}).expected_version);
    if (!Number.isSafeInteger(expectedVersion) || expectedVersion < 1) {
      return res.status(400).json({ message: 'A valid rate-set version is required. Refresh the draft and try again.' });
    }
    const result = await updateRateBatch(
      req.params.id,
      normalized.batch,
      req.adminUser.user_id,
      expectedVersion
    );
    if (result.error) return sendBatchError(res, result.error);
    return res.json(result.batch);
  } catch (error) {
    if (error.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({ message: 'A rate set already exists for this date and metal type' });
    }
    return next(error);
  }
}

async function activateRates(req, res, next) {
  const reason = typeof req.body?.reason === 'string' && req.body.reason.trim()
    ? req.body.reason.trim()
    : 'Daily market price update';
  if (reason.length > 500) {
    return res.status(400).json({ message: 'A reason must not exceed 500 characters' });
  }
  try {
    const result = await activateRateBatch(
      req.params.id,
      reason,
      req.adminUser.user_id,
      req.adminUser.id
    );
    if (result.error) return sendBatchError(res, result.error);
    return res.json({
      ...result.batch,
      price_recalculation: result.priceRecalculation,
      activation_scope: result.priceRecalculation
        ? 'applicable product prices recalculated; historical invoices unchanged'
        : 'future-effective rate; product prices will recalculate after the rate becomes effective'
    });
  } catch (error) {
    return next(error);
  }
}

async function removeRates(req, res, next) {
  try {
    const result = await deleteRateBatch(req.params.id, req.adminUser.user_id);
    if (result.error) return sendBatchError(res, result.error);
    return res.json({ message: 'Draft rate set deleted successfully' });
  } catch (error) {
    return next(error);
  }
}

module.exports = {
  activateRates,
  getCurrent,
  getHistory,
  normalizeBatch,
  postRates,
  putRates,
  removeRates
};
