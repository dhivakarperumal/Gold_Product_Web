export function getLoanFormWeights(loan) {
  let products = loan.pledged_products;
  if (typeof products === "string") {
    try {
      products = JSON.parse(products);
    } catch {
      products = null;
    }
  }
  if (!Array.isArray(products) || products.length < 2) {
    return { gross_weight: loan.gross_weight, stone_weight: loan.stone_weight };
  }

  const toWeightUnits = (value) => {
    const weight = Number(value);
    return Number.isFinite(weight) ? Math.round(weight * 1000) : null;
  };
  const productGrossWeights = products.map((product) => toWeightUnits(product.gross_weight));
  const productStoneWeights = products.map((product) => toWeightUnits(product.stone_weight || 0));
  const grossWeightsAreDuplicated = productGrossWeights[0] > 0
    && productGrossWeights.every((weight) => weight === productGrossWeights[0])
    && productGrossWeights.reduce((total, weight) => total + weight, 0) === toWeightUnits(loan.gross_weight);
  const stoneWeightsAreDuplicated = productStoneWeights.every((weight) => weight === productStoneWeights[0])
    && productStoneWeights.reduce((total, weight) => total + weight, 0) === toWeightUnits(loan.stone_weight || 0);

  if (!grossWeightsAreDuplicated || !stoneWeightsAreDuplicated) {
    return { gross_weight: loan.gross_weight, stone_weight: loan.stone_weight };
  }
  return {
    gross_weight: productGrossWeights[0] / 1000,
    stone_weight: productStoneWeights[0] / 1000
  };
}

export function getLoanPrintWeights(loan) {
  const { gross_weight: grossWeight, stone_weight: stoneWeight } = getLoanFormWeights(loan);
  const calculatedNetWeight = Number(grossWeight) - Number(stoneWeight || 0);
  const netWeight = grossWeight == null || grossWeight === "" || !Number.isFinite(calculatedNetWeight)
    ? loan.net_gold_weight
    : Math.max(0, calculatedNetWeight).toFixed(3);

  return {
    gross_weight: grossWeight,
    stone_weight: stoneWeight,
    net_gold_weight: netWeight
  };
}
