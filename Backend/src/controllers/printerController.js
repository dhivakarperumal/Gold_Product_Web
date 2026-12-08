function getDefaultPrinter(_req, res) {
  return res.json({
    configured: false,
    message: 'No default printer is configured; use the browser print dialog.'
  });
}

module.exports = { getDefaultPrinter };
