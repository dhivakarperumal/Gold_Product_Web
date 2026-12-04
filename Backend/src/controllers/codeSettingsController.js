const {
  getNextEntityCode,
  normalizeCodeSettings,
  readCodeSettings,
  saveCodeSettings
} = require('../modules/codeGenerationModule');

async function getCodeSettings(req, res, next) {
  try {
    return res.json(await readCodeSettings(req.adminUser?.user_id));
  } catch (error) {
    return next(error);
  }
}

async function putCodeSettings(req, res, next) {
  const { settings, error } = normalizeCodeSettings(req.body);
  if (error) return res.status(400).json({ message: error });
  try {
    await saveCodeSettings(settings, req.adminUser?.user_id);
    return res.json(settings);
  } catch (saveError) {
    return next(saveError);
  }
}

async function getNextCode(req, res, next) {
  const { codeType } = req.params;
  try {
    return res.json({ code: await getNextEntityCode(codeType, req.adminUser?.user_id) });
  } catch (error) {
    if (error.message.startsWith('Unknown code type:')) {
      return res.status(400).json({ message: 'Unknown code type' });
    }
    return next(error);
  }
}

module.exports = { getCodeSettings, getNextCode, putCodeSettings };
