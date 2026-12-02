const {
  getAdminReport,
  parseReportFilters
} = require('../modules/adminReportsModule');

async function getReports(req, res, next) {
  const parsed = parseReportFilters(req.query, req.adminUser.role);
  if (parsed.error) return res.status(400).json({ message: parsed.error });

  try {
    return res.json(await getAdminReport(parsed.value, req.adminUser));
  } catch (error) {
    return next(error);
  }
}

module.exports = { getReports };
