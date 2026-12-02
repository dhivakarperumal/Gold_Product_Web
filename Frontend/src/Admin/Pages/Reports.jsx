import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Bar, Doughnut } from "react-chartjs-2";
import {
  ArcElement,
  BarElement,
  CategoryScale,
  Chart as ChartJS,
  Legend,
  LinearScale,
  Tooltip
} from "chart.js";
import {
  BadgeCheck,
  Banknote,
  BarChart3,
  Building2,
  CalendarDays,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  Clock3,
  CreditCard,
  Download,
  FileSpreadsheet,
  FileText,
  FilterX,
  LoaderCircle,
  Receipt,
  RefreshCw,
  Search,
  Share2,
  Store,
  Wallet
} from "lucide-react";
import { toast } from "react-hot-toast";
import api from "../../api";
import { formatAmount, formatCurrency } from "../../utils/currency";

ChartJS.register(ArcElement, BarElement, CategoryScale, LinearScale, Legend, Tooltip);

const TABS = [
  { id: "all", label: "All Loans", icon: Wallet },
  { id: "active", label: "Active Loans", icon: CheckCircle2 },
  { id: "pending", label: "Pending Loans", icon: Clock3 },
  { id: "overdue", label: "Overdue Loans", icon: CircleAlert },
  { id: "billing", label: "Billing Reports", icon: Receipt },
  { id: "completed", label: "Completed Loans", icon: BadgeCheck },
  { id: "dealer", label: "Dealer Reports", icon: Store }
];

const PAYMENT_METHODS = ["Cash", "UPI", "Card", "Bank Transfer", "Cheque", "Other"];
const PAGE_SIZE = 25;
const EMPTY_ROWS = [];
const INITIAL_FILTERS = {
  search: "",
  startDate: "",
  endDate: "",
  status: "",
  paymentMethod: "",
  page: 1
};
const inputClass = "h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-700 outline-none transition focus:border-emerald-700 focus:ring-2 focus:ring-emerald-100";

function getColumns(type) {
  if (type === "dealer") {
    return [
      { label: "Dealer Code", key: "dealer_code", weight: 0.9 },
      { label: "Dealer Name", key: "dealer_name", weight: 1.3 },
      { label: "Gold Shop", key: "shop_name", weight: 1.2 },
      { label: "Category", key: "category_name", weight: 1.1 },
      { label: "Mobile", key: "phone", weight: 0.9 },
      { label: "Status", key: "status", weight: 0.8 },
      { label: "Invoices", key: "invoice_count", number: true, weight: 0.7 },
      { label: "Purchase Amount", key: "purchase_amount", currency: true, total: true, weight: 1 },
      { label: "Invoice Balance", key: "invoice_balance", currency: true, total: true, weight: 1 },
      { label: "Payments", key: "payment_count", number: true, weight: 0.7 },
      { label: "Payments Made", key: "payment_amount", currency: true, total: true, weight: 1 },
      { label: "Payable Balance", key: "payable_balance", currency: true, total: true, weight: 1 },
      { label: "Receivable Balance", key: "receivable_balance", currency: true, total: true, weight: 1 },
      { label: "Overdue Invoices", key: "overdue_amount", currency: true, total: true, weight: 1 },
      { label: "Last Invoice", key: "last_purchase_date", date: true, weight: 1 },
      { label: "Last Payment", key: "last_payment_date", date: true, weight: 1 }
    ];
  }
  if (type === "billing") {
    return [
      { label: "Bill ID", key: "invoice_no", weight: 1.15 },
      { label: "Customer Name", key: "customer_name", weight: 1.3 },
      { label: "Customer Mobile", key: "customer_mobile", weight: 1.1 },
      { label: "Shop Name", key: "shop_name", weight: 1.2 },
      { label: "Loan ID", key: "loan_id", weight: 0.75 },
      { label: "Bill Date", key: "bill_date", date: true, weight: 1 },
      { label: "Payment Method", key: "payment_method", weight: 1 },
      { label: "Payment Amount", key: "payment_amount", currency: true, total: true, weight: 1 },
      { label: "Payment Status", key: "payment_status", weight: 0.9 },
      { label: "Transaction Reference", key: "transaction_reference", weight: 1.2 }
    ];
  }
  if (type === "pending") {
    return [
      { label: "Loan ID", key: "loan_number", weight: 1 },
      { label: "Customer Name", key: "customer_name", weight: 1.4 },
      { label: "Customer Mobile", key: "customer_mobile", weight: 1 },
      { label: "Gold Shop Name", key: "shop_name", weight: 1.2 },
      { label: "Application Date", key: "loan_date", date: true, weight: 1 },
      { label: "Loan Amount", key: "principal_amount", currency: true, total: true, weight: 1 },
      { label: "Approval Status", key: "loan_status", weight: 1 }
    ];
  }
  if (type === "overdue") {
    return [
      { label: "Loan ID", key: "loan_number", weight: 1 },
      { label: "Customer Name", key: "customer_name", weight: 1.3 },
      { label: "Mobile Number", key: "customer_mobile", weight: 1 },
      { label: "Due Date", key: "maturity_date", date: true, weight: 1 },
      { label: "Overdue Days", key: "overdue_days", number: true, weight: 0.8 },
      { label: "Outstanding Amount", key: "outstanding_amount", currency: true, total: true, weight: 1.1 },
      { label: "Last Payment Date", key: "last_payment_date", date: true, weight: 1 }
    ];
  }
  if (type === "completed") {
    return [
      { label: "Loan ID", key: "loan_number", weight: 1 },
      { label: "Customer Name", key: "customer_name", weight: 1.3 },
      { label: "Gold Shop Name", key: "shop_name", weight: 1.1 },
      { label: "Loan Date", key: "loan_date", date: true, weight: 1 },
      { label: "Original Loan Amount", key: "principal_amount", currency: true, total: true, weight: 1.1 },
      { label: "Total Interest", key: "interest_amount", currency: true, total: true, weight: 1 },
      { label: "Total Paid Amount", key: "paid_amount", currency: true, total: true, weight: 1 },
      { label: "Completion Date", key: "gold_released_at", date: true, weight: 1 },
      { label: "Final Status", key: "release_status", weight: 0.9 }
    ];
  }
  return [
    { label: "Loan ID", key: "loan_number", weight: 1 },
    { label: "Customer Name", key: "customer_name", weight: 1.2 },
    { label: "Customer Mobile", key: "customer_mobile", weight: 1 },
    { label: "Gold Shop Name", key: "shop_name", weight: 1.2 },
    { label: "Loan Date", key: "loan_date", date: true, weight: 1 },
    { label: "Loan Amount", key: "principal_amount", currency: true, total: true, weight: 1 },
    { label: "Interest Amount", key: "interest_amount", currency: true, total: true, weight: 1 },
    { label: "Paid Amount", key: "paid_amount", currency: true, total: true, weight: 1 },
    { label: "Balance Amount", key: "outstanding_amount", currency: true, total: true, weight: 1 },
    { label: "Loan Status", key: "loan_status", weight: 0.85 }
  ];
}

function dateLabel(value) {
  if (!value) return "—";
  const date = value instanceof Date ? value : new Date(`${String(value).slice(0, 10)}T00:00:00`);
  return Number.isNaN(date.valueOf())
    ? String(value)
    : date.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
}

function displayValue(row, column) {
  const value = column.key === "loan_status" ? row.report_status || row[column.key] : row[column.key];
  if (value == null || value === "") return "—";
  if (column.currency) return formatCurrency(value);
  if (column.date) return dateLabel(value);
  return String(value);
}

function formatPdfCurrency(value) {
  const amount = formatAmount(value);
  return amount === "—" ? amount : `INR ${amount}`;
}

function excelDateValue(value) {
  if (value instanceof Date) {
    return new Date(value.getFullYear(), value.getMonth(), value.getDate());
  }
  const date = new Date(`${String(value).slice(0, 10)}T00:00:00`);
  return Number.isNaN(date.valueOf()) ? "" : date;
}

function summaryCards(type, summary) {
  const cards = {
    all: [
      ["Total Loans", summary.total_loans, "count", Wallet],
      ["Total Loan Amount", summary.total_loan_amount, "currency", Banknote],
      ["Total Amount Collected", summary.total_paid_amount, "currency", CreditCard],
      ["Total Outstanding Amount", summary.total_outstanding_amount, "currency", CircleAlert]
    ],
    active: [
      ["Active Loan Count", summary.active_loans, "count", Wallet],
      ["Total Active Loan Amount", summary.active_loan_amount, "currency", Banknote],
      ["Total Outstanding Balance", summary.active_outstanding_amount, "currency", CircleAlert],
      ["Total Collection", summary.active_collections, "currency", CreditCard]
    ],
    pending: [
      ["Pending Loan Count", summary.pending_loans, "count", Clock3],
      ["Pending Loan Amount", summary.pending_loan_amount, "currency", Banknote]
    ],
    overdue: [
      ["Overdue Loan Count", summary.overdue_loans, "count", CircleAlert],
      ["Total Overdue Amount", summary.overdue_amount, "currency", Banknote]
    ],
    billing: [
      ["Total Bills", summary.total_bills, "count", Receipt],
      ["Total Billing Amount", summary.total_billing_amount, "currency", Banknote],
      ["Total Payments Received", summary.total_payments_received, "currency", CreditCard],
      ["Pending Payments", summary.pending_payments, "currency", Clock3]
    ],
    completed: [
      ["Completed Loans", summary.completed_loans, "count", BadgeCheck],
      ["Total Completed Loan Amount", summary.completed_loan_amount, "currency", Banknote],
      ["Total Interest Collected", summary.completed_interest_amount, "currency", CreditCard],
      ["Total Amount Recovered", summary.completed_recovered_amount, "currency", Wallet]
    ],
    dealer: [
      ["Total Dealers", summary.total_dealers, "count", Store],
      ["Purchase Invoices", summary.purchase_invoices, "count", Receipt],
      ["Purchase Amount", summary.purchase_amount, "currency", Banknote],
      ["Payments Made", summary.payments_made, "count", CreditCard],
      ["Payments Received", summary.payment_amount, "currency", CreditCard],
      ["Invoice Balance", summary.invoice_balance, "currency", Wallet],
      ["Payable Balance", summary.payable_balance, "currency", Banknote],
      ["Receivable Balance", summary.receivable_balance, "currency", Wallet],
      ["Overdue Invoice Balance", summary.overdue_amount, "currency", CircleAlert]
    ]
  };
  return cards[type] || cards.all;
}

function getSummaryText(report) {
  const summaries = summaryCards(report.type, report.summary || {});
  return [
    `${report.shopName || "Gold Shop"} — ${report.title}`,
    `Date range: ${report.startDate || "All"} to ${report.endDate || "All"}`,
    ...summaries.map(([label, value, kind]) => (
      `${label}: ${kind === "currency" ? formatCurrency(value) : Number(value || 0).toLocaleString("en-IN")}`
    )),
    `Records: ${report.pagination?.totalRecords ?? report.rows?.length ?? 0}`
  ].join("\n");
}

function reportTitle(report) {
  return `${report.title} · ${report.shopName || "Gold Shop"}`;
}

async function createExcelBlob(report) {
  const { default: ExcelJS } = await import("exceljs");
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "Gold Shop Admin Reports";
  workbook.created = new Date();
  workbook.modified = new Date();
  const summarySheet = workbook.addWorksheet("Summary");
  summarySheet.columns = [{ width: 34 }, { width: 28 }];
  summarySheet.mergeCells("A1:B1");
  summarySheet.getCell("A1").value = reportTitle(report);
  summarySheet.getCell("A1").font = { bold: true, size: 16, color: { argb: "FFFFFFFF" } };
  summarySheet.getCell("A1").fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF075E4E" } };
  summarySheet.getCell("A2").value = "Generated";
  summarySheet.getCell("B2").value = new Date();
  summarySheet.getCell("B2").numFmt = "dd-mmm-yyyy hh:mm";
  summarySheet.addRow(["Date range", `${report.startDate || "All"} — ${report.endDate || "All"}`]);
  summarySheet.addRow([]);
  summarySheet.addRow(["Metric", "Value"]);
  const summaryHeader = summarySheet.lastRow;
  summaryHeader.font = { bold: true, color: { argb: "FFFFFFFF" } };
  summaryHeader.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF0A8069" } };
  for (const [label, value, kind] of summaryCards(report.type, report.summary || {})) {
    const row = summarySheet.addRow([label, Number(value || 0)]);
    if (kind === "currency") row.getCell(2).numFmt = '"₹"#,##0.00;[Red]-"₹"#,##0.00';
    else row.getCell(2).numFmt = "#,##0";
  }

  const columns = getColumns(report.type);
  const dataSheet = workbook.addWorksheet(report.title.slice(0, 31));
  workbook.views = [{
    x: 0,
    y: 0,
    width: 10000,
    height: 20000,
    firstSheet: 0,
    activeTab: 1,
    visibility: "visible"
  }];
  dataSheet.addRow([reportTitle(report)]);
  dataSheet.mergeCells(1, 1, 1, columns.length);
  dataSheet.getRow(1).font = { bold: true, size: 15, color: { argb: "FFFFFFFF" } };
  dataSheet.getRow(1).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF075E4E" } };
  dataSheet.addRow([`Generated ${new Date().toLocaleString()} · ${report.startDate || "All"} — ${report.endDate || "All"}`]);
  dataSheet.mergeCells(2, 1, 2, columns.length);
  dataSheet.addRow(columns.map((column) => column.label));
  const header = dataSheet.getRow(3);
  header.font = { bold: true, color: { argb: "FFFFFFFF" } };
  header.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF0A8069" } };
  header.alignment = { vertical: "middle", wrapText: true };
  for (const column of columns) {
    dataSheet.getColumn(columns.indexOf(column) + 1).width = Math.max(13, Math.min(28, column.label.length + 4));
  }
  for (const record of report.rows || []) {
    const excelRow = dataSheet.addRow(columns.map((column) => {
      const value = column.key === "loan_status" ? record.report_status || record[column.key] : record[column.key];
      if (value == null) return "";
      if (column.currency || column.number) return Number(value) || 0;
      if (column.date) return excelDateValue(value);
      return String(value);
    }));
    columns.forEach((column, index) => {
      const cell = excelRow.getCell(index + 1);
      if (column.currency) cell.numFmt = '"₹"#,##0.00;[Red]-"₹"#,##0.00';
      if (column.date) cell.numFmt = "dd-mmm-yyyy";
    });
  }
  const totalRow = dataSheet.addRow(columns.map((column) => {
    if (column.total) {
      return (report.rows || []).reduce((sum, record) => sum + (Number(record[column.key]) || 0), 0);
    }
    return column === columns[0] ? "TOTAL" : "";
  }));
  totalRow.font = { bold: true, color: { argb: "FF075E4E" } };
  totalRow.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFE8F5EF" } };
  columns.forEach((column, index) => {
    if (column.currency) totalRow.getCell(index + 1).numFmt = '"₹"#,##0.00;[Red]-"₹"#,##0.00';
  });
  dataSheet.views = [{ state: "frozen", ySplit: 3 }];
  const buffer = await workbook.xlsx.writeBuffer();
  return new Blob([buffer], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
}

async function createPdfBlob(report) {
  const { jsPDF } = await import("jspdf");
  const columns = getColumns(report.type);
  const doc = new jsPDF({
    orientation: columns.length > 7 ? "landscape" : "portrait",
    unit: "pt",
    format: "a4"
  });
  const margin = 30;
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const tableWidth = pageWidth - margin * 2;
  const weights = columns.map((column) => column.weight || 1);
  const totalWeight = weights.reduce((sum, weight) => sum + weight, 0);
  const widths = weights.map((weight) => (weight / totalWeight) * tableWidth);
  const generated = new Date().toLocaleString();
  let y = 0;

  const drawHeader = () => {
    doc.setFillColor(7, 94, 78);
    doc.rect(0, 0, pageWidth, 86, "F");
    doc.setTextColor(255, 255, 255);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(9);
    doc.text("GOLD SHOP · FINANCIAL REPORT", margin, 24);
    doc.setFontSize(18);
    doc.text(reportTitle(report), margin, 47, { maxWidth: tableWidth });
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8);
    doc.text(`Generated ${generated}  ·  Date range ${report.startDate || "All"} — ${report.endDate || "All"}`, margin, 67, { maxWidth: tableWidth });
    y = 106;
    doc.setTextColor(30, 41, 59);
  };

  drawHeader();
  doc.setFont("helvetica", "bold");
  doc.setFontSize(9);
  doc.text("SUMMARY", margin, y);
  y += 14;
  const metrics = summaryCards(report.type, report.summary || {});
  const metricWidth = tableWidth / Math.min(4, metrics.length || 1);
  metrics.forEach(([label, value, kind], index) => {
    const x = margin + (index % 4) * metricWidth;
    if (index && index % 4 === 0) y += 36;
    doc.setFillColor(237, 247, 241);
    doc.roundedRect(x, y, metricWidth - 7, 32, 4, 4, "F");
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7);
    doc.setTextColor(76, 96, 87);
    doc.text(label, x + 7, y + 11, { maxWidth: metricWidth - 16 });
    doc.setFont("helvetica", "bold");
    doc.setFontSize(9);
    doc.setTextColor(7, 94, 78);
    doc.text(kind === "currency" ? formatPdfCurrency(value) : Number(value || 0).toLocaleString("en-IN"), x + 7, y + 25);
  });
  y += 48;

  const rowHeight = 24;
  const drawTableHeader = () => {
    doc.setFillColor(7, 94, 78);
    doc.rect(margin, y, tableWidth, rowHeight, "F");
    doc.setTextColor(255, 255, 255);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(columns.length > 8 ? 5.2 : 6.4);
    let x = margin + 4;
    columns.forEach((column, index) => {
      doc.text(column.label, x, y + 15, { maxWidth: widths[index] - 8 });
      x += widths[index];
    });
    y += rowHeight;
  };
  drawTableHeader();
  doc.setFont("helvetica", "normal");
  doc.setFontSize(columns.length > 8 ? 5 : 6);
  for (const [rowIndex, record] of (report.rows || []).entries()) {
    if (y + rowHeight > pageHeight - 38) {
      doc.addPage();
      drawHeader();
      drawTableHeader();
    }
    if (rowIndex % 2 === 1) {
      doc.setFillColor(246, 249, 247);
      doc.rect(margin, y, tableWidth, rowHeight, "F");
    }
    doc.setDrawColor(222, 231, 225);
    doc.line(margin, y + rowHeight, pageWidth - margin, y + rowHeight);
    doc.setTextColor(45, 55, 50);
    let x = margin + 4;
    columns.forEach((column, index) => {
      const text = doc.splitTextToSize(
        (column.currency ? formatPdfCurrency(record[column.key]) : displayValue(record, column)).replace(/\s+/g, " "),
        widths[index] - 8
      )[0] || "";
      doc.text(text, x, y + 14, { maxWidth: widths[index] - 8 });
      x += widths[index];
    });
    y += rowHeight;
  }
  if (y + rowHeight >= pageHeight - 38) {
    doc.addPage();
    drawHeader();
    drawTableHeader();
  }
  if (y + rowHeight < pageHeight - 38) {
    doc.setFillColor(232, 245, 239);
    doc.rect(margin, y, tableWidth, rowHeight, "F");
    doc.setFont("helvetica", "bold");
    doc.setFontSize(columns.length > 8 ? 5.2 : 6.2);
    doc.setTextColor(7, 94, 78);
    let x = margin + 4;
    columns.forEach((column, index) => {
      let total = "";
      if (column.total) {
        const sum = (report.rows || []).reduce((value, row) => value + (Number(row[column.key]) || 0), 0);
        total = column.currency ? formatPdfCurrency(sum) : sum.toLocaleString("en-IN");
      } else if (index === 0) {
        total = "TOTAL";
      }
      if (total) doc.text(total, x, y + 14, { maxWidth: widths[index] - 8 });
      x += widths[index];
    });
  }

  const pageCount = doc.getNumberOfPages();
  for (let page = 1; page <= pageCount; page += 1) {
    doc.setPage(page);
    doc.setDrawColor(220, 228, 223);
    doc.line(margin, pageHeight - 26, pageWidth - margin, pageHeight - 26);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7);
    doc.setTextColor(100, 116, 110);
    doc.text("Confidential · Generated from authorized Gold Shop records", margin, pageHeight - 13);
    doc.text(`Page ${page} of ${pageCount}`, pageWidth - margin, pageHeight - 13, { align: "right" });
  }
  return doc.output("blob");
}

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const AdminReports = () => {
  const navigate = useNavigate();
  const [activeTab, setActiveTab] = useState("all");
  const [filters, setFilters] = useState(INITIAL_FILTERS);
  const [searchInput, setSearchInput] = useState("");
  const [report, setReport] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const [exporting, setExporting] = useState(false);
  const [shareMenuOpen, setShareMenuOpen] = useState(false);

  useEffect(() => {
    const timeout = window.setTimeout(() => {
      setFilters((current) => current.search === searchInput
        ? current
        : { ...current, search: searchInput, page: 1 });
    }, 250);
    return () => window.clearTimeout(timeout);
  }, [searchInput]);

  useEffect(() => {
    const controller = new AbortController();
    const loadReport = async () => {
      setLoading(true);
      setError("");
      setReport(null);
      try {
        const response = await api.get("/reports", {
          params: {
            type: activeTab,
            ...filters,
            pageSize: PAGE_SIZE
          },
          signal: controller.signal
        });
        setReport({ ...response.data, startDate: filters.startDate, endDate: filters.endDate });
      } catch (requestError) {
        if (requestError.name === "CanceledError" || requestError.code === "ERR_CANCELED") return;
        console.error("Failed to load admin report:", requestError);
        setError(requestError.response?.data?.message || "Reports could not be loaded. Please try again.");
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    };
    loadReport();
    return () => controller.abort();
  }, [activeTab, filters, retry]);

  const updateFilter = useCallback((key, value) => {
    setFilters((current) => ({ ...current, [key]: value, page: 1 }));
  }, []);

  const changeTab = (nextTab) => {
    setActiveTab(nextTab);
    setFilters((current) => ({ ...current, status: "", page: 1 }));
    setShareMenuOpen(false);
  };

  const clearFilters = () => {
    setSearchInput("");
    setFilters(INITIAL_FILTERS);
  };

  const selectedTab = TABS.find((tab) => tab.id === activeTab) || TABS[0];
  const columns = useMemo(() => getColumns(activeTab), [activeTab]);
  const cards = summaryCards(activeTab, report?.summary || {});
  const totalPages = report?.pagination?.totalPages || 0;
  const pageRows = report?.rows || EMPTY_ROWS;
  const financialChartData = useMemo(() => {
    const metrics = summaryCards(activeTab, report?.summary || {}).filter(([, , kind]) => kind === "currency");
    return {
      labels: metrics.map(([label]) => label),
      datasets: [{
        label: "Amount (INR)",
        data: metrics.map(([, value]) => Number(value) || 0),
        backgroundColor: ["#0b806b", "#37a987", "#83cdb1", "#b6e4d1"],
        borderRadius: 6,
        maxBarThickness: 36
      }]
    };
  }, [activeTab, report?.summary]);
  const statusChartData = useMemo(() => {
    const counts = pageRows.reduce((result, row) => {
      const status = activeTab === "billing"
        ? row.payment_status || "Unknown"
        : activeTab === "dealer"
          ? row.status || "Unknown"
          : row.report_status || row.loan_status || "Unknown";
      result[status] = (result[status] || 0) + 1;
      return result;
    }, {});
    const labels = Object.keys(counts);
    return {
      labels,
      datasets: [{
        data: labels.map((label) => counts[label]),
        backgroundColor: ["#0b806b", "#83cdb1", "#f4bb54", "#e36b67", "#64748b"],
        borderColor: "#ffffff",
        borderWidth: 3
      }]
    };
  }, [activeTab, pageRows]);
  const financialChartOptions = {
    indexAxis: "y",
    maintainAspectRatio: false,
    responsive: true,
    plugins: {
      legend: { display: false },
      tooltip: {
        callbacks: {
          label: (context) => `INR ${formatAmount(context.parsed.x)}`
        }
      }
    },
    scales: {
      x: {
        beginAtZero: true,
        grid: { color: "#eef2f0" },
        ticks: { callback: (value) => Number(value).toLocaleString("en-IN") }
      },
      y: { grid: { display: false } }
    }
  };
  const statusChartOptions = {
    maintainAspectRatio: false,
    responsive: true,
    plugins: {
      legend: { position: "bottom", labels: { usePointStyle: true, padding: 18 } },
      tooltip: { callbacks: { label: (context) => `${context.label}: ${context.parsed} records` } }
    }
  };

  const fetchAllFilteredRecords = async () => {
    const first = await api.get("/reports", {
      params: { type: activeTab, ...filters, search: searchInput, page: 1, pageSize: 100 }
    });
    const fullReport = {
      ...first.data,
      startDate: filters.startDate,
      endDate: filters.endDate,
      rows: [...(first.data.rows || [])]
    };
    const pages = first.data.pagination?.totalPages || 1;
    for (let page = 2; page <= pages; page += 1) {
      const response = await api.get("/reports", {
        params: { type: activeTab, ...filters, search: searchInput, page, pageSize: 100 }
      });
      fullReport.rows.push(...(response.data.rows || []));
    }
    return fullReport;
  };

  const exportReport = async (format) => {
    setExporting(true);
    try {
      const filteredReport = await fetchAllFilteredRecords();
      const datePart = new Date().toISOString().slice(0, 10);
      if (format === "xlsx") {
        const blob = await createExcelBlob(filteredReport);
        downloadBlob(blob, `gold-shop-${activeTab}-report-${datePart}.xlsx`);
      } else {
        downloadBlob(await createPdfBlob(filteredReport), `gold-shop-${activeTab}-report-${datePart}.pdf`);
      }
    } catch (exportError) {
      console.error(`Failed to export ${format} report:`, exportError);
      toast.error("The report could not be exported. Please try again.");
    } finally {
      setExporting(false);
    }
  };

  const sharePdf = async () => {
    try {
      const filteredReport = await fetchAllFilteredRecords();
      const file = new File(
        [await createPdfBlob(filteredReport)],
        `gold-shop-${activeTab}-report.pdf`,
        { type: "application/pdf" }
      );
      if (navigator.share && navigator.canShare?.({ files: [file] })) {
        await navigator.share({
          title: reportTitle(filteredReport),
          text: getSummaryText(filteredReport),
          files: [file]
        });
      } else {
        downloadBlob(file, file.name);
        toast("PDF downloaded. You can now share it manually.");
      }
    } catch (shareError) {
      if (shareError.name !== "AbortError") {
        console.error("Failed to share PDF report:", shareError);
        toast.error("The PDF could not be shared. Try downloading it instead.");
      }
    }
  };

  const shareText = (method) => {
    const summary = report ? getSummaryText(report) : "";
    if (method === "copy") {
      if (!navigator.clipboard?.writeText) {
        toast.error("Copying is not available in this browser.");
      } else {
        navigator.clipboard.writeText(summary)
          .then(() => toast.success("Report summary copied."))
          .catch((copyError) => {
          console.error("Failed to copy report summary:", copyError);
          toast.error("Could not copy the report summary.");
          });
      }
    } else if (method === "whatsapp") {
      window.open(`https://wa.me/?text=${encodeURIComponent(summary)}`, "_blank", "noopener,noreferrer");
    } else {
      window.location.href = `mailto:?subject=${encodeURIComponent(reportTitle(report))}&body=${encodeURIComponent(summary)}`;
    }
    setShareMenuOpen(false);
  };

  const handleSummaryClick = (index) => {
    if (activeTab === "billing" && index === 3) {
      updateFilter("status", "Pending");
    } else {
      const targetTab = ({
        active: "active",
        pending: "pending",
        overdue: "overdue",
        completed: "completed"
      })[activeTab];
      if (targetTab && index === 0) changeTab(targetTab);
    }
    window.requestAnimationFrame(() => {
      document.getElementById("report-records")?.scrollIntoView({ behavior: "smooth", block: "start" });
    });
  };

  const openRow = (row) => {
    if (activeTab === "billing") {
      navigate("/admin/billings", { state: { viewBillingId: row.id } });
    } else if (activeTab === "dealer") {
      navigate("/admin/dealers");
    } else {
      navigate(`/admin/loans/details/${row.id}`);
    }
  };

  return (
    <main className="mx-auto w-full max-w-[1600px] space-y-5 pb-8">
      <header className="flex flex-col justify-between gap-5 rounded-2xl bg-gradient-to-r from-[#064e45] to-[#0b806b] p-5 text-white shadow-sm sm:flex-row sm:items-center sm:p-7">
        <div>
          <div className="mb-2 flex items-center gap-2 text-xs font-bold uppercase tracking-[0.16em] text-emerald-100">
            <BarChart3 size={15} /> Financial insights
          </div>
          <h1 className="text-2xl font-black tracking-tight sm:text-3xl">Admin Reports</h1>
          <p className="mt-1 max-w-2xl text-sm text-emerald-50">
            Explore verified loan, billing, and dealer account records.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => exportReport("pdf")} disabled={!report || loading || exporting} className="inline-flex h-10 items-center gap-2 rounded-lg bg-white px-3.5 text-sm font-bold text-emerald-900 transition hover:bg-emerald-50 disabled:opacity-50">
            {exporting ? <LoaderCircle className="animate-spin" size={16} /> : <FileText size={16} />} PDF
          </button>
          <button type="button" onClick={() => exportReport("xlsx")} disabled={!report || loading || exporting} className="inline-flex h-10 items-center gap-2 rounded-lg bg-white px-3.5 text-sm font-bold text-emerald-900 transition hover:bg-emerald-50 disabled:opacity-50">
            {exporting ? <LoaderCircle className="animate-spin" size={16} /> : <FileSpreadsheet size={16} />} Excel
          </button>
          <div className="relative">
            <button type="button" onClick={() => setShareMenuOpen((open) => !open)} disabled={!report || loading} className="inline-flex h-10 items-center gap-2 rounded-lg border border-white/30 bg-white/10 px-3.5 text-sm font-bold text-white transition hover:bg-white/20 disabled:opacity-50">
              <Share2 size={16} /> Share
            </button>
            {shareMenuOpen && (
              <div className="absolute right-0 z-30 mt-2 w-52 rounded-xl border border-slate-200 bg-white p-1.5 text-slate-700 shadow-xl">
                <button type="button" onClick={sharePdf} className="flex w-full items-center gap-2 rounded-lg px-3 py-2.5 text-left text-sm font-semibold hover:bg-emerald-50"><FileText size={15} /> Share PDF</button>
                <button type="button" onClick={() => shareText("whatsapp")} className="flex w-full items-center gap-2 rounded-lg px-3 py-2.5 text-left text-sm font-semibold hover:bg-emerald-50">WhatsApp</button>
                <button type="button" onClick={() => shareText("email")} className="flex w-full items-center gap-2 rounded-lg px-3 py-2.5 text-left text-sm font-semibold hover:bg-emerald-50">Email</button>
                <button type="button" onClick={() => shareText("copy")} className="flex w-full items-center gap-2 rounded-lg px-3 py-2.5 text-left text-sm font-semibold hover:bg-emerald-50">Copy report summary</button>
              </div>
            )}
          </div>
        </div>
      </header>

      <nav aria-label="Report types" className="overflow-x-auto rounded-xl border border-slate-200 bg-white p-1.5 shadow-sm">
        <div className="flex min-w-max gap-1">
          {TABS.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              onClick={() => changeTab(id)}
              aria-current={activeTab === id ? "page" : undefined}
              className={`inline-flex h-10 items-center gap-2 rounded-lg px-3.5 text-sm font-bold transition sm:px-4 ${activeTab === id ? "bg-emerald-800 text-white shadow-sm" : "text-slate-600 hover:bg-emerald-50 hover:text-emerald-900"}`}
            >
              <Icon size={16} /> {label}
            </button>
          ))}
        </div>
      </nav>

      <section aria-label="Report filters" className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="mb-3 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-sm font-extrabold text-slate-800"><Search size={16} className="text-emerald-800" /> Filters</div>
          <button type="button" onClick={clearFilters} className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-bold text-slate-500 transition hover:bg-slate-100 hover:text-emerald-900"><FilterX size={14} /> Clear filters</button>
        </div>
        <div className={`grid gap-3 sm:grid-cols-2 lg:grid-cols-3 ${activeTab === "billing" ? "2xl:grid-cols-5" : "2xl:grid-cols-4"}`}>
          <label className="relative block">
            <span className="mb-1 block text-[11px] font-bold text-slate-500">{activeTab === "dealer" ? "Dealer name, phone or code" : "Customer, mobile or ID"}</span>
            <Search size={15} className="absolute left-3 top-[34px] text-slate-400" />
            <input value={searchInput} onChange={(event) => setSearchInput(event.target.value)} className={`${inputClass} pl-9`} placeholder="Search reports" />
          </label>
          <label>
            <span className="mb-1 block text-[11px] font-bold text-slate-500">Start date</span>
            <span className="relative block"><CalendarDays size={15} className="absolute left-3 top-3 text-slate-400" /><input type="date" className={`${inputClass} pl-9`} value={filters.startDate} onChange={(event) => updateFilter("startDate", event.target.value)} /></span>
          </label>
          <label>
            <span className="mb-1 block text-[11px] font-bold text-slate-500">End date</span>
            <span className="relative block"><CalendarDays size={15} className="absolute left-3 top-3 text-slate-400" /><input type="date" className={`${inputClass} pl-9`} value={filters.endDate} onChange={(event) => updateFilter("endDate", event.target.value)} /></span>
          </label>
          <label>
            <span className="mb-1 block text-[11px] font-bold text-slate-500">Status</span>
            <select className={inputClass} value={filters.status} onChange={(event) => updateFilter("status", event.target.value)}>
              <option value="">All statuses</option>
              {(activeTab === "billing"
                ? ["Paid", "Partial", "Pending"]
                : activeTab === "dealer"
                  ? ["Active", "Inactive", "On Hold"]
                  : ["Active", "Pending", "Inactive", "Suspended", "Overdue", "Completed"]).map((status) => <option key={status} value={status}>{status}</option>)}
            </select>
          </label>
          {activeTab === "billing" ? (
            <label>
              <span className="mb-1 block text-[11px] font-bold text-slate-500">Payment method</span>
              <select className={inputClass} value={filters.paymentMethod} onChange={(event) => updateFilter("paymentMethod", event.target.value)}>
                <option value="">All methods</option>
                {PAYMENT_METHODS.map((method) => <option key={method} value={method}>{method}</option>)}
              </select>
            </label>
          ) : null}
        </div>
      </section>

      <section aria-label={`${selectedTab.label} summary`} className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {cards.map(([label, value, kind, Icon], index) => (
          <button key={label} type="button" onClick={() => handleSummaryClick(index)} className="group min-h-[112px] rounded-xl border border-slate-200 bg-white p-4 text-left shadow-sm transition hover:-translate-y-0.5 hover:border-emerald-200 hover:shadow-md">
            <div className="flex items-center justify-between gap-3">
              <div>
                <p className="text-[11px] font-bold uppercase tracking-wide text-slate-500">{label}</p>
                {loading ? <div className="mt-3 h-6 w-28 animate-pulse rounded bg-slate-100" /> : <p className="mt-2 text-xl font-black tabular-nums text-slate-900">{kind === "currency" ? formatCurrency(value) : Number(value || 0).toLocaleString("en-IN")}</p>}
              </div>
              <span className="flex h-10 w-10 items-center justify-center rounded-lg bg-emerald-50 text-emerald-800 group-hover:bg-emerald-100"><Icon size={19} /></span>
            </div>
          </button>
        ))}
      </section>

      <section aria-label="Report charts" className="grid gap-4 lg:grid-cols-2">
        <article className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
          <div className="mb-4">
            <h2 className="text-sm font-extrabold text-slate-900">Financial overview</h2>
            <p className="mt-1 text-xs text-slate-500">Totals for the selected report and filters</p>
          </div>
          {loading ? (
            <div className="h-64 animate-pulse rounded-lg bg-slate-100" />
          ) : financialChartData.datasets[0].data.length > 0 ? (
            <div className="h-64"><Bar data={financialChartData} options={financialChartOptions} /></div>
          ) : (
            <div className="flex h-64 items-center justify-center text-sm text-slate-400">No financial totals available.</div>
          )}
        </article>
        <article className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
          <div className="mb-4">
            <h2 className="text-sm font-extrabold text-slate-900">Status distribution</h2>
            <p className="mt-1 text-xs text-slate-500">Records on this page</p>
          </div>
          {loading ? (
            <div className="h-64 animate-pulse rounded-lg bg-slate-100" />
          ) : statusChartData.labels.length > 0 ? (
            <div className="h-64"><Doughnut data={statusChartData} options={statusChartOptions} /></div>
          ) : (
            <div className="flex h-64 items-center justify-center text-sm text-slate-400">No records to chart.</div>
          )}
        </article>
      </section>

      <section id="report-records" className="scroll-mt-5 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-4 py-4 sm:px-5">
          <div>
            <h2 className="text-base font-black text-slate-900">{selectedTab.label}</h2>
            <p className="mt-1 flex items-center gap-1.5 text-xs text-slate-500"><Building2 size={13} /> {report?.shopName || "Loading authorized shop scope"}</p>
          </div>
          <span className="rounded-full bg-emerald-50 px-3 py-1.5 text-xs font-bold text-emerald-800">{report?.pagination?.totalRecords ?? 0} records</span>
        </div>
        {error ? (
          <div className="px-5 py-14 text-center">
            <CircleAlert className="mx-auto text-rose-600" size={28} />
            <p className="mt-3 font-bold text-slate-800">Could not load this report</p>
            <p className="mt-1 text-sm text-slate-500">{error}</p>
            <button type="button" onClick={() => setRetry((current) => current + 1)} className="mt-4 inline-flex items-center gap-2 rounded-lg bg-emerald-800 px-4 py-2.5 text-sm font-bold text-white"><RefreshCw size={15} /> Try again</button>
          </div>
        ) : loading ? (
          <div className="space-y-3 p-5" aria-label="Loading report">
            {[0, 1, 2, 3, 4].map((item) => <div key={item} className="h-12 animate-pulse rounded-lg bg-slate-100" />)}
          </div>
        ) : pageRows.length === 0 ? (
          <div className="px-5 py-16 text-center">
            <Receipt className="mx-auto text-slate-300" size={32} />
            <p className="mt-3 font-bold text-slate-800">No records match these filters</p>
            <p className="mt-1 text-sm text-slate-500">Try clearing one or more filters to see available records.</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[1050px] border-collapse text-left text-sm">
              <thead className="bg-[#075e4e] text-white">
                <tr>{columns.map((column) => <th key={column.key} scope="col" className="whitespace-nowrap px-4 py-3 text-[10px] font-extrabold uppercase tracking-wide">{column.label}</th>)}<th className="px-4 py-3 text-[10px] font-extrabold uppercase tracking-wide">Actions</th></tr>
              </thead>
              <tbody>
                {pageRows.map((row) => (
                  <tr key={`${row.id}-${row.payment_id || "bill"}`} onClick={() => openRow(row)} className="cursor-pointer border-b border-slate-100 transition hover:bg-emerald-50/60">
                    {columns.map((column) => <td key={column.key} className="whitespace-nowrap px-4 py-3.5 text-xs text-slate-700">{column.key === "loan_status" || column.key === "payment_status" || column.key === "release_status" || column.key === "status" ? <span className={`rounded-full px-2.5 py-1 text-[10px] font-bold ${row.report_status === "Overdue" || row[column.key] === "Overdue" ? "bg-rose-100 text-rose-800" : row[column.key] === "Completed" || row[column.key] === "Released" || row[column.key] === "Paid" || row[column.key] === "Active" ? "bg-emerald-100 text-emerald-800" : row[column.key] === "Pending" || row[column.key] === "On Hold" ? "bg-amber-100 text-amber-800" : "bg-slate-100 text-slate-700"}`}>{column.key === "loan_status" ? row.report_status || row[column.key] || "—" : row[column.key] || "—"}</span> : <span className={column.currency ? "font-bold tabular-nums text-slate-900" : ""}>{displayValue(row, column)}</span>}</td>)}
                    <td className="px-4 py-3.5"><button type="button" onClick={(event) => { event.stopPropagation(); openRow(row); }} className="rounded-lg border border-emerald-100 px-3 py-1.5 text-xs font-bold text-emerald-800 hover:bg-emerald-50">View</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {!error && totalPages > 0 && (
          <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 px-4 py-3.5">
            <p className="text-xs font-medium text-slate-500">Page {filters.page} of {totalPages} · {report?.pagination?.totalRecords ?? 0} records</p>
            <div className="flex items-center gap-2">
              <button type="button" disabled={filters.page <= 1 || loading} onClick={() => updateFilter("page", filters.page - 1)} className="inline-flex h-9 items-center gap-1 rounded-lg border border-slate-200 px-3 text-xs font-bold text-slate-700 disabled:opacity-40"><ChevronLeft size={15} /> Previous</button>
              <button type="button" disabled={filters.page >= totalPages || loading} onClick={() => updateFilter("page", filters.page + 1)} className="inline-flex h-9 items-center gap-1 rounded-lg border border-slate-200 px-3 text-xs font-bold text-slate-700 disabled:opacity-40">Next <ChevronRight size={15} /></button>
            </div>
          </footer>
        )}
      </section>

      {activeTab === "billing" && (
        <p className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-xs leading-5 text-amber-900">
          <Download size={15} className="mt-0.5 shrink-0" />
          Existing billing records are not linked to loan records. Loan ID is shown as “—” rather than inferred from a bill or transaction.
        </p>
      )}
      {activeTab === "dealer" && (
        <p className="text-xs text-slate-500">Purchase and payment totals use the selected date range. Payable and receivable balances reflect each dealer’s full financial ledger; reversed payments are excluded.</p>
      )}
      {activeTab !== "billing" && activeTab !== "dealer" && (
        <p className="text-xs text-slate-500">Collections and interest paid come from recorded loan renewal entries. Outstanding balances use the stored principal and the existing loan interest rules.</p>
      )}
    </main>
  );
};

export default AdminReports;
