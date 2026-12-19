export function getExchangeNetWeight(exchange) {
  const weight = Math.round((Number(exchange.weight) || 0) * 1000) / 1000;
  const wastageWeight = Math.round((Number(exchange.wastage_weight) || 0) * 1000) / 1000;
  return Math.round(Math.max(0, weight - wastageWeight) * 1000) / 1000;
}

export function getExchangeAmount(exchange) {
  if (exchange.exchange_amount !== undefined) {
    const amount = Number(exchange.exchange_amount);
    return Number.isFinite(amount) && amount > 0
      ? Math.round((amount + Number.EPSILON) * 100) / 100
      : 0;
  }
  const amount = getExchangeNetWeight(exchange) * (Number(exchange.rate_per_unit) || 0);
  return Number.isFinite(amount) && amount > 0
    ? Math.round((amount + Number.EPSILON) * 100) / 100
    : 0;
}

export function getExchangeRate(exchange) {
  const netWeight = getExchangeNetWeight(exchange);
  const amount = getExchangeAmount(exchange);
  return netWeight > 0 && amount > 0 ? amount / netWeight : 0;
}
