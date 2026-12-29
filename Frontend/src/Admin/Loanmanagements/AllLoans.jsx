import CustomSelect from "../../Components/CustomSelect.jsx";
import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { FiAlertCircle, FiCheck, FiCheckCircle, FiChevronLeft, FiChevronRight, FiCreditCard, FiDownload, FiEdit2, FiEye, FiFileText, FiGrid, FiLayers, FiList, FiPauseCircle, FiPlus, FiPrinter, FiRefreshCw, FiSearch, FiTrash2 } from "react-icons/fi";
import { toast } from "react-hot-toast";
import api from "../../api";
import { printLoanAgreement } from "./loanPrint";
import DateRangeFilter from "../Components/DateRangeFilter";
import { isLoanReviewDue } from "./loanPolicy";
import { formatCurrency } from "../../utils/currency";
import useAdminCachedList, { invalidateAdminListCache } from "../useAdminCachedList";
import LoanStickerPrint from "./LoanStickerPrint";
import { LoanPaymentModal } from "./LoanRenewal";
import { GoldReleaseModal } from "./GoldRelease";

const rateText = (value) => {
  if (value == null || value === "") return "—";
  const rate = Number(value);
  return Number.isFinite(rate) ? rate.toFixed(2) : "—";
};
const maturityInterestAmount = (loan) => {
  const amount = loan.maturity_interest_amount
    ?? (loan.interest_type === "fixed" ? null : loan.fixed_interest_amount);
  return amount == null || !Number.isFinite(Number(amount)) ? null : Number(amount);
};
const interestAmountText = (loan) => {
  const amount = maturityInterestAmount(loan);
  return amount == null ? "—" : formatCurrency(amount);
};
const estimatedOutstandingBalance = (loan) => {
  const principal = Number(loan.outstanding_principal ?? loan.principal_amount);
  const interest = maturityInterestAmount(loan);
  return Number.isFinite(principal) && interest != null ? principal + interest : null;
};
const estimatedOutstandingBalanceText = (loan) => {
  const amount = estimatedOutstandingBalance(loan);
  return amount == null ? "—" : formatCurrency(amount);
};
const dateText = (value) => {
  if (!value) return "—";
  const text = String(value);
  const date = /^\d{4}-\d{2}-\d{2}/.test(text)
    ? new Date(`${text.slice(0, 10)}T00:00:00`)
    : new Date(value);
  return Number.isNaN(date.valueOf()) ? "—" : date.toLocaleDateString("en-IN");
};

const LOAN_EXPORT_COLUMNS = [
  { header: "Loan Number", key: "loan_number", width: 20 },
  { header: "Manual Bill Number", key: "manual_bill_no", width: 20 },
  { header: "Customer Name", key: "customer_name", width: 26 },
  { header: "Customer Code", key: "customer_code", width: 18 },
  { header: "Mobile", key: "customer_mobile", width: 16 },
  { header: "Alternate Mobile", key: "customer_alternate_mobile", width: 18 },
  { header: "Email", key: "customer_email", width: 28 },
  { header: "Address", key: "customer_address", width: 34 },
  { header: "City", key: "customer_city", width: 18 },
  { header: "District", key: "customer_district", width: 18 },
  { header: "State", key: "customer_state", width: 18 },
  { header: "Pincode", key: "customer_pincode", width: 12 },
  { header: "Gender", key: "customer_gender", width: 12 },
  { header: "Occupation", key: "customer_occupation", width: 20 },
  { header: "Date of Birth", key: "customer_date_of_birth", width: 16 },
  { header: "KYC Status", key: "customer_kyc_status", width: 16 },
  { header: "Guarantor Name", key: "guarantor_name", width: 24 },
  { header: "Guarantor Mobile", key: "guarantor_mobile", width: 18 },
  { header: "Guarantor Email", key: "guarantor_email", width: 28 },
  { header: "Guarantor Relationship", key: "guarantor_relationship", width: 24 },
  { header: "Guarantor Address", key: "guarantor_address", width: 34 },
  { header: "Loan Date", key: "loan_date", width: 16 },
  { header: "Maturity Date", key: "maturity_date", width: 16 },
  { header: "Principal Amount", key: "principal_amount", width: 18, number: true, currency: true },
  { header: "Outstanding Principal", key: "outstanding_principal", width: 21, number: true, currency: true },
  { header: "Interest Type", key: "interest_type", width: 16 },
  { header: "Interest Rate (%)", key: "interest_rate", width: 16, number: true },
  { header: "Interest Amount", key: "maturity_interest_amount", width: 18, number: true, currency: true },
  { header: "Estimated Total", key: "estimated_total", width: 18, number: true, currency: true },
  { header: "Interest Frequency", key: "interest_frequency", width: 18 },
  { header: "Payment Frequency", key: "payment_frequency", width: 18 },
  { header: "Metal Type", key: "metal_type", width: 14 },
  { header: "Jewellery Type", key: "jewellery_type", width: 20 },
  { header: "Gold Pledge Number", key: "gold_pledge_number", width: 20 },
  { header: "Gold Purity", key: "gold_purity", width: 14 },
  { header: "Gross Weight", key: "gross_weight", width: 16, number: true },
  { header: "Stone Weight", key: "stone_weight", width: 16, number: true },
  { header: "Net Gold Weight", key: "net_gold_weight", width: 18, number: true },
  { header: "Gold Valuation", key: "gold_valuation", width: 18, number: true, currency: true },
  { header: "Gold Rate per Gram", key: "gold_rate_per_gram", width: 20, number: true, currency: true },
  { header: "Processing Fee", key: "processing_fee", width: 18, number: true, currency: true },
  { header: "Other Charges", key: "other_charges", width: 18, number: true, currency: true },
  { header: "Loan Status", key: "loan_status", width: 16 },
  { header: "Release Status", key: "release_status", width: 18 },
  { header: "Gold Released At", key: "gold_released_at", width: 22 },
  { header: "Gold Released To", key: "gold_released_to", width: 24 },
  { header: "Notes", key: "notes", width: 36 },
  { header: "Pledged Products", key: "pledged_products", width: 36 }
];

async function createLoanWorkbook(loans) {
  const { default: ExcelJS } = await import("exceljs");
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "Gold Shop Loan Management";
  workbook.created = new Date();
  const worksheet = workbook.addWorksheet("Loan Details");
  worksheet.columns = LOAN_EXPORT_COLUMNS;
  worksheet.getRow(1).font = { bold: true, color: { argb: "FFFFFFFF" } };
  worksheet.getRow(1).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF07564B" } };
  loans.forEach((loan) => {
    const row = {};
    LOAN_EXPORT_COLUMNS.forEach(({ key, number }) => {
      let value = loan[key];
      if (key === "manual_bill_no") value = loan.manual_bill_no || loan.manual_bill_number;
      if (key === "outstanding_principal") value = loan.outstanding_principal ?? loan.principal_amount;
      if (key === "maturity_interest_amount") value = maturityInterestAmount(loan);
      if (key === "estimated_total") value = estimatedOutstandingBalance(loan);
      if (number) value = value == null || value === "" || !Number.isFinite(Number(value)) ? null : Number(value);
      if (key === "pledged_products" && value != null && typeof value !== "string") value = JSON.stringify(value);
      row[key] = value ?? "";
    });
    const excelRow = worksheet.addRow(row);
    LOAN_EXPORT_COLUMNS.forEach((column, index) => {
      if (column.currency) excelRow.getCell(index + 1).numFmt = '"₹"#,##0.00;[Red]-"₹"#,##0.00';
    });
  });
  worksheet.views = [{ state: "frozen", ySplit: 1 }];
  worksheet.autoFilter = {
    from: "A1",
    to: `${worksheet.getColumn(LOAN_EXPORT_COLUMNS.length).letter}1`
  };
  return new Blob([await workbook.xlsx.writeBuffer()], {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
  });
}

async function createLoanPdf(loans) {
  const { jsPDF } = await import("jspdf");
  const doc = new jsPDF({ orientation: "landscape", unit: "pt", format: "a4", compress: true });
  const columns = [
    { label: "Loan Number", value: (loan) => loan.loan_number, weight: 1.15 },
    { label: "Bill No.", value: (loan) => loan.manual_bill_no || loan.manual_bill_number || "—", weight: 0.8 },
    { label: "Customer / Code", value: (loan) => `${loan.customer_name || "—"}${loan.customer_code ? ` / ${loan.customer_code}` : ""}`, weight: 1.5 },
    { label: "Mobile", value: (loan) => loan.customer_mobile || "—", weight: 1 },
    { label: "Principal", value: (loan) => loan.principal_amount, currency: true, weight: 1.1 },
    { label: "Interest", value: (loan) => maturityInterestAmount(loan), currency: true, weight: 0.9 },
    { label: "Rate", value: (loan) => `${rateText(loan.interest_rate)}%`, weight: 0.65 },
    { label: "Total (Principal + Interest)", value: (loan) => estimatedOutstandingBalance(loan), currency: true, weight: 1.25 },
    { label: "Maturity", value: (loan) => dateText(loan.maturity_date), weight: 0.9 },
    { label: "Status", value: (loan) => displayStatus(loan), weight: 1.15 }
  ];
  const margin = 28;
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const tableWidth = pageWidth - margin * 2;
  const totalWeight = columns.reduce((sum, column) => sum + column.weight, 0);
  const widths = columns.map((column) => (column.weight / totalWeight) * tableWidth);
  const rowHeight = 23;
  let y = 0;

  const drawHeader = () => {
    doc.setFillColor(7, 94, 78);
    doc.rect(0, 0, pageWidth, 72, "F");
    doc.setTextColor(255, 255, 255);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(16);
    doc.text("Customer Loan Details", margin, 29);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8);
    doc.text(`Generated ${new Date().toLocaleString()}  ·  ${loans.length} loan record${loans.length === 1 ? "" : "s"}`, margin, 49);
    y = 88;
  };
  const drawTableHeader = () => {
    doc.setFillColor(7, 94, 78);
    doc.rect(margin, y, tableWidth, rowHeight, "F");
    doc.setFont("helvetica", "bold");
    doc.setFontSize(6.5);
    doc.setTextColor(255, 255, 255);
    let x = margin + 4;
    columns.forEach((column, index) => {
      doc.text(column.label, x, y + 14, { maxWidth: widths[index] - 8 });
      x += widths[index];
    });
    y += rowHeight;
  };

  const drawPageHeading = () => {
    drawHeader();
    drawTableHeader();
  };
  drawPageHeading();
  doc.setFont("helvetica", "normal");
  doc.setFontSize(6.2);
  for (const [rowIndex, loan] of loans.entries()) {
    if (y + rowHeight > pageHeight - 32) {
      doc.addPage();
      drawPageHeading();
      doc.setFont("helvetica", "normal");
      doc.setFontSize(6.2);
    }
    if (rowIndex % 2 === 1) {
      doc.setFillColor(242, 249, 246);
      doc.rect(margin, y, tableWidth, rowHeight, "F");
    }
    doc.setDrawColor(222, 231, 225);
    doc.line(margin, y + rowHeight, pageWidth - margin, y + rowHeight);
    doc.setTextColor(45, 55, 50);
    let x = margin + 4;
    columns.forEach((column, index) => {
      const rawValue = column.value(loan);
      const value = column.currency
        ? (rawValue == null || !Number.isFinite(Number(rawValue))
          ? "—"
          : `INR ${Number(rawValue).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`)
        : String(rawValue ?? "—").replace(/\s+/g, " ");
      const text = doc.splitTextToSize(value, widths[index] - 8)[0] || "";
      doc.text(text, x, y + 14, { maxWidth: widths[index] - 8 });
      x += widths[index];
    });
    y += rowHeight;
  }
  const pageCount = doc.getNumberOfPages();
  for (let page = 1; page <= pageCount; page += 1) {
    doc.setPage(page);
    doc.setDrawColor(220, 228, 223);
    doc.line(margin, pageHeight - 23, pageWidth - margin, pageHeight - 23);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7);
    doc.setTextColor(100, 116, 110);
    doc.text("Confidential · Generated from authorized Gold Shop records", margin, pageHeight - 11);
    doc.text(`Page ${page} of ${pageCount}`, pageWidth - margin, pageHeight - 11, { align: "right" });
  }
  return doc.output("blob");
}

function downloadLoanExport(blob, filename) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function currentDatePart() {
  return new Date().toISOString().slice(0, 10);
}

function overdueDays(loan, today) {
  const [year, month, day] = String(loan.maturity_date || "").slice(0, 10).split("-").map(Number);
  if (!year || !month || !day) return 0;
  const gracePeriod = Math.max(0, Number(loan.grace_period_days) || 0);
  const dueDate = new Date(Date.UTC(year, month - 1, day + gracePeriod));
  return Math.max(0, Math.floor((today.getTime() - dueDate.getTime()) / 86400000));
}

function isOverdueActiveLoan(loan, today) {
  return ["active", "suspended"].includes(String(loan.loan_status || "").toLowerCase())
    && loan.release_status !== "Released"
    && Number(loan.outstanding_principal ?? loan.principal_amount) > 0
    && overdueDays(loan, today) > 0;
}

function displayStatus(loan) {
  if (loan.release_status === "Released") return "Completed";
  if (loan.release_status === "Pending Release"
    && Number(loan.outstanding_principal ?? loan.principal_amount) === 0) return "Awaiting Gold Release";
  return loan.loan_status || "Unknown";
}

export default function AllLoans() {
  const navigate = useNavigate();
  const [searchTerm, setSearchTerm] = useState("");
  const [statusFilter, setStatusFilter] = useState("All");
  const [viewMode, setViewMode] = useState("table");
  const [stickerPrintOpen, setStickerPrintOpen] = useState(false);
  const [paymentLoan, setPaymentLoan] = useState(null);
  const [releaseModalLoan, setReleaseModalLoan] = useState(null);
  const [payCustomerSelectorOpen, setPayCustomerSelectorOpen] = useState(false);
  const [selectedPayCustomerId, setSelectedPayCustomerId] = useState("");
  const [releaseSelectorOpen, setReleaseSelectorOpen] = useState(false);
  const [renewSelectorOpen, setRenewSelectorOpen] = useState(false);
  const [selectedReleaseCustomerId, setSelectedReleaseCustomerId] = useState("");
  const [selectedRenewCustomerId, setSelectedRenewCustomerId] = useState("");
  const [currentPage, setCurrentPage] = useState(1);
  const [exportingFormat, setExportingFormat] = useState("");
  const pageSize = 10;
  const now = new Date();
  const todayUtc = new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()));

  const [dateRange, setDateRange] = useState({ preset: "all", startDate: "", endDate: "" });

  const listCacheKey = `admin:loans:${dateRange.startDate}:${dateRange.endDate}`;
  const {
    data: loans,
    setData: setLoans,
    loading,
    refreshing,
    error,
    refresh: loadLoans
  } = useAdminCachedList(listCacheKey, async () => {
      const { data } = await api.get("/loans", {
        params: { startDate: dateRange.startDate, endDate: dateRange.endDate }
      });
      if (!Array.isArray(data)) throw new Error("The server returned an invalid loan list.");
      return data;
  }, []);

  useEffect(() => {
    if (error) {
      console.error("Failed to load loans:", error);
      toast.error(error.response?.data?.message || error.message || "Could not load loans.");
    }
  }, [error]);

  const handleDeleteLoan = async (loan) => {
    if (refreshing) return;
    if (!window.confirm(`Permanently delete loan ${loan.loan_number}? This action cannot be undone.`)) return;
    try {
      await api.delete(`/loans/${loan.id}`);
      invalidateAdminListCache("admin:loans");
      setLoans((currentLoans) => currentLoans.filter((item) => item.id !== loan.id));
      toast.success(`Loan ${loan.loan_number} deleted.`);
    } catch (error) {
      console.error("Failed to delete loan:", error);
      toast.error(error.response?.data?.message || "Could not delete loan.");
    }
  };

  useEffect(() => {
    const refreshLoans = () => loadLoans().catch((error) => {
      console.error("Failed to refresh loans:", error);
      toast.error(error.response?.data?.message || error.message || "Could not load loans.");
    });
    window.addEventListener("focus", refreshLoans);
    return () => window.removeEventListener("focus", refreshLoans);
  }, [loadLoans]);

  const loanCounts = loans.reduce((counts, loan) => {
    const status = String(loan.loan_status || "").trim().toLowerCase();
    const released = loan.release_status === "Released";
    const awaitingGoldRelease = loan.release_status === "Pending Release"
      && Number(loan.outstanding_principal ?? loan.principal_amount) === 0;
    if (status === "active" && !awaitingGoldRelease) counts.active += 1;
    if (status === "inactive") counts.inactive += 1;
    if (status === "completed" || released) counts.completed += 1;
    return counts;
  }, { active: 0, inactive: 0, completed: 0 });
  const overdueLoansCount = loans.filter((loan) => isOverdueActiveLoan(loan, todayUtc)).length;
  const reviewRequiredCount = loans.filter((loan) => isLoanReviewDue(loan, todayUtc)).length;
  const summaryCards = [
    { label: "Total Loans", value: loans.length, note: "All recorded loans", icon: FiLayers, card: "border-teal-100 border-t-teal-500 from-teal-50/80", iconClass: "bg-teal-600 shadow-teal-600/20", noteClass: "text-teal-700", dotClass: "bg-teal-600" },
    { label: "Active Loans", value: loanCounts.active, note: "Currently active", icon: FiCheckCircle, card: "border-emerald-100 border-t-emerald-500 from-emerald-50/80", iconClass: "bg-emerald-600 shadow-emerald-600/20", noteClass: "text-emerald-700", dotClass: "bg-emerald-600" },
    { label: "Inactive Loans", value: loanCounts.inactive, note: "Inactive accounts", icon: FiPauseCircle, card: "border-amber-100 border-t-amber-500 from-amber-50/80", iconClass: "bg-amber-500 shadow-amber-500/20", noteClass: "text-amber-700", dotClass: "bg-amber-600" },
    { label: "Completed Loans", value: loanCounts.completed, note: "Successfully completed", icon: FiCheck, card: "border-slate-200 border-t-slate-500 from-slate-100/80", iconClass: "bg-slate-600 shadow-slate-600/20", noteClass: "text-slate-600", dotClass: "bg-slate-500" },
    { label: "Overdue Loans", value: overdueLoansCount, note: "Past maturity date", icon: FiAlertCircle, card: "border-rose-100 border-t-rose-500 from-rose-50/80", iconClass: "bg-rose-600 shadow-rose-600/20", noteClass: "text-rose-700", dotClass: "bg-rose-600" }
  ];
  const query = searchTerm.trim().toLowerCase();
  const filteredLoans = loans.filter((loan) => {
    const matchesSearch = !query || [
      loan.loan_number, loan.manual_bill_no, loan.manual_bill_number,
      loan.customer_name, loan.customer_code, loan.customer_mobile
    ].some((value) => String(value || "").toLowerCase().includes(query));
    const matchesStatus = statusFilter === "All"
      || String(displayStatus(loan)).trim().toLowerCase() === statusFilter.toLowerCase();
    return matchesSearch && matchesStatus;
  });
  const exportLoans = async (format) => {
    setExportingFormat(format);
    try {
      const datePart = currentDatePart();
      const blob = format === "xlsx"
        ? await createLoanWorkbook(filteredLoans)
        : await createLoanPdf(filteredLoans);
      downloadLoanExport(blob, `gold-shop-loan-details-${datePart}.${format === "xlsx" ? "xlsx" : "pdf"}`);
      toast.success(`${filteredLoans.length} loan record${filteredLoans.length === 1 ? "" : "s"} exported.`);
    } catch (exportError) {
      console.error(`Failed to export loan details as ${format}:`, exportError);
      toast.error("Loan details could not be exported. Please try again.");
    } finally {
      setExportingFormat("");
    }
  };
  const paymentCustomers = Array.from(new Map(loans.map((loan) => [
    String(loan.customer_id),
    {
      id: String(loan.customer_id),
      name: loan.customer_name || "Customer",
      code: loan.customer_code || "",
      mobile: loan.customer_mobile || ""
    }
  ])).values()).sort((left, right) => left.name.localeCompare(right.name));
  const selectedCustomerPayableLoans = loans.filter((loan) =>
    String(loan.customer_id) === selectedPayCustomerId
    && loan.loan_status === "Active"
    && Number(loan.outstanding_principal ?? loan.principal_amount) > 0
    && loan.release_status !== "Released"
  );
  const releaseCustomers = Array.from(new Map(loans
    .filter((loan) => loan.release_status === "Pending Release"
      && Number(loan.outstanding_principal ?? loan.principal_amount) === 0)
    .map((loan) => [
      String(loan.customer_id),
      {
        id: String(loan.customer_id),
        name: loan.customer_name || "Customer",
        code: loan.customer_code || "",
        mobile: loan.customer_mobile || ""
      }
    ])).values()).sort((left, right) => left.name.localeCompare(right.name));
  const renewCustomers = Array.from(new Map(loans
    .filter((loan) => String(loan.loan_status || "").toLowerCase() === "active"
      && Number(loan.outstanding_principal ?? loan.principal_amount) > 0
      && loan.release_status !== "Released")
    .map((loan) => [
      String(loan.customer_id),
      {
        id: String(loan.customer_id),
        name: loan.customer_name || "Customer",
        code: loan.customer_code || "",
        mobile: loan.customer_mobile || ""
      }
    ])).values()).sort((left, right) => left.name.localeCompare(right.name));
  const selectedCustomerReleaseLoans = loans.filter((loan) =>
    String(loan.customer_id) === selectedReleaseCustomerId
    && loan.release_status === "Pending Release"
    && Number(loan.outstanding_principal ?? loan.principal_amount) === 0
  );
  const selectedCustomerRenewLoans = loans.filter((loan) =>
    String(loan.customer_id) === selectedRenewCustomerId
    && String(loan.loan_status || "").toLowerCase() === "active"
    && Number(loan.outstanding_principal ?? loan.principal_amount) > 0
    && loan.release_status !== "Released"
  );
  const totalPages = Math.max(1, Math.ceil(filteredLoans.length / pageSize));
  const activePage = Math.min(currentPage, totalPages);
  const paginatedLoans = filteredLoans.slice((activePage - 1) * pageSize, activePage * pageSize);
  const getStatusStyle = (status) => {
    switch (String(status || "").trim().toLowerCase()) {
      case "active": return "bg-emerald-50 text-emerald-700";
      case "inactive": return "bg-amber-50 text-amber-700";
      case "suspended": return "bg-rose-50 text-rose-700";
      case "completed": return "bg-slate-100 text-slate-600";
      case "pending": return "bg-blue-50 text-blue-700";
      case "awaiting gold release": return "bg-amber-50 text-amber-800";
      default: return "bg-slate-100 text-slate-600";
    }
  };

  return (
    <main className="space-y-5 text-slate-800">
      <section aria-label="All loans overview" className="relative overflow-hidden rounded-[24px] bg-gradient-to-r from-[#064A41] via-[#08695B] to-[#087E6F] px-6 py-7 text-white shadow-[0_16px_40px_rgba(0,59,59,0.18)] sm:px-8 sm:py-8">
        <div className="pointer-events-none absolute -right-10 -top-20 h-64 w-64 rounded-full border border-white/10" />
        <div className="pointer-events-none absolute -right-1 -top-12 h-48 w-48 rounded-full border border-white/10" />
        <div className="relative grid gap-6 lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)] lg:items-center">
          <div className="max-w-2xl lg:max-w-none">
            <p className="text-[11px] font-extrabold uppercase tracking-[0.2em] text-emerald-100">Loan Management · Portfolio Overview</p>
            <h1 className="mt-3 text-2xl font-black tracking-tight sm:text-3xl">All Loans</h1>
            <p className="mt-2 text-sm text-emerald-50/90 sm:text-base">Track customer loans, outstanding balances, repayment status, and maturity.</p>
          </div>
          <div className="flex w-full flex-wrap justify-end gap-2">
            <button type="button" onClick={() => { setSelectedReleaseCustomerId(""); setReleaseSelectorOpen(true); }} disabled={loading} className="inline-flex min-h-12 shrink-0 items-center justify-center gap-2 rounded-xl border border-white/40 bg-white/10 px-4 py-3 text-sm font-extrabold text-white transition hover:bg-white/20 focus:outline-none focus:ring-4 focus:ring-white/30 disabled:cursor-not-allowed disabled:opacity-50">
              <FiCheckCircle size={17} /> Gold Release
            </button>
            <button type="button" onClick={() => { setSelectedRenewCustomerId(""); setRenewSelectorOpen(true); }} disabled={loading} className="inline-flex min-h-12 shrink-0 items-center justify-center gap-2 rounded-xl bg-amber-400 px-4 py-3 text-sm font-extrabold text-slate-900 shadow-lg shadow-black/10 transition hover:-translate-y-0.5 hover:bg-amber-300 focus:outline-none focus:ring-4 focus:ring-amber-300/30 disabled:cursor-not-allowed disabled:opacity-50">
              <FiRefreshCw size={17} /> Gold Renew
            </button>
            <button type="button" onClick={() => setStickerPrintOpen(true)} className="inline-flex min-h-12 shrink-0 items-center justify-center gap-2 rounded-xl border border-white/40 bg-white/10 px-4 py-3 text-sm font-extrabold text-white transition hover:bg-white/20 focus:outline-none focus:ring-4 focus:ring-white/30">
              <FiPrinter size={17} /> Loan Sticker Print
            </button>
            <Link to="/admin/loans/createloan" className="inline-flex min-h-12 shrink-0 items-center justify-center gap-2 rounded-xl bg-white px-5 py-3 text-sm font-extrabold text-[#064A41] shadow-lg shadow-black/10 transition hover:-translate-y-0.5 hover:bg-emerald-50 focus:outline-none focus:ring-4 focus:ring-white/30">
              <FiPlus size={17} />
              Create New Loan
            </Link>
            <button type="button" onClick={() => { setSelectedPayCustomerId(""); setPayCustomerSelectorOpen(true); }} disabled={loading} className="inline-flex min-h-12 shrink-0 items-center justify-center gap-2 rounded-xl border border-white/40 bg-white/10 px-4 py-3 text-sm font-extrabold text-white transition hover:bg-white/20 focus:outline-none focus:ring-4 focus:ring-white/30 disabled:cursor-not-allowed disabled:opacity-50">
              <FiCreditCard size={17} /> Pay
            </button>
          </div>
        </div>
      </section>

      <section aria-label="Loan summary" className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-5">
        {summaryCards.map(({ label, value, note, icon: Icon, card, iconClass, noteClass, dotClass }) => (
          <article key={label} className={`relative flex min-h-[142px] items-center justify-between overflow-hidden rounded-2xl border border-t-4 bg-gradient-to-br to-white px-5 py-5 shadow-sm transition duration-300 hover:-translate-y-1 hover:shadow-lg ${card}`}>
            <div className="min-w-0">
              <p className="truncate text-xs font-black uppercase tracking-[0.12em] text-slate-500">{label}</p>
              <p className="mt-2 text-3xl font-black tracking-tight text-slate-950">{loading ? "—" : value.toLocaleString()}</p>
              <p className={`mt-3 inline-flex items-center gap-2 text-[11px] font-bold ${noteClass}`}><span className={`h-2 w-2 rounded-full ${dotClass}`} />{note}</p>
            </div>
            <span className={`ml-3 flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl text-white shadow-lg ${iconClass}`}><Icon size={22} aria-hidden="true" /></span>
          </article>
        ))}
      </section>

      {!loading && (overdueLoansCount > 0 || reviewRequiredCount > 0) && (
        <section role="alert" className="flex flex-col gap-3 rounded-2xl border border-rose-200 bg-rose-50 p-4 text-rose-800 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3">
            <FiAlertCircle className="mt-0.5 shrink-0 text-rose-600" size={20} aria-hidden="true" />
            <div>
              {overdueLoansCount > 0 && <><p className="font-bold">{overdueLoansCount} {overdueLoansCount === 1 ? "loan is" : "loans are"} overdue</p><p className="mt-0.5 text-sm text-rose-700">Maturity date and grace period have passed for active loans with an outstanding balance.</p></>}
              {reviewRequiredCount > 0 && <p className="mt-1 text-sm font-semibold text-rose-800">{reviewRequiredCount} {reviewRequiredCount === 1 ? "account has" : "accounts have"} reached the 15-month review point. Authorized manual review is required; collateral is not automatically seized or forfeited.</p>}
            </div>
          </div>
          <Link to="/admin/loans/overdueloans" className="inline-flex shrink-0 items-center gap-1 self-start rounded-lg bg-rose-700 px-3 py-2 text-sm font-bold text-white transition hover:bg-rose-800 sm:self-auto">
            View overdue loans
          </Link>
        </section>
      )}

      <section aria-label="Loan list controls" className="flex flex-col gap-3 rounded-2xl border border-slate-200/80 bg-white p-4 shadow-[0_8px_30px_rgba(15,23,42,0.05)] sm:flex-row sm:items-center sm:justify-between sm:p-5">
       
        <label className="relative min-w-0 sm:min-w-[280px] sm:flex-1 sm:max-w-xl">
          <FiSearch className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-400" aria-hidden="true" />
          <span className="sr-only">Search loans</span>
          <input type="search" aria-label="Search loans by loan number, manual bill number, or customer" placeholder="Search loan no., manual bill no., customer..." value={searchTerm} onChange={(event) => { setSearchTerm(event.target.value); setCurrentPage(1); }}
            className="min-h-12 w-full rounded-xl border border-slate-200 bg-slate-50/60 py-3 pl-11 pr-4 text-sm font-medium text-slate-700 outline-none transition placeholder:font-normal placeholder:text-slate-400 hover:border-slate-300 focus:border-[#008577] focus:bg-white focus:ring-4 focus:ring-emerald-700/10" />
        </label>

        
        <div className="flex flex-wrap items-center justify-between gap-2 sm:ml-auto sm:justify-start sm:gap-3">
          <DateRangeFilter onApply={(range) => { setCurrentPage(1); setDateRange(range); }} controlClassName="min-h-12 rounded-xl border-slate-200 px-4 shadow-sm" />
          <CustomSelect aria-label="Filter loans by status" value={statusFilter} onChange={(event) => { setStatusFilter(event.target.value); setCurrentPage(1); }}
            className="min-h-12 min-w-[150px] rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm font-semibold text-slate-600 shadow-sm outline-none transition hover:border-slate-300 focus:border-[#008577] focus:ring-4 focus:ring-emerald-700/10">
            <option value="All">All</option>
            {["Active", "Suspended", "Awaiting Gold Release", "Inactive", "Completed", "Pending"].map((status) => <option key={status} value={status}>{status}</option>)}
          </CustomSelect>
          <div className="flex rounded-xl border border-slate-200 bg-slate-100/80 p-1">
            <button type="button" onClick={() => setViewMode("table")} aria-label="List view" aria-pressed={viewMode === "table"} className={`inline-flex h-10 w-10 items-center justify-center rounded-lg transition-all ${viewMode === "table" ? "bg-[#064A41] text-white shadow-sm" : "text-slate-400 hover:text-slate-700"}`}><FiList size={17} /></button>
            <button type="button" onClick={() => setViewMode("grid")} aria-label="Card view" aria-pressed={viewMode === "grid"} className={`inline-flex h-10 w-10 items-center justify-center rounded-lg transition-all ${viewMode === "grid" ? "bg-[#064A41] text-white shadow-sm" : "text-slate-400 hover:text-slate-700"}`}><FiGrid size={17} /></button>
          </div>
          <button type="button" onClick={() => void exportLoans("xlsx")} disabled={loading || !!exportingFormat || filteredLoans.length === 0} title="Export all loans matching the current filters, across every page" className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 text-sm font-bold text-emerald-800 transition hover:bg-emerald-100 disabled:cursor-not-allowed disabled:opacity-50">
            <FiDownload size={16} /> {exportingFormat === "xlsx" ? "Exporting..." : "Excel"}
          </button>
          <button type="button" onClick={() => void exportLoans("pdf")} disabled={loading || !!exportingFormat || filteredLoans.length === 0} title="Export all loans matching the current filters, across every page" className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-slate-200 bg-white px-3.5 text-sm font-bold text-slate-700 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50">
            <FiFileText size={16} /> {exportingFormat === "pdf" ? "Exporting..." : "PDF"}
          </button>
        </div>
         

      </section>

     
      {viewMode === "table" ? (
        <section aria-label="Loans in table view" className="overflow-hidden rounded-2xl border border-slate-200/80 bg-white shadow-[0_8px_30px_rgba(15,23,42,0.05)]">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[1240px] border-separate border-spacing-0 text-left">
              <thead><tr className="bg-gradient-to-r from-[#064A41] to-[#087568] text-[11px] font-bold uppercase tracking-[0.08em] text-emerald-50/90">
                {["S No", "Loan Number", "Manual Bill No", "Customer", "Principal", "Rate", "Total", "Maturity", "Status", "Actions"].map((title) => <th key={title} scope="col" className="whitespace-nowrap px-4 py-4 first:pl-5 last:pr-5">
                  {title === "Principal"
                    ? <span className="inline-flex items-baseline gap-2"><span title="Principal">Pri</span><span title="Interest Amount">Inte</span></span>
                    : title === "Total"
                      ? <span><span className="block">Total</span><span className="mt-1 block text-[9px] font-medium normal-case tracking-normal text-emerald-100/75">Principal + Interest</span></span>
                    : title}
                </th>)}
              </tr></thead>
              <tbody className="divide-y divide-slate-100/80">
                {loading ? <tr><td colSpan="10" className="px-4 py-16 text-center text-sm font-medium text-slate-400">Loading loans...</td></tr>
                  : filteredLoans.length === 0 ? <tr><td colSpan="10" className="px-4 py-16 text-center text-sm font-medium text-slate-400">{loans.length === 0 ? "No loans created yet." : "No loans match your search or status filter."}</td></tr>
                    : paginatedLoans.map((loan, index) => (
                      <tr key={loan.id} className="text-sm transition-colors odd:bg-white even:bg-emerald-50/35 hover:bg-emerald-50/80">
                        <td className="whitespace-nowrap px-4 py-4 pl-5 text-xs font-medium tabular-nums text-slate-400">{(activePage - 1) * pageSize + index + 1}</td>
                        <td className="whitespace-nowrap px-4 py-4 font-bold text-[#064A41]">{loan.loan_number}</td>
                        <td className="whitespace-nowrap px-4 py-4 font-medium text-slate-600">{loan.manual_bill_no || loan.manual_bill_number || "—"}</td>
                        <td className="px-4 py-4"><div className="flex min-w-[145px] items-center gap-3"><span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-emerald-50 text-xs font-bold uppercase text-[#087263] ring-1 ring-inset ring-emerald-800/5">{String(loan.customer_name || "?").trim().charAt(0)}</span><span className="min-w-0"><span className="block truncate font-semibold text-slate-800">{loan.customer_name || "—"}</span><span className="mt-0.5 block text-xs text-slate-400">{loan.customer_code || "—"}</span></span></div></td>
                        <td className="whitespace-nowrap px-4 py-4 tabular-nums">
                          <span className="block font-semibold text-slate-700">{formatCurrency(loan.principal_amount)}</span>
                          <span className="mt-1 block text-xs text-slate-400">{interestAmountText(loan)}</span>
                        </td>
                        <td className="whitespace-nowrap px-4 py-4 text-slate-600"><span className="font-semibold text-slate-800">{rateText(loan.interest_rate)}%</span></td>
                        <td className="whitespace-nowrap px-4 py-4 font-bold tabular-nums text-slate-800" title="Remaining principal plus the full-term interest estimate">{estimatedOutstandingBalanceText(loan)}</td>
                        <td className="whitespace-nowrap px-4 py-4">
                          <span className={isOverdueActiveLoan(loan, todayUtc) ? "font-bold text-rose-700" : "text-slate-600"}>{dateText(loan.maturity_date)}</span>
                          {isOverdueActiveLoan(loan, todayUtc) && <span className="ml-2 inline-flex items-center rounded-full bg-rose-50 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-rose-700">Overdue</span>}
                          {isLoanReviewDue(loan, todayUtc) && <span className="ml-2 inline-flex items-center rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-amber-800" title="15 months since loan date; authorized manual review required">Review</span>}
                        </td>
                        <td className="whitespace-nowrap px-4 py-4"><span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1.5 text-xs font-bold ${getStatusStyle(displayStatus(loan))}`}><span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-current opacity-70" />{displayStatus(loan)}</span></td>
                        <td className="whitespace-nowrap px-4 py-4 pr-5">
                          <div className="flex items-center gap-1">
                            {loan.loan_status === "Active" && Number(loan.outstanding_principal ?? loan.principal_amount) > 0 && loan.release_status !== "Released" && <button type="button" disabled={refreshing} onClick={() => setPaymentLoan(loan)} aria-label={`Pay loan ${loan.loan_number}`} title="Pay loan" className="inline-flex items-center gap-1 rounded-lg bg-[#064A41] px-2.5 py-2 text-xs font-bold text-white transition hover:bg-[#087263] focus:outline-none focus:ring-2 focus:ring-emerald-600/30 disabled:cursor-not-allowed disabled:opacity-50"><FiCreditCard size={15} /> Pay</button>}
                            <Link to={`/admin/loans/details/${loan.id}`} aria-label={`View loan ${loan.loan_number}`} title="View loan" className="rounded-lg p-2 text-slate-400 transition hover:bg-teal-50 hover:text-[#008577] focus:outline-none focus:ring-2 focus:ring-teal-600/30"><FiEye size={16} /></Link>
                            {Number(loan.outstanding_principal ?? loan.principal_amount) > 0 && loan.loan_status !== "Completed" && loan.release_status !== "Released" && <Link to={`/admin/loans/edit/${loan.id}`} aria-label={`Edit loan ${loan.loan_number}`} title="Edit loan" className="rounded-lg p-2 text-slate-400 transition hover:bg-blue-50 hover:text-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-600/30"><FiEdit2 size={16} /></Link>}
                            {loan.release_status === "Pending Release" && Number(loan.outstanding_principal ?? loan.principal_amount) === 0 && <button type="button" onClick={() => setReleaseModalLoan(loan)} aria-label={`Complete loan ${loan.loan_number}`} title="Complete Loan" className="rounded-lg p-2 text-amber-600 transition hover:bg-amber-50 hover:text-amber-800"><FiCheckCircle size={16} /></button>}
                            <button type="button" disabled={refreshing} onClick={() => printLoanAgreement(loan.id)} aria-label={`Print or download loan ${loan.loan_number}`} title="Print / Download PDF" className="rounded-lg p-2 text-slate-400 transition hover:bg-emerald-50 hover:text-emerald-700 focus:outline-none focus:ring-2 focus:ring-emerald-600/30 disabled:cursor-not-allowed disabled:opacity-50"><FiPrinter size={16} /></button>
                            <button type="button" disabled={refreshing} onClick={() => handleDeleteLoan(loan)} aria-label={`Delete loan ${loan.loan_number}`} title="Delete loan" className="rounded-lg p-2 text-slate-400 transition hover:bg-rose-50 hover:text-rose-700 focus:outline-none focus:ring-2 focus:ring-rose-600/30 disabled:cursor-not-allowed disabled:opacity-50"><FiTrash2 size={16} /></button>
                          </div>
                        </td>
                      </tr>
                    ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : (
        loading ? <section className="rounded-2xl border border-slate-200 bg-white px-4 py-16 text-center text-sm font-medium text-slate-400">Loading loans...</section>
          : filteredLoans.length === 0 ? <section className="rounded-2xl border border-slate-200 bg-white px-4 py-16 text-center text-sm font-medium text-slate-400">{loans.length === 0 ? "No loans created yet." : "No loans match your search or status filter."}</section>
            : <section aria-label="Loans in card view" className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
              {paginatedLoans.map((loan) => (
                <article key={loan.id} className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-[0_2px_10px_rgba(15,23,42,0.04)] transition duration-200 hover:-translate-y-0.5 hover:shadow-lg hover:shadow-slate-900/[0.06]">
                  <div className="flex items-start justify-between gap-3">
                    <div><p className="text-xs font-semibold uppercase tracking-wide text-slate-400">Loan Number</p><h2 className="mt-1 font-extrabold text-[#064A41]">{loan.loan_number}</h2></div>
                    <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1.5 text-xs font-bold ${getStatusStyle(displayStatus(loan))}`}><span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-current opacity-70" />{displayStatus(loan)}</span>
                  </div>
                  <div className="mt-4 border-t border-slate-100 pt-4">
                    <div className="flex items-center gap-3"><span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-emerald-50 text-xs font-bold uppercase text-[#087263]">{String(loan.customer_name || "?").trim().charAt(0)}</span><div className="min-w-0"><p className="truncate font-semibold text-slate-800">{loan.customer_name || "—"}</p><p className="mt-0.5 text-xs text-slate-400">{loan.customer_code || "—"}</p></div></div>
                    <p className="mt-2 text-xs text-slate-500">{loan.customer_mobile || "Mobile number unavailable"}</p>
                    <dl className="mt-4 grid grid-cols-2 gap-3 text-sm">
                      <div>
                        <dt className="text-xs font-medium text-slate-400">Principal</dt>
                        <dd className="mt-1 font-semibold text-slate-700">{formatCurrency(loan.principal_amount)}</dd>
                        <p className="mt-2 text-[11px] font-medium text-slate-400">Interest Amount</p>
                        <p className="mt-0.5 font-semibold text-slate-600">{interestAmountText(loan)}</p>
                      </div>
                      <div><dt className="text-xs font-medium text-slate-400">Outstanding Balance</dt><dd className="mt-1 font-bold text-[#064A41]">{estimatedOutstandingBalanceText(loan)}</dd><p className="mt-1 text-[10px] text-slate-400">Principal + Interest</p></div>
                      <div><dt className="text-xs text-slate-500">Maturity</dt><dd className={`mt-1 font-semibold ${isOverdueActiveLoan(loan, todayUtc) ? "text-rose-700" : "text-slate-700"}`}>{dateText(loan.maturity_date)}{isOverdueActiveLoan(loan, todayUtc) && <span className="ml-2 text-[10px] font-bold uppercase text-rose-700">Overdue</span>}{isLoanReviewDue(loan, todayUtc) && <span className="ml-2 text-[10px] font-bold uppercase text-amber-800">Review</span>}</dd></div>
                      <div><dt className="text-xs font-medium text-slate-400">Rate</dt><dd className="mt-1 font-semibold text-slate-700">{rateText(loan.interest_rate)}%</dd></div>
                    </dl>
                    <div className="mt-4 flex items-center justify-between border-t border-slate-100 pt-3">
                      <Link to={`/admin/loans/details/${loan.id}`} className="inline-flex items-center gap-1.5 text-sm font-bold text-[#008577] hover:underline"><FiEye /> View details</Link>
                      <div className="flex items-center gap-1">
                        {loan.loan_status === "Active" && Number(loan.outstanding_principal ?? loan.principal_amount) > 0 && loan.release_status !== "Released" && <button type="button" disabled={refreshing} onClick={() => setPaymentLoan(loan)} aria-label={`Pay loan ${loan.loan_number}`} title="Pay loan" className="inline-flex items-center gap-1 rounded-lg bg-[#064A41] px-2.5 py-2 text-xs font-bold text-white transition hover:bg-[#087263] disabled:cursor-not-allowed disabled:opacity-50"><FiCreditCard size={15} /> Pay</button>}
                        <button type="button" disabled={refreshing} onClick={() => printLoanAgreement(loan.id)} aria-label={`Print or download loan ${loan.loan_number}`} title="Print / Download PDF" className="rounded-lg p-2 text-slate-400 transition hover:bg-emerald-50 hover:text-emerald-700 disabled:cursor-not-allowed disabled:opacity-50"><FiPrinter size={16} /></button>
                        {loan.release_status === "Pending Release" && Number(loan.outstanding_principal ?? loan.principal_amount) === 0 && <button type="button" onClick={() => setReleaseModalLoan(loan)} aria-label={`Complete loan ${loan.loan_number}`} title="Complete Loan" className="rounded-lg p-2 text-amber-600 transition hover:bg-amber-50 hover:text-amber-800"><FiCheckCircle size={16} /></button>}
                        {Number(loan.outstanding_principal ?? loan.principal_amount) > 0 && loan.loan_status !== "Completed" && loan.release_status !== "Released" && <Link to={`/admin/loans/edit/${loan.id}`} aria-label={`Edit loan ${loan.loan_number}`} title="Edit loan" className="rounded-lg p-2 text-slate-400 transition hover:bg-blue-50 hover:text-blue-700"><FiEdit2 size={16} /></Link>}
                        <button type="button" onClick={() => handleDeleteLoan(loan)} aria-label={`Delete loan ${loan.loan_number}`} title="Delete loan" className="rounded-lg p-2 text-slate-400 transition hover:bg-rose-50 hover:text-rose-700"><FiTrash2 size={16} /></button>
                      </div>
                    </div>
                  </div>
                </article>
              ))}
            </section>
      )}
      {filteredLoans.length > pageSize && (
        <nav aria-label="Loan list pagination" className="flex flex-col gap-3 rounded-2xl border border-slate-200/80 bg-white p-3 sm:flex-row sm:items-center sm:justify-between sm:px-5">
          <p className="text-sm text-slate-500">
            Showing <span className="font-semibold text-slate-800">{(activePage - 1) * pageSize + 1}–{Math.min(activePage * pageSize, filteredLoans.length)}</span>
            {" "}of <span className="font-semibold text-slate-800">{filteredLoans.length}</span> loans
          </p>
          <div className="flex items-center justify-between gap-2 sm:justify-end">
            <button
              type="button"
              onClick={() => setCurrentPage((page) => Math.max(1, page - 1))}
              disabled={activePage === 1}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-3 py-2 text-sm font-semibold text-slate-600 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <FiChevronLeft size={16} /> Previous
            </button>
            <span className="px-2 text-sm font-semibold text-slate-600">Page {activePage} of {totalPages}</span>
            <button
              type="button"
              onClick={() => setCurrentPage((page) => Math.min(totalPages, page + 1))}
              disabled={activePage === totalPages}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-3 py-2 text-sm font-semibold text-slate-600 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"
            >
              Next <FiChevronRight size={16} />
            </button>
          </div>
        </nav>
      )}
      {releaseSelectorOpen && <div className="fixed inset-0 z-[70] flex items-center justify-center overflow-y-auto bg-slate-950/65 p-4 backdrop-blur-sm" onMouseDown={(event) => { if (event.target === event.currentTarget) setReleaseSelectorOpen(false); }}>
        <section role="dialog" aria-modal="true" aria-labelledby="release-customer-title" className="w-full max-w-xl rounded-2xl border border-white/60 bg-white shadow-2xl">
          <div className="flex items-center justify-between gap-4 rounded-t-2xl bg-gradient-to-r from-[#064A41] to-[#087568] px-5 py-4 text-white">
            <div>
              <p className="text-[10px] font-extrabold uppercase tracking-[0.16em] text-emerald-100">All Loans</p>
              <h2 id="release-customer-title" className="mt-1 text-lg font-extrabold">Select a loan for gold release</h2>
            </div>
            <button type="button" onClick={() => setReleaseSelectorOpen(false)} aria-label="Close gold release selector" className="rounded-lg p-2 text-white/80 transition hover:bg-white/15 hover:text-white"><span aria-hidden="true">×</span></button>
          </div>
          <div className="space-y-4 p-5">
            <label className="block text-sm font-semibold text-slate-700">Customer with completed loans
              <CustomSelect value={selectedReleaseCustomerId} onChange={(event) => setSelectedReleaseCustomerId(event.target.value)} className="mt-1.5 min-h-12 w-full rounded-xl border border-slate-200 bg-white px-3.5 text-sm font-medium text-slate-700 shadow-sm outline-none focus:border-[#008577] focus:ring-4 focus:ring-emerald-700/10">
                <option value="">Select a customer</option>
                {releaseCustomers.map((customer) => <option key={customer.id} value={customer.id}>{customer.name}{customer.code ? ` · ${customer.code}` : ""}{customer.mobile ? ` · ${customer.mobile}` : ""}</option>)}
              </CustomSelect>
            </label>
            {!releaseCustomers.length && <p className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">No fully paid loans are awaiting gold release.</p>}
            {selectedReleaseCustomerId && (selectedCustomerReleaseLoans.length
              ? <div className="space-y-2">
                {selectedCustomerReleaseLoans.map((loan) => (
                  <div key={loan.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-bold text-[#064A41]">{loan.loan_number}</p>
                      <p className="mt-1 text-xs text-slate-500">Outstanding: <strong className="text-slate-700">{formatCurrency(0)}</strong></p>
                    </div>
                    <button type="button" onClick={() => { setReleaseSelectorOpen(false); setReleaseModalLoan(loan); }} className="inline-flex min-h-10 items-center gap-1.5 rounded-lg bg-[#064A41] px-3 py-2 text-xs font-bold text-white transition hover:bg-[#087263]"><FiCheckCircle size={14} /> Open release</button>
                  </div>
                ))}
              </div>
              : <p className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-sm text-slate-600">This customer has no loan eligible for gold release.</p>)}
          </div>
        </section>
      </div>}
      {renewSelectorOpen && <div className="fixed inset-0 z-[70] flex items-center justify-center overflow-y-auto bg-slate-950/65 p-4 backdrop-blur-sm" onMouseDown={(event) => { if (event.target === event.currentTarget) setRenewSelectorOpen(false); }}>
        <section role="dialog" aria-modal="true" aria-labelledby="renew-customer-title" className="w-full max-w-xl rounded-2xl border border-white/60 bg-white shadow-2xl">
          <div className="flex items-center justify-between gap-4 rounded-t-2xl bg-gradient-to-r from-[#064A41] to-[#087568] px-5 py-4 text-white">
            <div>
              <p className="text-[10px] font-extrabold uppercase tracking-[0.16em] text-emerald-100">All Loans</p>
              <h2 id="renew-customer-title" className="mt-1 text-lg font-extrabold">Select a customer to renew</h2>
            </div>
            <button type="button" onClick={() => setRenewSelectorOpen(false)} aria-label="Close gold renewal selector" className="rounded-lg p-2 text-white/80 transition hover:bg-white/15 hover:text-white"><span aria-hidden="true">×</span></button>
          </div>
          <div className="space-y-4 p-5">
            <label className="block text-sm font-semibold text-slate-700">Customer
              <CustomSelect value={selectedRenewCustomerId} onChange={(event) => setSelectedRenewCustomerId(event.target.value)} className="mt-1.5 min-h-12 w-full rounded-xl border border-slate-200 bg-white px-3.5 text-sm font-medium text-slate-700 shadow-sm outline-none focus:border-[#008577] focus:ring-4 focus:ring-emerald-700/10">
                <option value="">Select a customer</option>
                {renewCustomers.map((customer) => <option key={customer.id} value={customer.id}>{customer.name}{customer.code ? ` · ${customer.code}` : ""}{customer.mobile ? ` · ${customer.mobile}` : ""}</option>)}
              </CustomSelect>
            </label>
            {!renewCustomers.length && <p className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">No active loans are available for renewal.</p>}
            {selectedRenewCustomerId && (selectedCustomerRenewLoans.length
              ? <div className="space-y-2">
                <h3 className="text-xs font-extrabold uppercase tracking-wide text-slate-500">Active loans available for renewal</h3>
                {selectedCustomerRenewLoans.map((loan) => (
                  <div key={loan.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-bold text-[#064A41]">{loan.loan_number}</p>
                      <p className="mt-1 text-xs text-slate-500">Outstanding: <strong className="text-slate-700">{formatCurrency(loan.outstanding_principal ?? loan.principal_amount)}</strong> · Maturity: {dateText(loan.maturity_date)}</p>
                    </div>
                    <button type="button" onClick={() => { setRenewSelectorOpen(false); setPaymentLoan(loan); }} className="inline-flex min-h-10 items-center gap-1.5 rounded-lg bg-[#064A41] px-3 py-2 text-xs font-bold text-white transition hover:bg-[#087263]"><FiRefreshCw size={14} /> Renew</button>
                  </div>
                ))}
              </div>
              : <p className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-sm text-slate-600">This customer has no active loan available for renewal.</p>)}
          </div>
        </section>
      </div>}
      {payCustomerSelectorOpen && <div className="fixed inset-0 z-[70] flex items-center justify-center overflow-y-auto bg-slate-950/65 p-4 backdrop-blur-sm" onMouseDown={(event) => { if (event.target === event.currentTarget) setPayCustomerSelectorOpen(false); }}>
        <section role="dialog" aria-modal="true" aria-labelledby="pay-customer-title" className="w-full max-w-xl rounded-2xl border border-white/60 bg-white shadow-2xl">
          <div className="flex items-center justify-between gap-4 rounded-t-2xl bg-gradient-to-r from-[#064A41] to-[#087568] px-5 py-4 text-white">
            <div>
              <p className="text-[10px] font-extrabold uppercase tracking-[0.16em] text-emerald-100">All Loans</p>
              <h2 id="pay-customer-title" className="mt-1 text-lg font-extrabold">Select a customer to pay</h2>
            </div>
            <button type="button" onClick={() => setPayCustomerSelectorOpen(false)} aria-label="Close customer selector" className="rounded-lg p-2 text-white/80 transition hover:bg-white/15 hover:text-white"><span aria-hidden="true">×</span></button>
          </div>
          <div className="space-y-4 p-5">
            <label className="block text-sm font-semibold text-slate-700">Customer
              <CustomSelect value={selectedPayCustomerId} onChange={(event) => setSelectedPayCustomerId(event.target.value)} className="mt-1.5 min-h-12 w-full rounded-xl border border-slate-200 bg-white px-3.5 text-sm font-medium text-slate-700 shadow-sm outline-none focus:border-[#008577] focus:ring-4 focus:ring-emerald-700/10">
                <option value="">Select a customer</option>
                {paymentCustomers.map((customer) => <option key={customer.id} value={customer.id}>{customer.name}{customer.code ? ` · ${customer.code}` : ""}{customer.mobile ? ` · ${customer.mobile}` : ""}</option>)}
              </CustomSelect>
            </label>
            {!paymentCustomers.length && <p className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">No customers with loans are available.</p>}
            {selectedPayCustomerId && (selectedCustomerPayableLoans.length
              ? <div className="space-y-2">
                <h3 className="text-xs font-extrabold uppercase tracking-wide text-slate-500">Active loans available for payment</h3>
                {selectedCustomerPayableLoans.map((loan) => (
                  <div key={loan.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-bold text-[#064A41]">{loan.loan_number}</p>
                      <p className="mt-1 text-xs text-slate-500">Outstanding: <strong className="text-slate-700">{formatCurrency(loan.outstanding_principal ?? loan.principal_amount)}</strong> · Maturity: {dateText(loan.maturity_date)}</p>
                    </div>
                    <button type="button" onClick={() => { setPayCustomerSelectorOpen(false); setPaymentLoan(loan); }} className="inline-flex min-h-10 items-center gap-1.5 rounded-lg bg-[#064A41] px-3 py-2 text-xs font-bold text-white transition hover:bg-[#087263]"><FiCreditCard size={14} /> Pay</button>
                  </div>
                ))}
              </div>
              : <p className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-sm text-slate-600">This customer has no active loan balance available for payment.</p>)}
          </div>
        </section>
      </div>}
      {paymentLoan && <LoanPaymentModal
        loan={paymentLoan}
        onClose={() => setPaymentLoan(null)}
        onLoanUpdated={(updatedLoan) => setLoans((current) => current.map((loan) => loan.id === updatedLoan.id ? { ...loan, ...updatedLoan } : loan))}
      />}
      {releaseModalLoan && <GoldReleaseModal
        loan={releaseModalLoan}
        completionPage
        onClose={() => setReleaseModalLoan(null)}
        onReleased={(updatedLoan) => setLoans((current) => current.map((loan) => loan.id === updatedLoan.id ? { ...loan, ...updatedLoan } : loan))}
      />}
      {stickerPrintOpen && <LoanStickerPrint onClose={() => setStickerPrintOpen(false)} />}
    </main>
  );
}
