import CustomSelect from "../../Components/CustomSelect.jsx";
import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { FiBox, FiCalendar, FiCheckCircle, FiClock, FiEdit2, FiEye, FiFileText, FiGrid, FiList, FiMapPin, FiPhone, FiPlus, FiPrinter, FiSearch, FiUser } from "react-icons/fi";
import { FaRupeeSign } from "react-icons/fa";
import { toast } from "react-hot-toast";
import api from "../../api";
import { getProductImageUrl } from "../../Components/Home/productDisplay";
import { formatCompactCurrency, formatCurrency } from "../../utils/currency";
import { getReceiptSettings } from "../Pages/receiptSettings";
import DateRangeFilter from "../Components/DateRangeFilter";
import { resolveDatePreset } from "../Components/dateRange";
import { printHtmlDocument } from "../printerAgent";

const MANUAL_ORDER_STATUSES = ["Order Placed", "Confirmed", "Ready"];
const ORDER_STATUS_FILTERS = ["Order Placed", "Confirmed", "Ready", "Billing Pending", "Completed"];

function getOrderStatus(order) {
  return order.order_status === "Bill Completed" ? "Completed" : order.order_status || "Order Placed";
}

function parseCustomer(value) {
  const customer = typeof value === "string" ? JSON.parse(value) : value;
  if (!customer || typeof customer !== "object" || Array.isArray(customer)) {
    throw new TypeError("An order contains invalid customer details.");
  }
  return customer;
}

function parseItems(value) {
  const items = typeof value === "string" ? JSON.parse(value) : value;
  if (!Array.isArray(items)) {
    throw new TypeError("An order contains an invalid products list.");
  }
  return items;
}

function formatOrderDate(value) {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "Date unavailable"
    : date.toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" });
}

function formatShortOrderDate(value) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : date.toLocaleDateString("en-IN");
}

function formatWeight(value) {
  const weight = Number(value);
  return value == null || value === "" || !Number.isFinite(weight)
    ? ""
    : `${weight.toLocaleString("en-IN", { maximumFractionDigits: 3 })} g`;
}

function getOrderDateKey(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0")
  ].join("-");
}

function getPaymentStatus(order) {
  if (order.payment_status === "Paid") return "PAID";
  if (order.payment_status === "Partial") return "PARTIAL";
  const balance = Number(order.balance_due);
  if (Number.isFinite(balance) && balance <= 0) return "PAID";
  const total = Number(order.total_amount);
  if (Number.isFinite(balance) && Number.isFinite(total) && balance < total) return "PARTIAL";
  return Number(order.advance_amount) > 0 ? "PARTIAL" : "UNPAID";
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  })[character]);
}

async function printTackOrder(order) {
  const printWindow = window.open("", "_blank", "width=900,height=700");
  if (!printWindow) {
    toast.error("Allow pop-ups to print this take order.");
    return;
  }
  printWindow.opener = null;
  let receiptSettings;
  try {
    receiptSettings = await getReceiptSettings();
  } catch (error) {
    printWindow.close();
    console.error("Failed to load receipt settings for printing:", error);
    toast.error(error.response?.data?.message || "Could not load receipt settings.");
    return;
  }
  let logoUrl = "";
  if (receiptSettings.logoUrl) {
    try {
      if (/^data:image\/(?:png|jpeg|webp);base64,/i.test(receiptSettings.logoUrl)) {
        logoUrl = receiptSettings.logoUrl;
      } else {
        const parsedLogoUrl = new URL(receiptSettings.logoUrl, window.location.origin);
        if (!["http:", "https:"].includes(parsedLogoUrl.protocol)) {
          throw new Error("Logo URL must use HTTP or HTTPS.");
        }
        logoUrl = parsedLogoUrl.href;
      }
    } catch (error) {
      printWindow.close();
      console.error("Invalid receipt logo URL:", error);
      toast.error("Receipt logo URL is invalid.");
      return;
    }
  }
  const customer = order.customer;
  const address = [
    customer.address,
    [customer.city, customer.district, customer.state, customer.pincode].filter(Boolean).join(", ")
  ].filter(Boolean).join(", ");
  const rows = order.items.map((item, index) => {
    const quantity = Number(item.quantity) || 1;
    const unitPrice = item.price == null || item.price === ""
      ? Number(item.total_price || 0) / quantity
      : Number(item.price);
    return `
      <tr>
        <td>${index + 1}</td>
        <td>${escapeHtml(item.product_name || "Unnamed product")}</td>
        <td>${escapeHtml(quantity)}</td>
        <td>${escapeHtml(item.category || "—")}</td>
        <td>${escapeHtml(item.purity || "—")}</td>
        <td>${escapeHtml(item.making_charge ?? "—")}</td>
        <td>${escapeHtml(item.gross_weight == null ? "—" : formatWeight(item.gross_weight))}</td>
        <td>${escapeHtml(item.wastage_weight == null ? "—" : formatWeight(item.wastage_weight))}</td>
        <td>${escapeHtml(item.net_gold_weight == null ? "—" : formatWeight(item.net_gold_weight))}</td>
        <td class="amount">${Number.isFinite(unitPrice) ? `${escapeHtml(formatCurrency(unitPrice))} / item` : "—"}</td>
        <td class="amount">${escapeHtml(formatCurrency(item.total_price ?? 0))}</td>
      </tr>`;
  }).join("");
  const shopName = escapeHtml(receiptSettings.shopName);
  const shopAddress = escapeHtml(receiptSettings.address);
  const shopGstNumber = escapeHtml(receiptSettings.gstNumber);
  const shopLicenseNumber = escapeHtml(receiptSettings.licenseNumber);
  const footerMessage = escapeHtml(receiptSettings.footerMessage);
  const shopPhone = escapeHtml(receiptSettings.phone);
  const shopEmail = escapeHtml(receiptSettings.email);
  const date = order.created_at ? new Date(order.created_at).toLocaleDateString("en-IN") : "—";

  try {
    printWindow.document.open();
    printWindow.document.write(`<!doctype html>
      <html lang="en">
        <head>
          <meta charset="utf-8" />
          <title>Take order ${escapeHtml(order.order_no)}</title>
          <style>
            * { box-sizing: border-box; }
            body { margin: 0; padding: 36px; color: #1e293b; font: 14px Arial, sans-serif; }
            header { display: flex; flex-direction: column; align-items: center; gap: 12px; padding-bottom: 12px; text-align: center; }
            .brand { display: flex; flex-direction: column; align-items: center; gap: 6px; }
            .logo { display: block; width: 96px; height: 76px; object-fit: contain; }
            h1 { margin: 0 0 6px; color: #00695c; font-size: 26px; }
            .address { max-width: 620px; color: #475569; line-height: 1.5; }
            .invoice-meta { display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; padding: 12px 0; border-top: 1px solid #cbd5e1; border-bottom: 2px solid #00695c; }
            .invoice-meta-right { text-align: right; }
            h2 { margin: 24px 0 10px; font-size: 16px; }
            p { margin: 4px 0; }
            .customer { min-width: 200px; line-height: 1.6; }
            table { width: 100%; margin-top: 12px; border-collapse: collapse; }
            th, td { padding: 10px 8px; border-bottom: 1px solid #e2e8f0; text-align: left; }
            th { background: #f1f5f9; font-size: 11px; text-transform: uppercase; }
            .amount { text-align: right; white-space: nowrap; }
            th.amount { text-align: right; }
            .totals { width: min(100%, 340px); margin: 20px 0 0 auto; }
            .total-row { display: flex; justify-content: space-between; gap: 20px; padding: 6px 0; }
            .grand-total { margin-top: 6px; padding-top: 12px; border-top: 2px solid #cbd5e1; font-size: 18px; font-weight: 700; }
            footer { margin-top: 36px; padding-top: 16px; border-top: 1px solid #cbd5e1; color: #475569; text-align: center; line-height: 1.6; }
            footer .thanks { color: #1e293b; font-weight: 600; }
            @page { margin: 0; }
            @media print { body { padding: 12mm; } }
          </style>
        </head>
        <body>
          <header>
            <div class="brand">
              ${logoUrl ? `<img id="shop-logo" class="logo" src="${escapeHtml(logoUrl)}" alt="${shopName} logo" />` : ""}
              <div>
                <h1>${shopName}</h1>
                ${shopAddress ? `<p class="address">${shopAddress}</p>` : ""}
                ${shopGstNumber ? `<p class="address"><strong>GSTIN:</strong> ${shopGstNumber}</p>` : ""}
                ${shopLicenseNumber ? `<p class="address"><strong>License No:</strong> ${shopLicenseNumber}</p>` : ""}
                ${shopPhone || shopEmail ? `<p class="address">${shopPhone ? `Phone: ${shopPhone}` : ""}${shopPhone && shopEmail ? " · " : ""}${shopEmail ? `Email: ${shopEmail}` : ""}</p>` : ""}
              </div>
            </div>
          </header>
          <div class="invoice-meta">
            <p>Order No: <strong>${escapeHtml(order.order_no || "—")}</strong></p>
            <div class="invoice-meta-right">
              <p>Date: ${escapeHtml(date)}</p>
              <p>Payment: ${escapeHtml(order.payment_status || "Pending")}</p>
              <p>Status: ${escapeHtml(getOrderStatus(order))}</p>
            </div>
          </div>
          <h2>Customer</h2>
          <div class="customer">
            <strong>${escapeHtml(customer.name || "Customer")}</strong>
            ${customer.phone ? `<div>${escapeHtml(customer.phone)}</div>` : ""}
            ${customer.email ? `<div>${escapeHtml(customer.email)}</div>` : ""}
            ${address ? `<div>${escapeHtml(address)}</div>` : ""}
          </div>
          <h2>Items</h2>
          <table>
            <thead><tr><th>S.No.</th><th>Item</th><th>Qty</th><th>Category</th><th>Purity</th><th>Making Charge</th><th>Weight</th><th>Wastage</th><th>Net Weight</th><th class="amount">Rate</th><th class="amount">Amount</th></tr></thead>
            <tbody>${rows || '<tr><td colspan="11">No items</td></tr>'}</tbody>
          </table>
          <div class="totals">
            <div class="total-row"><span>Sub-Total</span><span>${formatCurrency(order.sub_total ?? 0)}</span></div>
            <div class="total-row"><span>GST (${escapeHtml(Number(order.gst_rate || 0))}%, ${order.gst_included ? "Applied" : "Not applied"})</span><span>${formatCurrency(order.gst_amount ?? 0)}</span></div>
            ${Number(order.discount_amount) > 0 ? `<div class="total-row"><span>Discount</span><span>−${formatCurrency(order.discount_amount)}</span></div>` : ""}
            <div class="total-row"><span>Advance Received</span><span>−${formatCurrency(order.advance_amount ?? 0)}</span></div>
            <div class="total-row"><span>Balance Due</span><span>${formatCurrency(order.balance_due ?? 0)}</span></div>
            <div class="total-row grand-total"><span>Total</span><span>${formatCurrency(order.total_amount ?? 0)}</span></div>
          </div>
          <footer>${footerMessage ? `<div class="thanks">${footerMessage}</div>` : ""}</footer>
        </body>
      </html>`);
    printWindow.document.close();
    printWindow.focus();
    const routedToPrinter = await printHtmlDocument(
      printWindow.document.documentElement.outerHTML,
      { context: "receipt", title: `Take order ${order.order_number || ""}` }
    );
    if (routedToPrinter) {
      printWindow.close();
      return;
    }
    let printStarted = false;
    const startPrint = () => {
      if (printStarted || printWindow.closed) return;
      printStarted = true;
      printWindow.focus();
      printWindow.print();
    };
    const logo = printWindow.document.getElementById("shop-logo");
    if (!logo || logo.complete) startPrint();
    else {
      logo.addEventListener("load", startPrint, { once: true });
      logo.addEventListener("error", startPrint, { once: true });
      printWindow.setTimeout(startPrint, 1000);
    }
  } catch (error) {
    printWindow.close();
    console.error("Failed to open tack-order print dialog:", error);
    toast.error("Could not open the print dialog. Please try again.");
  }
}

export default function AllTackOrders() {
  const navigate = useNavigate();
  const [orders, setOrders] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [dateRange, setDateRange] = useState(() => resolveDatePreset("today"));
  const [paymentFilter, setPaymentFilter] = useState("ALL");
  const [orderStatusFilter, setOrderStatusFilter] = useState("ALL");
  const [viewMode, setViewMode] = useState("grid");
  const [retryCount, setRetryCount] = useState(0);
  const [updatingOrderId, setUpdatingOrderId] = useState(null);

  const updateOrderStatus = async (orderId, orderStatus) => {
    setUpdatingOrderId(orderId);
    try {
      const { data } = await api.patch(`/tack-orders/${orderId}/status`, { order_status: orderStatus });
      setOrders((currentOrders) => currentOrders.map((order) => (
        order.id === orderId ? { ...order, order_status: data.order_status } : order
      )));
      toast.success(`Order status changed to ${data.order_status}.`);
    } catch (statusError) {
      console.error("Failed to update tack order status:", statusError);
      toast.error(statusError.response?.data?.message || statusError.message || "Could not update order status.");
    } finally {
      setUpdatingOrderId(null);
    }
  };

  useEffect(() => {
    let active = true;
    const loadOrders = async () => {
      setLoading(true);
      setError("");
      try {
        const { data } = await api.get("/tack-orders");
        if (!Array.isArray(data)) throw new TypeError("The server returned an invalid take-orders list.");
        const parsedOrders = data.map((order) => ({
          ...order,
          customer: parseCustomer(order.customer),
          items: parseItems(order.items)
        }));
        if (active) setOrders(parsedOrders);
      } catch (loadError) {
        console.error("Failed to load tack orders:", loadError);
        if (active) {
          const message = loadError.response?.data?.message || loadError.message || "Could not load take orders.";
          setError(message);
          setOrders([]);
          toast.error(message);
        }
      } finally {
        if (active) setLoading(false);
      }
    };

    window.addEventListener("focus", loadOrders);
    void loadOrders();
    return () => {
      active = false;
      window.removeEventListener("focus", loadOrders);
    };
  }, [retryCount]);

  const filteredOrders = useMemo(() => {
    const query = search.trim().toLowerCase();
    return orders.filter((order) => {
      if (orderStatusFilter !== "ALL" && getOrderStatus(order) !== orderStatusFilter) return false;
      if (paymentFilter !== "ALL" && getPaymentStatus(order) !== paymentFilter) return false;
      const orderDate = getOrderDateKey(order.created_at);
      if (dateRange.startDate && (!orderDate || orderDate < dateRange.startDate)) return false;
      if (dateRange.endDate && (!orderDate || orderDate > dateRange.endDate)) return false;
      if (!query) return true;
      return [
        order.order_no,
        order.customer.name,
        order.customer.phone,
        order.customer.city,
        order.customer.district,
        order.customer.state,
        ...order.items.map((item) => item.product_name)
      ].some((value) => String(value || "").toLowerCase().includes(query));
    });
  }, [orders, search, dateRange, paymentFilter, orderStatusFilter]);

  const pendingOrders = orders.filter((order) => ["Order Placed", "Confirmed"].includes(getOrderStatus(order))).length;
  const billingOrders = orders.filter((order) => getOrderStatus(order) === "Ready").length;
  const outstandingBalance = orders.reduce((total, order) => {
    const balance = Number(order.balance_due);
    return total + (Number.isFinite(balance) ? Math.max(0, balance) : 0);
  }, 0);
  const summaryCards = [
    {
      label: "Total orders",
      value: loading ? "—" : orders.length,
      detail: "All pre-orders",
      icon: <FiBox aria-hidden="true" />,
      iconStyle: "bg-emerald-700 text-white shadow-lg shadow-emerald-900/15",
      detailStyle: "text-emerald-700",
      accentStyle: "border-emerald-100 border-t-4 border-t-emerald-500 bg-gradient-to-br from-white to-emerald-50"
    },
    {
      label: "Awaiting confirmation",
      value: loading ? "—" : pendingOrders,
      detail: "Placed or confirmed",
      icon: <FiClock aria-hidden="true" />,
      iconStyle: "bg-amber-500 text-white shadow-lg shadow-amber-900/15",
      detailStyle: "text-amber-700",
      accentStyle: "border-amber-100 border-t-4 border-t-amber-500 bg-gradient-to-br from-white to-amber-50"
    },
    {
      label: "Ready for billing",
      value: loading ? "—" : billingOrders,
      detail: "Orders marked ready",
      icon: <FiCheckCircle aria-hidden="true" />,
      iconStyle: "bg-sky-700 text-white shadow-lg shadow-sky-900/15",
      detailStyle: "text-sky-700",
      accentStyle: "border-sky-100 border-t-4 border-t-sky-500 bg-gradient-to-br from-white to-sky-50"
    },
    {
      label: "Outstanding balance",
      value: loading ? "—" : formatCompactCurrency(outstandingBalance),
      title: loading ? "—" : formatCurrency(outstandingBalance),
      detail: "Across all take orders",
      icon: <FaRupeeSign aria-hidden="true" />,
      iconStyle: "bg-rose-600 text-white shadow-lg shadow-rose-900/15",
      detailStyle: "text-rose-700",
      accentStyle: "border-rose-100 border-t-4 border-t-rose-500 bg-gradient-to-br from-white to-rose-50"
    }
  ];

  return (
    <section className="min-h-full bg-slate-50/70 p-3 sm:p-4">
      <div className="mx-auto max-w-[1600px] space-y-4">
        <header className="flex flex-wrap items-center justify-between gap-4 rounded-2xl bg-gradient-to-r from-[#063f36] via-[#075348] to-[#0b6b5b] px-5 py-5 text-white shadow-[0_14px_32px_rgba(6,63,54,0.18)] sm:px-7">
          <div>
            <p className="text-[10px] font-extrabold uppercase tracking-[0.18em] text-emerald-200">Order management</p>
            <h1 className="mt-1 text-xl font-black tracking-tight sm:text-2xl">Take order overview</h1>
            <p className="mt-1 text-xs text-white/70 sm:text-sm">Manage customer pre-orders, status, and billing progress.</p>
          </div>
          <button
            type="button"
            onClick={() => navigate("/admin/tack-orders")}
            className="inline-flex h-11 items-center gap-2 rounded-xl bg-white px-4 text-sm font-bold text-[#075348] shadow-sm transition hover:bg-emerald-50"
          >
            <FiPlus size={18} aria-hidden="true" /> New take order
          </button>
        </header>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {summaryCards.map((card) => (
            <article key={card.label} className={`flex min-h-[148px] items-center justify-between gap-4 rounded-2xl border p-5 shadow-sm transition hover:-translate-y-0.5 hover:shadow-md ${card.accentStyle}`}>
              <div className="min-w-0 flex-1">
                <p className="truncate text-xs font-extrabold uppercase tracking-[0.12em] text-slate-500">{card.label}</p>
                <p className="mt-2 truncate text-3xl font-black leading-none text-slate-950" title={card.title || String(card.value)}>{card.value}</p>
                <p className={`mt-4 flex min-w-0 items-center gap-2 text-xs font-bold ${card.detailStyle}`}>
                  <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-current" />
                  <span className="truncate">{card.detail}</span>
                </p>
              </div>
              <span className={`flex h-[60px] w-[60px] shrink-0 items-center justify-center rounded-2xl text-2xl ${card.iconStyle}`}>
                {card.icon}
              </span>
            </article>
          ))}
        </div>

        <section aria-label="Search and filter take orders" className="mb-4 flex flex-wrap items-center gap-3 rounded-2xl border border-slate-200 bg-white p-3 shadow-sm sm:p-4">
          <label className="relative min-w-[220px] flex-1 sm:max-w-[480px]">
            <FiSearch aria-hidden="true" className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search orders, customers, phone..."
              aria-label="Search take orders"
              className="h-[52px] w-full rounded-xl border border-slate-200 bg-slate-50/70 pl-11 pr-4 text-sm text-slate-700 outline-none placeholder:text-slate-400 focus:border-[#00695C] focus:ring-2 focus:ring-emerald-100"
            />
          </label>
          <div className="ml-auto flex flex-wrap items-center justify-end gap-3">
            <DateRangeFilter
              onApply={setDateRange}
              initialPreset="today"
              showActiveRangeDetails={false}
              controlClassName="min-h-[52px] min-w-[170px] px-4"
            />
            <CustomSelect
              value={orderStatusFilter}
              onChange={(event) => setOrderStatusFilter(event.target.value)}
              aria-label="Filter take orders by order status"
              className="h-[52px] min-w-[170px] rounded-xl border border-slate-200 bg-slate-50/70 px-4 text-sm font-semibold text-slate-600 outline-none focus:border-[#00695C] focus:ring-2 focus:ring-emerald-100"
            >
              <option value="ALL">All Order Statuses</option>
              {ORDER_STATUS_FILTERS.map((status) => (
                <option key={status} value={status}>{status}</option>
              ))}
            </CustomSelect>
            <CustomSelect
              value={paymentFilter}
              onChange={(event) => setPaymentFilter(event.target.value)}
              aria-label="Filter take orders by payment status"
              className="h-[52px] min-w-[170px] rounded-xl border border-slate-200 bg-slate-50/70 px-4 text-sm font-semibold text-slate-600 outline-none focus:border-[#00695C] focus:ring-2 focus:ring-emerald-100"
            >
              <option value="ALL">All Payment Statuses</option>
              <option value="PAID">Paid</option>
              <option value="PARTIAL">Partially Paid</option>
              <option value="UNPAID">Unpaid</option>
            </CustomSelect>
            <div role="group" aria-label="Take order view" className="flex h-[52px] items-center rounded-xl bg-slate-100 p-1">
              <button
                type="button"
                onClick={() => setViewMode("list")}
                aria-label="Show take orders as a list"
                aria-pressed={viewMode === "list"}
                className={`flex h-10 w-10 items-center justify-center rounded-lg transition ${viewMode === "list" ? "bg-[#004D40] text-white shadow-sm" : "text-slate-500 hover:bg-white"}`}
              >
                <FiList size={19} />
              </button>
              <button
                type="button"
                onClick={() => setViewMode("grid")}
                aria-label="Show take orders as cards"
                aria-pressed={viewMode === "grid"}
                className={`flex h-10 w-10 items-center justify-center rounded-lg transition ${viewMode === "grid" ? "bg-[#004D40] text-white shadow-sm" : "text-slate-500 hover:bg-white"}`}
              >
                <FiGrid size={18} />
              </button>
            </div>
          </div>
        </section>

        <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
          <div>
            <h2 className="text-sm font-extrabold text-slate-800">Recent take orders</h2>
            <p className="mt-0.5 text-xs text-slate-500">
              {loading ? "Loading orders..." : `${filteredOrders.length} order${filteredOrders.length === 1 ? "" : "s"} found`}
            </p>
          </div>
          {(search || paymentFilter !== "ALL" || orderStatusFilter !== "ALL") && (
            <button
              type="button"
              onClick={() => {
                setSearch("");
                setPaymentFilter("ALL");
                setOrderStatusFilter("ALL");
                setDateRange(resolveDatePreset("today"));
              }}
              className="rounded-lg px-3 py-1.5 text-xs font-bold text-[#087768] transition hover:bg-emerald-50"
            >
              Reset filters
            </button>
          )}
        </div>

        {error ? (
          <div role="alert" className="rounded-2xl border border-rose-200 bg-rose-50 p-5 text-sm text-rose-700">
            <p className="font-semibold">{error}</p>
            <button
              type="button"
              onClick={() => setRetryCount((count) => count + 1)}
              className="mt-3 font-bold underline"
            >
              Try again
            </button>
          </div>
        ) : loading ? (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-5">
            {[1, 2, 3, 4, 5].map((item) => (
              <div key={item} className="h-52 animate-pulse rounded-xl border border-orange-100 bg-white" />
            ))}
          </div>
        ) : filteredOrders.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-orange-200 bg-white px-6 py-16 text-center">
            <FiBox className="mx-auto h-10 w-10 text-orange-300" aria-hidden="true" />
            <h2 className="mt-3 text-lg font-bold text-slate-800">
              {orders.length ? "No take orders match your filters" : "No take orders yet"}
            </h2>
            <p className="mt-1 text-sm text-slate-500">
              {orders.length ? "Adjust your search or filters to see more orders." : "Orders you create will appear here."}
            </p>
          </div>
        ) : (
          <div
            className={viewMode === "list" ? "space-y-4" : "grid items-start gap-3"}
            style={viewMode === "grid"
              ? { gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 320px), 1fr))" }
              : undefined}
          >
            {filteredOrders.map((order) => {
              const customer = order.customer;
              const location = [customer.city, customer.district, customer.state, customer.pincode]
                .filter(Boolean)
                .join(", ");
              const itemCount = order.items.reduce((total, item) => total + Number(item.quantity || 0), 0);
              const orderStatus = order.order_status || "Order Placed";
              const paymentStatus = order.payment_status || "Pending";
              const paidAmount = Number.isFinite(Number(order.paid_amount))
                ? Number(order.paid_amount)
                : Math.max(0, Number(order.total_amount) - Number(order.balance_due));

              if (viewMode === "grid") {
                return (
                  <article key={order.id} className="flex min-w-0 flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm transition hover:-translate-y-0.5 hover:shadow-md">
                    <header className="space-y-3 border-b border-emerald-100 bg-gradient-to-r from-emerald-50 via-white to-amber-50 p-3">
                      <div className="flex min-w-0 items-start justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <p className="text-[9px] font-bold uppercase tracking-wider text-orange-600">Take order</p>
                          <h2 className="truncate text-sm font-black leading-snug text-slate-800" title={order.order_no}>{order.order_no}</h2>
                        </div>
                        <CustomSelect
                          aria-label={`Order status for ${order.order_no}`}
                          value={orderStatus}
                          onChange={(event) => void updateOrderStatus(order.id, event.target.value)}
                          disabled={orderStatus === "Completed" || orderStatus === "Bill Completed" || updatingOrderId === order.id}
                          className={`w-[112px] shrink-0 rounded-full border px-2 py-1.5 text-[10px] font-bold outline-none focus:ring-2 focus:ring-emerald-200 disabled:cursor-not-allowed disabled:opacity-70 ${
                            orderStatus === "Completed" || orderStatus === "Bill Completed"
                              ? "border-emerald-100 bg-emerald-50 text-emerald-700"
                              : "border-slate-200 bg-white text-slate-700"
                          }`}
                        >
                          {!MANUAL_ORDER_STATUSES.includes(orderStatus) && orderStatus !== "Completed" && orderStatus !== "Bill Completed" && (
                            <option value={orderStatus}>{orderStatus}</option>
                          )}
                          {MANUAL_ORDER_STATUSES.map((status) => (
                            <option key={status} value={status}>{status}</option>
                          ))}
                          <option value="Completed" disabled={orderStatus !== "Completed" && orderStatus !== "Bill Completed"}>
                            Completed (automatic)
                          </option>
                        </CustomSelect>
                      </div>
                      <div className="flex min-w-0 items-center justify-between gap-2 text-[11px]">
                        <p className="flex min-w-0 items-center gap-1.5 font-semibold text-slate-700" title={customer.name}>
                          <FiUser className="shrink-0 text-orange-500" aria-hidden="true" />
                          <span className="truncate">{customer.name || "Customer"}</span>
                        </p>
                        <p className="flex shrink-0 items-center gap-1 text-[10px] font-medium text-slate-500">
                          <FiCalendar aria-hidden="true" />
                          {formatShortOrderDate(order.created_at)}
                        </p>
                      </div>
                      <div role="group" aria-label={`Actions for take order ${order.order_no}`} className="grid grid-cols-2 gap-1.5">
                        <button
                          type="button"
                          onClick={() => navigate(`/admin/tackAllOrders/${order.id}`)}
                          aria-label={`View details for take order ${order.order_no}`}
                          className="inline-flex min-h-8 items-center justify-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-[10px] font-bold text-slate-700 transition hover:border-emerald-200 hover:text-emerald-800"
                        >
                          <FiEye aria-hidden="true" /> Details
                        </button>
                        {orderStatus !== "Completed" && orderStatus !== "Bill Completed" && (
                          <button
                            type="button"
                            onClick={() => navigate("/admin/tack-orders", { state: { editTackOrder: order } })}
                            aria-label={`Edit take order ${order.order_no}`}
                            className="inline-flex min-h-8 items-center justify-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-[10px] font-bold text-slate-700 transition hover:border-emerald-200 hover:text-emerald-800"
                          >
                            <FiEdit2 aria-hidden="true" /> Edit
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => printTackOrder(order)}
                          aria-label={`Print take order ${order.order_no}`}
                          className="inline-flex min-h-8 items-center justify-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-[10px] font-bold text-slate-700 transition hover:border-emerald-200 hover:text-emerald-800"
                        >
                          <FiPrinter aria-hidden="true" /> Print
                        </button>
                        {orderStatus === "Ready" && (
                          <button
                            type="button"
                            onClick={() => navigate("/admin/billings", { state: { tackOrderToBill: order } })}
                            aria-label={`Create a bill from take order ${order.order_no}`}
                            className="inline-flex min-h-8 items-center justify-center gap-1 rounded-lg bg-[#00695C] px-2 py-1.5 text-[10px] font-bold text-white transition hover:bg-[#008577]"
                          >
                            <FiFileText aria-hidden="true" />
                            Bill
                          </button>
                        )}
                      </div>
                    </header>

                    <section className="grid gap-2 p-3">
                      {order.items.map((item, index) => {
                        const quantity = Number(item.quantity);
                        const imageUrl = getProductImageUrl({ images: item.image ? [item.image] : [] });
                        const hasUnitPrice = item.price !== null
                          && item.price !== undefined
                          && item.price !== ""
                          && Number.isFinite(Number(item.price));
                        const unitPrice = hasUnitPrice
                          ? Number(item.price)
                          : Number(item.total_price) / (Number.isFinite(quantity) && quantity > 0 ? quantity : 1);

                        return (
                          <div key={`${item.product_id}-${index}`} className="rounded-xl border border-slate-100 bg-slate-50/70 p-3">
                            <div className="flex min-w-0 items-start justify-between gap-2">
                              <div className="flex min-w-0 items-center gap-2.5">
                                <div className="relative flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-slate-200 bg-white text-slate-300">
                                  <FiBox aria-hidden="true" size={20} />
                                  {imageUrl && (
                                    <img
                                      src={imageUrl}
                                      alt={item.product_name || "Product"}
                                      loading="lazy"
                                      onError={(event) => { event.currentTarget.style.display = "none"; }}
                                      className="absolute inset-0 h-full w-full object-cover"
                                    />
                                  )}
                                </div>
                                <div className="min-w-0">
                                  <p className="truncate text-sm font-bold text-slate-800" title={item.product_name}>
                                    {item.product_name || "Unnamed product"}
                                  </p>
                                  <p className="mt-0.5 text-[10px] text-slate-500">
                                    ID: <span className="font-semibold text-slate-700">{item.product_id || "—"}</span>
                                    {" · "}Qty {quantity || 0}
                                  </p>
                                </div>
                              </div>
                              <div className="shrink-0 text-right">
                                <p className="text-[9px] font-medium uppercase tracking-wide text-slate-400">Unit price</p>
                                <p className="mt-0.5 text-xs font-bold text-slate-800">
                                  {Number.isFinite(unitPrice) ? formatCurrency(unitPrice) : "—"}
                                </p>
                              </div>
                            </div>
                            <div className="mt-2 flex flex-wrap gap-1.5">
                              {item.metal_type && (
                                <span className="rounded-md bg-amber-50 px-2 py-1 text-[10px] font-semibold text-amber-800">{item.metal_type}</span>
                              )}
                              {item.purity && (
                                <span className="rounded-md bg-emerald-50 px-2 py-1 text-[10px] font-semibold text-emerald-800">{item.purity}</span>
                              )}
                              {[item.variant_color, item.variant_size].filter(Boolean).length > 0 && (
                                <span className="rounded-md bg-white px-2 py-1 text-[10px] font-medium text-slate-600">
                                  {[item.variant_color, item.variant_size].filter(Boolean).join(" / ")}
                                </span>
                              )}
                              {formatWeight(item.net_gold_weight) && (
                                <span className="rounded-md bg-white px-2 py-1 text-[10px] font-medium text-slate-600">
                                  Net {formatWeight(item.net_gold_weight)}
                                </span>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </section>
                    <footer className="mt-auto border-t border-slate-100 bg-slate-50/70 px-3 py-3">
                      <div className="flex items-center justify-between gap-3">
                        <span className="text-xs font-semibold text-slate-500">Order total</span>
                        <span className="text-sm font-black text-slate-900">{formatCurrency(order.total_amount ?? 0)}</span>
                      </div>
                      <div className="mt-1.5 flex items-center justify-between gap-3 text-[10px]">
                        <span className="font-medium text-emerald-700">Paid {formatCurrency(paidAmount)}</span>
                        <span className="font-bold text-rose-700">Due {formatCurrency(order.balance_due ?? 0)}</span>
                      </div>
                    </footer>
                  </article>
                );
              }

              return (
                <article key={order.id} className="overflow-hidden rounded-2xl border border-orange-100 bg-white shadow-sm">
                  <header className="flex flex-wrap items-center justify-between gap-3 border-b border-orange-100 bg-gradient-to-r from-orange-50 to-white px-5 py-4">
                    <div>
                      <p className="text-xs font-bold uppercase tracking-wider text-orange-600">Take order</p>
                      <h2 className="mt-0.5 text-lg font-black text-slate-800">{order.order_no}</h2>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <CustomSelect
                        aria-label={`Order status for ${order.order_no}`}
                        value={orderStatus}
                        onChange={(event) => void updateOrderStatus(order.id, event.target.value)}
                        disabled={orderStatus === "Completed" || orderStatus === "Bill Completed" || updatingOrderId === order.id}
                        className={`rounded-full border px-3 py-1.5 text-xs font-bold outline-none focus:ring-2 focus:ring-emerald-200 disabled:cursor-not-allowed disabled:opacity-70 ${
                          orderStatus === "Completed" || orderStatus === "Bill Completed"
                            ? "border-emerald-100 bg-emerald-50 text-emerald-700"
                            : "border-slate-200 bg-white text-slate-700"
                        }`}
                      >
                        {!MANUAL_ORDER_STATUSES.includes(orderStatus) && orderStatus !== "Completed" && orderStatus !== "Bill Completed" && (
                          <option value={orderStatus}>{orderStatus}</option>
                        )}
                        {MANUAL_ORDER_STATUSES.map((status) => (
                          <option key={status} value={status}>{status}</option>
                        ))}
                        <option value="Completed" disabled={orderStatus !== "Completed" && orderStatus !== "Bill Completed"}>
                          Completed (automatic)
                        </option>
                      </CustomSelect>
                      <span className={`rounded-full px-3 py-1.5 text-xs font-bold ${
                        paymentStatus === "Paid" ? "bg-emerald-50 text-emerald-700" : "bg-amber-50 text-amber-700"
                      }`}>
                        Payment: {paymentStatus}
                      </span>
                      <div className="flex items-center gap-2 rounded-full bg-white px-3 py-1.5 text-xs font-bold text-slate-600 shadow-sm">
                        <FiCalendar aria-hidden="true" />
                        {formatOrderDate(order.created_at)}
                      </div>
                      <button
                        type="button"
                        onClick={() => navigate(`/admin/tackAllOrders/${order.id}`)}
                        aria-label={`View details for take order ${order.order_no}`}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-700 transition hover:border-emerald-200 hover:text-emerald-800"
                      >
                        <FiEye aria-hidden="true" /> Details
                      </button>
                      {orderStatus !== "Completed" && orderStatus !== "Bill Completed" && (
                        <button
                          type="button"
                          onClick={() => navigate("/admin/tack-orders", { state: { editTackOrder: order } })}
                          aria-label={`Edit take order ${order.order_no}`}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-700 transition hover:border-emerald-200 hover:text-emerald-800"
                        >
                          <FiEdit2 aria-hidden="true" /> Edit
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => printTackOrder(order)}
                        aria-label={`Print take order ${order.order_no}`}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-700 transition hover:border-emerald-200 hover:text-emerald-800"
                      >
                        <FiPrinter aria-hidden="true" /> Print
                      </button>
                      {orderStatus === "Ready" && (
                        <button
                          type="button"
                          onClick={() => navigate("/admin/billings", { state: { tackOrderToBill: order } })}
                          aria-label={`Create a bill from take order ${order.order_no}`}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-[#00695C] px-3 py-2 text-xs font-bold text-white transition hover:bg-[#008577]"
                        >
                          <FiFileText aria-hidden="true" />
                          Bill
                        </button>
                      )}
                    </div>
                  </header>

                  <div className={`grid gap-5 p-5 ${viewMode === "list" ? "lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)_220px]" : "grid-cols-1"}`}>
                    <section>
                      <h3 className="mb-3 text-xs font-extrabold uppercase tracking-wider text-slate-400">Customer</h3>
                      <p className="flex items-center gap-2 font-bold text-slate-800">
                        <FiUser className="shrink-0 text-orange-500" aria-hidden="true" />
                        {customer.name}
                      </p>
                      <p className="mt-2 flex items-center gap-2 text-sm text-slate-600">
                        <FiPhone className="shrink-0 text-slate-400" aria-hidden="true" />
                        {customer.phone}
                      </p>
                      {customer.email && <p className="mt-2 break-all text-sm text-slate-600">{customer.email}</p>}
                      {(location || customer.address) && (
                        <p className="mt-2 flex items-start gap-2 text-sm text-slate-600">
                          <FiMapPin className="mt-0.5 shrink-0 text-slate-400" aria-hidden="true" />
                          <span>{[customer.address, location].filter(Boolean).join(", ")}</span>
                        </p>
                      )}
                    </section>

                    <section>
                      <h3 className="mb-3 text-xs font-extrabold uppercase tracking-wider text-slate-400">
                        Products · {itemCount} item{itemCount === 1 ? "" : "s"}
                      </h3>
                      <div className="space-y-2">
                        {order.items.map((item, index) => {
                          const imageUrl = getProductImageUrl({ images: item.image ? [item.image] : [] });
                          return (
                            <div key={`${item.product_id}-${index}`} className="flex items-center justify-between gap-3 rounded-xl bg-slate-50 px-3 py-2.5">
                              <div className="flex min-w-0 items-center gap-3">
                                <div className="relative flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-slate-200 bg-white text-slate-300">
                                  <FiBox aria-hidden="true" size={18} />
                                  {imageUrl && (
                                    <img
                                      src={imageUrl}
                                      alt={item.product_name || "Product"}
                                      loading="lazy"
                                      onError={(event) => { event.currentTarget.style.display = "none"; }}
                                      className="absolute inset-0 h-full w-full object-cover"
                                    />
                                  )}
                                </div>
                                <div className="min-w-0">
                                  <p className="truncate text-sm font-bold text-slate-700">{item.product_name}</p>
                                  <p className="mt-0.5 text-xs text-slate-500">
                                    Qty {item.quantity}
                                    {[item.variant_color, item.variant_size].filter(Boolean).length > 0
                                      ? ` · ${[item.variant_color, item.variant_size].filter(Boolean).join(" / ")}`
                                      : ""}
                                  </p>
                                  {formatWeight(item.net_gold_weight) && (
                                    <p className="mt-1 text-xs font-medium text-emerald-700">
                                      Net weight: {formatWeight(item.net_gold_weight)}
                                    </p>
                                  )}
                                </div>
                              </div>
                              <p className="shrink-0 text-sm font-bold text-slate-700">{formatCurrency(item.total_price)}</p>
                            </div>
                          );
                        })}
                      </div>
                    </section>

                    <section className="rounded-xl bg-[#2c160c] p-4 text-white">
                      <h3 className="mb-3 text-xs font-extrabold uppercase tracking-wider text-orange-200">Payment summary</h3>
                      <div className="space-y-2 text-sm">
                        <div className="flex justify-between gap-2 text-white/65">
                          <span>Subtotal</span><span>{formatCurrency(order.sub_total)}</span>
                        </div>
                        <div className="flex justify-between gap-2 text-white/65">
                          <span>GST amount</span><span>{formatCurrency(order.gst_amount)}</span>
                        </div>
                        <div className="flex justify-between gap-2 text-white/65">
                          <span>Discount</span><span>-{formatCurrency(order.discount_amount)}</span>
                        </div>
                        <div className="flex justify-between gap-2 text-white/65">
                          <span>Paid amount</span><span>{formatCurrency(paidAmount)}</span>
                        </div>
                        <div className="flex justify-between gap-2 border-t border-white/15 pt-2 font-extrabold text-orange-200">
                          <span>Balance due</span><span>{formatCurrency(order.balance_due)}</span>
                        </div>
                        <div className="flex justify-between gap-2 border-t border-white/15 pt-2 font-black">
                          <span>Total</span><span>{formatCurrency(order.total_amount)}</span>
                        </div>
                      </div>
                    </section>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}