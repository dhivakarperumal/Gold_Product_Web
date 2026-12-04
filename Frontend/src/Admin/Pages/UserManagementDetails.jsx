import { useEffect, useState } from "react";
import {
  ArrowLeft,
  ArrowUpRight,
  CircleCheck,
  CircleDollarSign,
  Clock3,
  Eye,
  FileText,
  Gem,
  Mail,
  Phone,
  ShoppingBag,
  TriangleAlert,
  UserRound
} from "lucide-react";
import { Link, useLocation } from "react-router-dom";
import api from "../../api";
import { formatCurrency } from "../../utils/currency";
import { getLoanCustomerSummary } from "../Loanmanagements/loanCustomerSummary";
import { isLoanOverdue } from "../Loanmanagements/loanPolicy";

const TABS = [
  { key: "overview", label: "Overview", icon: UserRound },
  { key: "loans", label: "Loan Customer", icon: Gem, source: "Loan Customers" },
  { key: "orders", label: "Take Order", icon: ShoppingBag, source: "Take Order Customers" },
  { key: "bills", label: "Billing", icon: FileText, source: "Billing Customers" }
];

const SOURCE_LABELS = {
  users: "Registered Users",
  loans: "Loan Customers",
  orders: "Take Order Customers",
  bills: "Billing Customers"
};

export default function UserDetails() {
  const { state } = useLocation();
  const customer = state?.customer;
  const [activeTab, setActiveTab] = useState("overview");
  const [loanData, setLoanData] = useState({ key: "", loans: [], error: "" });

  useEffect(() => {
    let active = true;
    const loanCustomerIds = getLoanCustomerIds(customer);
    const key = loanCustomerIds.join(",");
    if (!key) return () => { active = false; };

    Promise.all(loanCustomerIds.map(async (id) => {
      const { data } = await api.get(`/customers/${id}/loans`);
      if (!Array.isArray(data)) throw new Error("The server returned an invalid customer loan list.");
      return data;
    }))
      .then((loanLists) => {
        if (active) setLoanData({ key, loans: loanLists.flat(), error: "" });
      })
      .catch((error) => {
        console.error("Failed to load customer loan summary:", error);
        if (active) {
          setLoanData({
            key,
            loans: [],
            error: error.response?.data?.message || error.message || "Could not load this customer's loan summary."
          });
        }
      });

    return () => { active = false; };
  }, [customer]);

  if (!customer) {
    return (
      <section className="mx-auto max-w-3xl space-y-4 p-2">
        <Link to="/admin/users/management" className="inline-flex items-center gap-2 text-sm font-bold text-[#087768] hover:underline">
          <ArrowLeft size={17} aria-hidden="true" /> Back to Users Management
        </Link>
        <div role="alert" className="rounded-2xl border border-amber-200 bg-amber-50 p-5 text-sm text-amber-800">
          Customer details are not available. Return to Users Management and select the customer again.
        </div>
      </section>
    );
  }

  const loanCustomerIds = getLoanCustomerIds(customer);
  const loanKey = loanCustomerIds.join(",");
  const currentLoanData = loanData.key === loanKey ? loanData : null;
  const loans = currentLoanData?.loans || [];
  const loanLoading = Boolean(loanKey && !currentLoanData);
  const loanError = currentLoanData?.error || "";
  const loanSummary = getLoanCustomerSummary(loans);
  const customerBills = (customer.sources?.bills?.bills || [])
    .filter((bill) => billBelongsToCustomer(bill, customer));
  const overdueLoans = loans.filter((loan) => isLoanOverdue(loan)).length;
  const cardValue = (value) => loanLoading ? "Loading..." : loanError ? "Unavailable" : value;
  const orderSummary = customer.sources?.orders;
  const billingSummary = customerBills.reduce((summary, bill) => {
    summary.totalAmount += Number(bill.totalAmount) || 0;
    summary.paidAmount += Number(bill.paidAmount) || 0;
    summary.balanceDue += Number(bill.balanceDue) || 0;
    if (Number(bill.balanceDue) <= 0) summary.paidCount += 1;
    return summary;
  }, { totalAmount: 0, paidAmount: 0, balanceDue: 0, paidCount: 0 });
  const isLoanSummary = activeTab === "overview" || activeTab === "loans";
  const summaryTitle = activeTab === "orders"
    ? "Take Order Summary"
    : activeTab === "bills"
      ? "Billing Summary"
      : "Loan Summary";
  const summaryCards = activeTab === "orders"
    ? [
      {
        label: "Total Order Amount",
        value: formatCurrency(orderSummary?.totalAmount || 0),
        detail: "Total value of take orders",
        icon: CircleDollarSign,
        color: "emerald"
      },
      {
        label: "Total Paid",
        value: formatCurrency(orderSummary?.paidAmount || 0),
        detail: "Paid toward take orders",
        icon: CircleCheck,
        color: "sky"
      },
      {
        label: "Balance Due",
        value: formatCurrency(orderSummary?.balanceDue || 0),
        detail: "Outstanding order balance",
        icon: Clock3,
        color: "amber"
      },
      {
        label: "Completed Orders",
        value: (orderSummary?.completedCount || 0).toLocaleString("en-IN"),
        detail: "Completed take orders",
        icon: CircleCheck,
        color: "rose"
      }
    ]
    : activeTab === "bills"
      ? [
        {
          label: "Total Billed",
          value: formatCurrency(billingSummary?.totalAmount || 0),
          detail: "Total linked invoice value",
          icon: CircleDollarSign,
          color: "emerald"
        },
        {
          label: "Total Paid",
          value: formatCurrency(billingSummary?.paidAmount || 0),
          detail: "Paid on linked invoices",
          icon: CircleCheck,
          color: "sky"
        },
        {
          label: "Balance Due",
          value: formatCurrency(billingSummary?.balanceDue || 0),
          detail: "Outstanding invoice balance",
          icon: Clock3,
          color: "amber"
        },
        {
          label: "Paid Bills",
          value: (billingSummary?.paidCount || 0).toLocaleString("en-IN"),
          detail: "Fully paid linked invoices",
          icon: CircleCheck,
          color: "rose"
        }
      ]
      : [
        {
          label: "Total Paid",
          value: cardValue(formatCurrency(loanSummary.amountPaidCents / 100)),
          detail: "Recorded loan repayments",
          icon: CircleDollarSign,
          color: "emerald"
        },
        {
          label: "Loan Pending",
          value: cardValue(formatCurrency(loanSummary.pendingAmountCents / 100)),
          detail: "Outstanding loan principal",
          icon: Clock3,
          color: "amber"
        },
        {
          label: "Overdue",
          value: cardValue(overdueLoans.toLocaleString("en-IN")),
          detail: "Loans past maturity and grace period",
          icon: TriangleAlert,
          color: "rose"
        },
        {
          label: "Completed",
          value: cardValue(loanSummary.completedLoans.toLocaleString("en-IN")),
          detail: "Completed or released loans",
          icon: CircleCheck,
          color: "sky"
        }
      ];

  return (
    <section className="mx-auto max-w-7xl space-y-5 p-2">
      <header className="flex flex-wrap items-center gap-4 rounded-2xl bg-gradient-to-r from-[#063f36] via-[#075348] to-[#0b6b5b] px-5 py-6 text-white shadow-lg sm:px-7">
        <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-white/10 text-emerald-100">
          <UserRound size={28} aria-hidden="true" />
        </span>
        <div className="min-w-0">
          <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-emerald-200">Customer details</p>
          <h1 className="mt-1 truncate text-2xl font-black sm:text-3xl">{customer.name || "Customer"}</h1>
          <p className="mt-1 text-sm text-white/75">A combined view of this customer across the management system.</p>
        </div>
        <Link
          to="/admin/users/management"
          className="inline-flex shrink-0 items-center gap-2 rounded-xl border border-white/20 bg-white/10 px-4 py-2.5 text-sm font-bold text-white transition hover:bg-white/20 sm:ml-auto"
        >
          <ArrowLeft size={17} aria-hidden="true" /> Back
        </Link>
      </header>

      <section aria-label={`${summaryTitle} for ${customer.name || "customer"}`}>
        <div className="mb-3">
          <h2 className="text-lg font-extrabold text-slate-900">{summaryTitle}</h2>
          <p className="text-xs text-slate-500">Amounts update to match the selected customer tab.</p>
        </div>
        {isLoanSummary && loanError && (
          <p role="alert" className="mb-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
            Loan summary unavailable: {loanError}
          </p>
        )}
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {summaryCards.map((card) => <SummaryCard key={card.label} {...card} />)}
        </div>
      </section>

      <div className="grid gap-4 lg:grid-cols-[240px_minmax(0,1fr)]">
        <nav
          aria-label="Customer details sections"
          role="tablist"
          aria-orientation="vertical"
          className="flex gap-2 overflow-x-auto rounded-2xl border border-slate-200 bg-white p-2 shadow-sm lg:flex-col lg:overflow-visible"
        >
          {TABS.map((tab) => {
            const Icon = tab.icon;
            const selected = activeTab === tab.key;
            const count = !tab.source
              ? null
              : tab.key === "loans"
                ? loanLoading ? "…" : loanError ? "!" : loans.length
                : tab.key === "bills"
                  ? customerBills.length
                : customer.sources?.[tab.key]?.count || 0;
            return (
              <button
                key={tab.key}
                type="button"
                role="tab"
                id={`customer-tab-${tab.key}`}
                aria-selected={selected}
                aria-controls="customer-details-panel"
                onClick={() => setActiveTab(tab.key)}
                className={`flex shrink-0 items-center gap-3 rounded-xl px-3 py-3 text-left text-sm font-semibold transition lg:w-full ${
                  selected
                    ? "bg-[#075348] text-white shadow-sm"
                    : "text-slate-600 hover:bg-emerald-50 hover:text-[#075348]"
                }`}
              >
                <Icon size={18} className="shrink-0" aria-hidden="true" />
                <span className="flex-1">{tab.label}</span>
                {count !== null && (
                  <span className={`rounded-full px-2 py-0.5 text-xs ${selected ? "bg-white/15 text-white" : "bg-slate-100 text-slate-500"}`}>
                    {count}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <section
          id="customer-details-panel"
          role="tabpanel"
          aria-labelledby={`customer-tab-${activeTab}`}
          className="min-w-0 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6"
        >
          {activeTab === "overview" ? (
            <Overview customer={customer} />
          ) : activeTab === "loans" ? (
            <CustomerLoanHistory loans={loans} loading={loanLoading} error={loanError} />
          ) : activeTab === "orders" ? (
            <CustomerTakeOrderHistory orders={customer.sources?.orders?.orders || []} />
          ) : activeTab === "bills" ? (
            <CustomerBillingHistory bills={customerBills} />
          ) : (
            <SourceDetails source={activeTab} details={customer.sources?.[activeTab]} />
          )}
        </section>
      </div>
    </section>
  );
}

function getLoanCustomerIds(customer) {
  const loanSource = customer?.sources?.loans;
  const ids = Array.isArray(loanSource?.customerIds) ? loanSource.customerIds : [];
  if (ids.length) return [...new Set(ids.map(String).filter(Boolean))];
  const match = String(loanSource?.to || "").match(/\/admin\/loans\/customers\/([^/]+)$/);
  return match ? [match[1]] : [];
}

function SummaryCard({ label, value, detail, icon: Icon, color }) {
  const colorStyles = {
    emerald: {
      card: { backgroundColor: "#123B32", borderColor: "#2C6A55" },
      icon: { backgroundColor: "#006D50", color: "#FFFFFF" },
      accent: "#6EE7B7"
    },
    amber: {
      card: { backgroundColor: "#3D3019", borderColor: "#8B6D2E" },
      icon: { background: "linear-gradient(145deg, #F7C84B, #B87500)", color: "#FFFFFF" },
      accent: "#FCD36B"
    },
    rose: {
      card: { backgroundColor: "#482A24", borderColor: "#9A533D" },
      icon: { backgroundColor: "#9A533D", color: "#FFFFFF" },
      accent: "#FDBA9A"
    },
    sky: {
      card: { backgroundColor: "#14324A", borderColor: "#35719A" },
      icon: { backgroundColor: "#006D50", color: "#FFFFFF" },
      accent: "#7DD3FC"
    }
  };
  const theme = colorStyles[color] || colorStyles.emerald;
  return (
    <article
      style={theme.card}
      className="relative flex min-h-[128px] min-w-0 items-center gap-3 overflow-hidden rounded-2xl border p-4 shadow-[0_8px_24px_rgba(30,41,59,0.12)]"
    >
      <span style={theme.icon} className="z-10 flex h-12 w-12 shrink-0 items-center justify-center rounded-xl shadow-md">
        <Icon size={22} aria-hidden="true" />
      </span>
      <div className="relative z-10 min-w-0 flex-1 pr-5">
        <h2 className="text-sm font-bold leading-snug text-slate-200">{label}</h2>
        <p className="mt-1 break-words text-2xl font-black leading-tight tracking-tight text-white" title={value}>{value}</p>
        <p className="mt-1 text-[11px] font-semibold leading-snug text-emerald-200">{detail}</p>
      </div>
      <span aria-hidden="true" className="absolute right-2 top-2 flex h-7 w-7 items-center justify-center rounded-full border border-black/5 bg-white/70 text-sm text-slate-700 shadow-sm">
        <ArrowUpRight size={15} />
      </span>
      <span aria-hidden="true" style={{ color: theme.accent }} className="absolute bottom-0 right-0 flex h-7 items-end gap-1 opacity-70">
        {[10, 16, 13, 22].map((height, index) => (
          <span key={index} className="w-1.5 rounded-t-sm bg-current" style={{ height: `${height}px` }} />
        ))}
      </span>
    </article>
  );
}

function CustomerLoanHistory({ loans, loading, error }) {
  return (
    <div className="space-y-4">
      <header className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <p className="text-xs font-bold uppercase tracking-[0.16em] text-[#087768]">Loan history</p>
          <h2 className="mt-1 text-xl font-black text-slate-900">Customer Loans</h2>
        </div>
        <p className="text-sm font-semibold text-slate-500">
          {loading ? "Loading loans..." : `${loans.length} loan${loans.length === 1 ? "" : "s"}`}
        </p>
      </header>

      {error && (
        <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
          Could not load this customer's loans: {error}
        </p>
      )}

      {loading ? (
        <p className="rounded-xl border border-slate-200 bg-slate-50 p-6 text-center text-sm text-slate-500">Loading loan records...</p>
      ) : !error && loans.length === 0 ? (
        <p className="rounded-xl border border-slate-200 bg-slate-50 p-6 text-center text-sm text-slate-500">No loans found for this customer.</p>
      ) : !error && (
        <div className="overflow-x-auto rounded-xl border border-slate-200">
          <table className="w-full min-w-[920px] text-left text-sm">
            <thead className="bg-gradient-to-r from-[#07564B] via-[#064A41] to-[#043D37] text-xs font-bold uppercase tracking-wide text-white">
              <tr>
                <th className="px-4 py-3">Loan</th>
                <th className="px-4 py-3 text-right">Principal</th>
                <th className="px-4 py-3 text-right">Paid</th>
                <th className="px-4 py-3 text-right">Balance</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Maturity</th>
                <th className="px-4 py-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loans.map((loan) => (
                <tr key={loan.id} className="hover:bg-emerald-50/30">
                  <td className="px-4 py-3">
                    <p className="font-bold text-slate-800">{loan.loan_number || `Loan #${loan.id}`}</p>
                    <p className="mt-0.5 text-xs text-slate-500">{loan.manual_bill_no || loan.gold_pledge_number || "—"}</p>
                  </td>
                  <td className="px-4 py-3 text-right font-medium text-slate-700">{formatCurrency(loan.principal_amount || 0)}</td>
                  <td className="px-4 py-3 text-right font-medium text-emerald-700">{formatCurrency(loan.amount_paid || 0)}</td>
                  <td className="px-4 py-3 text-right font-medium text-rose-700">
                    {formatCurrency(loan.outstanding_principal ?? loan.principal_amount ?? 0)}
                  </td>
                  <td className="px-4 py-3">
                    <span className="inline-flex rounded-full bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-700">
                      {loan.release_status === "Released" ? "Completed" : loan.loan_status || "Unknown"}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-slate-600">{formatDate(loan.maturity_date)}</td>
                  <td className="px-4 py-3 text-right">
                    {loan.id ? (
                      <Link
                        to={`/admin/loans/details/${encodeURIComponent(String(loan.id))}`}
                        className="inline-flex items-center gap-1 rounded-lg px-2.5 py-2 text-xs font-bold text-[#087768] hover:bg-emerald-50"
                      >
                        <Eye size={15} aria-hidden="true" /> View
                      </Link>
                    ) : "—"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function CustomerTakeOrderHistory({ orders }) {
  return (
    <div className="space-y-4">
      <header className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <p className="text-xs font-bold uppercase tracking-[0.16em] text-[#087768]">Take order history</p>
          <h2 className="mt-1 text-xl font-black text-slate-900">Customer Take Orders</h2>
        </div>
        <p className="text-sm font-semibold text-slate-500">
          {orders.length} order{orders.length === 1 ? "" : "s"}
        </p>
      </header>

      {orders.length === 0 ? (
        <p className="rounded-xl border border-slate-200 bg-slate-50 p-6 text-center text-sm text-slate-500">
          No take orders found for this customer.
        </p>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-slate-200">
          <table className="w-full min-w-[820px] text-left text-sm">
            <thead className="bg-gradient-to-r from-[#07564B] via-[#064A41] to-[#043D37] text-xs font-bold uppercase tracking-wide text-white">
              <tr>
                <th className="px-4 py-3">Order</th>
                <th className="px-4 py-3">Date</th>
                <th className="px-4 py-3 text-right">Total</th>
                <th className="px-4 py-3 text-right">Paid</th>
                <th className="px-4 py-3 text-right">Balance Due</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {orders.map((order, index) => (
                <tr key={order.id ?? `${order.record}-${index}`} className="hover:bg-emerald-50/30">
                  <td className="px-4 py-3 font-bold text-slate-800">{order.record || `Order #${order.id ?? "—"}`}</td>
                  <td className="px-4 py-3 text-slate-600">{formatDate(order.date)}</td>
                  <td className="px-4 py-3 text-right font-medium text-slate-700">{formatCurrency(order.totalAmount || 0)}</td>
                  <td className="px-4 py-3 text-right font-medium text-emerald-700">{formatCurrency(order.paidAmount || 0)}</td>
                  <td className="px-4 py-3 text-right font-medium text-rose-700">{formatCurrency(order.balanceDue || 0)}</td>
                  <td className="px-4 py-3">
                    <span className="inline-flex rounded-full bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-700">
                      {order.status || "Order Placed"}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-right">
                    <Link
                      to={order.to || "/admin/tackAllOrders"}
                      className="inline-flex items-center gap-1 rounded-lg px-2.5 py-2 text-xs font-bold text-[#087768] hover:bg-emerald-50"
                    >
                      <Eye size={15} aria-hidden="true" /> View
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function CustomerBillingHistory({ bills }) {
  return (
    <div className="space-y-4">
      <header className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <p className="text-xs font-bold uppercase tracking-[0.16em] text-[#087768]">Billing history</p>
          <h2 className="mt-1 text-xl font-black text-slate-900">Customer Bills</h2>
        </div>
        <p className="text-sm font-semibold text-slate-500">
          {bills.length} invoice{bills.length === 1 ? "" : "s"}
        </p>
      </header>

      {bills.length === 0 ? (
        <p className="rounded-xl border border-slate-200 bg-slate-50 p-6 text-center text-sm text-slate-500">
          No bills found for this customer.
        </p>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-slate-200">
          <table className="w-full min-w-[900px] text-left text-sm">
            <thead className="bg-gradient-to-r from-[#07564B] via-[#064A41] to-[#043D37] text-xs font-bold uppercase tracking-wide text-white">
              <tr>
                <th className="px-4 py-3">Invoice</th>
                <th className="px-4 py-3">Date</th>
                <th className="px-4 py-3">Payment Type</th>
                <th className="px-4 py-3 text-right">Total</th>
                <th className="px-4 py-3 text-right">Paid</th>
                <th className="px-4 py-3 text-right">Balance Due</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {bills.map((bill, index) => (
                <tr key={bill.id ?? `${bill.record}-${index}`} className="hover:bg-emerald-50/30">
                  <td className="px-4 py-3 font-bold text-slate-800">{bill.record || `Bill #${bill.id ?? "—"}`}</td>
                  <td className="px-4 py-3 text-slate-600">{formatDate(bill.date)}</td>
                  <td className="px-4 py-3 text-slate-600">{bill.paymentType || "Full Payment"}</td>
                  <td className="px-4 py-3 text-right font-medium text-slate-700">{formatCurrency(bill.totalAmount || 0)}</td>
                  <td className="px-4 py-3 text-right font-medium text-emerald-700">{formatCurrency(bill.paidAmount || 0)}</td>
                  <td className="px-4 py-3 text-right font-medium text-rose-700">{formatCurrency(bill.balanceDue || 0)}</td>
                  <td className="px-4 py-3">
                    <span className="inline-flex rounded-full bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-700">
                      {bill.status || "Payment status unavailable"}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-right">
                    <Link
                      to={bill.to || "/admin/billings"}
                      className="inline-flex items-center gap-1 rounded-lg px-2.5 py-2 text-xs font-bold text-[#087768] hover:bg-emerald-50"
                    >
                      <Eye size={15} aria-hidden="true" /> View
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function Overview({ customer }) {
  return (
    <div className="space-y-6">
      <div>
        <p className="text-xs font-bold uppercase tracking-[0.16em] text-[#087768]">Customer overview</p>
        <h2 className="mt-1 text-xl font-black text-slate-900">Contact information</h2>
        <p className="mt-1 text-sm text-slate-500">Latest activity: {formatDate(customer.date)}</p>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <article className="rounded-xl border border-slate-200 bg-slate-50 p-4">
          <p className="text-xs font-bold uppercase tracking-wide text-slate-500">Phone</p>
          <p className="mt-2 flex items-center gap-2 break-all text-sm font-semibold text-slate-800">
            <Phone size={16} className="shrink-0 text-[#087768]" aria-hidden="true" />
            {customer.phone || "Phone number not available"}
          </p>
        </article>
        <article className="rounded-xl border border-slate-200 bg-slate-50 p-4">
          <p className="text-xs font-bold uppercase tracking-wide text-slate-500">Email</p>
          <p className="mt-2 flex items-center gap-2 break-all text-sm font-semibold text-slate-800">
            <Mail size={16} className="shrink-0 text-[#087768]" aria-hidden="true" />
            {customer.email || "Email not available"}
          </p>
        </article>
      </div>

      {customer.sources?.users?.userAudit?.length > 0 && (
        <div>
          <h3 className="font-bold text-slate-800">Account audit</h3>
          <div className="mt-3 space-y-3">
            {customer.sources.users.userAudit.map((account) => (
              <article key={account.record} className="rounded-xl border border-slate-200 bg-slate-50 p-4">
                <p className="text-sm font-semibold text-slate-800">{account.record}</p>
                <div className="mt-3 grid gap-3 sm:grid-cols-2">
                  <div className="min-w-0">
                    <p className="text-xs font-bold uppercase tracking-wide text-slate-500">Created by user ID</p>
                    <p className="mt-1 break-all text-sm text-slate-700">{account.createdBy || "—"}</p>
                  </div>
                  <div className="min-w-0">
                    <p className="text-xs font-bold uppercase tracking-wide text-slate-500">Updated by user ID</p>
                    <p className="mt-1 break-all text-sm text-slate-700">{account.updatedBy || "—"}</p>
                  </div>
                </div>
              </article>
            ))}
          </div>
        </div>
      )}

      <div>
        <h3 className="font-bold text-slate-800">Connected records</h3>
        <div className="mt-3 flex flex-wrap gap-2">
          {Object.entries(customer.sources || {}).map(([source, details]) => (
            <span key={source} className="rounded-full bg-emerald-50 px-3 py-1.5 text-xs font-bold text-[#087768]">
              {SOURCE_LABELS[source] || source} · {details.count}
            </span>
          ))}
          {Object.keys(customer.sources || {}).length === 0 && (
            <p className="text-sm text-slate-500">No linked records are available.</p>
          )}
        </div>
      </div>
    </div>
  );
}

function SourceDetails({ source, details }) {
  const sourceLabel = SOURCE_LABELS[source] || source;
  if (!details) {
    return (
      <div className="py-4">
        <p className="text-xs font-bold uppercase tracking-[0.16em] text-[#087768]">{sourceLabel}</p>
        <h2 className="mt-1 text-xl font-black text-slate-900">No linked records</h2>
        <p className="mt-2 text-sm text-slate-500">This customer has no records in this section.</p>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-xs font-bold uppercase tracking-[0.16em] text-[#087768]">{sourceLabel}</p>
          <h2 className="mt-1 text-xl font-black text-slate-900">
            {details.count} record{details.count === 1 ? "" : "s"}
          </h2>
        </div>
        <Link
          to={details.to}
          className="inline-flex items-center gap-1 rounded-lg px-3 py-2 text-xs font-bold text-[#087768] transition hover:bg-emerald-50"
        >
          Open records <ArrowUpRight size={14} aria-hidden="true" />
        </Link>
      </div>
      {details.status?.length > 0 && (
        <div>
          <h3 className="text-xs font-bold uppercase tracking-wide text-slate-500">Status</h3>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {details.status.map((status) => (
              <span key={status} className="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-700">
                {status}
              </span>
            ))}
          </div>
        </div>
      )}
      {details.records?.length > 0 && (
        <div>
          <h3 className="text-xs font-bold uppercase tracking-wide text-slate-500">Record references</h3>
          <ul className="mt-2 divide-y divide-slate-100 rounded-xl border border-slate-200">
            {details.records.map((record, index) => (
              <li key={`${record}-${index}`} className="px-4 py-3 text-sm font-medium text-slate-700">{record}</li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

function formatDate(value) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : date.toLocaleDateString("en-IN");
}

function billBelongsToCustomer(bill, customer) {
  const customerPhone = normalizePhone(customer.phone);
  const billPhone = normalizePhone(bill.customerPhone);
  const customerEmail = String(customer.email || "").trim().toLowerCase();
  const billEmail = String(bill.customerEmail || "").trim().toLowerCase();

  return Boolean(
    (customerPhone && billPhone && customerPhone === billPhone)
    || (customerEmail && billEmail && customerEmail === billEmail)
  );
}

function normalizePhone(value) {
  const digits = String(value || "").replace(/\D/g, "");
  if (digits.length === 12 && digits.startsWith("91")) return digits.slice(2);
  if (digits.length === 11 && digits.startsWith("0")) return digits.slice(1);
  return digits;
}
