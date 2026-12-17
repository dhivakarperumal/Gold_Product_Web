export function getRateFromTotalValue(totalValue, netWeight) {
  const value = Number(totalValue);
  const weight = Number(netWeight);
  if (!Number.isFinite(value) || value <= 0 || !Number.isFinite(weight) || weight <= 0) return null;
  return value / weight;
}
