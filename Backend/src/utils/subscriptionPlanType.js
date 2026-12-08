function dateOnly(value) {
  if (value instanceof Date && !Number.isNaN(value.getTime())) return value.toISOString().slice(0, 10);
  if (typeof value !== 'string') return null;
  const date = value.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const [year, month, day] = date.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day)).toISOString().slice(0, 10) === date ? date : null;
}

function dayNumber(value) {
  const date = dateOnly(value);
  if (!date) return null;
  const [year, month, day] = date.split('-').map(Number);
  return Date.UTC(year, month - 1, day) / 86400000;
}

function addCalendarDays(value, days) {
  const day = dayNumber(value);
  return day == null ? null : new Date((day + days) * 86400000).toISOString().slice(0, 10);
}

function getSubscriptionAccountPlan(subscription) {
  if (!subscription?.plan_name) return null;

  const isTrialPlan = String(subscription.plan_type || '').toLowerCase() === 'trial';
  const isLifetime = Boolean(Number(subscription.is_lifetime))
    || String(subscription.plan_type || '').toLowerCase() === 'lifetime'
    || String(subscription.duration || '').toLowerCase() === 'lifetime';
  const subscriptionStatus = String(subscription.subscription_status || '').toLowerCase();
  const storedTrialDays = Number(subscription.trial_days || 0);
  const trialDays = storedTrialDays > 0
    ? storedTrialDays
    : Number(isTrialPlan ? subscription.duration_days || 0 : 0);
  const isPaid = String(subscription.payment_status || '').toLowerCase() === 'paid';
  const today = dayNumber(subscription.database_date) ?? dayNumber(new Date());
  const trialStartDate = dateOnly(subscription.trial_start_date)
    || (isTrialPlan ? dateOnly(subscription.start_date) : null);
  const trialEndDate = dateOnly(subscription.trial_end_date)
    || (isTrialPlan ? addCalendarDays(subscription.end_date, -1) : null);
  const trialStart = dayNumber(trialStartDate);
  const trialEnd = dayNumber(trialEndDate);
  const hasTrialDates = trialDays > 0 && trialStart != null && trialEnd != null;
  const trialActive = hasTrialDates
    && today >= trialStart && today <= trialEnd;
  const trialExpired = hasTrialDates && (isTrialPlan || !isPaid) && today > trialEnd;
  const paymentPending = !isPaid && !trialActive && !trialExpired;
  const showTrialPeriod = trialActive || trialExpired;
  const accountPlanType = isLifetime
    ? subscriptionStatus === 'suspended' || subscriptionStatus === 'inactive'
      ? subscriptionStatus
      : subscriptionStatus === 'expired'
        ? 'expired'
        : isPaid && subscriptionStatus === 'active' ? 'live' : 'pending'
    : isTrialPlan
      ? trialActive ? 'trial' : trialExpired ? 'expired' : 'pending'
      : trialActive ? 'trial' : trialExpired ? 'expired' : paymentPending ? 'pending' : 'live';

  return {
    ...Object.fromEntries(Object.entries(subscription).filter(([key]) => key !== 'database_date')),
    trial_days: trialDays,
    trial_start_date: trialStartDate || subscription.trial_start_date,
    trial_end_date: trialEndDate || subscription.trial_end_date,
    account_plan_type: accountPlanType,
    trial_active: trialActive,
    trial_days_remaining: trialActive ? trialEnd - today + 1 : 0,
    account_start_date: showTrialPeriod ? trialStartDate : subscription.start_date,
    account_end_date: showTrialPeriod ? trialEndDate : subscription.end_date
  };
}

module.exports = {
  getSubscriptionAccountPlan
};
