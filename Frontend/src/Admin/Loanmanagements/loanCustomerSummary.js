function amountInCents(value) {
  const amount = Number(value);
  return Number.isFinite(amount) ? Math.round(amount * 100) : 0;
}

export function getLoanCustomerSummary(loans) {
  return loans.reduce((summary, loan) => {
    summary.totalLoanCents += amountInCents(loan.principal_amount);
    summary.amountPaidCents += amountInCents(loan.amount_paid);
    summary.pendingAmountCents += amountInCents(
      loan.outstanding_principal ?? loan.principal_amount
    );
    if (loan.loan_status === "Completed" || loan.release_status === "Released") {
      summary.completedLoans += 1;
    }
    return summary;
  }, {
    totalLoanCents: 0,
    amountPaidCents: 0,
    pendingAmountCents: 0,
    completedLoans: 0
  });
}
