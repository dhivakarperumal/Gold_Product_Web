import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { FiArrowLeft, FiCalendar, FiPrinter, FiUser } from "react-icons/fi";
import { toast } from "react-hot-toast";
import api, { getPrivateFile } from "../../api";
import { printLoanAgreement } from "./loanPrint";
import { formatCurrency as money } from "../../utils/currency";
import PageLoadingSkeleton from "../../Components/CommenComponents/PageLoadingSkeleton.jsx";

const rateText = (value) => {
  if (value == null || value === "") return "—";
  const rate = Number(value);
  return Number.isFinite(rate) ? rate.toFixed(2) : "—";
};
const dateText = (value) => value ? new Date(value).toLocaleDateString("en-IN") : "—";
const scheduleDateText = (value) => {
  const [year, month, day] = String(value || "").slice(0, 10).split("-");
  return year && month && day ? `${day}-${month}-${year}` : "—";
};

function daysBetween(start, end) {
  const startDate = String(start || "").slice(0, 10);
  const endDate = String(end || "").slice(0, 10);
  const startTime = Date.parse(`${startDate}T00:00:00Z`);
  const endTime = Date.parse(`${endDate}T00:00:00Z`);
  if (!Number.isFinite(startTime) || !Number.isFinite(endTime) || endTime < startTime) return null;
  return Math.round((endTime - startTime) / 86400000);
}

function Detail({ label, value }) {
  return <div className="rounded-lg bg-slate-50 p-3"><p className="text-xs text-slate-500">{label}</p><p className="mt-1 break-words text-sm font-semibold text-slate-800">{value || "—"}</p></div>;
}

function statusStyle(status) {
  if (status === "Paid") return "bg-emerald-50 text-emerald-700";
  if (status === "Partially Paid") return "bg-amber-50 text-amber-800";
  if (status === "Overdue") return "bg-rose-50 text-rose-700";
  return "bg-slate-100 text-slate-600";
}

export default function LoanDetails() {
  const { id } = useParams();
  const [loan, setLoan] = useState(null);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState("customer");
  const [goldImage, setGoldImage] = useState(null);
  const [scheduleResult, setScheduleResult] = useState(null);
  const scheduleData = scheduleResult?.loanId === id ? scheduleResult.data : null;
  const scheduleError = scheduleResult?.loanId === id ? scheduleResult.error : "";
  const scheduleLoading = scheduleResult?.loanId !== id;

  useEffect(() => {
    let active = true;
    api.get(`/loans/${id}`)
      .then(({ data }) => { if (active) setLoan(data); })
      .catch((error) => {
        console.error("Failed to load loan details:", error);
        if (active) toast.error(error.response?.data?.message || "Could not load loan details.");
      })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [id]);

  useEffect(() => {
    let active = true;
    api.get(`/loans/${id}/installment-schedule`)
      .then(({ data }) => { if (active) setScheduleResult({ loanId: id, data, error: "" }); })
      .catch((error) => {
        console.error("Failed to load loan installment schedule:", error);
        if (active) setScheduleResult({
          loanId: id,
          data: null,
          error: error.response?.data?.message || "Could not load the installment schedule."
        });
      });
    return () => { active = false; };
  }, [id]);

  useEffect(() => {
    if (!loan?.gold_image_url) return undefined;
    let active = true;
    let objectUrl = "";
    getPrivateFile(loan.gold_image_url, { responseType: "blob" })
      .then(({ data }) => {
        if (!active) return;
        objectUrl = URL.createObjectURL(data);
        setGoldImage({ reference: loan.gold_image_url, url: objectUrl });
      })
      .catch((error) => {
        console.error("Failed to load pledged gold image:", error);
        if (active) toast.error(error.response?.data?.message || "Could not load the gold image.");
      });
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [loan?.gold_image_url]);

  const goldImageUrl = goldImage && goldImage.reference === loan?.gold_image_url ? goldImage.url : "";

  if (loading) return <PageLoadingSkeleton label="Loading loan details" />;
  if (!loan) return <main className="p-6"><p className="text-slate-600">Loan not found.</p><Link to="/admin/loans/allloans" className="mt-3 inline-block text-sm font-semibold text-[#008577]">Back to all loans</Link></main>;

  const isAwaitingGoldRelease = loan.release_status === "Pending Release"
    && Number(loan.outstanding_principal ?? loan.principal_amount) === 0;
  const displayLoanStatus = loan.release_status === "Released"
    ? "Completed · Gold Released"
    : isAwaitingGoldRelease
      ? "Paid · Awaiting Gold Release"
      : loan.loan_status;
  const interestStartDate = loan.interest_calculation_start_date || loan.loan_date;
  const interestTermDays = daysBetween(interestStartDate, loan.maturity_date);
  const tabs = [
    { id: "customer", label: "Customer" },
    { id: "pledged", label: "Pledged Jewellery & Loan" },
    ...(loan.gold_image_url ? [{ id: "image", label: "Pledged Gold Image" }] : []),
    { id: "contract", label: "Contract Terms" },
    { id: "schedule", label: "Month-wise Breakdown" }
  ];

  return (
    <main className="flex min-h-full flex-col gap-5 px-4 pt-0 pb-1 sm:px-6 sm:pt-0 sm:pb-1">
      <header className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-[#003B3B] p-4 text-white shadow-sm">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <Link to="/admin/loans/allloans" className="inline-flex min-h-8 items-center gap-1.5 rounded-lg border border-white/20 bg-white/10 px-3 py-1.5 text-sm font-semibold text-white transition hover:bg-white/20 focus:outline-none focus:ring-4 focus:ring-white/20"><FiArrowLeft /> All Loans</Link>
            <p className="text-[11px] font-semibold uppercase tracking-widest text-emerald-100">Gold Loan</p>
          </div>
          <div className="mt-1 flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <h1 className="text-xl font-extrabold">{loan.loan_number}</h1>
            <p className="text-sm text-white/75">Created {dateText(loan.created_at)}</p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="rounded-full bg-white/15 px-3 py-1.5 text-sm font-bold">{displayLoanStatus}</span>
          <button type="button" onClick={() => printLoanAgreement(loan.id)} className="inline-flex min-h-9 items-center gap-2 rounded-xl border border-white/20 bg-white/10 px-3.5 py-2 text-sm font-bold text-white transition hover:bg-white/20 focus:outline-none focus:ring-4 focus:ring-white/20">
            <FiPrinter /> Print / Download PDF
          </button>
        </div>
      </header>

      <div className="grid items-start gap-4 md:grid-cols-[220px_minmax(0,1fr)]">
        <nav aria-label="Loan details sections" role="tablist" className="flex gap-2 overflow-x-auto rounded-xl border border-slate-200 bg-white p-2 shadow-sm md:sticky md:top-4 md:flex-col md:self-start md:overflow-visible">
          <p className="hidden px-3 pb-1 pt-2 text-[10px] font-extrabold uppercase tracking-[0.16em] text-slate-400 md:block">Loan details</p>
          {tabs.map(({ id: tabId, label }) => (
            <button
              key={tabId}
              id={`loan-details-tab-${tabId}`}
              type="button"
              role="tab"
              aria-selected={activeTab === tabId}
              aria-controls="loan-details-tab-panel"
              onClick={() => setActiveTab(tabId)}
              className={`min-h-10 shrink-0 rounded-lg px-3 py-2.5 text-left text-sm font-semibold transition md:w-full ${activeTab === tabId
                ? "bg-[#003B3B] text-white shadow-sm"
                : "text-slate-600 hover:bg-emerald-50 hover:text-[#003B3B]"
                }`}
            >
              {label}
            </button>
          ))}
        </nav>

        <div
          id="loan-details-tab-panel"
          role="tabpanel"
          aria-labelledby={`loan-details-tab-${activeTab}`}
          tabIndex={0}
          key={`${id}-${activeTab}`}
          className="min-w-0 pr-1"
        >
      {activeTab === "customer" && (
      <section className="rounded-xl border border-slate-100 bg-white p-5 shadow-sm">
        <h2 className="mb-4 flex items-center gap-2 font-bold text-[#003B3B]"><FiUser /> Customer</h2>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Detail label="Customer ID" value={loan.customer_code || loan.customer_id} />
          <Detail label="Full Name" value={loan.customer_name} />
          <Detail label="Mobile" value={loan.customer_mobile} />
          <Detail label="KYC Status" value={loan.customer_kyc_status} />
          <div className="sm:col-span-2 lg:col-span-4"><Detail label="Address" value={[loan.customer_address, loan.customer_city, loan.customer_district].filter(Boolean).join(", ")} /></div>
        </div>
      </section>
      )}

      {activeTab === "pledged" && (
      <section className="rounded-xl border border-slate-100 bg-white p-5 shadow-sm">
        <h2 className="mb-4 font-bold text-[#003B3B]">Pledged Jewellery & Loan Amount</h2>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Detail label="Gold Pledge Number" value={loan.gold_pledge_number} />
          <Detail label="Jewellery Type" value={loan.jewellery_type} />
          <Detail label="Metal Type" value={loan.metal_type || "Gold"} />
          <Detail label={`${loan.metal_type || "Gold"} Purity / Quality`} value={loan.gold_purity} />
          <Detail label="Gross Weight" value={`${loan.gross_weight} ${loan.rate_unit === "carat" ? "ct" : "g"}`} />
          <Detail label="Stone Weight" value={`${loan.stone_weight} ${loan.rate_unit === "carat" ? "ct" : "g"}`} />
          <Detail label={`Net ${loan.metal_type || "Gold"} Weight`} value={`${loan.net_gold_weight} ${loan.rate_unit === "carat" ? "ct" : "g"}`} />
          <Detail label={`${loan.metal_type || "Gold"} Valuation`} value={money(loan.gold_valuation)} />
          {loan.gold_rate_per_gram != null && <Detail label="Applied Rate Snapshot" value={`${money(loan.gold_rate_per_gram)} / ${loan.rate_unit === "carat" ? "carat" : "g"}`} />}
          {loan.gold_rate_date && <Detail label="Rate Date" value={dateText(loan.gold_rate_date)} />}
          <Detail label="Loan Amount" value={money(loan.principal_amount)} />
          <Detail label="Current Principal Balance" value={money(loan.outstanding_principal ?? loan.principal_amount)} />
        </div>
      </section>
      )}
      {activeTab === "image" && loan.gold_image_url && (
        <section className="rounded-xl border border-slate-100 bg-white p-5 shadow-sm">
          <h2 className="mb-3 font-bold text-[#003B3B]">Pledged Gold Image</h2>
          {goldImageUrl
            ? <img src={goldImageUrl} alt={`Pledged ${loan.jewellery_type}`} className="max-h-96 w-auto rounded-lg border border-slate-200 object-contain" />
            : <p role="status" className="text-sm text-slate-500">Loading pledged gold image...</p>}
        </section>
      )}

      {activeTab === "contract" && (
      <section className="rounded-xl border border-slate-100 bg-white p-5 shadow-sm">
        <h2 className="mb-4 flex items-center gap-2 font-bold text-[#003B3B]"><FiCalendar /> Contract Terms</h2>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Detail label="Interest Calculation Period" value={`${dateText(interestStartDate)} to ${dateText(loan.maturity_date)}`} />
          <Detail label="Interest Term Length" value={interestTermDays == null ? "—" : `${interestTermDays} days`} />
          <Detail label="Interest Type" value={String(loan.interest_type || "").replaceAll("_", " ")} />
          <Detail label="Interest Rate" value={`${rateText(loan.interest_rate)}% / ${String(loan.interest_frequency || "").replaceAll("_", " ")}`} />
          {loan.custom_period_days != null && <Detail label="Custom Interest Period" value={`${loan.custom_period_days} days`} />}
          <Detail label="Calculation Start" value={dateText(loan.interest_calculation_start_date)} />
          <Detail
            label="First-Month Interest Status"
            value={Number(loan.waive_first_month_interest)
              ? "Collected · முதல் மாத வட்டி வசூலிக்கப்பட்டது" 
              : "Not collected · முதல் மாத வட்டி வசூலிக்கப்படவில்லை"}
          />
          <Detail label="Day-Count Convention" value={loan.day_count_convention} />
          <Detail label="Compounding Frequency" value={loan.compounding_frequency} />
          <Detail label="Grace Period" value={`${loan.grace_period_days} days`} />
          <Detail label="Interest-Free Period" value={`${loan.interest_free_days} days`} />
          <Detail label="Late Payment Rate" value={loan.late_payment_interest_rate == null ? "Not set" : `${rateText(loan.late_payment_interest_rate)}%`} />
          <Detail label="Processing Fee" value={money(loan.processing_fee)} />
          <Detail label="Other Charges" value={money(loan.other_charges)} />
          <Detail label="Loan Date" value={dateText(loan.loan_date)} />
          <Detail label="Maturity Date" value={dateText(loan.maturity_date)} />
          <Detail label="Payment Frequency" value={loan.payment_frequency} />
          {loan.fixed_interest_amount != null && <Detail label={loan.interest_type === "fixed" ? "Fixed Interest Amount" : "Projected Interest at Maturity"} value={money(loan.fixed_interest_amount)} />}
          {loan.minimum_interest_amount != null && <Detail label="Minimum Interest" value={money(loan.minimum_interest_amount)} />}
          {loan.maximum_interest_amount != null && <Detail label="Maximum Interest" value={money(loan.maximum_interest_amount)} />}
        </div>
        {loan.notes && <div className="mt-3"><Detail label="Notes" value={loan.notes} /></div>}
        {isAwaitingGoldRelease
          ? <Link to={`/admin/loans/completeloan/${loan.id}`} className="mt-4 inline-flex items-center gap-2 rounded-lg bg-amber-50 px-3 py-2 text-sm font-bold text-amber-900 hover:bg-amber-100"><FiCalendar /> Complete loan and release gold</Link>
          : loan.release_status !== "Released" && <Link to={`/admin/loans/loanreniwel/${loan.id}`} className="mt-4 inline-flex items-center gap-2 rounded-lg bg-emerald-50 px-3 py-2 text-sm font-bold text-emerald-800 hover:bg-emerald-100"><FiCalendar /> Review payment and renew loan</Link>}
      </section>
      )}

      {activeTab === "schedule" && (
      <section className="rounded-xl border border-slate-100 bg-white p-5 shadow-sm">
        <div className="mb-4">
          <h2 className="font-bold text-[#003B3B]">Month-wise Loan Breakdown</h2>
          <p className="mt-1 text-sm text-slate-500">Projected monthly balance roll-forward; unpaid interest carries into the next month. Payment statuses and current balances use recorded payment history; actual payment processing is unchanged.</p>
        </div>
        {scheduleLoading ? (
          <p className="py-6 text-sm text-slate-500">Loading installment schedule...</p>
        ) : scheduleError ? (
          <p className="rounded-lg bg-rose-50 p-3 text-sm text-rose-700">{scheduleError}</p>
        ) : scheduleData ? (
          <>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <Detail label="Loan Start Date" value={scheduleDateText(scheduleData.start_date)} />
              <Detail label="Loan End Date" value={scheduleDateText(scheduleData.end_date)} />
              <Detail label="Total Loan Duration" value={`${scheduleData.duration_months} months`} />
              <Detail label="Loan Principal Amount" value={money(scheduleData.principal_amount)} />
              <Detail label="Interest Rate / Frequency" value={`${rateText(scheduleData.interest_rate)}% / ${String(scheduleData.interest_frequency || "").replaceAll("_", " ")}`} />
              <Detail label="Total Interest (Projected)" value={money(scheduleData.total_interest)} />
              <Detail label="Total Payable (Projected)" value={money(scheduleData.total_payable)} />
              <Detail label="Payment Status" value={scheduleData.payment_status} />
            </div>

            <div className="mt-5 overflow-x-auto rounded-lg border border-slate-200">
              <table className="min-w-[1050px] w-full border-collapse text-left text-sm">
                <thead className="bg-slate-50 text-xs font-bold uppercase tracking-wide text-slate-600">
                  <tr>
                    <th className="px-3 py-3">Month</th>
                    <th className="px-3 py-3">Start Date</th>
                    <th className="px-3 py-3">End Date</th>
                    <th className="px-3 py-3 text-right">Opening Balance (₹)</th>
                    <th className="px-3 py-3 text-right">Interest (₹)</th>
                    <th className="px-3 py-3 text-right">Total Payable (₹)</th>
                    <th className="px-3 py-3 text-right">Paid (₹)</th>
                    <th className="px-3 py-3 text-right">Balance After Payment (₹)</th>
                    <th className="px-3 py-3">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {scheduleData.schedule.map((row) => (
                    <tr key={row.month} className="text-slate-700">
                      <td className="px-3 py-3 font-semibold">{row.month}</td>
                      <td className="whitespace-nowrap px-3 py-3">{scheduleDateText(row.start_date)}</td>
                      <td className="whitespace-nowrap px-3 py-3">{scheduleDateText(row.end_date)}</td>
                      <td className="whitespace-nowrap px-3 py-3 text-right">{money(row.principal)}</td>
                      <td className="whitespace-nowrap px-3 py-3 text-right">{money(row.interest)}</td>
                      <td className="whitespace-nowrap px-3 py-3 text-right font-semibold">{money(row.total_payable)}</td>
                      <td className="whitespace-nowrap px-3 py-3 text-right">{money(row.paid_amount)}</td>
                      <td className="whitespace-nowrap px-3 py-3 text-right">{money(row.remaining_balance)}</td>
                      <td className="px-3 py-3"><span className={`whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-bold ${statusStyle(row.status)}`}>{row.status}</span></td>
                    </tr>
                  ))}
                </tbody>
                <tfoot className="border-t-2 border-slate-200 bg-slate-50 font-bold text-slate-800">
                  <tr>
                    <td className="px-3 py-3" colSpan={3}>Summary</td>
                    <td className="whitespace-nowrap px-3 py-3 text-right">{money(scheduleData.total_principal)}</td>
                    <td className="whitespace-nowrap px-3 py-3 text-right">{money(scheduleData.total_interest)}</td>
                    <td className="whitespace-nowrap px-3 py-3 text-right">{money(scheduleData.total_payable)}</td>
                    <td className="whitespace-nowrap px-3 py-3 text-right">{money(scheduleData.total_paid)}</td>
                    <td className="whitespace-nowrap px-3 py-3 text-right">{money(scheduleData.remaining_balance)}</td>
                    <td />
                  </tr>
                </tfoot>
              </table>
            </div>
          </>
        ) : null}
      </section>
      )}
        </div>
      </div>
    </main>
  );
}
