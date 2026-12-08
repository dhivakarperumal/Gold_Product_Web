import CustomSelect from "../../Components/CustomSelect.jsx";
import { useState, useEffect, useCallback, useId } from "react";
import {
  Wallet,
  DollarSign,
  Clock,
  XCircle,
  RotateCcw,
  Search,
  Filter,
  RefreshCw,
  CheckCircle2,
  AlertCircle,
  Eye,
  CheckCircle,
  Ban,
  ArrowUpDown,
  Calendar,
  CreditCard,
  Building,
  User,
  Phone,
  Mail,
  MapPin,
  X,
  ChevronLeft,
  ChevronRight,
  Layers
} from "lucide-react";
import { toast } from "react-hot-toast";
import api from "../../api";
import { formatCurrency } from "../../utils/currency";

const compactNumberFormatter = new Intl.NumberFormat("en-US", {
  notation: "compact",
  compactDisplay: "short",
  maximumFractionDigits: 1
});

const compactCurrencyFormatter = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "INR",
  notation: "compact",
  compactDisplay: "short",
  maximumFractionDigits: 1
});

const formatCompactNumber = (value) => {
  const number = Number(value);
  return Number.isFinite(number) ? compactNumberFormatter.format(number) : "—";
};

const formatCompactCurrency = (value) => {
  const number = Number(value);
  return Number.isFinite(number) ? compactCurrencyFormatter.format(number) : "—";
};

function calculateTrialEndDate(startDate, trialDays) {
  if (!startDate || !Number.isSafeInteger(trialDays) || trialDays < 1) return "";
  const date = new Date(`${startDate}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime())) return "";
  date.setUTCDate(date.getUTCDate() + trialDays - 1);
  return Number.isNaN(date.getTime()) ? "" : date.toISOString().slice(0, 10);
}

const paymentCardThemes = {
  forest: {
    card: "border-emerald-100 border-t-4 border-t-emerald-500 bg-gradient-to-br from-white via-white to-emerald-50",
    icon: "bg-emerald-700 text-white shadow-emerald-900/15",
    detail: "text-emerald-700",
    dot: "bg-emerald-500",
    glow: "bg-emerald-300/35"
  },
  gold: {
    card: "border-amber-100 border-t-4 border-t-amber-500 bg-gradient-to-br from-white via-white to-amber-50",
    icon: "bg-amber-500 text-white shadow-amber-900/15",
    detail: "text-amber-700",
    dot: "bg-amber-500",
    glow: "bg-amber-300/35"
  },
  blue: {
    card: "border-sky-100 border-t-4 border-t-sky-500 bg-gradient-to-br from-white via-white to-sky-50",
    icon: "bg-sky-700 text-white shadow-sky-900/15",
    detail: "text-sky-700",
    dot: "bg-sky-500",
    glow: "bg-sky-300/35"
  },
  rust: {
    card: "border-rose-100 border-t-4 border-t-rose-500 bg-gradient-to-br from-white via-white to-rose-50",
    icon: "bg-rose-600 text-white shadow-rose-900/15",
    detail: "text-rose-700",
    dot: "bg-rose-500",
    glow: "bg-rose-300/35"
  },
  slate: {
    card: "border-cyan-100 border-t-4 border-t-cyan-500 bg-gradient-to-br from-white via-white to-cyan-50",
    icon: "bg-cyan-700 text-white shadow-cyan-900/15",
    detail: "text-cyan-700",
    dot: "bg-cyan-500",
    glow: "bg-cyan-300/35"
  }
};

function PaymentOverviewCard({ label, value, fullValue, note, icon: Icon, loading, theme }) {
  const colors = paymentCardThemes[theme] || paymentCardThemes.forest;

  return (
    <article className={`group relative isolate flex min-h-36 min-w-0 items-center justify-between gap-3 overflow-hidden rounded-2xl border p-4 shadow-sm transition duration-200 hover:-translate-y-1 hover:shadow-xl sm:p-5 ${colors.card}`}>
      <span aria-hidden="true" className={`absolute -right-8 -top-10 h-28 w-28 rounded-full blur-2xl transition duration-300 group-hover:scale-125 ${colors.glow}`} />
      <div className="relative min-w-0">
        <p className="truncate text-[10px] font-extrabold uppercase tracking-[0.12em] text-slate-500 sm:text-[11px]">{label}</p>
        {loading
          ? <div className="mt-2 h-8 w-28 animate-pulse rounded-lg bg-slate-200/80" />
          : <p title={fullValue || String(value)} aria-label={`${label}: ${fullValue || value}`} className="mt-2 truncate text-2xl font-black leading-none tracking-tight text-slate-900 sm:text-3xl">{value}</p>}
        <p className={`mt-3 flex items-start gap-1.5 text-[10px] font-bold leading-4 sm:text-[11px] ${colors.detail}`}>
          {loading
            ? <span className="mt-1 h-3 w-24 animate-pulse rounded bg-slate-200/80" />
            : (
              <>
                <span className={`mt-1 h-2 w-2 shrink-0 rounded-full ${colors.dot}`} />
                <span className="min-w-0">{note}</span>
              </>
            )}
        </p>
      </div>
      <span className={`relative flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl shadow-lg sm:h-12 sm:w-12 ${colors.icon}`}>
        <Icon size={22} strokeWidth={2} />
      </span>
    </article>
  );
}

function PaymentDetailSection({ title, icon: Icon, children }) {
  return (
    <section className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-sm sm:p-5">
      <div className="flex items-center gap-3">
        <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-50 text-emerald-800">
          <Icon className="h-4 w-4" />
        </span>
        <h4 className="text-[11px] font-black uppercase tracking-[0.12em] text-slate-700">{title}</h4>
      </div>
      <div className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-2">{children}</div>
    </section>
  );
}

function PaymentDetailField({ label, value, mono = false, accent = false, className = "" }) {
  return (
    <div className={`min-w-0 rounded-xl border border-slate-100 bg-slate-50/70 px-3 py-2.5 ${className}`}>
      <p className="text-[9px] font-extrabold uppercase tracking-[0.1em] text-slate-400">{label}</p>
      <p className={`mt-1 break-words text-xs font-bold ${mono ? "font-mono" : ""} ${accent ? "text-emerald-800" : "text-slate-800"}`}>
        {value ?? "—"}
      </p>
    </div>
  );
}

export default function PaymentManagement({ shopType = "all" }) {
  const shopTypeLabel = {
    all: "All Shops",
    trial: "Trial Shops",
    expired: "Expired Shops",
    "today-expired": "Today Expired Shops"
  }[shopType];
  const isPlanShopView = shopType === "trial" || shopType === "expired" || shopType === "today-expired";

  // Data states
  const [overview, setOverview] = useState({
    totalPayments: 0,
    totalAmountCollected: 0,
    pendingPaymentsCount: 0,
    pendingPaymentsAmount: 0,
    failedPaymentsCount: 0,
    failedPaymentsAmount: 0,
    refundedPaymentsCount: 0,
    refundedPaymentsAmount: 0,
    cancelledPaymentsCount: 0,
    cancelledPaymentsAmount: 0
  });
  const [payments, setPayments] = useState([]);
  const [pagination, setPagination] = useState({ page: 1, totalPages: 1, total: 0 });
  const [plans, setPlans] = useState([]);

  // Filter & Search states
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [planFilter, setPlanFilter] = useState("all");
  const [methodFilter, setMethodFilter] = useState("all");
  const [dateFilter, setDateFilter] = useState("");
  const [sortBy, setSortBy] = useState("id");
  const [sortOrder, setSortOrder] = useState("DESC");
  const [page, setPage] = useState(1);
  const paymentDateInputId = useId();

  // Loading states
  const [loadingOverview, setLoadingOverview] = useState(true);
  const [loadingList, setLoadingList] = useState(true);

  // Modals state
  const [selectedPayment, setSelectedPayment] = useState(null); // for View Details modal
  const [detailLoading, setDetailLoading] = useState(false);
  const [fullDetail, setFullDetail] = useState(null);

  const [approveTarget, setApproveTarget] = useState(null); // payment to approve
  const [approveForm, setApproveForm] = useState({ transactionId: "", paymentMethod: "Bank Transfer", paymentReference: "", notes: "" });
  const [approving, setApproving] = useState(false);

  const [rejectTarget, setRejectTarget] = useState(null); // payment to reject
  const [rejectionReason, setRejectionReason] = useState("");
  const [rejecting, setRejecting] = useState(false);
  const [renewTarget, setRenewTarget] = useState(null);
  const [renewForm, setRenewForm] = useState({
    planId: "",
    duration: "monthly",
    startDate: new Date().toISOString().slice(0, 10)
  });
  const [renewing, setRenewing] = useState(false);
  const selectedRenewPlan = plans.find((plan) => String(plan.id) === String(renewForm.planId));
  const isTrialRenewal = selectedRenewPlan?.plan_type === "trial";
  const isLifetimeRenewal = selectedRenewPlan?.plan_type === "lifetime";
  const trialDays = Number(selectedRenewPlan?.trial_days);
  const hasTrialDays = Number.isSafeInteger(trialDays) && trialDays > 0;
  const trialEndDate = isTrialRenewal && hasTrialDays
    ? calculateTrialEndDate(renewForm.startDate, trialDays)
    : "";
  const renewalAmount = selectedRenewPlan
    ? isTrialRenewal
      ? Number(selectedRenewPlan.trial_amount)
      : Number(selectedRenewPlan[`${renewForm.duration}_price`])
    : NaN;
  const hasRenewalAmount = Number.isFinite(renewalAmount)
    && (isTrialRenewal ? renewalAmount >= 0 : renewalAmount > 0);

  // Fetch Overview Cards
  const loadOverview = useCallback(async () => {
    setLoadingOverview(true);
    try {
      const res = await api.get("/super-admin/payments/overview", { params: { shopType } });
      setOverview(res.data.data || {});
    } catch (err) {
      console.error("Failed to load payment overview:", err);
    } finally {
      setLoadingOverview(false);
    }
  }, [shopType]);

  // Fetch Plans for Filter Dropdown
  const loadPlans = useCallback(async () => {
    try {
      const res = await api.get("/super-admin/subscription-plans", { params: { pageSize: 50 } });
      setPlans(res.data.plans || []);
    } catch (err) {
      console.error("Failed to load plans:", err);
    }
  }, []);

  // Fetch Payments List
  const loadPayments = useCallback(async () => {
    setLoadingList(true);
    try {
      const params = {
        page,
        limit: 10,
        search,
        status: statusFilter !== "all" ? statusFilter : undefined,
        planId: planFilter !== "all" ? planFilter : undefined,
        paymentMethod: methodFilter !== "all" ? methodFilter : undefined,
        paymentDate: dateFilter || undefined,
        shopType,
        sortBy,
        sortOrder
      };
      const res = await api.get("/super-admin/payments", { params });
      setPayments(res.data.data?.items || []);
      setPagination(res.data.data?.pagination || { page: 1, totalPages: 1, total: 0 });
    } catch (err) {
      console.error("Failed to load payments:", err);
      toast.error(err.response?.data?.message || "Failed to load payments");
    } finally {
      setLoadingList(false);
    }
  }, [page, search, statusFilter, planFilter, methodFilter, dateFilter, shopType, sortBy, sortOrder]);

  useEffect(() => {
    if (!isPlanShopView) loadOverview();
    loadPlans();
  }, [isPlanShopView, loadOverview, loadPlans, shopType]);

  useEffect(() => {
    loadPayments();
  }, [loadPayments]);

  // Open View Details Modal
  const handleViewDetails = async (payment) => {
    setSelectedPayment(payment);
    setDetailLoading(true);
    try {
      const res = await api.get(`/super-admin/payments/${payment.id}`);
      setFullDetail(res.data.data);
    } catch (err) {
      toast.error("Could not fetch payment details");
      setSelectedPayment(null);
    } finally {
      setDetailLoading(false);
    }
  };

  // Open Approve Modal
  const openApproveModal = (payment) => {
    setApproveTarget(payment);
    setApproveForm({
      transactionId: payment.transactionId !== "PENDING" ? payment.transactionId : "",
      paymentMethod: payment.paymentMethod !== "N/A" ? payment.paymentMethod : "Bank Transfer",
      paymentReference: payment.paymentReference !== "—" ? payment.paymentReference : "",
      notes: "Payment verified and approved by Super Admin"
    });
  };

  // Submit Approval
  const handleApproveSubmit = async (e) => {
    e.preventDefault();
    if (!approveTarget) return;
    setApproving(true);
    try {
      const res = await api.post(`/super-admin/payments/${approveTarget.id}/approve`, approveForm);
      toast.success(res.data.message || "Payment approved and subscription activated!");
      setApproveTarget(null);
      loadOverview();
      loadPayments();
    } catch (err) {
      toast.error(err.response?.data?.message || "Failed to approve payment");
    } finally {
      setApproving(false);
    }
  };

  // Open Reject Modal
  const openRejectModal = (payment) => {
    setRejectTarget(payment);
    setRejectionReason("");
  };

  // Submit Rejection
  const handleRejectSubmit = async (e) => {
    e.preventDefault();
    if (!rejectionReason.trim()) {
      toast.error("Please enter a rejection reason");
      return;
    }
    setRejecting(true);
    try {
      const res = await api.post(`/super-admin/payments/${rejectTarget.id}/reject`, {
        rejectionReason: rejectionReason.trim()
      });
      toast.success(res.data.message || "Payment has been rejected");
      setRejectTarget(null);
      loadOverview();
      loadPayments();
    } catch (err) {
      toast.error(err.response?.data?.message || "Failed to reject payment");
    } finally {
      setRejecting(false);
    }
  };

  const openRenewModal = (payment) => {
    const matchingPlan = plans.find((plan) => plan.plan_name === payment.planName);
    const selectedPlan = matchingPlan || plans[0];
    const duration = selectedPlan?.plan_type === "trial"
      ? "days"
      : selectedPlan?.plan_type === "lifetime"
        ? "lifetime"
        : payment.subscriptionDuration === "days"
        && !(Number(selectedPlan?.duration_days) > 0 && Number(selectedPlan?.days_price) > 0)
        ? "monthly"
        : payment.subscriptionDuration === "lifetime" ? "monthly" : payment.subscriptionDuration || "monthly";
    setRenewTarget(payment);
    setRenewForm({
      planId: String(selectedPlan?.id || ""),
      duration,
      startDate: new Date().toISOString().slice(0, 10)
    });
  };

  const handleRenewSubmit = async (e) => {
    e.preventDefault();
    if (!renewTarget || !renewForm.planId) {
      toast.error("Please select a subscription plan");
      return;
    }
    if (isTrialRenewal && (!hasTrialDays || !hasRenewalAmount || !trialEndDate)) {
      toast.error("The selected trial plan is missing a valid duration, amount, or start date.");
      return;
    }
    if (!hasRenewalAmount) {
      toast.error("The selected plan must have a valid price before renewal.");
      return;
    }
    setRenewing(true);
    try {
      const res = await api.post(`/super-admin/gold-shops/${renewTarget.shopId}/subscription`, {
        planId: Number(renewForm.planId),
        duration: renewForm.duration,
        startDate: renewForm.startDate
      });
      toast.success(res.data.message || "Subscription renewal payment created");
      setRenewTarget(null);
      if (!isPlanShopView) loadOverview();
      loadPayments();
    } catch (err) {
      toast.error(err.response?.data?.message || "Failed to renew subscription");
    } finally {
      setRenewing(false);
    }
  };

  // Format Helpers
  const formatDate = (val) => {
    if (!val) return "—";
    return new Date(val).toLocaleDateString("en-IN", {
      day: "2-digit",
      month: "short",
      year: "numeric"
    });
  };

  const formatDateTime = (val) => {
    if (!val) return "—";
    return new Date(val).toLocaleString("en-IN", {
      day: "2-digit",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit"
    });
  };

  // Status Badge Component
  const renderStatusBadge = (status) => {
    switch (status) {
      case "paid":
        return (
          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-bold text-emerald-800 border border-emerald-200">
            <CheckCircle2 className="h-3 w-3" /> Paid
          </span>
        );
      case "pending":
      case "unpaid":
        return (
          <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2.5 py-0.5 text-xs font-bold text-amber-800 border border-amber-200">
            <Clock className="h-3 w-3" /> Pending
          </span>
        );
      case "failed":
        return (
          <span className="inline-flex items-center gap-1 rounded-full bg-rose-50 px-2.5 py-0.5 text-xs font-bold text-rose-800 border border-rose-200">
            <XCircle className="h-3 w-3" /> Failed
          </span>
        );
      case "refunded":
        return (
          <span className="inline-flex items-center gap-1 rounded-full bg-purple-50 px-2.5 py-0.5 text-xs font-bold text-purple-800 border border-purple-200">
            <RotateCcw className="h-3 w-3" /> Refunded
          </span>
        );
      case "cancelled":
        return (
          <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-bold text-slate-700 border border-slate-300">
            <Ban className="h-3 w-3" /> Cancelled
          </span>
        );
      default:
        return (
          <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-semibold text-slate-600">
            {status}
          </span>
        );
    }
  };

  const renderSubscriptionStatusBadge = (status) => {
    const normalizedStatus = String(status || "").toLowerCase();
    const statusStyles = {
      active: "border-emerald-200 bg-emerald-50 text-emerald-800",
      pending: "border-amber-200 bg-amber-50 text-amber-800",
      inactive: "border-slate-200 bg-slate-100 text-slate-700",
      expired: "border-slate-200 bg-slate-100 text-slate-700",
      suspended: "border-rose-200 bg-rose-50 text-rose-800"
    };
    const label = normalizedStatus
      ? normalizedStatus.charAt(0).toUpperCase() + normalizedStatus.slice(1)
      : "Not purchased";

    return (
      <span className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-bold ${statusStyles[normalizedStatus] || "border-slate-200 bg-slate-100 text-slate-600"}`}>
        {label}
      </span>
    );
  };

  return (
    <div className="space-y-6 pb-12 font-sans">
      {/* ── TOP HEADER ──────────────────────────────────────────────────────── */}
      <div className="relative overflow-hidden rounded-3xl border border-emerald-900/10 bg-gradient-to-br from-[#07564B] via-[#086257] to-[#0A7465] px-5 py-5 text-white shadow-lg shadow-emerald-950/10 sm:px-7 sm:py-6">
        <span aria-hidden="true" className="absolute -right-10 -top-20 h-56 w-56 rounded-full bg-white/10 blur-3xl" />
        <span aria-hidden="true" className="absolute bottom-[-5rem] right-1/3 h-40 w-40 rounded-full bg-amber-300/10 blur-3xl" />
        <div className="relative flex flex-col gap-5 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-3">
            <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl border border-white/15 bg-white/10 text-amber-200 shadow-inner">
              <Wallet className="h-6 w-6" />
            </span>
            <div>
              <p className="text-[10px] font-extrabold uppercase tracking-[0.2em] text-emerald-100/80">Super Admin | Finance</p>
              <h1 className="mt-1 text-xl font-black tracking-tight text-white sm:text-2xl">
                {shopType === "trial"
                  ? "Plans Ending Soon"
                  : shopType === "expired"
                    ? "Fully Expired Shops"
                    : shopType === "today-expired" ? "Plans Expiring Today" : "Payment Management"}
              </h1>
              <p className="mt-1 max-w-2xl text-xs font-medium leading-5 text-emerald-50/80 sm:text-sm">
                {shopType === "trial"
                  ? "Plans with more than 0 and up to 6 days remaining"
                  : shopType === "expired"
                    ? "Only plans whose end date is before today"
                    : shopType === "today-expired"
                      ? "Only plans whose end date is today"
                    : `Review, approve, reject, and manage subscription payments for ${shopTypeLabel.toLowerCase()}`}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              if (!isPlanShopView) loadOverview();
              loadPayments();
              toast.success(isPlanShopView ? "Shops refreshed" : "Payments refreshed");
            }}
            className="self-start inline-flex items-center gap-2 rounded-xl border border-white/20 bg-white/10 px-4 py-2.5 text-xs font-extrabold text-white shadow-sm transition hover:bg-white/20 active:scale-95 sm:self-auto"
          >
            <RefreshCw className="h-4 w-4 text-amber-200" />
            <span>Refresh List</span>
          </button>
        </div>
      </div>

      {/* ── 1. PAYMENT OVERVIEW CARDS ────────────────────────────────────────── */}
      {!isPlanShopView && <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-5">
        <PaymentOverviewCard
          label="Total Payments"
          value={formatCompactNumber(overview.totalPayments)}
          fullValue={Number(overview.totalPayments).toLocaleString("en-IN")}
          note="All logged transactions"
          icon={CreditCard}
          loading={loadingOverview}
          theme="forest"
        />
        <PaymentOverviewCard
          label="Amount Collected"
          value={formatCompactCurrency(overview.totalAmountCollected)}
          fullValue={formatCurrency(overview.totalAmountCollected)}
          note="Net successful payments"
          icon={DollarSign}
          loading={loadingOverview}
          theme="gold"
        />
        <PaymentOverviewCard
          label="Pending Payments"
          value={formatCompactNumber(overview.pendingPaymentsCount)}
          fullValue={overview.pendingPaymentsCount.toLocaleString("en-IN")}
          note={`${formatCurrency(overview.pendingPaymentsAmount)} due`}
          icon={Clock}
          loading={loadingOverview}
          theme="blue"
        />
        <PaymentOverviewCard
          label="Failed Payments"
          value={formatCompactNumber(overview.failedPaymentsCount)}
          fullValue={overview.failedPaymentsCount.toLocaleString("en-IN")}
          note={formatCurrency(overview.failedPaymentsAmount)}
          icon={XCircle}
          loading={loadingOverview}
          theme="rust"
        />
        <PaymentOverviewCard
          label="Refunded Payments"
          value={formatCompactNumber(overview.refundedPaymentsCount)}
          fullValue={overview.refundedPaymentsCount.toLocaleString("en-IN")}
          note={`${formatCurrency(overview.refundedPaymentsAmount)} refunded`}
          icon={RotateCcw}
          loading={loadingOverview}
          theme="slate"
        />
      </div>}

      {/* ── 5. SEARCH & FILTERS BAR ─────────────────────────────────────────── */}
      <div className="rounded-2xl border border-slate-200/90 bg-white p-4 shadow-sm sm:p-5">
        <div className="mb-3 flex items-center gap-2 text-[10px] font-extrabold uppercase tracking-[0.14em] text-slate-500">
          <Filter className="h-3.5 w-3.5 text-emerald-700" />
          <span>{isPlanShopView ? "Find a shop" : "Find a transaction"}</span>
        </div>
        <div className={`grid grid-cols-1 gap-3 sm:grid-cols-2 ${isPlanShopView ? "xl:grid-cols-2" : "xl:grid-cols-5"}`}>
          {/* Search by Shop Name / Txn ID */}
          <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
            <input
              type="text"
              placeholder={isPlanShopView ? "Search shop, owner, shop code..." : "Search shop, owner, txn ID..."}
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              className="w-full rounded-xl border border-slate-200 bg-slate-50/70 py-2.5 pl-9 pr-3 text-xs font-medium text-slate-800 transition focus:border-emerald-700 focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-700/10"
            />
          </div>

          {/* Filter by Payment Status */}
          {!isPlanShopView && <div>
            <CustomSelect
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value);
                setPage(1);
              }}
              aria-label="Filter by payment status"
              className="w-full rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-2.5 text-xs font-semibold text-slate-700 transition focus:border-emerald-700 focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-700/10"
            >
              <option value="all">All Payment Statuses</option>
              <option value="paid">Paid</option>
              <option value="pending">Pending</option>
              <option value="failed">Failed</option>
              <option value="refunded">Refunded</option>
              <option value="cancelled">Cancelled</option>
            </CustomSelect>
          </div>}

          {/* Filter by Subscription Plan */}
          <div>
            <CustomSelect
              value={planFilter}
              onChange={(e) => {
                setPlanFilter(e.target.value);
                setPage(1);
              }}
              aria-label="Filter by subscription plan"
              className="w-full rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-2.5 text-xs font-semibold text-slate-700 transition focus:border-emerald-700 focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-700/10"
            >
              <option value="all">All Subscription Plans</option>
              {plans.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.plan_name}
                </option>
              ))}
            </CustomSelect>
          </div>

          {/* Filter by Payment Method */}
          {!isPlanShopView && <div>
            <CustomSelect
              value={methodFilter}
              onChange={(e) => {
                setMethodFilter(e.target.value);
                setPage(1);
              }}
              aria-label="Filter by payment method"
              className="w-full rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-2.5 text-xs font-semibold text-slate-700 transition focus:border-emerald-700 focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-700/10"
            >
              <option value="all">All Payment Methods</option>
              <option value="UPI">UPI</option>
              <option value="Bank Transfer">Bank Transfer</option>
              <option value="Cash">Cash</option>
              <option value="Credit Card">Credit Card</option>
              <option value="Debit Card">Debit Card</option>
              <option value="Payment Gateway">Payment Gateway</option>
            </CustomSelect>
          </div>}

          {/* Filter by Payment Date */}
          {!isPlanShopView && <div className="flex items-center gap-2">
            <div className="relative flex-1">
              <Calendar className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
              <input
                id={paymentDateInputId}
                type="date"
                value={dateFilter}
                onChange={(e) => {
                  setDateFilter(e.target.value);
                  setPage(1);
                }}
                className="w-full rounded-xl border border-slate-200 bg-slate-50/70 py-2.5 pl-9 pr-2 text-xs font-medium text-slate-700 transition focus:border-emerald-700 focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-700/10"
              />
            </div>
            {dateFilter && (
              <button
                type="button"
                onClick={() => setDateFilter("")}
                className="rounded-lg p-2 text-slate-400 hover:text-slate-700 hover:bg-slate-100"
                title="Clear date"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>}
        </div>
      </div>

      {/* ── 2. PAYMENT LIST TABLE ──────────────────────────────────────────── */}
      <div className="overflow-hidden border border-slate-200/80 bg-white shadow-lg shadow-slate-900/[0.04]">
        <div className="flex flex-col gap-3 border-b border-slate-100 bg-white px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-6 sm:py-5">
          <div className="flex items-center gap-3">
            <span className="flex h-11 w-11 items-center justify-center rounded-2xl border border-emerald-100 bg-gradient-to-br from-emerald-50 to-teal-50 text-emerald-800 shadow-sm">
              <CreditCard className="h-5 w-5" strokeWidth={2.2} />
            </span>
            <div>
              <h2 className="text-sm font-black tracking-tight text-slate-900 sm:text-base">
                {shopType === "trial"
                  ? "Shops with plans ending in 1 to 6 days"
                  : shopType === "expired"
                    ? "Fully expired shops"
                    : shopType === "today-expired" ? "Shops whose plans end today" : "Payment transactions"}
              </h2>
              <p className="mt-0.5 text-[11px] font-medium text-slate-500">
                {shopType === "trial"
                  ? "Plans ending soon, including shops without a payment record"
                  : shopType === "expired"
                    ? "Only subscriptions that ended before today"
                    : shopType === "today-expired"
                      ? "Only subscriptions ending today"
                    : "Review payment details and manage transaction actions"}
              </p>
            </div>
          </div>
          {pagination && (
            <span className="inline-flex items-center gap-1.5 self-start rounded-full border border-emerald-100 bg-emerald-50 px-3.5 py-1.5 text-[11px] font-extrabold text-emerald-800 sm:self-auto">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
              {pagination.total || 0} {isPlanShopView ? "shops" : "records"}
            </span>
          )}
        </div>
        <div className="overflow-x-auto overscroll-x-contain bg-slate-50/60 px-3 pb-2 sm:px-4">
          <table className="w-full min-w-[1040px] border-separate border-spacing-x-0 border-spacing-y-2 text-left text-xs">
            <thead>
              <tr className="bg-gradient-to-r from-[#064E3B] via-[#08796B] to-[#0D776D] font-extrabold uppercase tracking-[0.08em] text-white shadow-sm">
                <th className="whitespace-nowrap rounded-tl-xl px-4 py-4 text-[10px]">Shop ID</th>
                <th className="whitespace-nowrap px-4 py-3.5 text-[10px]">Gold Shop</th>
                <th className="whitespace-nowrap px-4 py-3.5 text-[10px]">Subscription plan</th>
                <th className="whitespace-nowrap px-4 py-3.5 text-center text-[10px]">Plan status</th>
                <th className="whitespace-nowrap px-4 py-3.5 text-right text-[10px]">Amount</th>
                <th className="whitespace-nowrap px-4 py-3.5 text-center text-[10px]">Payment status</th>
                <th className="whitespace-nowrap rounded-tr-xl px-4 py-4 text-center text-[10px]">Actions</th>
              </tr>
            </thead>
            <tbody>
              {loadingList ? (
                [...Array(5)].map((_, i) => (
                  <tr key={i}>
                    <td colSpan={7} className="px-1 py-1">
                      <div className="h-[58px] animate-pulse border border-slate-100 bg-white">
                        <div className="flex h-full items-center gap-4 px-5">
                          <span className="h-6 w-20 rounded-lg bg-slate-100" />
                          <span className="h-6 w-36 rounded-lg bg-slate-100" />
                          <span className="h-6 w-28 rounded-lg bg-slate-100" />
                          <span className="h-6 w-24 rounded-lg bg-slate-100" />
                        </div>
                      </div>
                    </td>
                  </tr>
                ))
              ) : payments.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-16 text-center">
                    <span className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-2xl border border-slate-200 bg-white text-slate-400 shadow-sm">
                      <Wallet className="h-7 w-7 stroke-[1.5]" />
                    </span>
                    <p className="text-sm font-extrabold text-slate-700">
                      {shopType === "trial"
                        ? "No shops with plans ending in 1 to 6 days"
                        : shopType === "expired"
                          ? "No fully expired shops"
                          : shopType === "today-expired" ? "No shops whose plans end today" : "No payment records found"}
                    </p>
                    <p className="mt-1 text-xs font-medium text-slate-400">
                      {isPlanShopView ? "Try changing your search or plan filter" : "Try modifying your search or filters"}
                    </p>
                  </td>
                </tr>
              ) : (
                payments.map((p) => (
                  <tr key={p.id ?? p.shopId} className="group">
                    <td className="whitespace-nowrap border-y border-l border-slate-100 bg-white px-4 py-4 transition-colors group-hover:bg-emerald-50/60">
                      <span className="inline-flex rounded-lg border border-emerald-100 bg-emerald-50 px-2.5 py-1.5 font-mono text-[10px] font-black tracking-wide text-emerald-800">
                        {p.shopCode}
                      </span>
                    </td>

                    <td className="border-y border-slate-100 bg-white px-4 py-4 transition-colors group-hover:bg-emerald-50/60">
                      <div className="flex min-w-0 items-center gap-3">
                        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-emerald-800 to-emerald-600 text-white shadow-sm shadow-emerald-900/15">
                          <Building className="h-4 w-4" />
                        </span>
                        <div className="min-w-0">
                          <p className="max-w-[190px] truncate text-xs font-extrabold text-slate-900">{p.shopName}</p>
                          <p className="mt-1 max-w-[190px] truncate text-[10px] font-medium text-slate-500">{p.email || "Email not provided"}</p>
                        </div>
                      </div>
                    </td>

                    <td className="border-y border-slate-100 bg-white px-4 py-4 transition-colors group-hover:bg-emerald-50/60">
                      <div className="flex items-start gap-2">
                        <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-amber-50 text-amber-700">
                          <Layers className="h-3.5 w-3.5" />
                        </span>
                        <div>
                          <p className="text-xs font-extrabold text-slate-800">{p.planName}</p>
                          <p className="mt-1 whitespace-nowrap text-[10px] font-medium text-slate-500">
                            Starts {formatDate(p.subscriptionStartDate)}
                          </p>
                          <p className="whitespace-nowrap text-[10px] font-medium text-slate-500">
                            Expires {formatDate(p.subscriptionEndDate)}
                          </p>
                          {shopType === "trial" && (
                            <p className="mt-1 whitespace-nowrap text-[10px] font-bold text-amber-700">
                              {p.daysRemaining} {p.daysRemaining === 1 ? "day" : "days"} left
                            </p>
                          )}
                        </div>
                      </div>
                    </td>

                    <td className="border-y border-slate-100 bg-white px-4 py-4 text-center transition-colors group-hover:bg-emerald-50/60">
                      {renderSubscriptionStatusBadge(p.subscriptionStatus)}
                    </td>

                    <td className="border-y border-slate-100 bg-white px-4 py-4 text-right font-sans transition-colors group-hover:bg-emerald-50/60">
                      <p className="whitespace-nowrap text-sm font-black tracking-tight text-slate-900">
                        {p.amount == null ? "—" : formatCurrency(p.amount)}
                      </p>
                      {p.refundAmount > 0 && (
                        <span className="mt-1 inline-flex whitespace-nowrap rounded-md bg-purple-50 px-2 py-1 text-[10px] font-bold text-purple-700">
                          Refunded {formatCurrency(p.refundAmount)}
                        </span>
                      )}
                    </td>

                    <td className="border-y border-slate-100 bg-white px-4 py-4 text-center transition-colors group-hover:bg-emerald-50/60">
                      {renderStatusBadge(isPlanShopView && !p.hasPaymentRecord
                        ? (shopType === "expired" ? "expired" : shopType === "today-expired" ? "ending today" : "plan ending")
                        : p.paymentStatus)}
                    </td>

                    <td className="whitespace-nowrap border-y border-r border-slate-100 bg-white px-4 py-4 text-center transition-colors group-hover:bg-emerald-50/60">
                      <div className="flex items-center justify-center gap-1.5">
                        {p.hasPaymentRecord && <button
                          type="button"
                          onClick={() => handleViewDetails(p)}
                          aria-label={`View payment details for ${p.shopName}`}
                          className="rounded-lg border border-slate-200 bg-white p-2 text-slate-600 shadow-sm transition hover:border-emerald-200 hover:bg-emerald-50 hover:text-emerald-800"
                          title="View Payment Details"
                        >
                          <Eye className="h-4 w-4" />
                        </button>}

                        {(shopType === "expired" || String(p.subscriptionStatus || "").toLowerCase() === "expired") && (
                          <button
                            type="button"
                            onClick={() => openRenewModal(p)}
                            aria-label={`Renew subscription for ${p.shopName}`}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-2 text-[10px] font-extrabold text-amber-800 shadow-sm transition hover:bg-amber-100"
                            title="Renew Subscription"
                          >
                            <RefreshCw className="h-3.5 w-3.5" />
                            <span>Renew</span>
                          </button>
                        )}

                        {p.hasPaymentRecord && p.paymentStatus === "pending" && (
                          <button
                            type="button"
                            onClick={() => openApproveModal(p)}
                            aria-label={`Approve payment for ${p.shopName}`}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-700 bg-emerald-700 px-2.5 py-2 text-[10px] font-extrabold text-white shadow-sm transition hover:bg-emerald-800"
                            title="Approve Payment"
                          >
                            <CheckCircle className="h-3.5 w-3.5" />
                            <span>Approve</span>
                          </button>
                        )}

                        {p.hasPaymentRecord && p.paymentStatus === "pending" && (
                          <button
                            type="button"
                            onClick={() => openRejectModal(p)}
                            aria-label={`Reject payment for ${p.shopName}`}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-2 text-[10px] font-extrabold text-rose-700 shadow-sm transition hover:bg-rose-100"
                            title="Reject Payment"
                          >
                            <Ban className="h-3.5 w-3.5" />
                            <span>Reject</span>
                          </button>
                        )}

                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination Footer */}
        {pagination && pagination.totalPages > 1 && (
          <div className="flex flex-col gap-3 border-t border-slate-100 bg-white px-4 py-4 text-xs text-slate-500 sm:flex-row sm:items-center sm:justify-between sm:px-6">
            <span className="font-medium">
              Showing page {pagination.page || 1} of {pagination.totalPages || 1} ({pagination.total || 0} total {isPlanShopView ? "shops" : "payments"})
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => setPage(page - 1)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-bold text-slate-700 shadow-sm transition hover:border-emerald-200 hover:bg-emerald-50 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <ChevronLeft className="h-3.5 w-3.5" /> Prev
              </button>
              <button
                type="button"
                disabled={page >= pagination.totalPages}
                onClick={() => setPage(page + 1)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-bold text-slate-700 shadow-sm transition hover:border-emerald-200 hover:bg-emerald-50 disabled:cursor-not-allowed disabled:opacity-40"
              >
                Next <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        )}
      </div>

      {/* ── 4A. VIEW PAYMENT DETAILS MODAL ──────────────────────────────────── */}
      {selectedPayment && (
        <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-slate-950/65 p-3 backdrop-blur-md sm:p-6">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="payment-details-title"
            className="my-auto flex max-h-[94vh] w-full max-w-3xl flex-col overflow-hidden rounded-3xl border border-white/60 bg-slate-50 shadow-2xl shadow-slate-950/30"
          >
            <header className="flex shrink-0 items-center justify-between gap-4 border-b border-slate-100 bg-white px-4 py-4 sm:px-6">
              <div className="flex min-w-0 items-center gap-3">
                <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-emerald-800 to-teal-600 text-white shadow-md shadow-emerald-900/20">
                  <CreditCard className="h-5 w-5" />
                </span>
                <div className="min-w-0">
                  <p className="text-[9px] font-extrabold uppercase tracking-[0.16em] text-emerald-700">Transaction record</p>
                  <h3 id="payment-details-title" className="mt-0.5 text-base font-black tracking-tight text-slate-900 sm:text-lg">
                    Payment Details
                  </h3>
                  <p className="mt-1 truncate font-mono text-[10px] font-medium text-slate-500 sm:text-[11px]">
                    ID: {selectedPayment.paymentId}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSelectedPayment(null)}
                aria-label="Close payment details"
                className="shrink-0 rounded-xl border border-slate-200 bg-white p-2 text-slate-400 shadow-sm transition hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600"
              >
                <X className="h-4 w-4" />
              </button>
            </header>

            <div className="min-h-0 space-y-4 overflow-y-auto p-4 sm:p-6">
              {detailLoading ? (
                <div className="space-y-4">
                  <div className="h-28 animate-pulse rounded-2xl bg-gradient-to-r from-emerald-100 via-emerald-50 to-teal-100" />
                  {[...Array(3)].map((_, index) => (
                    <div key={index} className="space-y-3 rounded-2xl border border-slate-200 bg-white p-5">
                      <div className="h-4 w-40 animate-pulse rounded bg-slate-100" />
                      <div className="grid grid-cols-2 gap-3">
                        <div className="h-14 animate-pulse rounded-xl bg-slate-50" />
                        <div className="h-14 animate-pulse rounded-xl bg-slate-50" />
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                fullDetail && (
                  <div className="space-y-4">
                    <section className="relative flex flex-col justify-between gap-4 overflow-hidden rounded-2xl bg-gradient-to-br from-emerald-950 via-emerald-800 to-teal-700 p-5 text-white shadow-lg shadow-emerald-950/15 sm:flex-row sm:items-center sm:px-6">
                      <span aria-hidden="true" className="absolute -right-8 -top-12 h-36 w-36 rounded-full bg-white/10 blur-2xl" />
                      <div className="relative">
                        <p className="text-[9px] font-extrabold uppercase tracking-[0.16em] text-emerald-100/75">Payment status</p>
                        <div className="mt-2">{renderStatusBadge(fullDetail.paymentStatus)}</div>
                        {fullDetail.refundAmount > 0 && (
                          <p className="mt-2 text-[10px] font-bold text-purple-100">
                            Refunded {formatCurrency(fullDetail.refundAmount)}
                          </p>
                        )}
                      </div>
                      <div className="relative sm:text-right">
                        <p className="text-[9px] font-extrabold uppercase tracking-[0.16em] text-emerald-100/75">Payment amount</p>
                        <p className="mt-1 text-2xl font-black tracking-tight text-white sm:text-3xl">
                          {formatCurrency(fullDetail.amount)}
                        </p>
                      </div>
                    </section>

                    <PaymentDetailSection title="Transaction information" icon={CreditCard}>
                      <PaymentDetailField label="Transaction ID" value={fullDetail.transactionId} mono />
                      <PaymentDetailField label="Invoice number" value={fullDetail.invoiceNumber} mono accent />
                      <PaymentDetailField label="Payment method" value={fullDetail.paymentMethod} />
                      <PaymentDetailField label="Payment reference" value={fullDetail.paymentReference} mono />
                      <PaymentDetailField label="Payment date" value={formatDateTime(fullDetail.paymentDate)} />
                      <PaymentDetailField label="Recorded at" value={formatDateTime(fullDetail.createdAt)} />
                      {fullDetail.notes && (
                        <PaymentDetailField label="Notes / audit" value={fullDetail.notes} className="sm:col-span-2" />
                      )}
                      {fullDetail.rejectionReason && (
                        <PaymentDetailField
                          label="Rejection reason"
                          value={fullDetail.rejectionReason}
                          className="border-rose-100 bg-rose-50/70 sm:col-span-2"
                        />
                      )}
                    </PaymentDetailSection>

                    <PaymentDetailSection title="Shop information" icon={Building}>
                      <PaymentDetailField label="Shop name" value={fullDetail.shop.name} />
                      <PaymentDetailField label="Shop ID" value={fullDetail.shop.code} mono accent />
                      <PaymentDetailField label="Owner name" value={fullDetail.shop.owner} />
                      <PaymentDetailField label="Contact number" value={fullDetail.shop.mobile} />
                      {fullDetail.shop.email && (
                        <PaymentDetailField label="Email" value={fullDetail.shop.email} />
                      )}
                      {fullDetail.shop.gst && (
                        <PaymentDetailField label="GST" value={fullDetail.shop.gst} mono />
                      )}
                    </PaymentDetailSection>

                    <PaymentDetailSection title="Subscription details" icon={Layers}>
                      <PaymentDetailField label="Plan name" value={fullDetail.subscription.planName} />
                      <PaymentDetailField label="Billing cycle" value={fullDetail.subscription.duration} />
                      <PaymentDetailField label="Subscription status" value={fullDetail.subscription.status} accent />
                      <PaymentDetailField
                        label="Subscription period"
                        value={`${formatDate(fullDetail.subscription.startDate)} to ${fullDetail.subscription.duration === "lifetime" ? "Lifetime / No Expiry" : formatDate(fullDetail.subscription.endDate)}`}
                      />
                    </PaymentDetailSection>
                  </div>
                )
              )}
            </div>

            <footer className="flex shrink-0 items-center justify-between gap-3 border-t border-slate-100 bg-white px-4 py-3.5 sm:px-6">
              <p className="text-[10px] font-medium text-slate-400">Payment information is read-only</p>
              <button
                type="button"
                onClick={() => setSelectedPayment(null)}
                className="rounded-xl bg-emerald-800 px-5 py-2.5 text-xs font-extrabold text-white shadow-sm transition hover:bg-emerald-900"
              >
                Close details
              </button>
            </footer>
          </div>
        </div>
      )}

      {/* ── 4B. APPROVE PAYMENT DIALOG ───────────────────────────────────────── */}
      {approveTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-xs p-4">
          <div className="relative w-full max-w-lg rounded-3xl bg-white shadow-2xl border border-slate-100 p-6 space-y-5">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2">
                <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700">
                  <CheckCircle2 className="h-5 w-5" />
                </span>
                <h3 className="text-base font-bold text-slate-900">Approve Payment</h3>
              </div>
              <button
                type="button"
                onClick={() => setApproveTarget(null)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <p className="text-xs text-slate-600">
              Approving this payment will update the status to <strong>Paid</strong> and automatically activate the linked <strong>{approveTarget.planName}</strong> subscription for <strong>{approveTarget.shopName}</strong>.
            </p>

            <form onSubmit={handleApproveSubmit} className="space-y-4 text-xs">
              <div>
                <label className="font-semibold text-slate-700 block mb-1">Payment Amount</label>
                <input
                  type="text"
                  readOnly
                  value={formatCurrency(approveTarget.amount)}
                  className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 font-bold font-sans text-slate-900 focus:outline-none"
                />
              </div>

              <div>
                <label className="font-semibold text-slate-700 block mb-1">Transaction ID</label>
                <input
                  type="text"
                  placeholder="Enter Bank / Gateway Transaction ID"
                  value={approveForm.transactionId}
                  onChange={(e) => setApproveForm({ ...approveForm, transactionId: e.target.value })}
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-slate-800 focus:border-[#07564B] focus:outline-none"
                />
              </div>

              <div>
                <label className="font-semibold text-slate-700 block mb-1">Payment Method</label>
                <CustomSelect
                  value={approveForm.paymentMethod}
                  onChange={(e) => setApproveForm({ ...approveForm, paymentMethod: e.target.value })}
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-slate-800 focus:border-[#07564B] focus:outline-none"
                >
                  <option value="Bank Transfer">Bank Transfer</option>
                  <option value="UPI">UPI</option>
                  <option value="Cash">Cash</option>
                  <option value="Credit Card">Credit Card</option>
                  <option value="Debit Card">Debit Card</option>
                  <option value="Payment Gateway">Payment Gateway</option>
                </CustomSelect>
              </div>

              <div>
                <label className="font-semibold text-slate-700 block mb-1">Reference / UTR Number (Optional)</label>
                <input
                  type="text"
                  placeholder="e.g. UTR12345678"
                  value={approveForm.paymentReference}
                  onChange={(e) => setApproveForm({ ...approveForm, paymentReference: e.target.value })}
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-slate-800 focus:border-[#07564B] focus:outline-none"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setApproveTarget(null)}
                  className="rounded-xl border border-slate-200 px-4 py-2 font-semibold text-slate-600 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={approving}
                  className="rounded-xl bg-[#07564B] px-5 py-2 font-bold text-white shadow-sm hover:bg-[#06473E] disabled:opacity-50"
                >
                  {approving ? "Approving..." : "Confirm & Approve"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ── 4C. RENEW SUBSCRIPTION DIALOG ───────────────────────────────────── */}
      {renewTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-slate-900/60 p-4 backdrop-blur-xs">
          <div className="relative w-full max-w-lg rounded-3xl border border-slate-100 bg-white p-6 shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2">
                <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-amber-50 text-amber-700">
                  <RefreshCw className="h-5 w-5" />
                </span>
                <div>
                  <h3 className="text-base font-bold text-slate-900">Renew Subscription</h3>
                  <p className="mt-0.5 text-[10px] text-slate-500">{renewTarget.shopName}</p>
                </div>
              </div>
              <button type="button" onClick={() => setRenewTarget(null)} className="rounded-lg p-1 text-slate-400 hover:bg-slate-100" aria-label="Close renewal dialog">
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleRenewSubmit} className="mt-4 space-y-4 text-xs">
              <label className="block font-semibold text-slate-700">
                Subscription plan <span className="text-rose-500">*</span>
                <CustomSelect
                  required
                  value={renewForm.planId}
                  onChange={(e) => setRenewForm((current) => {
                    const plan = plans.find((item) => String(item.id) === e.target.value);
                    const duration = plan?.plan_type === "trial"
                      ? "days"
                      : plan?.plan_type === "lifetime"
                        ? "lifetime"
                        : current.duration === "lifetime"
                          ? "monthly"
                          : current.duration === "days"
                        && !(Number(plan?.duration_days) > 0 && Number(plan?.days_price) > 0)
                        ? "monthly"
                        : current.duration;
                    return { ...current, planId: e.target.value, duration };
                  })}
                  className="mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm font-semibold text-slate-800"
                >
                  {plans.map((plan) => (
                    <option key={plan.id} value={plan.id}>{plan.plan_name}</option>
                  ))}
                </CustomSelect>
              </label>

              <label className="block font-semibold text-slate-700">
                {isLifetimeRenewal ? "Lifetime duration" : isTrialRenewal ? "Trial duration" : "Billing period"}
                {isTrialRenewal ? (
                  <div className="mt-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm font-semibold text-slate-800">
                    {hasTrialDays ? `${trialDays} days` : "Trial duration not configured"}
                  </div>
                ) : isLifetimeRenewal ? (
                  <div className="mt-1.5 rounded-xl border border-violet-200 bg-violet-50 px-3 py-2.5 text-sm font-semibold text-violet-900">
                    Lifetime · One-time payment · No expiry · Auto-renewal disabled
                  </div>
                ) : (
                  <CustomSelect
                    required
                    value={renewForm.duration}
                    onChange={(e) => setRenewForm((current) => ({ ...current, duration: e.target.value }))}
                    className="mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm font-semibold text-slate-800"
                  >
                    <option value="monthly">Monthly</option>
                    <option value="quarterly">Quarterly</option>
                    <option value="half_yearly">Half-yearly</option>
                    <option value="yearly">Yearly</option>
                    {Number(selectedRenewPlan?.duration_days) > 0 && Number(selectedRenewPlan?.days_price) > 0
                      ? <option value="days">{selectedRenewPlan.duration_days} days</option>
                      : null}
                  </CustomSelect>
                )}
              </label>

              <label className="block font-semibold text-slate-700">
                Start date
                <input
                  type="date"
                  required
                  value={renewForm.startDate}
                  onChange={(e) => setRenewForm((current) => ({ ...current, startDate: e.target.value }))}
                  className="mt-1.5 w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm font-semibold text-slate-800"
                />
              </label>

              {isTrialRenewal && (
                <div>
                  <label className="block font-semibold text-slate-700">End date</label>
                  <input
                    type="date"
                    aria-label="End date"
                    readOnly
                    value={trialEndDate}
                    className="mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm font-semibold text-slate-800"
                  />
                </div>
              )}

              <div className="rounded-xl border border-amber-100 bg-amber-50 p-4">
                <p className="text-[10px] font-extrabold uppercase tracking-wide text-amber-700">
                  {isLifetimeRenewal ? "One-time lifetime payment" : isTrialRenewal ? "Trial amount to pay" : "Amount to pay"}
                </p>
                <p className="mt-1 text-2xl font-black text-amber-950">
                  {hasRenewalAmount ? formatCurrency(renewalAmount) : "Amount not configured"}
                </p>
              </div>

              <div className="flex items-center justify-end gap-2 border-t border-slate-100 pt-4">
                <button type="button" onClick={() => setRenewTarget(null)} className="rounded-xl border border-slate-200 px-4 py-2.5 font-semibold text-slate-600 hover:bg-slate-50">
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={renewing || !plans.length || !hasRenewalAmount || (isTrialRenewal && (!hasTrialDays || !trialEndDate))}
                  className="inline-flex items-center gap-2 rounded-xl bg-amber-600 px-5 py-2.5 font-bold text-white shadow-sm hover:bg-amber-700 disabled:opacity-50"
                >
                  {renewing && <RefreshCw className="h-4 w-4 animate-spin" />}
                  {renewing ? "Processing..." : "Renew & Pay"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ── 4D. REJECT PAYMENT DIALOG ────────────────────────────────────────── */}
      {rejectTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-xs p-4">
          <div className="relative w-full max-w-lg rounded-3xl bg-white shadow-2xl border border-slate-100 p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2">
                <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-rose-50 text-rose-700">
                  <Ban className="h-5 w-5" />
                </span>
                <h3 className="text-base font-bold text-slate-900">Reject Payment</h3>
              </div>
              <button
                type="button"
                onClick={() => setRejectTarget(null)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <p className="text-xs text-slate-600">
              Rejecting this payment will cancel transaction <strong>{rejectTarget.transactionId}</strong> for <strong>{rejectTarget.shopName}</strong> ({formatCurrency(rejectTarget.amount)}). A rejection reason is required for audit.
            </p>

            <form onSubmit={handleRejectSubmit} className="space-y-4 text-xs">
              <div>
                <label className="font-semibold text-slate-700 block mb-1">
                  Rejection Reason <span className="text-rose-500">*</span>
                </label>
                <textarea
                  rows={3}
                  required
                  placeholder="Explain why this payment is being rejected (e.g. invalid UTR, payment not credited, incorrect amount)..."
                  value={rejectionReason}
                  onChange={(e) => setRejectionReason(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 p-3 text-slate-800 focus:border-rose-500 focus:outline-none"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setRejectTarget(null)}
                  className="rounded-xl border border-slate-200 px-4 py-2 font-semibold text-slate-600 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={rejecting}
                  className="rounded-xl bg-rose-600 px-5 py-2 font-bold text-white shadow-sm hover:bg-rose-700 disabled:opacity-50"
                >
                  {rejecting ? "Rejecting..." : "Reject Payment"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

    </div>
  );
}
