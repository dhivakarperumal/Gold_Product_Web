import CustomSelect from "../../Components/CustomSelect.jsx";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { FiArrowLeft, FiBox, FiCalendar, FiCheckCircle, FiChevronDown, FiClock, FiCreditCard, FiDollarSign, FiDownload, FiEdit2, FiEye, FiFileText, FiGrid, FiImage, FiList, FiMessageCircle, FiPlus, FiPrinter, FiRepeat, FiSave, FiSearch, FiTrash2, FiUpload, FiUser, FiX } from "react-icons/fi";
import { toast } from "react-hot-toast";
import api from "../../api";
import DateRangeFilter from "../Components/DateRangeFilter";
import useGoldRates from "../../PrivateRouter/useGoldRates";
import { getReceiptSettings } from "./receiptSettings";
import { formatCompactCurrency as compactCurrency, formatCurrency as currency, roundCurrencyAmount } from "../../utils/currency";
import { resolveBackendImageUrl } from "../../Components/Home/productDisplay";
import { printHtmlDocument } from "../printerAgent";
import { getExchangeAmount, getExchangeNetWeight, getExchangeRate } from "./billingExchange";

const EMPTY_CUSTOMER = { name: "", phone: "", alternate_mobile: "", email: "", address: "" };
const PAYMENT_METHOD_OPTIONS = ["Cash", "UPI", "Card", "Bank Transfer", "Cheque", "Other"];
const BILL_PAGE_SIZE = 10;
const BILLING_BACKUP_FORMAT = "gold-shop-billing-backup";
const BILLING_BACKUP_MAX_FILE_SIZE = 8 * 1024 * 1024;
const BILL_BACKUP_COLUMNS = [
  "invoice_no",
  "customers_json",
  "products_json",
  "exchanges_json",
  "payment_type",
  "sub_total",
  "discount_amount",
  "gst_amount",
  "gst_rate",
  "tax_mode",
  "total_amount",
  "paid_amount",
  "balance_due",
  "source_tack_order_id_reference",
  "created_at",
  "updated_at"
];
const BILL_PAYMENT_BACKUP_COLUMNS = [
  "invoice_no",
  "payment_kind",
  "amount",
  "payment_method",
  "reference_number",
  "payment_date"
];
const EMPTY_PRODUCT = {
  product_id: "",
  product_name: "",
  category: "",
  purity: "",
  gross_weight: null,
  net_gold_weight: null,
  making_charge_type: "",
  making_charge: null,
  rate_per_gram: null,
  rate_unit: "gram",
  quantity: 1,
  price: ""
};
const EMPTY_MANUAL_PRODUCT = {
  product_id: "",
  product_name: "",
  product_name_tamil: "",
  category: "Manual",
  metal_type: "Gold",
  purity: "",
  gross_weight: "",
  stone_weight: "0",
  net_gold_weight: null,
  making_charge_type: "Fixed Amount",
  making_charge: "0",
  making_charge_amount: 0,
  coolie: "0",
  wastage_type: "Fixed Amount",
  wastage: "0",
  wastage_amount: 0,
  rate_per_gram: "",
  rate_unit: "gram",
  quantity: 1,
  price: ""
};
const EMPTY_EXCHANGE = { product_name: "", product_name_tamil: "", category: "Exchange", metal_type: "Gold", purity: "", weight: "", wastage_weight: "", exchange_amount: "", rate_per_unit: "" };
const PURITY_LABELS = { "999": "24K", "916": "22K", "833": "20K", "750": "18K", "585": "14K" };
const inputClass = "mt-1 block w-full rounded-lg border border-slate-200 px-3 py-2.5 text-sm text-slate-800 outline-none focus:border-[#008577] focus:ring-2 focus:ring-emerald-100";
const labelClass = "block text-xs font-semibold text-slate-600";

function getLocalDateInputValue(date = new Date()) {
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0")
  ].join("-");
}

function calculateManualProductPrice(product) {
  const grossWeight = Number(product.gross_weight) || 0;
  const stoneWeight = Number(product.stone_weight) || 0;
  const netWeight = Math.round(Math.max(0, grossWeight - stoneWeight) * 1000) / 1000;
  const rate = Number(product.rate_per_gram) || 0;
  const goldValue = Math.round((netWeight * rate + Number.EPSILON) * 100) / 100;
  const makingChargeValue = Number(product.making_charge) || 0;
  const wastageValue = Number(product.wastage) || 0;
  const coolieValue = Number(product.coolie) || 0;
  const makingChargeAmount = product.making_charge_type === "Percentage"
    ? Math.round(goldValue * makingChargeValue) / 100
    : makingChargeValue;
  const wastageAmount = product.wastage_type === "Percentage"
    ? Math.round(goldValue * wastageValue) / 100
    : wastageValue;
  const total = Math.round((goldValue + makingChargeAmount + wastageAmount + coolieValue + Number.EPSILON) * 100) / 100;
  return { netWeight, goldValue, makingChargeAmount, wastageAmount, total };
}

function getEmptyManualProduct(metalRates) {
  const firstGoldRate = metalRates.find((rate) => rate.metal_type === "Gold");
  const firstRateValue = firstGoldRate?.rate_per_unit ?? firstGoldRate?.rate_per_gram;
  return {
    ...EMPTY_MANUAL_PRODUCT,
    purity: firstGoldRate ? PURITY_LABELS[firstGoldRate.purity] || firstGoldRate.purity : "",
    rate_per_gram: firstRateValue == null ? "" : String(firstRateValue)
  };
}

function buildManualBillProduct(productToAdd, savedProductNames) {
  const quantity = Number(productToAdd.quantity);
  const productName = String(productToAdd.product_name || "").trim();
  const savedName = savedProductNames.find(
    (item) => item.name_english.toLocaleLowerCase() === productName.toLocaleLowerCase()
  );
  const grossWeight = Number(productToAdd.gross_weight);
  const stoneWeight = Number(productToAdd.stone_weight || 0);
  const rate = Number(productToAdd.rate_per_gram);
  const makingCharge = Number(productToAdd.making_charge);
  const wastage = Number(productToAdd.wastage);
  const coolie = Number(productToAdd.coolie);
  if (!productName) return { error: "Enter a product name or choose a saved name." };
  if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > 10000) {
    return { error: "Enter a valid product quantity between 1 and 10000." };
  }
  if (!productToAdd.metal_type) {
    return { error: "Choose a metal." };
  }
  if (!Number.isFinite(grossWeight) || grossWeight <= 0
    || !Number.isFinite(stoneWeight) || stoneWeight < 0 || stoneWeight > grossWeight) {
    return { error: "Enter valid gross and stone weights; stone weight cannot exceed gross weight." };
  }
  if (!Number.isFinite(rate) || rate <= 0) return { error: "Enter a valid rate per gram." };
  if (!Number.isFinite(makingCharge) || makingCharge < 0
    || (productToAdd.making_charge_type === "Percentage" && makingCharge > 100)) {
    return { error: "Enter a valid making charge." };
  }
  if (!Number.isFinite(wastage) || wastage < 0
    || (productToAdd.wastage_type === "Percentage" && wastage > 100)) {
    return { error: "Enter a valid wastage charge." };
  }
  if (!Number.isFinite(coolie) || coolie < 0) {
    return { error: "Enter a valid coolie amount." };
  }
  const estimate = calculateManualProductPrice(productToAdd);
  const enteredTotal = String(productToAdd.price ?? "").trim();
  const finalTotal = enteredTotal === "" ? estimate.total : Number(enteredTotal);
  if (!Number.isFinite(finalTotal) || finalTotal <= 0) {
    return { error: "The item estimate must be greater than zero." };
  }
  return {
    product: {
      ...productToAdd,
      product_id: "",
      product_name: savedName?.name_english || productName,
      product_name_tamil: savedName?.name_tamil || "",
      category: "Manual",
      gross_weight: grossWeight,
      stone_weight: stoneWeight,
      net_gold_weight: estimate.netWeight,
      making_charge: makingCharge,
      making_charge_amount: estimate.makingChargeAmount,
      wastage,
      wastage_amount: estimate.wastageAmount,
      coolie,
      rate_per_gram: rate,
      quantity,
      price: finalTotal
    }
  };
}

function decodeArray(value) {
  if (Array.isArray(value)) return value;
  if (typeof value !== "string") return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function downloadFile(blob, filename) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function getBillPdfFilename(invoiceNumber) {
  const safeInvoiceNumber = String(invoiceNumber || "invoice").replace(/[^a-zA-Z0-9._-]/g, "-");
  return `bill-${safeInvoiceNumber}.pdf`;
}

function getWhatsAppNumber(phone) {
  let digits = String(phone || "").replace(/\D/g, "");
  if (digits.startsWith("00")) digits = digits.slice(2);
  if (digits.length === 11 && digits.startsWith("0")) digits = digits.slice(1);
  if (digits.length === 10) digits = `91${digits}`;
  return /^\d{8,15}$/.test(digits) ? digits : "";
}

function readBackupRows(sheet, expectedColumns) {
  if (!sheet || sheet.rowCount < 1) throw new Error("The backup is missing a required worksheet.");
  const headers = sheet.getRow(1).values.slice(1).map((value) => String(value ?? "").trim());
  const missingColumn = expectedColumns.find((column) => !headers.includes(column));
  if (missingColumn) throw new Error(`The backup is missing the ${missingColumn} column.`);

  const rows = [];
  for (let rowNumber = 2; rowNumber <= sheet.rowCount; rowNumber += 1) {
    const row = sheet.getRow(rowNumber);
    if (headers.every((_, index) => row.getCell(index + 1).value == null || row.getCell(index + 1).value === "")) continue;
    rows.push(Object.fromEntries(headers.map((header, index) => [header, row.getCell(index + 1).value])));
  }
  return rows;
}

function readBackupJson(value, label) {
  if (Array.isArray(value)) return value;
  if (typeof value !== "string") throw new Error(`${label} must contain JSON data.`);
  try {
    return JSON.parse(value);
  } catch {
    throw new Error(`${label} contains invalid JSON.`);
  }
}

function readBackupDateTime(value, label) {
  if (value instanceof Date && Number.isFinite(value.valueOf())) {
    const pad = (part) => String(part).padStart(2, "0");
    return `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())} ${pad(value.getHours())}:${pad(value.getMinutes())}:${pad(value.getSeconds())}`;
  }
  if (typeof value !== "string") throw new Error(`${label} must contain a date and time.`);
  const match = value.trim().replace("T", " ").match(/^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2})(?::(\d{2}))?$/);
  if (!match) throw new Error(`${label} must use YYYY-MM-DD HH:mm:ss format.`);
  return `${match[1]} ${match[2]}:${match[3] || "00"}`;
}

function readBackupNumber(value, label) {
  if (typeof value !== "number" && typeof value !== "string") throw new Error(`${label} must be a number.`);
  const number = Number(value);
  if (!Number.isFinite(number)) throw new Error(`${label} must be a valid number.`);
  return number;
}

async function createBillingBackupBlob(backup, bills, payments) {
  const { default: ExcelJS } = await import("exceljs");
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "Gold Shop Billing History";
  workbook.created = new Date();
  const billSheet = workbook.addWorksheet("Bills");
  billSheet.columns = BILL_BACKUP_COLUMNS.map((key) => ({
    header: key,
    key,
    width: key.endsWith("_json") ? 52 : key.includes("date") || key.includes("at") ? 22 : 20
  }));
  for (const bill of bills) {
    billSheet.addRow({
      invoice_no: bill.invoice_no,
      customers_json: JSON.stringify(decodeArray(bill.customers)),
      products_json: JSON.stringify(decodeArray(bill.products)),
      exchanges_json: JSON.stringify(decodeArray(bill.exchanges)),
      payment_type: bill.payment_type,
      sub_total: Number(bill.sub_total) || 0,
      discount_amount: Number(bill.discount_amount) || 0,
      gst_amount: Number(bill.gst_amount) || 0,
      gst_rate: Number(bill.gst_rate) || 0,
      tax_mode: bill.tax_mode,
      total_amount: Number(bill.total_amount) || 0,
      paid_amount: Number(bill.paid_amount) || 0,
      balance_due: Number(bill.balance_due) || 0,
      source_tack_order_id_reference: bill.source_tack_order_id ?? "",
      created_at: bill.created_at,
      updated_at: bill.updated_at || ""
    });
  }
  billSheet.views = [{ state: "frozen", ySplit: 1 }];
  billSheet.autoFilter = {
    from: "A1",
    to: `${billSheet.getColumn(BILL_BACKUP_COLUMNS.length).letter}${Math.max(1, bills.length + 1)}`
  };
  for (const column of ["sub_total", "discount_amount", "gst_amount", "total_amount", "paid_amount", "balance_due"]) {
    billSheet.getColumn(column).numFmt = '"₹"#,##0.00';
  }
  billSheet.getRow(1).font = { bold: true, color: { argb: "FFFFFFFF" } };
  billSheet.getRow(1).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF075E4E" } };

  const paymentSheet = workbook.addWorksheet("Payments");
  paymentSheet.columns = BILL_PAYMENT_BACKUP_COLUMNS.map((key) => ({
    header: key,
    key,
    width: key === "reference_number" ? 32 : 22
  }));
  for (const payment of payments) {
    paymentSheet.addRow({
      ...payment,
      amount: Number(payment.amount) || 0,
      reference_number: payment.reference_number || ""
    });
  }
  paymentSheet.views = [{ state: "frozen", ySplit: 1 }];
  paymentSheet.autoFilter = {
    from: "A1",
    to: `${paymentSheet.getColumn(BILL_PAYMENT_BACKUP_COLUMNS.length).letter}${Math.max(1, payments.length + 1)}`
  };
  paymentSheet.getColumn("amount").numFmt = '"₹"#,##0.00';
  paymentSheet.getRow(1).font = { bold: true, color: { argb: "FFFFFFFF" } };
  paymentSheet.getRow(1).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF075E4E" } };

  const sumBills = (key) => bills.reduce((total, bill) => total + (Number(bill[key]) || 0), 0);
  const sumPayments = (kind) => payments
    .filter((payment) => payment.payment_kind === kind)
    .reduce((total, payment) => total + (Number(payment.amount) || 0), 0);
  const paymentReceipts = sumPayments("PAYMENT");
  const refunds = sumPayments("REFUND");
  const summarySheet = workbook.addWorksheet("Summary");
  summarySheet.columns = [{ width: 34 }, { width: 24 }];
  summarySheet.mergeCells("A1:B1");
  summarySheet.getCell("A1").value = "Billing Export Summary";
  summarySheet.getCell("A1").font = { bold: true, size: 15, color: { argb: "FFFFFFFF" } };
  summarySheet.getCell("A1").fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF075E4E" } };
  summarySheet.addRow(["Metric", "Total"]);
  summarySheet.addRows([
    ["Invoices", bills.length],
    ["Subtotal", sumBills("sub_total")],
    ["Discounts", sumBills("discount_amount")],
    ["GST", sumBills("gst_amount")],
    ["Total billed", sumBills("total_amount")],
    ["Paid amount on invoices", sumBills("paid_amount")],
    ["Outstanding balance", sumBills("balance_due")],
    ["Payment records", payments.length],
    ["Payments received", paymentReceipts],
    ["Refunds", refunds],
    ["Net payment collection", paymentReceipts - refunds]
  ]);
  summarySheet.getRow(2).font = { bold: true, color: { argb: "FFFFFFFF" } };
  summarySheet.getRow(2).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF13806D" } };
  summarySheet.views = [{ state: "frozen", ySplit: 2 }];
  for (const rowNumber of [4, 5, 6, 7, 8, 9, 11, 12, 13]) {
    summarySheet.getCell(`B${rowNumber}`).numFmt = '"₹"#,##0.00';
  }

  const manifest = workbook.addWorksheet("Manifest");
  manifest.columns = [{ width: 34 }, { width: 78 }];
  manifest.addRows([
    ["Backup format", backup.format],
    ["Version", backup.version],
    ["Exported at", new Date().toISOString()],
    ["Scope", "Bills matching the active date, payment type, and search filters"],
    ["Tack orders", "Source tack-order IDs are references only and are not relinked during import."],
    ["Payment history", "Bills without recorded payment events retain their paid and balance totals; no payment events are fabricated."]
  ]);
  manifest.getRow(1).font = { bold: true, color: { argb: "FF075E4E" } };

  const buffer = await workbook.xlsx.writeBuffer();
  return new Blob([buffer], {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
  });
}

async function parseBillingBackupFile(file) {
  if (file.size > BILLING_BACKUP_MAX_FILE_SIZE) {
    throw new Error("Backup files must be 8 MB or smaller.");
  }
  const { default: ExcelJS } = await import("exceljs");
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(await file.arrayBuffer());
  const manifest = workbook.getWorksheet("Manifest");
  if (manifest?.getCell("B1").value !== BILLING_BACKUP_FORMAT
    || Number(manifest?.getCell("B2").value) !== 1) {
    throw new Error("Select a supported Gold Shop billing backup file.");
  }
  const billRows = readBackupRows(workbook.getWorksheet("Bills"), BILL_BACKUP_COLUMNS);
  const paymentRows = readBackupRows(workbook.getWorksheet("Payments"), BILL_PAYMENT_BACKUP_COLUMNS);
  const bills = billRows.map((row, index) => ({
    invoice_no: String(row.invoice_no ?? ""),
    customers: readBackupJson(row.customers_json, `Bills row ${index + 2} customers`),
    products: readBackupJson(row.products_json, `Bills row ${index + 2} products`),
    exchanges: readBackupJson(row.exchanges_json, `Bills row ${index + 2} exchanges`),
    payment_type: row.payment_type,
    sub_total: readBackupNumber(row.sub_total, `Bills row ${index + 2} subtotal`),
    discount_amount: readBackupNumber(row.discount_amount, `Bills row ${index + 2} discount`),
    gst_amount: readBackupNumber(row.gst_amount, `Bills row ${index + 2} GST amount`),
    gst_rate: readBackupNumber(row.gst_rate, `Bills row ${index + 2} GST rate`),
    tax_mode: row.tax_mode,
    total_amount: readBackupNumber(row.total_amount, `Bills row ${index + 2} total`),
    paid_amount: readBackupNumber(row.paid_amount, `Bills row ${index + 2} paid amount`),
    balance_due: readBackupNumber(row.balance_due, `Bills row ${index + 2} balance due`),
    created_at: readBackupDateTime(row.created_at, `Bills row ${index + 2} created_at`),
    updated_at: row.updated_at ? readBackupDateTime(row.updated_at, `Bills row ${index + 2} updated_at`) : null
  }));
  const payments = paymentRows.map((row, index) => ({
    invoice_no: String(row.invoice_no ?? ""),
    payment_kind: row.payment_kind,
    amount: readBackupNumber(row.amount, `Payments row ${index + 2} amount`),
    payment_method: row.payment_method,
    reference_number: row.reference_number == null ? "" : String(row.reference_number),
    payment_date: readBackupDateTime(row.payment_date, `Payments row ${index + 2} payment_date`)
  }));
  return { format: BILLING_BACKUP_FORMAT, version: 1, bills, payments };
}

function getProductImage(product) {
  const rawImages = product.images;
  const images = Array.isArray(rawImages) ? rawImages : decodeArray(rawImages);
  const image = images.find((value) => typeof value === "string" && value.trim())
    || (typeof rawImages === "string" && !rawImages.trim().startsWith("[") ? rawImages : "");
  if (!image) return "";
  return resolveBackendImageUrl(image);
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    "\"": "&quot;",
    "'": "&#39;"
  })[character]);
}

function formatWeight(value, unit = "") {
  if (value == null || value === "") return "—";
  const formatted = Number(value).toLocaleString("en-IN", { maximumFractionDigits: 3 });
  return unit ? `${formatted} ${unit}` : formatted;
}

function formatMakingCharge(product) {
  if (product.making_charge == null || product.making_charge === "") return "—";
  const value = Number(product.making_charge);
  if (!Number.isFinite(value)) return "—";
  return product.making_charge_type === "Percentage" ? `${value}%` : currency(value);
}

function resolveProductDetails(product, metalRates, activeRateSet) {
  const metalType = product.metal_type || "Gold";
  const rate = findItemRate(metalRates, metalType, product.purity);
  const storedMakingCharge = Number(product.making_charge);
  const defaultMakingCharge = Number(rate?.making_charge_value ?? activeRateSet?.making_charge_value);
  const useRateMakingCharge = (!Number.isFinite(storedMakingCharge) || storedMakingCharge === 0)
    && Number.isFinite(defaultMakingCharge)
    && defaultMakingCharge > 0;
  const storedRate = Number(product.rate_per_gram);
  const activeRate = Number(rate?.rate_per_unit ?? rate?.rate_per_gram);
  return {
    ...product,
    making_charge_type: useRateMakingCharge
      ? rate?.making_charge_type || activeRateSet?.making_charge_type
      : product.making_charge_type || rate?.making_charge_type || activeRateSet?.making_charge_type || "",
    making_charge: useRateMakingCharge ? defaultMakingCharge : product.making_charge,
    rate_per_gram: Number.isFinite(storedRate) && storedRate > 0
      ? storedRate
      : Number.isFinite(activeRate) && activeRate > 0 ? activeRate : null,
    rate_unit: Number.isFinite(storedRate) && storedRate > 0
      ? product.rate_unit || "gram"
      : rate?.rate_unit || product.rate_unit || "gram"
  };
}

function getTackOrderPrefill(order) {
  if (!order) return null;
  const customer = order.customer || {};
  const addressText = customer.address || "";
  const locationParts = [...new Set([customer.city, customer.district, customer.state, customer.pincode].filter(Boolean))];
  const missingLocationParts = locationParts.filter(
    (part) => !addressText.toLowerCase().includes(String(part).toLowerCase())
  );
  const address = [addressText, missingLocationParts.join(", ")].filter(Boolean).join(", ");
  return {
    sourceId: String(order.id),
    sourceNo: order.order_no || "",
    gstEnabled: Boolean(order.gst_included),
    gstRate: Number(order.gst_rate) || 0,
    gstAmount: Number(order.gst_amount) || 0,
    customers: [{
      customer_id: customer.customer_id ? String(customer.customer_id) : "",
      name: customer.name || "",
      phone: customer.phone || "",
      alternate_mobile: customer.alternate_mobile || "",
      email: customer.email || "",
      address
    }],
    products: (Array.isArray(order.items) ? order.items : []).map((item) => ({
      ...EMPTY_PRODUCT,
      product_id: String(item.product_id || ""),
      product_name: item.product_name || "Product",
      category: item.category || "Take Order",
      purity: item.purity || "",
      net_gold_weight: item.net_gold_weight ?? null,
      quantity: Number(item.quantity) || 1,
      price: String(item.price ?? 0)
    })),
    discount: Number(order.discount_amount) > 0 ? String(order.discount_amount) : "",
    advanceAmount: String(Number(order.advance_amount) || 0)
  };
}

function TextField({ label, value, onChange, type = "text", required = false, placeholder = "", min, max, maxLength, step, readOnly = false, onBlur, helperText }) {
  return (
    <label className={labelClass}>
      {label}{required && <span className="ml-1 text-rose-500">*</span>}
      <input
        className={inputClass}
        type={type}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        required={required}
        placeholder={placeholder}
        min={min}
        max={max}
        maxLength={maxLength}
        step={step}
        readOnly={readOnly}
        onFocus={() => {
          if (type === "number" && !readOnly && String(value ?? "").trim() !== "" && Number(value) === 0) {
            onChange("");
          }
        }}
        onBlur={onBlur}
      />
      {helperText && <span className="mt-1 block font-normal text-slate-500">{helperText}</span>}
    </label>
  );
}

function findItemRate(metalRates, metalType, purity) {
  const normalizedMetal = String(metalType || "").toLowerCase();
  const purityText = String(purity || "").toLowerCase();
  const normalizedPurity = purityText.match(/\d{3}/)?.[0]
    || ({ "24k": "999", "22k": "916", "20k": "833", "18k": "750", "14k": "585" })[purityText.match(/\d{2}k/)?.[0]];
  return metalRates.find((rate) => (
    String(rate.metal_type).toLowerCase() === normalizedMetal
    && String(rate.purity).toLowerCase() === String(normalizedPurity || purityText).toLowerCase()
  ));
}

function ItemFields({
  item,
  onChange,
  onMetalSelect,
  onProductNameSelect,
  productNames = [],
  productNamesLoading = false,
  productNameListId,
  metalRates,
  exchange = false
}) {
  const selectedMetalRates = exchange
    ? metalRates.filter((rate) => rate.metal_type.toLowerCase() === item.metal_type.toLowerCase())
    : [];
  const purityLabel = (purity) => item.metal_type === "Gold"
    ? PURITY_LABELS[purity] || purity
    : purity;
  const purityOptions = exchange
    ? [...new Set(selectedMetalRates.map((rate) => purityLabel(rate.purity)))]
    : ["24K", "22K", "18K"];
  const selectedMetalRate = selectedMetalRates.find((rate) => (
    purityLabel(rate.purity).toLowerCase() === item.purity.toLowerCase()
  ));
  const weightUnit = selectedMetalRate?.rate_unit === "carat" ? "carat" : "g";
  const rateUnit = selectedMetalRate?.rate_unit || "gram";
  const weight = Math.round((Number(item.weight) || 0) * 1000) / 1000;
  const wastageWeight = Math.round((Number(item.wastage_weight) || 0) * 1000) / 1000;
  const netWeight = Math.round(Math.max(0, weight - wastageWeight) * 1000) / 1000;
  const exchangeAmount = exchange ? getExchangeAmount(item) : 0;
  const exchangeRate = netWeight > 0 && exchangeAmount > 0 ? exchangeAmount / netWeight : 0;

  return (
    <div className={`grid gap-3 md:grid-cols-2 ${exchange ? "xl:grid-cols-4" : "xl:grid-cols-4"}`}>
      {!exchange && <TextField label="Product Name" value={item.product_name} onChange={(value) => onChange("product_name", value)} required placeholder="Enter product name" />}
      {!exchange && <TextField label="Category" value={item.category} onChange={(value) => onChange("category", value)} required placeholder="e.g. Necklace" />}
      {exchange && (
        <label className={labelClass}>
          Product Name
          <input
            className={inputClass}
            type="text"
            list={productNameListId}
            value={item.product_name}
            onChange={(event) => onProductNameSelect(event.target.value)}
            maxLength={150}
            placeholder="Type a product name or choose a saved name"
            autoComplete="off"
          />
          <datalist id={productNameListId}>
            {productNames.map((name) => (
              <option key={name.id} value={name.name_english} label={name.name_tamil} />
            ))}
          </datalist>
          {productNamesLoading && <span className="mt-1 block font-normal text-slate-500">Loading saved product names...</span>}
          {!productNamesLoading && <span className="mt-1 block font-normal text-slate-500">Choose a saved name to fill its Tamil translation, or enter a new name directly.</span>}
        </label>
      )}
      {exchange && (
        <label className={labelClass}>
          Metal Type<span className="ml-1 text-rose-500">*</span>
          <CustomSelect
            className={inputClass}
            value={item.metal_type}
            onChange={(event) => {
              onMetalSelect(event.target.value, "");
            }}
            required
          >
            {[...new Set(metalRates.map((rate) => rate.metal_type))].map((metalType) => (
              <option key={metalType} value={metalType}>{metalType}</option>
            ))}
          </CustomSelect>
        </label>
      )}
      <label className={labelClass}>
        {exchange ? "Purity (optional)" : `${item.metal_type || "Gold"} Purity`}
        <CustomSelect className={inputClass} value={item.purity} onChange={(event) => {
          onChange("purity", event.target.value);
        }} required={!exchange}>
          <option value="">Not required</option>
          {purityOptions.map((purity) => <option key={purity}>{purity}</option>)}
        </CustomSelect>
      </label>
      {exchange ? (
        <>
          <TextField label={`${item.metal_type || "Gold"} Weight (${weightUnit})`} type="number" value={item.weight} onChange={(value) => onChange("weight", value)} required min="0" step="0.001" placeholder="Enter weight" />
          <TextField label={`${item.metal_type || "Gold"} Wastage Weight (${weightUnit})`} type="number" value={item.wastage_weight} onChange={(value) => onChange("wastage_weight", value)} min="0" step="0.001" placeholder="0.000" />
          <TextField label={`Net Weight (${weightUnit})`} type="number" value={weight > 0 ? netWeight.toFixed(3) : ""} onChange={() => {}} readOnly placeholder="Calculated weight" />
          <TextField label={`Rate (₹ / ${rateUnit})`} type="number" value={exchangeRate > 0 ? exchangeRate.toFixed(2) : ""} onChange={() => {}} readOnly placeholder="Calculated from amount" helperText="Calculated from exchange amount ÷ net weight." />
          <TextField label="Exchange Amount (₹)" type="number" value={item.exchange_amount ?? ""} onChange={(value) => onChange("exchange_amount", value)} required min="0.01" step="0.01" placeholder="Enter exchange amount" />
        </>
      ) : (
        <TextField label="Unit Price (₹)" type="number" value={item.price} onChange={(value) => onChange("price", value)} required min="0" step="0.01" placeholder="0.00" />
      )}
    </div>
  );
}

function CatalogProductOption({ product, selected, onClick }) {
  const image = getProductImage(product);
  const price = Number(product.final_selling_price) > 0
    ? Number(product.final_selling_price)
    : Number(product.offer_price) > 0
      ? Number(product.offer_price)
      : Number(product.mrp || 0);

  return (
    <button
      type="button"
      role="option"
      aria-selected={selected}
      onClick={onClick}
      className={`flex w-full items-center gap-3 border-b border-slate-100 px-3 py-2.5 text-left last:border-b-0 hover:bg-emerald-50 ${selected ? "bg-emerald-50 text-[#00695C]" : "text-slate-700"}`}
    >
      <span className="relative flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-slate-200 bg-slate-50 text-slate-300">
        <FiImage size={18} aria-hidden="true" />
        {image && (
          <img
            src={image}
            alt=""
            className="absolute inset-0 h-full w-full object-cover"
            onError={(event) => { event.currentTarget.style.display = "none"; }}
          />
        )}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-semibold">{product.name}</span>
        <span className="mt-0.5 block truncate text-xs text-slate-500">
          {product.category || "Uncategorized"} · {product.purity || "Purity not set"}
        </span>
        <span className="mt-0.5 block text-xs font-semibold text-[#00695C]">{currency(price)}</span>
      </span>
    </button>
  );
}

function CatalogProductFields({ product, catalogProducts, loading, onSelect, selectionId }) {
  const [selectionMode, setSelectionMode] = useState("select");
  const [searchTerm, setSearchTerm] = useState("");
  const [catalogOpen, setCatalogOpen] = useState(false);
  const selectedProduct = catalogProducts.find(
    (catalogProduct) => String(catalogProduct.id) === product.product_id
  );
  const filteredProducts = catalogProducts.filter((catalogProduct) =>
    [catalogProduct.name, catalogProduct.category, catalogProduct.purity, catalogProduct.product_code]
      .some((value) => String(value || "").toLowerCase().includes(searchTerm.trim().toLowerCase()))
  );

  return (
    <div className="min-w-[280px] space-y-2">
      <div>
        <span className={labelClass}>
          Choose Existing Product<span className="ml-1 text-rose-500">*</span>
        </span>
        <div className="mt-2 flex w-full rounded-lg border border-slate-200 bg-slate-50 p-1" role="group" aria-label="Product selection method">
          {[
            { value: "select", label: "Select" },
            { value: "search", label: "Search" }
          ].map((option) => (
            <button
              key={option.value}
              type="button"
              onClick={() => setSelectionMode(option.value)}
              aria-pressed={selectionMode === option.value}
              className={`flex-1 rounded-md px-4 py-2 text-xs font-semibold transition ${selectionMode === option.value ? "bg-[#00695C] text-white shadow-sm" : "text-slate-600 hover:bg-white"}`}
            >
              {option.label}
            </button>
          ))}
        </div>
      </div>
      {selectionMode === "select" ? (
        <div>
          <span className={labelClass}>Select from catalog</span>
          <button
            type="button"
            className={`${inputClass} flex items-center gap-3 text-left`}
            aria-haspopup="listbox"
            aria-expanded={catalogOpen}
            aria-controls={`catalog-options-${selectionId}`}
            disabled={loading}
            onClick={() => setCatalogOpen((open) => !open)}
          >
            {selectedProduct ? (
              <>
                <span className="relative flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-md border border-slate-200 bg-slate-50 text-slate-300">
                  <FiImage size={16} aria-hidden="true" />
                  {getProductImage(selectedProduct) && (
                    <img
                      src={getProductImage(selectedProduct)}
                      alt=""
                      className="absolute inset-0 h-full w-full object-cover"
                      onError={(event) => { event.currentTarget.style.display = "none"; }}
                    />
                  )}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-semibold">{selectedProduct.name}</span>
                  <span className="block truncate text-xs font-normal text-slate-500">
                    {selectedProduct.category || "Uncategorized"} · {selectedProduct.purity || "Purity not set"}
                  </span>
                </span>
              </>
            ) : (
              <span className="min-w-0 flex-1 font-normal text-slate-500">
                {loading ? "Loading products..." : "Choose a catalog product"}
              </span>
            )}
            <FiChevronDown className={`shrink-0 transition-transform ${catalogOpen ? "rotate-180" : ""}`} aria-hidden="true" />
          </button>
          {catalogOpen && (
            <div className="mt-2 overflow-hidden rounded-lg border border-slate-200 bg-white shadow-lg">
              <label className="relative block border-b border-slate-100 p-2">
                <FiSearch className="absolute left-5 top-1/2 -translate-y-1/2 text-slate-400" aria-hidden="true" />
                <span className="sr-only">Search catalog products</span>
                <input
                  className={`${inputClass} mt-0 pl-9`}
                  type="search"
                  value={searchTerm}
                  onChange={(event) => setSearchTerm(event.target.value)}
                  placeholder="Search products..."
                  autoComplete="off"
                />
              </label>
              <div id={`catalog-options-${selectionId}`} className="max-h-64 overflow-y-auto" role="listbox" aria-label="Catalog products">
                {filteredProducts.length > 0 ? filteredProducts.map((catalogProduct) => (
                  <CatalogProductOption
                    key={catalogProduct.id}
                    product={catalogProduct}
                    selected={String(catalogProduct.id) === product.product_id}
                    onClick={() => {
                      onSelect(String(catalogProduct.id));
                      setSearchTerm("");
                      setCatalogOpen(false);
                    }}
                  />
                )) : (
                  <p className="px-3 py-4 text-sm text-slate-500" role="status">
                    {loading ? "Loading products..." : "No catalog products found."}
                  </p>
                )}
              </div>
            </div>
          )}
        </div>
      ) : (
        <div>
          <label className={labelClass} htmlFor={`product-search-${selectionId}`}>
            Search catalog
            <span className="relative block">
              <FiSearch className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" aria-hidden="true" />
              <input
                id={`product-search-${selectionId}`}
                className={`${inputClass} pl-9`}
                type="search"
                value={searchTerm}
                onChange={(event) => setSearchTerm(event.target.value)}
                disabled={loading}
                placeholder={loading ? "Loading products..." : "Search by name, category, purity, or SKU"}
                autoComplete="off"
              />
            </span>
          </label>
          {searchTerm.trim() && (
            <div className="mt-2 max-h-56 overflow-y-auto rounded-lg border border-slate-200 bg-white shadow-sm" role="listbox" aria-label="Matching catalog products">
              {filteredProducts.length > 0 ? filteredProducts.map((catalogProduct) => (
                <CatalogProductOption
                  key={catalogProduct.id}
                  product={catalogProduct}
                  selected={String(catalogProduct.id) === product.product_id}
                  onClick={() => {
                    onSelect(String(catalogProduct.id));
                    setSearchTerm("");
                  }}
                />
              )) : (
                <p className="px-3 py-3 text-sm text-slate-500" role="status">No matching catalog products.</p>
              )}
            </div>
          )}
          {!searchTerm.trim() && product.product_id && (
            <p className="mt-2 text-xs text-slate-500">
              Selected: {product.product_name}. Search above to choose a different product.
            </p>
          )}
        </div>
      )}
    </div>
  );
}

function ManualProductFields({
  product,
  productNames,
  productNamesLoading,
  metalRates,
  requiredFields,
  onChange,
  onProductNameSelect,
  onMetalSelect,
  onPuritySelect
}) {
  const selectedRates = metalRates.filter((rate) => (
    String(rate.metal_type).toLowerCase() === String(product.metal_type).toLowerCase()
  ));
  const purityLabel = (purity) => product.metal_type === "Gold" ? PURITY_LABELS[purity] || purity : purity;
  const purityOptions = selectedRates.length
    ? [...new Set(selectedRates.map((rate) => purityLabel(rate.purity)))]
    : product.metal_type === "Gold" ? ["14K", "18K", "20K", "22K", "24K"] : [];
  const availableMetals = [...new Set(metalRates.map((rate) => rate.metal_type))];
  if (!availableMetals.includes(product.metal_type)) availableMetals.unshift(product.metal_type || "Gold");
  const estimate = calculateManualProductPrice(product);
  const weightIsValid = Number(product.gross_weight) > 0
    && Number(product.stone_weight || 0) >= 0
    && Number(product.stone_weight || 0) <= Number(product.gross_weight);

  return (
    <div className="space-y-4">
      <div className="grid gap-3 md:grid-cols-2">
        <label className={labelClass}>
          Product Name{requiredFields && <span className="ml-1 text-rose-500">*</span>}
          <input
            className={inputClass}
            type="text"
            list="billing-manual-product-names"
            value={product.product_name}
            onChange={(event) => onProductNameSelect(event.target.value)}
            required={requiredFields}
            maxLength={150}
            placeholder="Type a product name or choose a saved name"
            autoComplete="off"
          />
          <datalist id="billing-manual-product-names">
            {productNames.map((name) => (
              <option key={name.id} value={name.name_english} label={name.name_tamil} />
            ))}
          </datalist>
          {productNamesLoading && <span className="mt-1 block font-normal text-slate-500">Loading saved product names...</span>}
          {!productNamesLoading && <span className="mt-1 block font-normal text-slate-500">Choose a saved name to fill its Tamil translation, or enter a new name directly.</span>}
        </label>
        <label className={labelClass}>
          Metal{requiredFields && <span className="ml-1 text-rose-500">*</span>}
          <CustomSelect className={inputClass} value={product.metal_type} onChange={(event) => onMetalSelect(event.target.value)} required={requiredFields}>
            {availableMetals.map((metal) => <option key={metal} value={metal}>{metal}</option>)}
          </CustomSelect>
        </label>
        <label className={labelClass}>
          Purity
          <CustomSelect className={inputClass} value={product.purity} onChange={(event) => onPuritySelect(event.target.value)}>
            <option value="">Not required</option>
            {purityOptions.map((purity) => <option key={purity} value={purity}>{purity}</option>)}
          </CustomSelect>
        </label>
        <TextField label="Gross Weight (g)" type="number" value={product.gross_weight} onChange={(value) => onChange("gross_weight", value)} required={requiredFields} min={requiredFields ? "0.001" : undefined} step={requiredFields ? "0.001" : "any"} placeholder="0.000" />
        <TextField label="Stone Weight (g)" type="number" value={product.stone_weight} onChange={(value) => onChange("stone_weight", value)} min="0" step="0.001" placeholder="0.000" />
        <TextField label="Net Weight (g)" type="number" value={weightIsValid ? estimate.netWeight.toFixed(3) : ""} onChange={() => {}} readOnly placeholder="Gross weight minus stone weight" />
        <label className={labelClass}>
          Making Charge Type
          <CustomSelect className={inputClass} value={product.making_charge_type} onChange={(event) => onChange("making_charge_type", event.target.value)}>
            <option value="Percentage">Percentage (%)</option>
            <option value="Fixed Amount">Fixed Amount (₹)</option>
          </CustomSelect>
        </label>
        <TextField label={`Making Charge (${product.making_charge_type === "Percentage" ? "%" : "₹"})`} type="number" value={product.making_charge} onChange={(value) => onChange("making_charge", value)} required={requiredFields} min={requiredFields ? "0" : undefined} max={requiredFields && product.making_charge_type === "Percentage" ? "100" : undefined} step={requiredFields ? "0.01" : "any"} placeholder="0" />
        <label className={labelClass}>
          Wastage Type
          <CustomSelect className={inputClass} value={product.wastage_type} onChange={(event) => onChange("wastage_type", event.target.value)}>
            <option value="Percentage">Percentage (%)</option>
            <option value="Fixed Amount">Fixed Amount (₹)</option>
          </CustomSelect>
        </label>
        <TextField label={`Wastage (${product.wastage_type === "Percentage" ? "%" : "₹"})`} type="number" value={product.wastage} onChange={(value) => onChange("wastage", value)} required={requiredFields} min={requiredFields ? "0" : undefined} max={requiredFields && product.wastage_type === "Percentage" ? "100" : undefined} step={requiredFields ? "0.01" : "any"} placeholder="0" />
        <TextField label="Coolie (₹)" type="number" value={product.coolie} onChange={(value) => onChange("coolie", value)} required={requiredFields} min={requiredFields ? "0" : undefined} step={requiredFields ? "0.01" : "any"} placeholder="0" />
        <TextField label="Rate / Gram (₹)" type="number" value={product.rate_per_gram} onChange={(value) => onChange("rate_per_gram", value)} required={requiredFields} min={requiredFields ? "0.01" : undefined} step={requiredFields ? "0.01" : "any"} placeholder="Enter the selected purity rate" helperText="Auto-filled for the selected purity; you can edit this rate." />
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-sky-50 px-4 py-3">
        <div className="text-sm text-slate-600">
          <p>Gold value: <strong>{currency(estimate.goldValue)}</strong></p>
          <p className="mt-1 text-xs">Making {currency(estimate.makingChargeAmount)} · Wastage {currency(estimate.wastageAmount)}</p>
        </div>
        <label className="text-sm text-slate-600">
          Estimated item total
          <input
            className="mt-1 block w-36 rounded-lg border border-slate-200 bg-white px-3 py-2 text-right text-lg font-black text-slate-900 outline-none focus:border-[#008577] focus:ring-2 focus:ring-emerald-100"
            type="number"
            step="0.01"
            value={product.price === "" ? estimate.total.toFixed(2) : product.price}
            onChange={(event) => onChange("price", event.target.value)}
          />
        </label>
      </div>
    </div>
  );
}

export default function BillingManagement() {
  const location = useLocation();
  const navigate = useNavigate();
  const tackOrderPrefill = getTackOrderPrefill(location.state?.tackOrderToBill);
  const [bills, setBills] = useState([]);
  const [exportingBillingHistory, setExportingBillingHistory] = useState(false);
  const [importingBillingHistory, setImportingBillingHistory] = useState(false);
  const billingBackupInputRef = useRef(null);
  const [dateRange, setDateRange] = useState({ preset: "all", startDate: "", endDate: "" });
  const [loading, setLoading] = useState(true);
  const [billPage, setBillPage] = useState(1);
  const { current: currentGoldRates } = useGoldRates();
  const [catalogProducts, setCatalogProducts] = useState([]);
  const [catalogProductDetails, setCatalogProductDetails] = useState([]);
  const [catalogLoading, setCatalogLoading] = useState(true);
  const [savedProductNames, setSavedProductNames] = useState([]);
  const [productNamesLoading, setProductNamesLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [showForm, setShowForm] = useState(() => Boolean(tackOrderPrefill)
    || new URLSearchParams(location.search).get("new") === "1");
  const [productEntryMode, setProductEntryMode] = useState("manual");
  const [editingBillId, setEditingBillId] = useState(null);
  const [tackOrderSourceId, setTackOrderSourceId] = useState(tackOrderPrefill?.sourceId || null);
  const [tackOrderSourceNo, setTackOrderSourceNo] = useState(tackOrderPrefill?.sourceNo || "");
  const [tackOrderAdvanceAmount, setTackOrderAdvanceAmount] = useState(tackOrderPrefill?.advanceAmount || "0");
  const [advancePaymentMethod, setAdvancePaymentMethod] = useState("Other");
  const [cashCollectedAmount, setCashCollectedAmount] = useState("0");
  const [cashCollectedManuallyEdited, setCashCollectedManuallyEdited] = useState(false);
  const [cashCollectionMethod, setCashCollectionMethod] = useState("Cash");
  const [viewingBill, setViewingBill] = useState(null);
  const [viewingPaymentHistoryBill, setViewingPaymentHistoryBill] = useState(null);
  const [billPaymentHistoryResult, setBillPaymentHistoryResult] = useState(null);
  const [billPaymentHistoryVersion, setBillPaymentHistoryVersion] = useState(0);
  const [pendingBillShare, setPendingBillShare] = useState(null);
  const [preparingShareBillId, setPreparingShareBillId] = useState(null);
  const [collectingPayment, setCollectingPayment] = useState(null);
  const [paymentAmount, setPaymentAmount] = useState("");
  const [paymentMethod, setPaymentMethod] = useState("Cash");
  const [paymentDate, setPaymentDate] = useState(() => getLocalDateInputValue());
  const [paymentReference, setPaymentReference] = useState("");
  const [recordingPayment, setRecordingPayment] = useState(false);
  const [billSearch, setBillSearch] = useState("");
  const [paymentFilter, setPaymentFilter] = useState("ALL");
  const [billView, setBillView] = useState("list");
  const [todayKey] = useState(() => new Date().toLocaleDateString("en-CA"));
  const [customers, setCustomers] = useState(() => tackOrderPrefill?.customers || [{ ...EMPTY_CUSTOMER }]);
  const billingCustomerLookupTimers = useRef(new Map());
  const [products, setProducts] = useState(() => tackOrderPrefill?.products || []);
  const [productToAdd, setProductToAdd] = useState({ ...EMPTY_MANUAL_PRODUCT });
  const [editingProductIndex, setEditingProductIndex] = useState(null);
  const productFormRef = useRef(null);
  const [gstRateInput, setGstRateInput] = useState(() => (
    tackOrderPrefill?.gstEnabled ? String(tackOrderPrefill.gstRate) : "0"
  ));
  const [taxMode, setTaxMode] = useState("Tax Exclusive");
  const [discountInput, setDiscountInput] = useState(tackOrderPrefill?.discount || "");
  const [exchanges, setExchanges] = useState([]);
  const [paymentType, setPaymentType] = useState("FULL_PAYMENT");
  const manualDefaultsInitialized = useRef(false);
  const metalRates = useMemo(
    () => currentGoldRates?.rates || [],
    [currentGoldRates]
  );

  useEffect(() => () => {
    billingCustomerLookupTimers.current.forEach((timer) => window.clearTimeout(timer));
    billingCustomerLookupTimers.current.clear();
  }, []);

  useEffect(() => {
    if (productEntryMode !== "manual" || metalRates.length === 0 || manualDefaultsInitialized.current) return;
    manualDefaultsInitialized.current = true;
    setProductToAdd((product) => {
      const hasUserInput = Object.entries(EMPTY_MANUAL_PRODUCT)
        .some(([field, defaultValue]) => product[field] !== defaultValue);
      return hasUserInput ? product : getEmptyManualProduct(metalRates);
    });
  }, [metalRates, productEntryMode]);
  const getProductWithCatalogDetails = (product) => {
    const savedProductName = savedProductNames.find(
      (item) => String(item.name_english || "").trim().toLocaleLowerCase()
        === String(product.product_name || "").trim().toLocaleLowerCase()
    );
    const storedTamilName = String(product.product_name_tamil || product.name_tamil || "").trim();
    const savedTamilName = String(savedProductName?.name_tamil || "").trim();
    const tamilName = (!storedTamilName || /^[?\uFFFD\s]+$/.test(storedTamilName))
      && savedTamilName && !/^[?\uFFFD\s]+$/.test(savedTamilName)
      ? savedTamilName
      : storedTamilName;
    const catalogProduct = catalogProductDetails.find(
      (item) => String(item.id) === String(product.product_id)
    );
    const useCatalogMakingCharge = !(Number(product.making_charge) > 0)
      && Number(catalogProduct?.making_charge) > 0;
    const catalogRate = Number(catalogProduct?.gold_rate_per_gram);
    return resolveProductDetails({
      ...product,
      product_name_tamil: tamilName,
      images: product.images ?? catalogProduct?.images,
      metal_type: product.metal_type || catalogProduct?.metal_type,
      gross_weight: product.gross_weight ?? catalogProduct?.gross_weight,
      net_gold_weight: product.net_gold_weight ?? catalogProduct?.net_gold_weight,
      making_charge_type: useCatalogMakingCharge
        ? catalogProduct.making_charge_type
        : product.making_charge_type || catalogProduct?.making_charge_type,
      making_charge: useCatalogMakingCharge
        ? catalogProduct.making_charge
        : product.making_charge ?? catalogProduct?.making_charge,
      rate_per_gram: Number(product.rate_per_gram) > 0
        ? product.rate_per_gram
        : Number.isFinite(catalogRate) && catalogRate > 0
          ? catalogRate
          : product.rate_per_gram ?? catalogProduct?.gold_rate_per_gram,
      rate_unit: product.rate_unit || catalogProduct?.rate_unit
    }, metalRates, currentGoldRates);
  };

  const loadBills = useCallback(async () => {
    setLoading(true);
    try {
      const response = await api.get("/billings", {
        params: { startDate: dateRange.startDate, endDate: dateRange.endDate }
      });
      if (!Array.isArray(response.data)) throw new Error("The server returned an invalid bills list.");
      setBills(response.data);
    } catch (error) {
      console.error("Failed to load bills:", error);
      toast.error(error.response?.data?.message || error.message || "Could not load bills.");
    } finally {
      setLoading(false);
    }
  }, [dateRange.startDate, dateRange.endDate]);

  const loadCatalogProducts = useCallback(async () => {
    setCatalogLoading(true);
    try {
      let page = 1;
      let totalPages = 1;
      const productsFromCatalog = [];
      do {
        const response = await api.get("/products/mine", {
          params: { page, limit: 100 }
        });
        if (!Array.isArray(response.data?.products)) {
          throw new Error("The server returned an invalid product catalog.");
        }
        productsFromCatalog.push(...response.data.products);
        totalPages = Math.max(1, Number(response.data.pagination?.totalPages) || 1);
        page += 1;
      } while (page <= totalPages);
      setCatalogProductDetails(productsFromCatalog);
      setCatalogProducts(productsFromCatalog.filter((product) => product.status === "Active"));
    } catch (error) {
      console.error("Failed to load billing product catalog:", error);
      toast.error(error.response?.data?.message || error.message || "Could not load catalog products.");
    } finally {
      setCatalogLoading(false);
    }
  }, []);

  useEffect(() => { loadBills(); }, [loadBills]);
  useEffect(() => { loadCatalogProducts(); }, [loadCatalogProducts]);
  const paymentHistoryBill = viewingPaymentHistoryBill || viewingBill;
  const viewingBillId = paymentHistoryBill?.id;
  useEffect(() => {
    if (viewingBillId == null) return undefined;

    let active = true;
    const requestVersion = billPaymentHistoryVersion;
    api.get(`/billings/${viewingBillId}/payments`)
      .then(({ data }) => {
        if (!Array.isArray(data?.payments)) {
          throw new TypeError("The payment history response must contain a payments array.");
        }
        if (active) {
          setBillPaymentHistoryResult({
            billId: String(viewingBillId),
            version: requestVersion,
            payments: data.payments,
            error: ""
          });
        }
      })
      .catch((error) => {
        console.error("Failed to load bill payment history:", error);
        if (active) {
          setBillPaymentHistoryResult({
            billId: String(viewingBillId),
            version: requestVersion,
            payments: [],
            error: error.response?.data?.message || error.message || "Could not load payment history."
          });
        }
      });
    return () => { active = false; };
  }, [viewingBillId, billPaymentHistoryVersion]);
  useEffect(() => {
    let active = true;
    api.get("/product-names")
      .then(({ data }) => {
        if (!Array.isArray(data)) throw new TypeError("The product names response must be an array");
        if (active) setSavedProductNames(data.filter((item) => item.status === "Active"));
      })
      .catch((error) => {
        console.error("Failed to load saved product names:", error);
        if (active) toast.error(error.response?.data?.message || error.message || "Could not load saved product names.");
      })
      .finally(() => {
        if (active) setProductNamesLoading(false);
      });
    return () => { active = false; };
  }, []);
  useEffect(() => {
    const tackOrderId = tackOrderPrefill?.sourceId;
    if (!tackOrderId || loading) return;
    const linkedBill = bills.find((bill) => Number(bill.source_tack_order_id) === Number(tackOrderId));
    if (linkedBill) setViewingBill(linkedBill);
  }, [bills, loading, tackOrderPrefill?.sourceId]);
  useEffect(() => {
    const billId = location.state?.viewBillingId || new URLSearchParams(location.search).get("billId");
    if (!billId || loading) return;
    const bill = bills.find((item) => String(item.id) === String(billId));
    if (bill) setViewingBill(bill);
    else toast.error("That bill could not be found in this shop.");
    navigate(location.pathname, { replace: true, state: null });
  }, [bills, loading, location.pathname, location.search, location.state, navigate]);
  useEffect(() => {
    if (location.state?.tackOrderToBill) {
      navigate(location.pathname, { replace: true, state: null });
    }
  }, [location.pathname, location.state, navigate]);
  const subtotal = useMemo(
    () => products.reduce(
      (sum, product) => sum + (Number(product.price) || 0) * (Number(product.quantity) || 1),
      0
    ),
    [products]
  );
  const exchangeCredit = useMemo(
    () => paymentType === "EXCHANGE_GOLD"
      ? exchanges.reduce((sum, exchange) => sum + getExchangeAmount(exchange), 0)
      : 0,
    [exchanges, paymentType]
  );
  const discountAmount = discountInput.trim() === "" ? 0 : Number(discountInput);
  const validDiscount = Number.isFinite(discountAmount)
    && discountAmount >= 0
    && discountAmount <= subtotal
    && discountAmount + exchangeCredit <= subtotal;
  const parsedGstRate = gstRateInput.trim() === "" ? NaN : Number(gstRateInput);
  const gstRate = Number.isFinite(parsedGstRate) ? parsedGstRate : 0;
  const validGst = Number.isFinite(parsedGstRate) && gstRate >= 0 && gstRate <= 100;
  const taxableSubtotal = Math.max(0, subtotal - discountAmount - exchangeCredit);
  const calculatedGst = validGst && validDiscount && gstRate > 0
    ? taxMode === "Tax Inclusive"
      ? Math.round((taxableSubtotal * gstRate / (100 + gstRate)) * 100) / 100
      : Math.round(taxableSubtotal * gstRate) / 100
    : 0;
  const gst = calculatedGst;
  const total = roundCurrencyAmount(taxMode === "Tax Inclusive"
    ? taxableSubtotal
    : Math.round((taxableSubtotal + gst) * 100) / 100);
  const advanceAmount = tackOrderSourceId ? Number(tackOrderAdvanceAmount) || 0 : 0;
  const validAdvanceAmount = Number.isFinite(advanceAmount) && advanceAmount >= 0 && advanceAmount <= total;
  const maxCashCollected = Math.max(0, total - advanceAmount);
  const effectiveCashCollectedAmount = cashCollectedManuallyEdited
    ? cashCollectedAmount
    : String(maxCashCollected);
  const parsedCashCollected = Number(effectiveCashCollectedAmount);
  const validCashCollected = Number.isFinite(parsedCashCollected)
    && parsedCashCollected >= 0
    && parsedCashCollected <= maxCashCollected;
  const totalBilled = bills.reduce((sum, bill) => sum + (Number(bill.total_amount) || 0), 0);
  const todayBilled = bills.reduce((sum, bill) => {
    if (!bill.created_at || new Date(bill.created_at).toLocaleDateString("en-CA") !== todayKey) return sum;
    return sum + (Number(bill.total_amount) || 0);
  }, 0);
  const totalExchangeAmount = bills.reduce((sum, bill) => {
    if (bill.payment_type !== "EXCHANGE_GOLD") return sum;
    return sum + decodeArray(bill.exchanges).reduce((exchangeSum, exchange) => (
      exchangeSum + (Number(exchange.credit_amount) || 0)
    ), 0);
  }, 0);
  const totalDue = bills.reduce((sum, bill) => {
    const totalAmount = Number(bill.total_amount) || 0;
    const paidAmount = Number(bill.paid_amount) || 0;
    return sum + Math.max(0, Math.round((totalAmount - paidAmount) * 100) / 100);
  }, 0);
  const visibleBills = useMemo(() => {
    const query = billSearch.trim().toLowerCase();
    return bills.filter((bill) => {
      if (paymentFilter !== "ALL" && bill.payment_type !== paymentFilter) return false;
      if (!query) return true;
      const searchableValues = [
        bill.invoice_no,
        ...decodeArray(bill.customers).flatMap((customer) => [customer.name, customer.phone, customer.email]),
        ...decodeArray(bill.products).flatMap((product) => [product.product_name, product.sku, product.category]),
        ...decodeArray(bill.exchanges).flatMap((exchange) => [exchange.product_name, exchange.category, exchange.metal_type, exchange.purity])
      ];
      return searchableValues.some((value) => String(value || "").toLowerCase().includes(query));
    });
  }, [bills, billSearch, paymentFilter]);
  const hasCurrentPaymentHistory = billPaymentHistoryResult
    && billPaymentHistoryResult.billId === String(viewingBillId)
    && billPaymentHistoryResult.version === billPaymentHistoryVersion;
  const billPaymentHistory = hasCurrentPaymentHistory ? billPaymentHistoryResult.payments : [];
  const billPaymentHistoryLoading = Boolean(viewingBillId) && !hasCurrentPaymentHistory;
  const billPaymentHistoryError = hasCurrentPaymentHistory ? billPaymentHistoryResult.error : "";
  const billPageCount = Math.max(1, Math.ceil(visibleBills.length / BILL_PAGE_SIZE));
  const displayBillPage = Math.min(billPage, billPageCount);
  const pageBills = useMemo(() => {
    const start = (displayBillPage - 1) * BILL_PAGE_SIZE;
    return visibleBills.slice(start, start + BILL_PAGE_SIZE);
  }, [displayBillPage, visibleBills]);

  const exportBillingHistoryFile = async () => {
    setExportingBillingHistory(true);
    try {
      const { data } = await api.get("/billings/export", {
        params: { startDate: dateRange.startDate, endDate: dateRange.endDate }
      });
      if (data?.format !== BILLING_BACKUP_FORMAT || data.version !== 1
        || !Array.isArray(data.bills) || !Array.isArray(data.payments)) {
        throw new Error("The server returned an invalid billing backup.");
      }
      const visibleIds = new Set(visibleBills.map((bill) => String(bill.id)));
      const filteredBills = data.bills.filter((bill) => visibleIds.has(String(bill.source_bill_id)));
      const invoiceNumbers = new Set(filteredBills.map((bill) => bill.invoice_no));
      const filteredPayments = data.payments.filter((payment) => invoiceNumbers.has(payment.invoice_no));
      const blob = await createBillingBackupBlob(data, filteredBills, filteredPayments);
      downloadFile(blob, `gold-shop-billing-backup-${new Date().toISOString().slice(0, 10)}.xlsx`);
      toast.success(`Exported ${filteredBills.length} invoices and ${filteredPayments.length} payment records.`);
    } catch (error) {
      console.error("Failed to export billing history:", error);
      toast.error(error.response?.data?.message || error.message || "Could not export billing history.");
    } finally {
      setExportingBillingHistory(false);
    }
  };

  const importBillingHistoryFile = async (event) => {
    const [file] = event.target.files || [];
    if (!file) return;
    setImportingBillingHistory(true);
    try {
      const backup = await parseBillingBackupFile(file);
      if (backup.bills.length === 0) throw new Error("The backup contains no bills.");
      const payloadSize = new Blob([JSON.stringify(backup)]).size;
      if (payloadSize > 9 * 1024 * 1024) {
        throw new Error("The unpacked billing backup is too large to import. Export a smaller date range and try again.");
      }
      const confirmed = window.confirm(
        `Restore ${backup.bills.length} invoices and ${backup.payments.length} payment records into this shop? ` +
        "Matching Funds entries will also be created. Duplicate invoice numbers cancel the entire import. " +
        "Tack-order references will not be relinked. Bills without payment events keep their totals without fabricated transactions. " +
        "This action cannot be undone."
      );
      if (!confirmed) return;
      const { data } = await api.post("/billings/import", backup);
      toast.success(`Restored ${data.importedBills} invoices and ${data.importedPayments} payment records.`);
      await loadBills();
    } catch (error) {
      console.error("Failed to import billing history:", error);
      toast.error(error.response?.data?.message || error.message || "Could not import billing history.");
    } finally {
      setImportingBillingHistory(false);
      event.target.value = "";
    }
  };

  const createBillPdf = (bill) => printBill(bill, { asPdf: true });

  const downloadBillPdf = async (bill) => {
    const pdf = await createBillPdf(bill);
    if (!pdf) return;
    downloadFile(pdf, getBillPdfFilename(bill.invoice_no));
    toast.success("Bill PDF downloaded.");
  };

  const shareBillOnWhatsApp = async (bill) => {
    const customer = decodeArray(bill.customers).find((entry) => getWhatsAppNumber(entry.phone));
    if (!customer) {
      toast.error("Add a customer with a valid phone number before sharing this bill.");
      return;
    }
    if (typeof navigator.share !== "function" || typeof navigator.canShare !== "function") {
      toast.error("This browser cannot share PDF attachments. Use a browser with file-sharing support or download the bill PDF.");
      return;
    }

    setPreparingShareBillId(String(bill.id));
    try {
      const pdf = await createBillPdf(bill);
      if (!pdf) return;
      const file = new File([pdf], getBillPdfFilename(bill.invoice_no), { type: "application/pdf" });
      const shareData = {
        files: [file],
        title: `Bill ${bill.invoice_no}`,
        text: `Bill ${bill.invoice_no} for ${customer.name || "customer"}`
      };
      if (!navigator.canShare(shareData)) {
        toast.error("This browser cannot share PDF attachments. Download the bill PDF and share it from WhatsApp.");
        return;
      }
      setPendingBillShare({ file, bill, customer });
    } catch (error) {
      console.error("Failed to prepare bill PDF for sharing:", error);
      toast.error(error.response?.data?.message || "Could not prepare the bill PDF for sharing.");
    } finally {
      setPreparingShareBillId(null);
    }
  };

  const confirmBillShare = async () => {
    if (!pendingBillShare) return;
    const { file, bill, customer } = pendingBillShare;
    const shareData = {
      files: [file],
      title: `Bill ${bill.invoice_no}`,
      text: `Bill ${bill.invoice_no} for ${customer.name || "customer"}`
    };

    try {
      if (!navigator.canShare(shareData)) {
        setPendingBillShare(null);
        toast.error("This browser cannot share PDF attachments. Download the bill PDF and share it from WhatsApp.");
        return;
      }
      await navigator.share(shareData);
      setPendingBillShare(null);
    } catch (error) {
      if (error.name === "AbortError") return;
      console.error("Failed to share bill PDF:", error);
      toast.error("Could not share the bill PDF. Try again or download it and attach it in WhatsApp.");
    }
  };

  const printBill = async (bill, { asPdf = false } = {}) => {
    const printWindow = window.open("", "_blank", "width=900,height=700");
    if (!printWindow) {
      toast.error(asPdf ? "Allow pop-ups to download this bill as a PDF." : "Allow pop-ups to print this bill.");
      return;
    }

    const billCustomers = decodeArray(bill.customers);
    const billProducts = decodeArray(bill.products).map(getProductWithCatalogDetails);
    const billExchanges = decodeArray(bill.exchanges);
    const lineItems = [
      ...billProducts.map((product) => ({
        name: product.product_name,
        tamilName: product.product_name_tamil,
        category: product.category,
        purity: product.purity,
        makingCharge: formatMakingCharge(product),
        wastageAmount: product.wastage_amount,
        quantity: Number(product.quantity) || 1,
        weight: product.gross_weight,
        netWeight: product.net_gold_weight,
        rate: product.rate_per_gram,
        rateUnit: product.rate_unit || "gram",
        amount: (Number(product.price) || 0) * (Number(product.quantity) || 1),
        isExchange: false
      })),
      ...billExchanges.map((exchange) => ({
        name: exchange.product_name || "Exchange item",
        tamilName: exchange.product_name_tamil || "",
        category: exchange.category,
        purity: `${exchange.metal_type || ""} ${exchange.purity || ""}`.trim(),
        makingCharge: "—",
        wastageAmount: null,
        quantity: 1,
        weight: exchange.weight,
        netWeight: exchange.net_weight,
        rate: exchange.rate_per_unit,
        rateUnit: exchange.rate_unit || "gram",
        amount: -(Number(exchange.credit_amount) || 0),
        isExchange: true
      }))
    ];
    const rows = lineItems.map((item, index) => {
      const weightUnit = item.rateUnit === "carat" ? "carat" : "g";
      const details = [
        [item.category, item.purity].filter(Boolean).join(" · "),
        item.weight == null || item.weight === "" ? "" : `Gross ${formatWeight(item.weight, weightUnit)}`,
        item.netWeight == null || item.netWeight === "" ? "" : `Net ${formatWeight(item.netWeight, weightUnit)}`,
        item.makingCharge === "—" ? "" : `Making ${item.makingCharge}`,
        Number(item.wastageAmount) > 0 ? `Wastage ${currency(item.wastageAmount)}` : ""
      ].filter(Boolean).join(" · ");
      return `
        <tr>
          <td class="serial">${index + 1}</td>
          <td class="description">
            <strong>${escapeHtml(item.name || "—")}</strong>
            ${item.tamilName ? `<br><small lang="ta">${escapeHtml(item.tamilName)}</small>` : ""}
            ${details ? `<br><small>${escapeHtml(details)}</small>` : ""}
          </td>
          <td class="rate">${item.rate == null || item.rate === "" ? "—" : `${currency(item.rate)} / ${escapeHtml(item.rateUnit)}`}</td>
          <td class="quantity">${Number(item.quantity) || 1}</td>
          <td class="amount ${item.isExchange ? "exchange" : ""}">${item.isExchange ? "−" : ""}${currency(Math.abs(item.amount))}</td>
        </tr>
      `;
    }).join("");
    const exchangeTotal = billExchanges.reduce((sum, item) => sum + (Number(item.credit_amount) || 0), 0);
    const date = bill.created_at ? new Date(bill.created_at).toLocaleDateString("en-IN") : "—";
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
        toast.error("Receipt logo URL is invalid.");
        console.error("Invalid receipt logo URL:", error);
        printWindow.close();
        return;
      }
    }
    const shopName = escapeHtml(receiptSettings.shopName);
    const shopAddress = escapeHtml(receiptSettings.address);
    const shopGstNumber = escapeHtml(receiptSettings.gstNumber);
    const shopLicenseNumber = escapeHtml(receiptSettings.licenseNumber);
    const shopPhone = escapeHtml(receiptSettings.phone);
    const footerMessage = escapeHtml(receiptSettings.footerMessage);
    const customerNames = billCustomers.map((customer) => customer.name).filter(Boolean).join(", ");
    const customerPhones = billCustomers.map((customer) => customer.phone).filter(Boolean).join(", ");
    const customerAlternatePhones = billCustomers.map((customer) => customer.alternate_mobile).filter(Boolean).join(", ");
    const customerAddresses = billCustomers.map((customer) => customer.address).filter(Boolean).join(", ");
    const customerEmails = billCustomers.map((customer) => customer.email).filter(Boolean).join(", ");
    const paymentMethod = escapeHtml(bill.payment_method || "—");
    const balanceDue = Math.max(0, Number(bill.balance_due) || 0);
    const paidInFull = balanceDue === 0;
    const statusStamp = paidInFull
      ? `<div class="stamp paid"><strong>PAID</strong><small>PAID IN FULL</small></div>`
      : `<div class="stamp due"><strong>BALANCE DUE</strong><small>Due ${currency(balanceDue)}</small></div>`;

    try {
      printWindow.document.open();
      printWindow.document.write(`<!doctype html>
      <html lang="en">
        <head>
          <meta charset="utf-8" />
          <title>Bill ${escapeHtml(bill.invoice_no)}</title>
          <style>
            * { box-sizing: border-box; }
            body { margin: 0; padding: 0; color: #13314c; font: 9px Arial, sans-serif; }
            .invoice { position: relative; width: calc(100% - 16mm); max-width: 170mm; min-height: 125mm; margin: 8mm auto; padding: 6mm; overflow: hidden; border: 1px solid #3985bd; }
            .watermark { position: absolute; z-index: 0; top: 50%; left: 50%; width: 80mm; max-height: 80mm; object-fit: contain; opacity: .055; transform: translate(-50%, -50%); pointer-events: none; }
            .content { position: relative; z-index: 1; }
            .brand { display: flex; align-items: center; gap: 3mm; min-height: 18mm; padding-bottom: 3mm; border-bottom: 1px solid #c8d8e6; }
            .logo { flex: 0 0 auto; width: 22mm; height: 17mm; object-fit: contain; }
            .shop-info { min-width: 0; flex: 1; }
            .shop-name { margin: 0 0 1mm; color: #123d60; font-size: 14px; font-weight: 800; }
            .address { margin: 0; color: #526b80; font-size: 8px; line-height: 1.35; }
            .contact { flex: 0 0 auto; text-align: right; line-height: 1.7; }
            .invoice-number { color: #b63b00; font-size: 9px; font-weight: 800; }
            .invoice-title { width: max-content; margin: 2mm auto 3mm; padding: 1mm 4mm; border: 1px solid #12639a; border-radius: 2px; color: #123d60; font-size: 9px; font-weight: 800; letter-spacing: 1px; }
            .payment-meta { display: grid; grid-template-columns: 1fr 1fr; gap: 4mm; padding: 1mm 0 2mm; border-bottom: 1px dashed #9bb5ca; }
            .payment-meta div { display: flex; justify-content: space-between; gap: 2mm; }
            .payment-meta span { color: #536c82; }
            .payment-meta strong { color: #123d60; }
            .section-title { margin: 3mm 0 1mm; color: #123d60; font-size: 8px; font-weight: 800; letter-spacing: 1px; }
            .party-row { display: grid; grid-template-columns: 1fr 1fr; gap: 4mm; min-height: 6mm; padding: 1.2mm 0; border-bottom: 1px dashed #a9bfd1; }
            .party-field { display: flex; gap: 2mm; min-width: 0; }
            .party-field span { flex: 0 0 auto; color: #536c82; }
            .party-field strong { min-width: 0; overflow-wrap: anywhere; color: #153b5c; }
            table { width: 100%; margin-top: 3mm; border-collapse: collapse; }
            th, td { padding: 1.8mm 1.4mm; border: 1px solid #c0d0df; text-align: left; vertical-align: top; }
            th { background: #123d60; color: white; font-size: 7px; letter-spacing: .2px; text-transform: uppercase; }
            td { color: #1f3a52; }
            .serial, .quantity { width: 8mm; text-align: center; }
            .description { width: 48%; }
            .description strong { font-size: 8px; }
            .description small { color: #536c82; font-size: 7px; line-height: 1.45; }
            .description [lang="ta"] { font-family: "Nirmala UI", "Latha", "Noto Sans Tamil", "Arial Unicode MS", sans-serif; }
            .rate, .amount { text-align: right; white-space: nowrap; }
            .exchange { color: #c62828; font-weight: 700; }
            .summary { display: grid; grid-template-columns: 30mm minmax(0, 1fr); gap: 4mm; align-items: center; margin-top: 3mm; }
            .stamp { display: flex; min-height: 17mm; flex-direction: column; align-items: center; justify-content: center; gap: 1mm; border: 1.4px solid currentColor; border-radius: 3px; text-align: center; transform: rotate(-8deg); }
            .stamp strong { font-size: 10px; letter-spacing: 1px; }
            .stamp small { font-size: 7px; font-weight: 700; }
            .stamp.paid { color: #125b88; }
            .stamp.due { color: #b64b0c; }
            .totals { min-width: 0; }
            .total-row { display: flex; justify-content: space-between; gap: 4mm; padding: 1mm 0; }
            .grand-total { margin-top: 1mm; padding: 2mm 0; border-top: 1.5px solid #1b6fa4; border-bottom: 1px solid #c4d4e1; color: #123d60; font-size: 12px; font-weight: 800; }
            .due-total { font-weight: 800; }
            footer { margin-top: 4mm; padding-top: 3mm; border-top: 1px solid #c8d8e6; color: #123d60; text-align: center; font-size: 8px; font-weight: 700; }
            @page { size: A4; margin: 0; }
            @media print { .invoice { margin: 8mm auto; } }
            @media screen and (max-width: 520px) { .invoice { width: calc(100% - 16px); margin: 8px auto; padding: 12px; } .logo { width: 18mm; } .shop-name { font-size: 12px; } .contact { max-width: 30%; overflow-wrap: anywhere; } }
          </style>
        </head>
        <body>
          <main class="invoice">
            ${logoUrl ? `<img class="watermark" src="${escapeHtml(logoUrl)}" alt="" />` : ""}
            <div class="content">
              <header class="brand">
                ${logoUrl ? `<img id="shop-logo" class="logo" src="${escapeHtml(logoUrl)}" alt="${shopName} logo" />` : ""}
                <div class="shop-info">
                  <h1 class="shop-name">${shopName}</h1>
                  ${shopAddress ? `<p class="address">${shopAddress}</p>` : ""}
                  ${shopGstNumber ? `<p class="address"><strong>GSTIN:</strong> ${shopGstNumber}</p>` : ""}
                  ${shopLicenseNumber ? `<p class="address"><strong>License No:</strong> ${shopLicenseNumber}</p>` : ""}
                </div>
                <div class="contact">
                  ${shopPhone ? `<div><strong>Cell:</strong> ${shopPhone}</div>` : ""}
                  <div class="invoice-number">Bill No. ${escapeHtml(bill.invoice_no || "—")}</div>
                </div>
              </header>
              <div class="invoice-title">INVOICE</div>
              <div class="payment-meta">
                <div><span>Payment</span><strong>${bill.payment_type === "EXCHANGE_GOLD" ? "Exchange Gold" : "Full Payment"}</strong></div>
                <div><span>Payment Method</span><strong>${paymentMethod}</strong></div>
              </div>
              <h2 class="section-title">PARTY DETAILS</h2>
              <div class="party-row">
                <div class="party-field"><span>Date:</span><strong>${escapeHtml(date)}</strong></div>
                ${customerPhones ? `<div class="party-field"><span>Cell:</span><strong>${escapeHtml(customerPhones)}</strong></div>` : "<div></div>"}
                ${customerAlternatePhones ? `<div class="party-field"><span>Alternate Cell:</span><strong>${escapeHtml(customerAlternatePhones)}</strong></div>` : ""}
              </div>
              <div class="party-row"><div class="party-field"><span>Party Name:</span><strong>${escapeHtml(customerNames || "—")}</strong></div></div>
              ${customerAddresses ? `<div class="party-row"><div class="party-field"><span>Party Address:</span><strong>${escapeHtml(customerAddresses)}</strong></div></div>` : ""}
              ${customerEmails ? `<div class="party-row"><div class="party-field"><span>Party Mail ID:</span><strong>${escapeHtml(customerEmails)}</strong></div></div>` : ""}
              <table>
                <thead><tr><th>S.No.</th><th>Description of Goods</th><th class="rate">Rate</th><th class="quantity">Qty</th><th class="amount">Amount</th></tr></thead>
                <tbody>${rows || '<tr><td colspan="5">No items</td></tr>'}</tbody>
              </table>
              <div class="summary">
                ${statusStamp}
                <div class="totals">
                  <div class="total-row"><span>Sub-Total</span><span>${currency(bill.sub_total)}</span></div>
                  ${Number(bill.discount_amount) > 0 ? `<div class="total-row"><span>Discount</span><span>−${currency(bill.discount_amount)}</span></div>` : ""}
                  ${exchangeTotal > 0 ? `<div class="total-row"><span>Exchange Amount</span><span>−${currency(exchangeTotal)}</span></div>` : ""}
                  <div class="total-row"><span>GST</span><span>${currency(bill.gst_amount)}</span></div>
                  <div class="total-row grand-total"><span>Total</span><span>${currency(bill.total_amount)}</span></div>
                  <div class="total-row"><span>Paid</span><span>${currency(bill.paid_amount)}</span></div>
                  <div class="total-row due-total"><span>Balance Due</span><span>${currency(balanceDue)}</span></div>
                </div>
              </div>
              <footer>${footerMessage || ""}</footer>
            </div>
          </main>
        </body>
      </html>`);
      printWindow.document.close();
      printWindow.focus();
      if (asPdf) {
        await printWindow.document.fonts.ready;
        await Promise.all(Array.from(printWindow.document.images, (image) => image.decode().catch(() => undefined)));
        const invoice = printWindow.document.querySelector(".invoice");
        if (!invoice) throw new Error("The invoice document could not be rendered.");
        const { default: html2canvas } = await import("html2canvas");
        const canvas = await html2canvas(invoice, {
          backgroundColor: "#ffffff",
          logging: false,
          scale: 2,
          useCORS: true,
          windowWidth: printWindow.document.documentElement.scrollWidth
        });
        const { jsPDF } = await import("jspdf");
        const pdf = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4", compress: true });
        const pageWidth = pdf.internal.pageSize.getWidth();
        const pageHeight = pdf.internal.pageSize.getHeight();
        const margin = 12;
        const invoiceWidth = Math.min(170, pageWidth - margin * 2);
        const invoiceHeight = canvas.height * invoiceWidth / canvas.width;
        const availableHeight = pageHeight - margin * 2;
        const pageCount = Math.max(1, Math.ceil(invoiceHeight / availableHeight));
        const image = canvas.toDataURL("image/png");

        for (let page = 0; page < pageCount; page += 1) {
          if (page > 0) pdf.addPage();
          const imageY = pageCount === 1
            ? (pageHeight - invoiceHeight) / 2
            : margin - page * availableHeight;
          pdf.addImage(image, "PNG", (pageWidth - invoiceWidth) / 2, imageY, invoiceWidth, invoiceHeight, undefined, "FAST");
        }
        const pdfBlob = pdf.output("blob");
        printWindow.close();
        return pdfBlob;
      }
      const routedToPrinter = await printHtmlDocument(
        printWindow.document.documentElement.outerHTML,
        { context: "invoice", title: `Bill ${bill.invoice_no || ""}` }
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
        logo?.addEventListener("load", startPrint, { once: true });
        logo?.addEventListener("error", startPrint, { once: true });
        printWindow.setTimeout(startPrint, 1000);
      }
    } catch (error) {
      printWindow.close();
      console.error(asPdf ? "Failed to render bill PDF:" : "Failed to open bill print dialog:", error);
      toast.error(asPdf ? "Could not create the bill PDF. Please try again." : "Could not open the print dialog. Please try again.");
    }
  };

  const resetForm = () => {
    billingCustomerLookupTimers.current.forEach((timer) => window.clearTimeout(timer));
    billingCustomerLookupTimers.current.clear();
    setEditingBillId(null);
    setProductEntryMode("manual");
    setTackOrderSourceId(null);
    setTackOrderSourceNo("");
    setTackOrderAdvanceAmount("0");
    setAdvancePaymentMethod("Other");
    setCashCollectedAmount("0");
    setCashCollectedManuallyEdited(false);
    setCashCollectionMethod("Cash");
    setCustomers([{ ...EMPTY_CUSTOMER }]);
    setProducts([]);
    setEditingProductIndex(null);
    setProductToAdd(getEmptyManualProduct(metalRates));
    setDiscountInput("");
    setGstRateInput("0");
    setTaxMode("Tax Exclusive");
    setExchanges([]);
    setPaymentType("FULL_PAYMENT");
  };

  const editBill = (bill) => {
    const billCustomers = decodeArray(bill.customers);
    const billProducts = decodeArray(bill.products);
    const billExchanges = decodeArray(bill.exchanges);
    const manualBill = billProducts.length > 0 && billProducts.every((product) => !product.product_id);
    setProductEntryMode(manualBill ? "manual" : "catalog");
    setEditingBillId(bill.id);
    setCustomers(billCustomers.length ? billCustomers : [{ ...EMPTY_CUSTOMER }]);
    setProducts(billProducts.map((product) => ({
      ...product,
      product_id: String(product.product_id || ""),
      quantity: Number(product.quantity) || 1
    })));
    setEditingProductIndex(null);
    setTackOrderSourceId(null);
    setTackOrderSourceNo("");
    setTackOrderAdvanceAmount("0");
    setAdvancePaymentMethod("Other");
    setCashCollectedAmount("0");
    setCashCollectedManuallyEdited(false);
    setCashCollectionMethod("Cash");
    setProductToAdd(manualBill ? getEmptyManualProduct(metalRates) : { ...EMPTY_PRODUCT });
    setExchanges(billExchanges.map((exchange) => ({
      ...EMPTY_EXCHANGE,
      ...exchange,
      weight: String(exchange.weight ?? ""),
      wastage_weight: String(exchange.wastage_weight ?? ""),
      exchange_amount: String(exchange.credit_amount ?? (
        getExchangeNetWeight(exchange) * (Number(exchange.rate_per_unit) || 0)
      )),
      rate_per_unit: String(exchange.rate_per_unit ?? "")
    })));
    setPaymentType(bill.payment_type);
    setDiscountInput(Number(bill.discount_amount) ? String(bill.discount_amount) : "");
    setGstRateInput(String(Number(bill.gst_rate) || 0));
    setTaxMode(bill.tax_mode === "Tax Inclusive" ? "Tax Inclusive" : "Tax Exclusive");
    setShowForm(true);
  };

  const deleteBill = async (bill) => {
    if (Number(bill.payment_count) > 0 || Number(bill.paid_amount) > 0) {
      toast.error("This bill has payment history and cannot be deleted.");
      return;
    }
    if (!window.confirm(`Delete bill ${bill.invoice_no}? This cannot be undone.`)) return;
    try {
      await api.delete(`/billings/${bill.id}`);
      toast.success("Bill deleted.");
      await loadBills();
    } catch (error) {
      console.error("Failed to delete bill:", error);
      toast.error(error.response?.data?.message || "Could not delete bill.");
    }
  };

  const startPaymentCollection = (bill) => {
    const balanceDue = Number(bill.balance_due);
    if (!Number.isFinite(balanceDue) || balanceDue <= 0) {
      toast.error("This bill has no outstanding balance.");
      return;
    }
    setCollectingPayment(bill);
    setPaymentAmount(balanceDue.toFixed(2));
    setPaymentMethod("Cash");
    setPaymentDate(getLocalDateInputValue());
    setPaymentReference("");
  };

  const recordPayment = async (event) => {
    event.preventDefault();
    if (!collectingPayment) return;
    const amount = Number(paymentAmount);
    const balanceDue = Number(collectingPayment.balance_due);
    if (!Number.isFinite(amount) || amount <= 0 || amount > balanceDue || !paymentDate) {
      toast.error("Enter a valid payment date and an amount no greater than the remaining balance.");
      return;
    }
    setRecordingPayment(true);
    try {
      const { data } = await api.post(`/billings/${collectingPayment.id}/payments`, {
        payment_kind: "PAYMENT",
        amount: amount.toFixed(2),
        payment_method: paymentMethod,
        payment_date: paymentDate,
        reference_number: paymentReference.trim(),
        idempotency_key: `billing-payment:${collectingPayment.id}:${Date.now()}:${Math.random().toString(36).slice(2, 12)}`
      });
      if (viewingBill?.id === data.id) setViewingBill(data);
      if (viewingPaymentHistoryBill?.id === data.id) setViewingPaymentHistoryBill(data);
      setBillPaymentHistoryVersion((version) => version + 1);
      setCollectingPayment(null);
      toast.success("Payment recorded and bill balance updated.");
      await loadBills();
    } catch (error) {
      console.error("Failed to record billing payment:", error);
      toast.error(error.response?.data?.message || error.message || "Could not record payment.");
    } finally {
      setRecordingPayment(false);
    }
  };

  const updateRow = (setter, rows, index, field, value) => {
    setter(rows.map((row, rowIndex) => rowIndex === index ? { ...row, [field]: value } : row));
  };

  const updateBillingCustomer = (index, field, value) => {
    setCustomers((rows) => rows.map((row, rowIndex) => rowIndex === index
      ? {
        ...row,
        [field]: value,
        customer_id: "",
        ...(field === "phone" ? {
          lookup_status: "",
          previous_due_bills: [],
          previous_due_lookup_failed: false,
          ...(row.customer_id || row.lookup_status === "found"
            ? { name: "", alternate_mobile: "", email: "", address: "" }
            : {})
        } : {})
      }
      : row));
  };

  const scheduleBillingCustomerLookup = (index, phone) => {
    const timers = billingCustomerLookupTimers.current;
    const existingTimer = timers.get(index);
    if (existingTimer) window.clearTimeout(existingTimer);
    timers.delete(index);

    if (String(phone || "").replace(/\D/g, "").length < 10) return;
    timers.set(index, window.setTimeout(() => {
      timers.delete(index);
      lookupBillingCustomerByPhone(index, phone);
    }, 600));
  };

  const lookupBillingCustomerByPhone = async (index, phone) => {
    const mobileDigits = String(phone || "").replace(/\D/g, "");
    if (mobileDigits.length < 6) return;
    setCustomers((rows) => rows.map((row, rowIndex) => rowIndex === index
      ? { ...row, lookup_status: "searching" }
      : row));
    try {
      const { data } = await api.get("/billings/customers/lookup", { params: { phone } });
      if (!data || !("customer" in data)) throw new TypeError("The customer lookup response is invalid");
      const match = data.customer;
      const address = match
        ? [match.address, match.city, match.district, match.state, match.pincode].filter(Boolean).join(", ")
        : "";

      let previousDueBills = [];
      let previousDueLookupFailed = false;
      let historicalCustomer = null;
      try {
        const { data: billingHistory } = await api.get("/billings", {
          params: { phone }
        });
        if (!Array.isArray(billingHistory)) throw new TypeError("The billing history response must be an array");
        historicalCustomer = billingHistory
          .flatMap((bill) => decodeArray(bill.customers))
          .find((customer) => (
            String(customer.phone || "").replace(/\D/g, "") === mobileDigits
            || (match?.id && String(customer.customer_id || "") === String(match.id))
          )) || null;
        previousDueBills = billingHistory
          .filter((bill) => Number(bill.balance_due) > 0)
          .map((bill) => ({
            invoice_no: bill.invoice_no,
            balance_due: Number(bill.balance_due)
          }));
      } catch (error) {
        console.error("Failed to check previous customer balances:", error);
        previousDueLookupFailed = true;
      }

      setCustomers((rows) => rows.map((row, rowIndex) => {
        if (rowIndex !== index || String(row.phone || "").replace(/\D/g, "") !== mobileDigits) return row;
        const customerFound = Boolean(match || historicalCustomer);
        const historicalAddress = historicalCustomer?.address || "";
        return {
          ...row,
          ...(customerFound ? {
            customer_id: match?.id ? String(match.id) : "",
            name: match?.full_name || historicalCustomer?.name || row.name,
            alternate_mobile: match?.alternate_mobile || historicalCustomer?.alternate_mobile || row.alternate_mobile || "",
            email: match?.email || historicalCustomer?.email || row.email || "",
            address: address || historicalAddress || row.address || "",
            lookup_status: "found"
          } : {
            customer_id: "",
            lookup_status: "new"
          }),
          previous_due_bills: previousDueBills,
          previous_due_lookup_failed: previousDueLookupFailed
        };
      }));
      if (previousDueLookupFailed) {
        toast.error("Could not check previous bill balances. You can still create this bill.");
      }
    } catch (error) {
      console.error("Failed to look up billing customer:", error);
      setCustomers((rows) => rows.map((row, rowIndex) => rowIndex === index
        && String(row.phone || "").replace(/\D/g, "") === mobileDigits
        ? { ...row, lookup_status: "error" }
        : row));
      toast.error(error.response?.data?.message || "Could not look up this customer.");
    }
  };

  const selectCatalogProduct = (productId) => {
    const selected = catalogProducts.find((item) => String(item.id) === productId);
    if (!selected) {
      setProductToAdd({ ...EMPTY_PRODUCT });
      return;
    }
    const price = Number(selected.final_selling_price) > 0
      ? Number(selected.final_selling_price)
      : Number(selected.offer_price) > 0
        ? Number(selected.offer_price)
        : Number(selected.mrp || 0);
    setProductToAdd(resolveProductDetails({
      product_id: String(selected.id),
      product_name: selected.name,
      category: selected.category,
      purity: selected.purity || "",
      metal_type: selected.metal_type || "Gold",
      gross_weight: selected.gross_weight ?? null,
      net_gold_weight: selected.net_gold_weight ?? null,
      making_charge_type: selected.making_charge_type || "",
      making_charge: selected.making_charge ?? null,
      rate_per_gram: selected.gold_rate_per_gram ?? null,
      rate_unit: selected.rate_unit || "gram",
      quantity: 1,
      price
    }, metalRates, currentGoldRates));
  };

  const selectManualProductName = (productName) => {
    const normalizedName = String(productName || "").trim();
    const savedName = savedProductNames.find(
      (item) => item.name_english.toLocaleLowerCase() === normalizedName.toLocaleLowerCase()
    );
    setProductToAdd((product) => ({
      ...product,
      product_name: savedName?.name_english || productName,
      product_name_tamil: savedName?.name_tamil || "",
      category: "Manual"
    }));
  };

  const selectExchangeProductName = (index, productName) => {
    const normalizedName = String(productName || "").trim();
    const savedName = savedProductNames.find(
      (item) => item.name_english.toLocaleLowerCase() === normalizedName.toLocaleLowerCase()
    );
    setExchanges((rows) => rows.map((row, rowIndex) => rowIndex === index ? {
      ...row,
      product_name: savedName?.name_english || productName,
      product_name_tamil: savedName?.name_tamil || ""
    } : row));
  };

  const selectManualMetal = (metalType) => {
    const firstRate = metalRates.find((rate) => rate.metal_type === metalType);
    const firstRateValue = firstRate?.rate_per_unit ?? firstRate?.rate_per_gram;
    const purity = firstRate
      ? metalType === "Gold" ? PURITY_LABELS[firstRate.purity] || firstRate.purity : firstRate.purity
      : "";
    setProductToAdd((product) => ({
      ...product,
      metal_type: metalType,
      purity,
      rate_per_gram: firstRateValue == null ? "" : String(firstRateValue)
    }));
  };

  const selectManualPurity = (purity) => {
    const rate = metalRates.find((item) => (
      String(item.metal_type).toLowerCase() === String(productToAdd.metal_type).toLowerCase()
      && String(PURITY_LABELS[item.purity] || item.purity).toLowerCase() === String(purity).toLowerCase()
    ));
    const rateValue = rate?.rate_per_unit ?? rate?.rate_per_gram;
    setProductToAdd((product) => ({
      ...product,
      purity,
      rate_per_gram: rateValue == null ? "" : String(rateValue)
    }));
  };

  const addSelectedProduct = () => {
    let product;
    if (productEntryMode === "catalog") {
      if (!productToAdd.product_id) {
        toast.error("Choose a catalog product before adding it.");
        return;
      }
      product = productToAdd;
    } else {
      const result = buildManualBillProduct(productToAdd, savedProductNames);
      if (result.error) {
        toast.error(result.error);
        return;
      }
      product = result.product;
    }
    if (editingProductIndex !== null) {
      const originalProduct = products[editingProductIndex];
      setProducts((rows) => rows.map((row, index) => (
        index === editingProductIndex
          ? {
            ...product,
            product_id: product.product_id || originalProduct?.product_id || "",
            ...(product.product_name === originalProduct?.product_name
              ? { product_name_tamil: originalProduct.product_name_tamil || product.product_name_tamil }
              : {})
          }
          : row
      )));
      setEditingProductIndex(null);
      toast.success("Product details updated.");
    } else {
      setProducts((rows) => [...rows, product]);
    }
    setProductToAdd(productEntryMode === "manual"
      ? getEmptyManualProduct(metalRates)
      : { ...EMPTY_PRODUCT });
  };

  const editBillProduct = (index, product) => {
    const isManualProduct = !product.product_id;
    setProductEntryMode(isManualProduct ? "manual" : "catalog");
    setEditingProductIndex(index);
    if (isManualProduct) {
      setProductToAdd({
        ...getEmptyManualProduct(metalRates),
        ...product,
        product_id: "",
        metal_type: product.metal_type || "Gold",
        gross_weight: String(product.gross_weight ?? product.net_gold_weight ?? ""),
        stone_weight: String(product.stone_weight ?? 0),
        making_charge_type: product.making_charge_type || "Fixed Amount",
        making_charge: String(product.making_charge ?? 0),
        coolie: String(product.coolie ?? 0),
        wastage_type: product.wastage_type || "Fixed Amount",
        wastage: String(product.wastage ?? 0),
        rate_per_gram: String(product.rate_per_gram ?? ""),
        quantity: Number(product.quantity) || 1,
        price: ""
      });
    } else {
      setProductToAdd({
        ...EMPTY_PRODUCT,
        ...product,
        product_id: String(product.product_id),
        quantity: Number(product.quantity) || 1
      });
    }
    window.requestAnimationFrame(() => {
      productFormRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    });
  };

  const cancelProductEdit = () => {
    setEditingProductIndex(null);
    setProductToAdd(productEntryMode === "manual"
      ? getEmptyManualProduct(metalRates)
      : { ...EMPTY_PRODUCT });
  };

  const saveBill = async (event) => {
    event.preventDefault();
    let productsToSave = products;
    if (productsToSave.length === 0) {
      if (productEntryMode === "catalog" && productToAdd.product_id) {
        productsToSave = [productToAdd];
      } else if (productEntryMode === "manual" && productToAdd.product_name) {
        const { product, error } = buildManualBillProduct(productToAdd, savedProductNames);
        if (error) {
          toast.error(error);
          return;
        }
        productsToSave = [product];
      }
      if (productsToSave.length === 0) {
        toast.error("Choose a product, complete its details, and add it to the bill before saving.");
        return;
      }
      setProducts(productsToSave);
    }

    const subtotalForBill = productsToSave.reduce(
      (sum, product) => sum + (Number(product.price) || 0) * (Number(product.quantity) || 1),
      0
    );
    const validDiscountForBill = Number.isFinite(discountAmount)
      && discountAmount >= 0
      && discountAmount <= subtotalForBill
      && discountAmount + exchangeCredit <= subtotalForBill;
    const taxableSubtotalForBill = Math.max(0, subtotalForBill - discountAmount - exchangeCredit);
    const gstForBill = validGst && validDiscountForBill && gstRate > 0
      ? taxMode === "Tax Inclusive"
        ? Math.round((taxableSubtotalForBill * gstRate / (100 + gstRate)) * 100) / 100
        : Math.round(taxableSubtotalForBill * gstRate) / 100
      : 0;
    const totalForBill = roundCurrencyAmount(taxMode === "Tax Inclusive"
      ? taxableSubtotalForBill
      : Math.round((taxableSubtotalForBill + gstForBill) * 100) / 100);
    const advanceAmount = tackOrderSourceId ? Number(tackOrderAdvanceAmount) || 0 : 0;
    const validAdvanceAmountForBill = Number.isFinite(advanceAmount)
      && advanceAmount >= 0
      && advanceAmount <= totalForBill;
    const maxCashCollectedForBill = Math.max(0, totalForBill - advanceAmount);
    const cashCollected = Number(cashCollectedManuallyEdited
      ? cashCollectedAmount
      : String(maxCashCollectedForBill));
    const validCashCollectedForBill = Number.isFinite(cashCollected)
      && cashCollected >= 0
      && cashCollected <= maxCashCollectedForBill;

    if (productsToSave.some((product) => !product.product_id && (
      !String(product.product_name || "").trim()
      || !String(product.category || "").trim()
      || !Number.isSafeInteger(Number(product.quantity)) || Number(product.quantity) < 1
      || !String(product.price ?? "").trim()
      || !Number.isFinite(Number(product.price)) || Number(product.price) < 0
    ))) {
      toast.error("Each manual product needs a name, category, valid quantity, and non-negative price.");
      return;
    }
    if (paymentType === "EXCHANGE_GOLD" && exchanges.length === 0) {
      toast.error("Add at least one exchange item.");
      return;
    }
    if (paymentType === "EXCHANGE_GOLD" && exchanges.some((exchange) => (
      !Number.isFinite(Number(exchange.weight))
      || Number(exchange.weight) <= 0
      || !Number.isFinite(Number(exchange.wastage_weight || 0))
      || Number(exchange.wastage_weight || 0) < 0
      || Number(exchange.wastage_weight || 0) > Number(exchange.weight)
      || getExchangeNetWeight(exchange) <= 0
    ))) {
      toast.error("Enter a valid positive net weight for each exchange item.");
      return;
    }
    if (paymentType === "EXCHANGE_GOLD" && exchanges.some((exchange) => (
      !Number.isFinite(Number(exchange.exchange_amount))
      || Number(exchange.exchange_amount) <= 0
    ))) {
      toast.error("Enter a valid exchange amount for each exchange item.");
      return;
    }
    if (exchangeCredit > subtotalForBill) {
      toast.error("Exchange amount cannot exceed the purchased products subtotal.");
      return;
    }
    if (!validCashCollectedForBill) {
      toast.error(Number.isFinite(cashCollected) && cashCollected >= 0
        ? "Cash collected cannot exceed the remaining bill balance."
        : "Enter a valid non-negative cash collected amount.");
      return;
    }
    if (!validAdvanceAmountForBill) {
      toast.error("Take order advance cannot exceed the bill total.");
      return;
    }
    if (advanceAmount + cashCollected > totalForBill) {
      toast.error("Take order advance and cash collected cannot exceed the bill total.");
      return;
    }
    if (!validDiscountForBill) {
      toast.error("Discount and exchange credit cannot exceed the purchased products subtotal.");
      return;
    }
    if (!validGst) {
      toast.error("Enter a valid GST percentage between 0 and 100.");
      return;
    }
    setSaving(true);
    try {
      const billingCustomers = await Promise.all(customers.map(async (customer) => {
        if (customer.customer_id) return customer;
        const { data } = await api.post("/billings/customers/resolve", {
          full_name: customer.name.trim(),
          mobile: customer.phone.trim(),
          alternate_mobile: (customer.alternate_mobile || "").trim(),
          email: customer.email.trim(),
          address: customer.address.trim()
        });
        if (!data?.id) throw new TypeError("The customer profile response is invalid");
        return {
          ...customer,
          customer_id: String(data.id),
          name: data.full_name || customer.name,
          phone: data.mobile || customer.phone,
          alternate_mobile: data.alternate_mobile || customer.alternate_mobile,
          email: data.email || "",
          address: data.address || ""
        };
      }));
      const billingPayload = {
        customers: billingCustomers.map((customer) => {
          const billingCustomer = { ...customer };
          delete billingCustomer.lookup_status;
          delete billingCustomer.previous_due_bills;
          delete billingCustomer.previous_due_lookup_failed;
          return billingCustomer;
        }),
        products: productsToSave.map((product) => product.product_id
          ? {
            product_id: Number(product.product_id),
            quantity: Number(product.quantity) || 1
          }
          : {
            product_name: String(product.product_name || "").trim(),
            product_name_tamil: String(product.product_name_tamil || "").trim(),
            category: String(product.category || "").trim(),
            metal_type: product.metal_type || "",
            purity: String(product.purity || "").trim(),
            gross_weight: product.gross_weight,
            stone_weight: product.stone_weight,
            net_gold_weight: product.net_gold_weight,
            making_charge_type: product.making_charge_type,
            making_charge: Number(product.making_charge),
            making_charge_amount: Number(product.making_charge_amount) || 0,
            wastage_type: product.wastage_type,
            wastage: Number(product.wastage),
            wastage_amount: Number(product.wastage_amount) || 0,
            rate_per_gram: Number(product.rate_per_gram),
            rate_unit: product.rate_unit || "gram",
            quantity: Number(product.quantity),
            price: Number(product.price)
          }),
        ...(tackOrderSourceId ? { tack_order_id: tackOrderSourceId } : {}),
        ...(tackOrderSourceId && Number(tackOrderAdvanceAmount) > 0
          ? { advance_payment_method: advancePaymentMethod || "Other" }
          : {}),
        ...(!editingBillId ? {
          cash_collected_amount: cashCollected,
          cash_collection_method: cashCollectionMethod
        } : {}),
        exchanges: paymentType === "EXCHANGE_GOLD"
          ? exchanges.map((exchange) => ({
            product_name: String(exchange.product_name || `${exchange.metal_type || "Gold"} ${exchange.purity || ""} exchange item`).trim(),
            product_name_tamil: String(exchange.product_name_tamil || "").trim(),
            category: exchange.category,
            metal_type: exchange.metal_type,
            purity: exchange.purity,
            weight: Number(exchange.weight),
            wastage_weight: Number(exchange.wastage_weight || 0),
            rate_per_unit: getExchangeRate(exchange)
          }))
          : [],
        payment_type: paymentType,
        discount_amount: discountAmount,
        gst_rate: gstRate,
        tax_mode: taxMode
      };
      if (editingBillId) {
        await api.put(`/billings/${editingBillId}`, billingPayload);
        toast.success("Bill updated.");
      } else {
        const { data } = await api.post("/billings", billingPayload);
        toast.success(data.already_exists
          ? "This take order already has a bill and is marked Completed."
          : "Bill created successfully.");
      }
      navigate("/admin/billings", { replace: true, state: null });
      resetForm();
      setShowForm(false);
      await loadBills();
    } catch (error) {
      console.error("Failed to save bill:", error);
      toast.error(error.response?.data?.message || "Could not save bill.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <main className="min-h-screen space-y-5 bg-slate-50/70 py-1 text-slate-800">
      {!showForm ? (
        <>
          <header className="flex flex-wrap items-center justify-between gap-4 rounded-2xl bg-gradient-to-r from-[#063f36] via-[#075348] to-[#0b6b5b] px-5 py-5 text-white shadow-[0_14px_32px_rgba(6,63,54,0.18)] sm:px-7">
            <div>
              <p className="text-[10px] font-extrabold uppercase tracking-[0.18em] text-emerald-200">Payments &amp; invoices</p>
              <h1 className="mt-1 text-xl font-black tracking-tight sm:text-2xl">Billing overview</h1>
              <p className="mt-1 text-xs text-white/70 sm:text-sm">Review invoices, track collections, and manage customer payments.</p>
            </div>
            <div className="flex flex-wrap gap-2">
              <input
                ref={billingBackupInputRef}
                type="file"
                accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                className="hidden"
                onChange={importBillingHistoryFile}
              />
              <button
                type="button"
                onClick={exportBillingHistoryFile}
                disabled={loading || exportingBillingHistory || importingBillingHistory || visibleBills.length === 0}
                className="inline-flex h-11 items-center gap-2 rounded-xl border border-white/30 bg-white/10 px-3.5 text-sm font-bold text-white transition hover:bg-white/20 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <FiDownload size={16} /> {exportingBillingHistory ? "Exporting..." : "Export XLSX"}
              </button>
              <button
                type="button"
                onClick={() => billingBackupInputRef.current?.click()}
                disabled={loading || exportingBillingHistory || importingBillingHistory}
                className="inline-flex h-11 items-center gap-2 rounded-xl border border-white/30 bg-white/10 px-3.5 text-sm font-bold text-white transition hover:bg-white/20 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <FiUpload size={16} /> {importingBillingHistory ? "Importing..." : "Import XLSX"}
              </button>
              <button type="button" onClick={() => setShowForm(true)} className="inline-flex h-11 items-center gap-2 rounded-xl bg-white px-4 text-sm font-bold text-[#075348] shadow-sm transition hover:bg-emerald-50">
                <FiPlus size={18} /> New bill
              </button>
            </div>
          </header>

          <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4" aria-label="Billing totals">
            {[
              {
                label: "Total billed",
                value: totalBilled,
                detail: `${bills.length} invoice${bills.length === 1 ? "" : "s"} recorded`,
                icon: <FiDollarSign aria-hidden="true" />,
                accentStyle: "border-emerald-100 border-t-4 border-t-emerald-500 bg-gradient-to-br from-white to-emerald-50",
                iconStyle: "bg-emerald-700 text-white shadow-lg shadow-emerald-900/15",
                detailStyle: "text-emerald-700"
              },
              {
                label: "Today's billing",
                value: todayBilled,
                detail: "Invoices created today",
                icon: <FiCalendar aria-hidden="true" />,
                accentStyle: "border-sky-100 border-t-4 border-t-sky-500 bg-gradient-to-br from-white to-sky-50",
                iconStyle: "bg-sky-700 text-white shadow-lg shadow-sky-900/15",
                detailStyle: "text-sky-700"
              },
              {
                label: "Exchange credit",
                value: totalExchangeAmount,
                detail: "Gold exchange value",
                icon: <FiRepeat aria-hidden="true" />,
                accentStyle: "border-amber-100 border-t-4 border-t-amber-500 bg-gradient-to-br from-white to-amber-50",
                iconStyle: "bg-amber-500 text-white shadow-lg shadow-amber-900/15",
                detailStyle: "text-amber-700"
              },
              {
                label: "Total due",
                value: totalDue,
                detail: "Outstanding across all invoices",
                icon: <FiCreditCard aria-hidden="true" />,
                accentStyle: "border-rose-100 border-t-4 border-t-rose-500 bg-gradient-to-br from-white to-rose-50",
                iconStyle: "bg-rose-600 text-white shadow-lg shadow-rose-900/15",
                detailStyle: "text-rose-700"
              }
            ].map((card) => (
              <article
                key={card.label}
                className={`flex min-h-[148px] min-w-0 items-center justify-between gap-4 rounded-2xl border p-5 shadow-sm transition hover:-translate-y-0.5 hover:shadow-md ${card.accentStyle}`}
              >
                <div className="min-w-0 flex-1">
                  <p className="truncate text-xs font-extrabold uppercase tracking-[0.12em] text-slate-500">{card.label}</p>
                  <p className="mt-2 truncate text-2xl font-black leading-tight text-slate-950" title={loading ? undefined : currency(card.value)}>
                    {loading ? "—" : compactCurrency(card.value)}
                  </p>
                  <div className={`mt-3 flex min-w-0 items-center gap-2 text-xs font-bold ${card.detailStyle}`}>
                    <span className="h-2 w-2 shrink-0 rounded-full bg-current" />
                    <span className="truncate">{loading ? "Loading billing totals" : card.detail}</span>
                  </div>
                </div>
                <span className={`flex h-[56px] w-[56px] shrink-0 items-center justify-center rounded-2xl text-2xl ${card.iconStyle}`}>
                  {card.icon}
                </span>
              </article>
            ))}
          </section>
          <section aria-label="Search and filter bills" className="flex flex-wrap items-center gap-3 rounded-2xl border border-slate-200 bg-white p-3 shadow-sm sm:p-4">
            <div className="relative min-w-[220px] flex-1 sm:max-w-[480px]">
              <FiSearch aria-hidden="true" className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="search"
                value={billSearch}
                onChange={(event) => { setBillSearch(event.target.value); setBillPage(1); }}
                placeholder="Search bills by invoice, customer, phone..."
                aria-label="Search bills"
                className="h-[52px] w-full rounded-xl border border-slate-200 bg-slate-50/70 pl-11 pr-11 text-sm text-slate-700 outline-none placeholder:text-slate-400 focus:border-[#00695C] focus:ring-2 focus:ring-emerald-100"
              />
              {billSearch && (
                <button type="button" onClick={() => { setBillSearch(""); setBillPage(1); }} aria-label="Clear bill search" className="absolute right-3 top-1/2 -translate-y-1/2 rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-200 hover:text-slate-700">
                  <FiX size={16} />
                </button>
              )}
            </div>
            <div className="ml-auto flex flex-wrap items-center justify-end gap-3">
              <DateRangeFilter onApply={(range) => { setDateRange(range); setBillPage(1); }} controlClassName="h-[52px] min-w-[190px] px-4" />
              <CustomSelect
                value={paymentFilter}
                onChange={(event) => { setPaymentFilter(event.target.value); setBillPage(1); }}
                aria-label="Filter bills by payment type"
                className="h-[52px] min-w-[160px] rounded-xl border border-slate-200 bg-slate-50/70 px-4 text-sm font-semibold text-slate-600 outline-none focus:border-[#00695C] focus:ring-2 focus:ring-emerald-100"
              >
                <option value="ALL">All Payment Types</option>
                <option value="FULL_PAYMENT">Full Payment</option>
                <option value="EXCHANGE_GOLD">Exchange Gold</option>
              </CustomSelect>
              <div role="group" aria-label="Bill view" className="flex h-[52px] items-center rounded-xl bg-slate-100 p-1">
                <button
                  type="button"
                  onClick={() => setBillView("list")}
                  aria-label="Show bills as a list"
                  aria-pressed={billView === "list"}
                  className={`flex h-10 w-10 items-center justify-center rounded-lg transition ${billView === "list" ? "bg-[#004D40] text-white shadow-sm" : "text-slate-500 hover:bg-white"}`}
                >
                  <FiList size={19} />
                </button>
                <button
                  type="button"
                  onClick={() => setBillView("grid")}
                  aria-label="Show bills as cards"
                  aria-pressed={billView === "grid"}
                  className={`flex h-10 w-10 items-center justify-center rounded-lg transition ${billView === "grid" ? "bg-[#004D40] text-white shadow-sm" : "text-slate-500 hover:bg-white"}`}
                >
                  <FiGrid size={18} />
                </button>
              </div>
            </div>
          </section>
          <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
            <header className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-5 py-4 sm:px-6">
              <div>
                <h2 className="text-sm font-extrabold text-slate-800">Recent invoices</h2>
                <p className="mt-0.5 text-xs text-slate-500">{loading ? "Loading bills..." : `${visibleBills.length} invoice${visibleBills.length === 1 ? "" : "s"} found`}</p>
              </div>
              <span className="rounded-full bg-emerald-50 px-3 py-1.5 text-xs font-bold text-emerald-800">
                {visibleBills.length} {visibleBills.length === 1 ? "record" : "records"}
              </span>
            </header>
            {billView === "list" ? (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[1100px] text-left">
                <thead className="bg-gradient-to-r from-[#07564B] via-[#064A41] to-[#043D37] text-[10px] uppercase tracking-[0.12em] text-white">
                  <tr>
                    <th className="px-4 py-4 font-extrabold">S.No.</th>
                    <th className="px-4 py-4 font-extrabold">Invoice</th>
                    <th className="px-4 py-4 font-extrabold">Customer(s)</th>
                    <th className="px-4 py-4 font-extrabold">Items</th>
                    <th className="px-4 py-4 font-extrabold">Type</th>
                    <th className="px-4 py-4 font-extrabold">Date</th>
                    <th className="px-4 py-4 text-right font-extrabold">Total</th>
                    <th className="px-4 py-4 text-right font-extrabold">Paid / Due</th>
                    <th className="px-4 py-4 text-right font-extrabold">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {loading ? (
                    Array.from({ length: 5 }, (_, index) => (
                      <tr key={`bill-loading-${index}`} aria-hidden="true">
                        {Array.from({ length: 9 }, (_, cellIndex) => (
                          <td key={cellIndex} className="px-4 py-5"><div className="h-4 animate-pulse rounded bg-slate-100" /></td>
                        ))}
                      </tr>
                    ))
                  ) : visibleBills.length === 0 ? (
                    <tr><td colSpan="9" className="px-4 py-16 text-center">
                      <div className="mx-auto flex max-w-sm flex-col items-center">
                        <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-emerald-50 text-emerald-700"><FiFileText size={22} aria-hidden="true" /></span>
                        <p className="mt-3 text-sm font-bold text-slate-800">{bills.length === 0 ? "No bills yet" : "No matching bills"}</p>
                        <p className="mt-1 text-xs text-slate-500">{bills.length === 0 ? "Create your first invoice to see it here." : "Try another search or payment type."}</p>
                      </div>
                    </td></tr>
                  ) : pageBills.map((bill, index) => {
                    const billCustomers = decodeArray(bill.customers);
                    const billProducts = decodeArray(bill.products);
                    return (
                      <tr key={bill.id} className="group text-sm transition-colors hover:bg-emerald-50/40">
                        <td className="px-4 py-4 text-xs font-semibold text-slate-400">{(displayBillPage - 1) * BILL_PAGE_SIZE + index + 1}</td>
                        <td className="px-4 py-4">
                          <p className="font-bold text-[#00695C]">{bill.invoice_no}</p>
                          {bill.source_tack_order_id && <span className="mt-1 inline-flex rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-700">Take order</span>}
                        </td>
                        <td className="px-4 py-4 text-slate-700">
                          <p className="font-semibold">{billCustomers.map((customer) => customer.name).join(", ") || "—"}</p>
                          {billCustomers[0]?.phone && <p className="mt-0.5 text-xs text-slate-400">{billCustomers[0].phone}</p>}
                        </td>
                        <td className="px-4 py-4 text-slate-600">{billProducts.length} item{billProducts.length === 1 ? "" : "s"}</td>
                        <td className="px-4 py-4">
                          <span className={`inline-flex rounded-full px-2.5 py-1 text-[10px] font-bold ${bill.payment_type === "EXCHANGE_GOLD" ? "bg-amber-50 text-amber-700" : "bg-sky-50 text-sky-700"}`}>
                            {bill.payment_type === "EXCHANGE_GOLD" ? "Exchange Gold" : "Full Payment"}
                          </span>
                        </td>
                        <td className="px-4 py-4 text-xs text-slate-500">{bill.created_at ? new Date(bill.created_at).toLocaleDateString("en-IN") : "—"}</td>
                        <td className="px-4 py-4 text-right font-extrabold text-slate-900">{currency(bill.total_amount)}</td>
                        <td className="px-4 py-4 text-right">
                          <span className="block font-bold text-emerald-700">{currency(bill.paid_amount)}</span>
                          <span className={`mt-1 block text-xs font-medium ${Number(bill.balance_due) > 0 ? "text-rose-600" : "text-slate-400"}`}>Due {currency(bill.balance_due)}</span>
                          {Number(bill.balance_due) > 0 && (
                            <button type="button" onClick={() => startPaymentCollection(bill)} className="mt-2 inline-flex items-center gap-1 rounded-lg bg-sky-50 px-2.5 py-1.5 text-xs font-semibold text-sky-800 transition hover:bg-sky-100" aria-label={`Collect ${currency(bill.balance_due)} for ${bill.invoice_no}`}>
                              <FiDollarSign size={13} /> Collect
                            </button>
                          )}
                        </td>
                        <td className="px-4 py-4">
                          <div className="flex justify-end gap-0.5">
                            <button type="button" onClick={() => setViewingBill(bill)} className="rounded-md p-2 text-sky-700 hover:bg-sky-50" aria-label={`View bill ${bill.invoice_no}`} title="View"><FiEye /></button>
                            <button type="button" onClick={() => setViewingPaymentHistoryBill(bill)} className="rounded-md p-2 text-indigo-700 hover:bg-indigo-50" aria-label={`View payment history for ${bill.invoice_no}`} title="Payment history"><FiClock /></button>
                            <button type="button" onClick={() => printBill(bill)} className="rounded-md p-2 text-[#00695C] hover:bg-emerald-50" aria-label={`Print bill ${bill.invoice_no}`} title="Print"><FiPrinter /></button>
                            <button type="button" onClick={() => downloadBillPdf(bill)} className="rounded-md p-2 text-violet-700 hover:bg-violet-50" aria-label={`Download bill ${bill.invoice_no} as PDF`} title="Download PDF"><FiDownload /></button>
                            <button type="button" onClick={() => editBill(bill)} className="rounded-md p-2 text-amber-700 hover:bg-amber-50" aria-label={`Edit bill ${bill.invoice_no}`} title="Edit"><FiEdit2 /></button>
                            <button type="button" onClick={() => deleteBill(bill)} disabled={Number(bill.payment_count) > 0 || Number(bill.paid_amount) > 0} className="rounded-md p-2 text-rose-600 hover:bg-rose-50 disabled:cursor-not-allowed disabled:opacity-40" aria-label={Number(bill.payment_count) > 0 || Number(bill.paid_amount) > 0 ? `Cannot delete ${bill.invoice_no}; payment history exists` : `Delete bill ${bill.invoice_no}`} title={Number(bill.payment_count) > 0 || Number(bill.paid_amount) > 0 ? "Payment history is preserved; this bill cannot be deleted" : "Delete"}><FiTrash2 /></button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            ) : (
              <div className="grid gap-4 p-4 sm:grid-cols-2 xl:grid-cols-3">
                {loading ? (
                  [1, 2, 3].map((item) => <div key={item} aria-hidden="true" className="h-56 animate-pulse rounded-2xl border border-slate-100 bg-slate-50" />)
                ) : visibleBills.length === 0 ? (
                  <div className="col-span-full rounded-2xl border border-dashed border-slate-200 px-6 py-14 text-center">
                    <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-emerald-50 text-emerald-700"><FiFileText size={22} aria-hidden="true" /></span>
                    <p className="mt-3 text-sm font-bold text-slate-800">{bills.length === 0 ? "No bills yet" : "No matching bills"}</p>
                    <p className="mt-1 text-xs text-slate-500">{bills.length === 0 ? "Create your first invoice to see it here." : "Try another search or payment type."}</p>
                  </div>
                ) : pageBills.map((bill, index) => {
                  const billCustomers = decodeArray(bill.customers);
                  const billProducts = decodeArray(bill.products);
                  return (
                    <article key={bill.id} className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm transition hover:-translate-y-0.5 hover:shadow-md">
                      <header className="flex items-start justify-between gap-3 border-b border-emerald-100 bg-gradient-to-r from-emerald-50 via-white to-amber-50 p-4">
                        <div className="min-w-0">
                          <p className="text-[10px] font-bold uppercase tracking-wider text-emerald-700">Invoice #{(displayBillPage - 1) * BILL_PAGE_SIZE + index + 1}</p>
                          <h2 className="mt-1 truncate text-sm font-black text-slate-800" title={bill.invoice_no}>{bill.invoice_no}</h2>
                        </div>
                        <span className={`shrink-0 rounded-full px-2.5 py-1 text-[10px] font-bold ${bill.payment_type === "EXCHANGE_GOLD" ? "bg-amber-100 text-amber-800" : "bg-sky-100 text-sky-800"}`}>
                          {bill.payment_type === "EXCHANGE_GOLD" ? "Exchange Gold" : "Full Payment"}
                        </span>
                      </header>
                      <div className="space-y-4 p-4">
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Customer</p>
                            <p className="mt-1 truncate text-sm font-bold text-slate-800">{billCustomers.map((customer) => customer.name).join(", ") || "No customer name"}</p>
                          </div>
                          <div className="shrink-0 text-right">
                            <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Total</p>
                            <p className="mt-1 text-lg font-black text-slate-900">{currency(bill.total_amount)}</p>
                          </div>
                        </div>
                        <div className="grid grid-cols-2 gap-3 rounded-xl bg-slate-50 p-3">
                          <div>
                            <p className="text-[10px] font-semibold text-slate-400">Items</p>
                            <p className="mt-1 text-xs font-bold text-slate-700">{billProducts.length} item{billProducts.length === 1 ? "" : "s"}</p>
                          </div>
                          <div>
                            <p className="text-[10px] font-semibold text-slate-400">Date</p>
                            <p className="mt-1 text-xs font-bold text-slate-700">{bill.created_at ? new Date(bill.created_at).toLocaleDateString("en-IN") : "—"}</p>
                          </div>
                        </div>
                        <div className="flex items-center justify-between gap-3">
                          <div className="min-w-0 text-xs">
                            <p className="font-bold text-emerald-700">Paid {currency(bill.paid_amount)}</p>
                            <p className={`mt-1 font-semibold ${Number(bill.balance_due) > 0 ? "text-rose-600" : "text-slate-400"}`}>Due {currency(bill.balance_due)}</p>
                          </div>
                          <div className="flex shrink-0 items-center gap-1 border-l border-slate-100 pl-2">
                            <button type="button" onClick={() => setViewingBill(bill)} className="rounded-lg p-2 text-sky-700 transition hover:bg-sky-50" aria-label={`View bill ${bill.invoice_no}`} title="View"><FiEye /></button>
                            <button type="button" onClick={() => setViewingPaymentHistoryBill(bill)} className="rounded-lg p-2 text-indigo-700 transition hover:bg-indigo-50" aria-label={`View payment history for ${bill.invoice_no}`} title="Payment history"><FiClock /></button>
                            <button type="button" onClick={() => printBill(bill)} className="rounded-lg p-2 text-[#00695C] transition hover:bg-emerald-50" aria-label={`Print bill ${bill.invoice_no}`} title="Print"><FiPrinter /></button>
                            <button type="button" onClick={() => downloadBillPdf(bill)} className="rounded-lg p-2 text-violet-700 transition hover:bg-violet-50" aria-label={`Download bill ${bill.invoice_no} as PDF`} title="Download PDF"><FiDownload /></button>
                            {Number(bill.balance_due) > 0 && <button type="button" onClick={() => startPaymentCollection(bill)} className="inline-flex items-center gap-1 rounded-lg bg-sky-50 px-2.5 py-2 text-xs font-bold text-sky-800 transition hover:bg-sky-100" aria-label={`Collect ${currency(bill.balance_due)} for ${bill.invoice_no}`}><FiDollarSign size={13} />Collect</button>}
                            <button type="button" onClick={() => editBill(bill)} className="rounded-lg p-2 text-amber-700 transition hover:bg-amber-50" aria-label={`Edit bill ${bill.invoice_no}`} title="Edit"><FiEdit2 /></button>
                            <button type="button" onClick={() => deleteBill(bill)} disabled={Number(bill.payment_count) > 0 || Number(bill.paid_amount) > 0} className="rounded-lg p-2 text-rose-600 transition hover:bg-rose-50 disabled:cursor-not-allowed disabled:opacity-40" aria-label={Number(bill.payment_count) > 0 || Number(bill.paid_amount) > 0 ? `Cannot delete ${bill.invoice_no}; payment history exists` : `Delete bill ${bill.invoice_no}`} title={Number(bill.payment_count) > 0 || Number(bill.paid_amount) > 0 ? "Payment history is preserved; this bill cannot be deleted" : "Delete"}><FiTrash2 /></button>
                          </div>
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
            {!loading && visibleBills.length > 0 && (
              <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 px-5 py-3.5 sm:px-6">
                <p className="text-xs font-medium text-slate-500">
                  Showing {(displayBillPage - 1) * BILL_PAGE_SIZE + 1}–{Math.min(displayBillPage * BILL_PAGE_SIZE, visibleBills.length)} of {visibleBills.length} invoices
                </p>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setBillPage((page) => Math.max(1, Math.min(page, billPageCount) - 1))}
                    disabled={displayBillPage <= 1}
                    className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-bold text-slate-700 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    Previous
                  </button>
                  <span className="px-2 text-xs font-bold text-slate-600">Page {displayBillPage} of {billPageCount}</span>
                  <button
                    type="button"
                    onClick={() => setBillPage((page) => Math.min(billPageCount, Math.min(page, billPageCount) + 1))}
                    disabled={displayBillPage >= billPageCount}
                    className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-bold text-slate-700 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    Next
                  </button>
                </div>
              </footer>
            )}
          </section>
        </>
      ) : (
        <form onSubmit={saveBill} className="space-y-5">
          <header className="flex flex-wrap items-center justify-between gap-4 rounded-2xl bg-gradient-to-r from-[#063f36] via-[#075348] to-[#0b6b5b] px-5 py-5 text-white shadow-[0_14px_32px_rgba(6,63,54,0.18)] sm:px-7">
            <div className="flex min-w-0 items-center gap-4">
              <button type="button" onClick={() => { setShowForm(false); resetForm(); }} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-white/20 bg-white/10 text-white transition hover:bg-white/20" aria-label="Back to bills"><FiArrowLeft size={19} /></button>
              <div className="min-w-0">
                <p className="text-[10px] font-extrabold uppercase tracking-[0.18em] text-emerald-200">Billing workspace</p>
                <h1 className="mt-1 truncate text-xl font-black tracking-tight sm:text-2xl">{editingBillId ? "Edit bill" : "Create a new bill"}</h1>
                <p className="mt-1 text-xs text-white/70 sm:text-sm">Add customer and product details, then review the invoice total.</p>
              </div>
            </div>
            <span className="inline-flex items-center gap-2 rounded-full border border-white/20 bg-white/10 px-3 py-2 text-xs font-bold text-white">
              <FiFileText aria-hidden="true" />
              {tackOrderSourceId ? `Take order ${tackOrderSourceNo}` : editingBillId ? "Editing invoice" : "New invoice"}
            </span>
          </header>
          {tackOrderSourceId && (
            <div role="status" className="flex items-start gap-3 rounded-2xl border border-emerald-200 bg-gradient-to-r from-emerald-50 to-white px-4 py-4 text-sm text-emerald-900 shadow-sm">
              <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-emerald-700 text-white"><FiCheckCircle aria-hidden="true" /></span>
              <div>
                <p className="font-bold">Prefilled from Take Order {tackOrderSourceNo}</p>
                <p className="mt-1 text-xs leading-relaxed text-emerald-800">
                  Review the details before saving.
                  {Number(tackOrderAdvanceAmount) > 0 && ` Its ${currency(tackOrderAdvanceAmount)} advance will be recorded as a payment.`}
                </p>
              </div>
            </div>
          )}

          <div className="grid items-start gap-5 lg:grid-cols-2">
            <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
              <div className="flex items-center gap-3">
                <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-emerald-100 text-emerald-800"><FiUser size={20} aria-hidden="true" /></span>
                <div>
                  <p className="text-[10px] font-extrabold uppercase tracking-[0.14em] text-emerald-700">Step 1 · Customer</p>
                  <h2 className="mt-0.5 text-base font-extrabold text-slate-900">Customer details</h2>
                  <p className="mt-0.5 text-xs text-slate-500">Add everyone associated with this invoice.</p>
                </div>
              </div>
              {customers.map((customer, index) => (
                <div key={`customer-${index}`} className="space-y-3 rounded-xl border border-slate-100 bg-slate-50/60 p-4">
                  {customers.length > 1 && <div className="flex justify-end"><button type="button" onClick={() => {
                    billingCustomerLookupTimers.current.forEach((timer) => window.clearTimeout(timer));
                    billingCustomerLookupTimers.current.clear();
                    setCustomers((rows) => rows.filter((_, rowIndex) => rowIndex !== index));
                  }} className="text-rose-500" aria-label={`Remove customer ${index + 1}`}><FiTrash2 /></button></div>}
                  <div className="grid gap-3 md:grid-cols-2">
                    <TextField label="Customer Name" value={customer.name} onChange={(value) => updateBillingCustomer(index, "name", value)} required placeholder="Enter customer name" />
                    <div>
                      <TextField
                        label="Phone Number"
                        value={customer.phone}
                        onChange={(value) => {
                          updateBillingCustomer(index, "phone", value);
                          scheduleBillingCustomerLookup(index, value);
                        }}
                        onBlur={() => {
                          const timers = billingCustomerLookupTimers.current;
                          const timer = timers.get(index);
                          if (timer) window.clearTimeout(timer);
                          timers.delete(index);
                          lookupBillingCustomerByPhone(index, customer.phone);
                        }}
                        type="tel"
                        required
                        maxLength={15}
                        placeholder="Enter phone number"
                      />
                      {customer.lookup_status && (
                        <p role="status" className={`mt-1 text-[11px] ${customer.lookup_status === "error" ? "text-rose-600" : "text-slate-500"}`}>
                          {customer.lookup_status === "searching" && "Checking saved customer details…"}
                          {customer.lookup_status === "found" && "Customer details matched and filled."}
                          {customer.lookup_status === "new" && "New customer details will be saved with this bill."}
                          {customer.lookup_status === "error" && "Lookup failed. You can retry by leaving the phone field."}
                        </p>
                      )}
                      {(customer.previous_due_bills || []).length > 0 && (
                        <div role="status" className="mt-2 space-y-1 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2.5 text-xs text-amber-950">
                          <p className="font-bold">
                            Outstanding due: {currency(customer.previous_due_bills.reduce(
                              (total, bill) => total + (Number(bill.balance_due) || 0),
                              0
                            ))}
                          </p>
                          <p>This customer has unpaid previous bill(s). You can still create this new bill; collect these balances separately.</p>
                          {customer.previous_due_bills.slice(0, 3).map((bill) => (
                            <p key={bill.invoice_no} className="font-medium">
                              {bill.invoice_no}: {currency(bill.balance_due)} due
                            </p>
                          ))}
                          {customer.previous_due_bills.length > 3 && (
                            <p>+{customer.previous_due_bills.length - 3} more unpaid bill(s)</p>
                          )}
                        </div>
                      )}
                      {customer.previous_due_lookup_failed && (
                        <p role="status" className="mt-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-950">
                          Could not check previous bill balances. You can still create this bill.
                        </p>
                      )}
                    </div>
                    <TextField
                      label="Alternate Mobile"
                      value={customer.alternate_mobile || ""}
                      onChange={(value) => updateBillingCustomer(index, "alternate_mobile", value)}
                      type="tel"
                      maxLength={15}
                      placeholder="Enter alternate mobile"
                    />
                    <TextField label="Email Address" value={customer.email} onChange={(value) => updateBillingCustomer(index, "email", value)} type="email" placeholder="Enter email address" />
                    <label className={`${labelClass} md:col-span-2`}>
                      Address
                      <textarea
                        className={`${inputClass} min-h-20 w-full`}
                        value={customer.address}
                        onChange={(event) => updateBillingCustomer(index, "address", event.target.value)}
                        rows="2"
                        maxLength={500}
                        placeholder="Enter customer address"
                      />
                    </label>
                  </div>
                </div>
              ))}
            </section>

            <div className="space-y-4">
              {!tackOrderSourceId && <section ref={productFormRef} className="flex min-h-[300px] flex-col space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
                <div className="flex items-center gap-3">
                  <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-sky-100 text-sky-800"><FiPlus size={20} aria-hidden="true" /></span>
                  <div>
                    <p className="text-[10px] font-extrabold uppercase tracking-[0.14em] text-sky-700">Step 2 · Products</p>
                    <h2 className="mt-0.5 text-base font-extrabold text-slate-900">{editingProductIndex !== null ? "Edit product" : "Add a product"}</h2>
                    <p className="mt-0.5 text-xs text-slate-500">{editingProductIndex !== null ? `Update item ${editingProductIndex + 1} and save it back to this bill.` : "Choose a catalog product or enter an item manually."}</p>
                  </div>
                </div>
                <div className="flex w-full rounded-lg border border-slate-200 bg-slate-50 p-1" role="group" aria-label="Product entry method">
                  {[
                    { value: "catalog", label: "Catalog Product" },
                    { value: "manual", label: "Manual Entry" }
                  ].map((option) => (
                    <button
                      key={option.value}
                      type="button"
                      disabled={editingProductIndex !== null}
                      onClick={() => {
                        setProductEntryMode(option.value);
                        setProductToAdd(option.value === "manual"
                          ? getEmptyManualProduct(metalRates)
                          : { ...EMPTY_PRODUCT });
                      }}
                      aria-pressed={productEntryMode === option.value}
                      className={`flex-1 rounded-md px-4 py-2 text-sm font-semibold transition disabled:cursor-not-allowed disabled:opacity-60 ${productEntryMode === option.value ? "bg-[#00695C] text-white shadow-sm" : "text-slate-600 hover:bg-white"}`}
                    >
                      {option.label}
                    </button>
                  ))}
                </div>
                {productEntryMode === "catalog" ? (
                  <CatalogProductFields
                    product={productToAdd}
                    catalogProducts={catalogProducts}
                    loading={catalogLoading}
                    selectionId="new"
                    onSelect={selectCatalogProduct}
                  />
                ) : (
                  <ManualProductFields
                    product={productToAdd}
                    productNames={savedProductNames}
                    productNamesLoading={productNamesLoading}
                    metalRates={metalRates}
                    requiredFields={products.length === 0 || editingProductIndex !== null}
                    onChange={(field, value) => setProductToAdd((item) => ({ ...item, [field]: value }))}
                    onProductNameSelect={selectManualProductName}
                    onMetalSelect={selectManualMetal}
                    onPuritySelect={selectManualPurity}
                  />
                )}
                <div className="mt-auto flex justify-end gap-2">
                  {editingProductIndex !== null && (
                    <button type="button" onClick={cancelProductEdit} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 px-4 py-2.5 text-sm font-bold text-slate-700 hover:bg-slate-50">
                      <FiX /> Cancel
                    </button>
                  )}
                  <button type="button" onClick={addSelectedProduct} disabled={productEntryMode === "catalog" && !productToAdd.product_id} className="inline-flex items-center gap-1.5 rounded-lg bg-[#00695C] px-4 py-2.5 text-sm font-bold text-white hover:bg-[#008577] disabled:cursor-not-allowed disabled:opacity-50">
                    {editingProductIndex !== null ? <FiSave /> : <FiPlus />}
                    {editingProductIndex !== null ? "Update Product" : "Add Product"}
                  </button>
                </div>
              </section>}

            </div>
          </div>

          <section className="w-full space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-violet-100 text-violet-800"><FiBox size={20} aria-hidden="true" /></span>
                <div>
                  <p className="text-[10px] font-extrabold uppercase tracking-[0.14em] text-violet-700">Invoice items</p>
                  <h2 className="mt-0.5 text-base font-extrabold text-slate-900">Products in bill</h2>
                  <p className="mt-0.5 text-xs text-slate-500">{tackOrderSourceId ? "Product quantities and weights are taken from the saved take order." : "Products you add will appear in this table."}</p>
                </div>
              </div>
              <span className="shrink-0 rounded-full bg-slate-100 px-3 py-1.5 text-xs font-bold text-slate-600">{products.length} {products.length === 1 ? "item" : "items"}</span>
            </div>
            {products.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50/70 px-4 py-8 text-center">
                <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-white text-slate-400 shadow-sm"><FiBox size={21} aria-hidden="true" /></span>
                <p className="mt-3 text-sm font-bold text-slate-700">Your bill is waiting for products</p>
                <p className="mt-1 text-xs text-slate-500">{tackOrderSourceId ? "No products were found in the linked Take Order." : "Add a catalog product or enter an item manually above."}</p>
              </div>
            ) : (
              <div className="w-full overflow-x-auto rounded-lg border border-slate-200">
                <table className="w-full min-w-[980px] border-collapse text-left">
                  <thead className="bg-gradient-to-r from-[#07564B] via-[#064A41] to-[#043D37] text-xs uppercase tracking-wide text-white">
                    <tr>
                      <th className="px-4 py-3 font-semibold">Product</th>
                      <th className="px-4 py-3 font-semibold">Category</th>
                      <th className="px-4 py-3 font-semibold">Purity</th>
                      <th className="px-4 py-3 text-right font-semibold">Qty</th>
                      <th className="px-4 py-3 text-right font-semibold">Making Charge</th>
                      <th className="px-4 py-3 text-right font-semibold">Net Weight</th>
                      <th className="px-4 py-3 text-right font-semibold">Gram Rate</th>
                      <th className="px-4 py-3 text-right font-semibold">Unit Price</th>
                      <th className="px-4 py-3 text-right font-semibold">Total</th>
                      {!tackOrderSourceId && <th className="px-4 py-3 text-right font-semibold">Action</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {products.map((savedProduct, index) => {
                      const product = getProductWithCatalogDetails(savedProduct);
                      const productImage = getProductImage(product);
                      return (
                      <tr key={`${product.product_id}-${index}`} className="transition-colors hover:bg-emerald-50/40">
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-3">
                            {product.product_id && <div className="relative flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-slate-200 bg-slate-50 text-slate-300">
                              <FiImage size={18} aria-hidden="true" />
                              {productImage && (
                                <img
                                  src={productImage}
                                  alt={product.product_name || "Product"}
                                  className="absolute inset-0 h-full w-full object-cover"
                                  onError={(event) => { event.currentTarget.style.display = "none"; }}
                                />
                              )}
                            </div>}
                            <span className="text-sm font-medium text-slate-800">
                              {product.product_name}
                              {product.product_name_tamil && <span className="mt-0.5 block text-xs font-normal text-slate-500" lang="ta">{product.product_name_tamil}</span>}
                            </span>
                          </div>
                        </td>
                        <td className="px-4 py-3 text-sm text-slate-700">{product.category || "—"}</td>
                        <td className="px-4 py-3 text-sm text-slate-700">{product.purity || "—"}</td>
                        <td className="px-4 py-3 text-right text-sm text-slate-700">{Number(product.quantity) || 1}</td>
                        <td className="px-4 py-3 text-right text-sm text-slate-700">{formatMakingCharge(product)}</td>
                        <td className="px-4 py-3 text-right text-sm text-slate-700">{product.net_gold_weight == null ? "—" : formatWeight(product.net_gold_weight, "g")}</td>
                        <td className="px-4 py-3 text-right text-sm text-slate-700">{product.rate_per_gram == null ? "—" : `${currency(product.rate_per_gram)} / ${product.rate_unit || "gram"}`}</td>
                        <td className="px-4 py-3 text-sm font-semibold text-slate-800">{currency(product.price)}</td>
                        <td className="px-4 py-3 text-right text-sm font-semibold text-slate-800">{currency((Number(product.price) || 0) * (Number(product.quantity) || 1))}</td>
                        {!tackOrderSourceId && <td className="px-4 py-3 text-right">
                          <button type="button" onClick={() => editBillProduct(index, savedProduct)} className="rounded-md p-2 text-amber-700 hover:bg-amber-50" aria-label={`Edit product ${index + 1}`} title="Edit product"><FiEdit2 /></button>
                          <button type="button" onClick={() => {
                            setProducts((rows) => rows.filter((_, rowIndex) => rowIndex !== index));
                            if (editingProductIndex === index) cancelProductEdit();
                            else if (editingProductIndex !== null && editingProductIndex > index) {
                              setEditingProductIndex(editingProductIndex - 1);
                            }
                          }} className="rounded-md p-2 text-rose-500 hover:bg-rose-50" aria-label={`Remove product ${index + 1}`}><FiTrash2 /></button>
                        </td>}
                      </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1.1fr)_minmax(340px,0.9fr)]">
          <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
            <div className="flex items-center gap-3">
              <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-amber-100 text-amber-800"><FiCreditCard size={20} aria-hidden="true" /></span>
              <div>
                <p className="text-[10px] font-extrabold uppercase tracking-[0.14em] text-amber-700">Step 3 · Payment</p>
                <h2 className="mt-0.5 text-base font-extrabold text-slate-900">Payment method</h2>
                <p className="mt-0.5 text-xs text-slate-500">Choose how this invoice is settled. GST is set in the bill summary.</p>
              </div>
            </div>
            {tackOrderSourceId && Number(tackOrderAdvanceAmount) > 0 && (
              <label className={labelClass}>
                Take Order Advance Payment Method
                <CustomSelect
                  className={inputClass}
                  value={advancePaymentMethod || "Other"}
                  onChange={(event) => setAdvancePaymentMethod(event.target.value)}
                >
                  {PAYMENT_METHOD_OPTIONS.map((method) => <option key={method} value={method}>{method}</option>)}
                </CustomSelect>
                <span className="mt-1 block text-xs font-normal text-slate-500">The Take Order doesn’t store a payment method, so this defaults to Other.</span>
              </label>
            )}
            {!editingBillId && (
              <label className={labelClass}>
                Cash collection method
                <CustomSelect
                  className={inputClass}
                  value={cashCollectionMethod}
                  onChange={(event) => setCashCollectionMethod(event.target.value)}
                >
                  {PAYMENT_METHOD_OPTIONS.map((method) => <option key={method} value={method}>{method}</option>)}
                </CustomSelect>
                <span className="mt-1 block text-xs font-normal text-slate-500">Used for the amount entered in the bill summary.</span>
              </label>
            )}
            <div className="grid gap-3 sm:grid-cols-2">
              {[["FULL_PAYMENT", "Full payment", "Record payment without gold exchange."], ["EXCHANGE_GOLD", "Exchange gold", "Apply gold exchange credit to the bill."]].map(([value, label, description]) => (
                <label key={value} className={`flex cursor-pointer items-start gap-3 rounded-xl border p-4 transition ${paymentType === value ? "border-emerald-600 bg-emerald-50 ring-2 ring-emerald-600/10" : "border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50"}`}>
                  <input type="radio" name="payment_type" value={value} checked={paymentType === value} onChange={() => setPaymentType(value)} className="mt-1 accent-[#008577]" />
                  <span className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${paymentType === value ? "bg-emerald-700 text-white" : "bg-slate-100 text-slate-500"}`}>
                    {value === "EXCHANGE_GOLD" ? <FiRepeat aria-hidden="true" /> : <FiCreditCard aria-hidden="true" />}
                  </span>
                  <span>
                    <span className={`block text-sm font-bold ${paymentType === value ? "text-emerald-900" : "text-slate-800"}`}>{label}</span>
                    <span className="mt-1 block text-xs leading-relaxed text-slate-500">{description}</span>
                  </span>
                </label>
              ))}
            </div>
            {paymentType === "EXCHANGE_GOLD" && (
              <div className="space-y-4 rounded-xl border border-amber-200 bg-gradient-to-br from-amber-50 to-white p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div><h3 className="font-bold text-slate-800">Exchange Gold Items</h3><p className="text-xs text-slate-500">Enter the exchange amount; rate is calculated from the net weight.</p></div>
                  <button type="button" onClick={() => setExchanges((rows) => [...rows, { ...EMPTY_EXCHANGE }])} className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 px-3 py-2 text-xs font-bold text-amber-800 hover:bg-amber-100"><FiPlus /> Add Multiple Exchange Items</button>
                </div>
                {exchanges.map((exchange, index) => (
                  <div key={`exchange-${index}`} className="space-y-3 rounded-xl border border-amber-100 bg-white p-4 shadow-sm">
                    <div className="flex justify-end"><button type="button" onClick={() => setExchanges((rows) => rows.filter((_, rowIndex) => rowIndex !== index))} className="text-rose-500" aria-label={`Remove exchange item ${index + 1}`}><FiTrash2 /></button></div>
                    <ItemFields
                      item={exchange}
                      productNames={savedProductNames}
                      productNamesLoading={productNamesLoading}
                      productNameListId={`exchange-product-names-${index}`}
                      metalRates={metalRates}
                      exchange
                      onChange={(field, value) => updateRow(setExchanges, exchanges, index, field, value)}
                      onProductNameSelect={(value) => selectExchangeProductName(index, value)}
                      onMetalSelect={(metalType, purity) => setExchanges((rows) => rows.map((row, rowIndex) => rowIndex === index ? {
                        ...row,
                        metal_type: metalType,
                        purity,
                        rate_per_unit: ""
                      } : row))}
                    />
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="w-full overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-md xl:sticky xl:top-5">
            <div className="flex items-center justify-between gap-3 bg-gradient-to-r from-[#063f36] to-[#0b6b5b] px-5 py-4 text-white">
              <div>
                <p className="text-[10px] font-extrabold uppercase tracking-[0.15em] text-emerald-200">Final review</p>
                <h2 className="mt-0.5 text-base font-extrabold">Bill summary</h2>
              </div>
              <FiFileText size={21} aria-hidden="true" className="text-emerald-100" />
            </div>
            <div className="space-y-3 p-5">
            <div className="flex justify-between text-sm text-slate-600"><span>Sub-Total</span><span>{currency(subtotal)}</span></div>
            <label className="flex items-center justify-between gap-4 text-sm font-medium text-slate-600">
              Discount (₹)
              <input
                className={`${inputClass} mt-0 max-w-40 text-right`}
                type="number"
                min="0"
                max={subtotal}
                step="0.01"
                value={discountInput}
                onChange={(event) => setDiscountInput(event.target.value)}
                placeholder="0.00"
                aria-invalid={!validDiscount}
              />
            </label>
            <div className="flex justify-between text-sm text-emerald-700">
              <span>Discount applied</span>
              <span>{validDiscount ? `−${currency(discountAmount)}` : "—"}</span>
            </div>
            {!validDiscount && <p className="text-xs font-semibold text-rose-600">Discount and exchange credit cannot exceed the products subtotal.</p>}
            {paymentType === "EXCHANGE_GOLD" && <div className="flex justify-between text-sm text-amber-700"><span>Exchange Amount</span><span>−{currency(exchangeCredit)}</span></div>}
            <div className="grid gap-3 rounded-xl border border-emerald-100 bg-emerald-50/60 p-3 sm:grid-cols-2">
              <label htmlFor="bill-gst-rate" className={labelClass}>
                GST percentage
                <span className="relative mt-1 block">
                  <input
                    id="bill-gst-rate"
                    className={`${inputClass} pr-9`}
                    type="number"
                    min="0"
                    max="100"
                    step="0.01"
                    value={gstRateInput}
                    onFocus={() => {
                      if (gstRateInput.trim() !== "" && Number(gstRateInput) === 0) setGstRateInput("");
                    }}
                    onBlur={() => {
                      if (!gstRateInput.trim()) setGstRateInput("0");
                    }}
                    onChange={(event) => setGstRateInput(event.target.value)}
                    placeholder="0"
                    aria-invalid={!validGst}
                  />
                  <span className="absolute right-3 top-1/2 -translate-y-1/2 text-sm font-bold text-slate-400">%</span>
                </span>
              </label>
              <label className={labelClass}>
                Tax mode
                <CustomSelect
                  className={inputClass}
                  value={taxMode}
                  onChange={(event) => setTaxMode(event.target.value)}
                >
                  <option>Tax Exclusive</option>
                  <option>Tax Inclusive</option>
                </CustomSelect>
              </label>
              {!validGst && <p className="text-xs font-semibold text-rose-600 sm:col-span-2">Enter a GST percentage between 0 and 100.</p>}
            </div>
            <div className="flex justify-between text-sm text-slate-600">
              <span>GST ({gstRate}%, {taxMode})</span>
              <span>{validGst && validDiscount ? currency(gst) : "—"}</span>
            </div>
            <div className="flex items-center justify-between gap-4 rounded-xl bg-gradient-to-r from-emerald-50 to-teal-50 px-4 py-4 ring-1 ring-emerald-100">
              <div><p className="text-xs font-bold uppercase tracking-wide text-emerald-800">Total bill</p><p className="mt-1 text-[11px] text-slate-500">Including applicable taxes</p></div>
              <span className="text-xl font-black tracking-tight text-emerald-900">{validDiscount && validGst ? currency(total) : "—"}</span>
            </div>
            {tackOrderSourceId && Number(tackOrderAdvanceAmount) > 0 && (
              <div className="flex justify-between text-sm text-emerald-700"><span>Advance Paid</span><span>−{currency(tackOrderAdvanceAmount)}</span></div>
            )}
            {!editingBillId && <>
              <label className="flex items-center justify-between gap-4 text-sm font-medium text-slate-600">
                <span>Cash collected now</span>
                <input
                  className={`${inputClass} mt-0 max-w-56 text-right`}
                  type="number"
                  min="0"
                  max={maxCashCollected}
                  step="0.01"
                  value={effectiveCashCollectedAmount}
                  onFocus={(event) => {
                    if (!cashCollectedManuallyEdited) {
                      if (Number(effectiveCashCollectedAmount) === 0) {
                        setCashCollectedAmount("");
                        setCashCollectedManuallyEdited(true);
                      } else {
                        event.currentTarget.select();
                      }
                    }
                  }}
                  onChange={(event) => {
                    setCashCollectedAmount(event.target.value);
                    setCashCollectedManuallyEdited(true);
                  }}
                  aria-label="Cash collected now"
                  aria-invalid={!validCashCollected}
                />
              </label>
              {!validCashCollected && <p className="text-right text-xs font-semibold text-rose-600">Collected amount cannot exceed the remaining bill balance.</p>}
              <div className="flex justify-between text-sm font-bold text-slate-800"><span>Balance Due</span><span>{validDiscount && validGst && validCashCollected ? currency(Math.max(0, total - advanceAmount - parsedCashCollected)) : "—"}</span></div>
            </>}
            {paymentType === "EXCHANGE_GOLD" && exchangeCredit > subtotal && <p className="text-xs font-semibold text-rose-600">Exchange amount cannot exceed subtotal.</p>}
            </div>
          </section>
          </div>
          <footer className="flex flex-col-reverse items-stretch justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:flex-row sm:items-center sm:px-5">
            <p className="text-center text-xs text-slate-500 sm:text-left">Please review customer, item, tax, and payment details before saving.</p>
            <button type="submit" disabled={saving || (products.length > 0 && (!validGst || !validDiscount || !validAdvanceAmount || !validCashCollected || (paymentType === "EXCHANGE_GOLD" && exchangeCredit > subtotal)))} className="inline-flex items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#00695C] to-[#008577] px-6 py-3 text-sm font-extrabold text-white shadow-sm transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-60"><FiSave />{saving ? (editingBillId ? "Updating Bill..." : "Saving Bill...") : (editingBillId ? "Update Bill" : "Save Bill")}</button>
          </footer>
        </form>
      )}
      {collectingPayment && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/50 p-4" onMouseDown={(event) => {
          if (event.target === event.currentTarget && !recordingPayment) setCollectingPayment(null);
        }}>
          <form onSubmit={recordPayment} role="dialog" aria-modal="true" aria-labelledby="collect-payment-title" className="w-full max-w-xl space-y-5 rounded-2xl bg-white p-6 shadow-2xl">
            <header className="flex items-start justify-between gap-4">
              <div>
                <h2 id="collect-payment-title" className="text-xl font-extrabold text-slate-900">Collect Due Payment</h2>
                <p className="mt-1 text-sm text-slate-500">
                  {collectingPayment.invoice_no} · {decodeArray(collectingPayment.customers).map((customer) => customer.name).filter(Boolean).join(", ") || "Customer"}
                </p>
              </div>
              <button type="button" disabled={recordingPayment} onClick={() => setCollectingPayment(null)} className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 disabled:opacity-50" aria-label="Close payment form"><FiX /></button>
            </header>
            <div className="rounded-xl bg-rose-50 px-4 py-4">
              <span className="block text-xs font-bold uppercase tracking-wide text-rose-700">Current amount due</span>
              <span className="mt-1 block text-2xl font-black text-rose-800">{currency(collectingPayment.balance_due)}</span>
            </div>
            <label className={labelClass}>
              Collection Amount (₹)
              <input
                className={inputClass}
                type="number"
                min="0.01"
                max={collectingPayment.balance_due}
                step="0.01"
                required
                value={paymentAmount}
                onChange={(event) => setPaymentAmount(event.target.value)}
              />
            </label>
            <div className="grid gap-4 sm:grid-cols-2">
              <label className={labelClass}>
                Payment Date
                <input
                  className={inputClass}
                  type="date"
                  required
                  value={paymentDate}
                  onChange={(event) => setPaymentDate(event.target.value)}
                />
              </label>
              <label className={labelClass}>
                Payment Method
                <CustomSelect className={inputClass} value={paymentMethod} onChange={(event) => setPaymentMethod(event.target.value)}>
                  {PAYMENT_METHOD_OPTIONS.map((method) => <option key={method} value={method}>{method}</option>)}
                </CustomSelect>
              </label>
            </div>
            <label className={labelClass}>
              Reference Number (optional)
              <input className={inputClass} value={paymentReference} maxLength={100} onChange={(event) => setPaymentReference(event.target.value)} placeholder="UPI / cheque reference" />
            </label>
            <p className="text-xs leading-relaxed text-slate-500">
              The payment will be posted to the default active fund account, and the bill’s due amount will update automatically.
            </p>
            <footer className="flex justify-end gap-3 border-t border-slate-100 pt-4">
              <button type="button" disabled={recordingPayment} onClick={() => setCollectingPayment(null)} className="rounded-lg border border-slate-200 px-4 py-2.5 text-sm font-bold text-slate-600 hover:bg-slate-50 disabled:opacity-50">Cancel</button>
              <button type="submit" disabled={recordingPayment || !paymentAmount || !paymentDate || Number(paymentAmount) <= 0 || Number(paymentAmount) > Number(collectingPayment.balance_due)} className="inline-flex items-center gap-2 rounded-lg bg-[#00695C] px-4 py-2.5 text-sm font-bold text-white hover:bg-[#008577] disabled:cursor-not-allowed disabled:opacity-50">
                <FiDollarSign />{recordingPayment ? "Recording..." : "Record Payment"}
              </button>
            </footer>
          </form>
        </div>
      )}
      {pendingBillShare && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/50 p-4" onMouseDown={(event) => {
          if (event.target === event.currentTarget) setPendingBillShare(null);
        }}>
          <section role="dialog" aria-modal="true" aria-labelledby="share-bill-title" className="w-full max-w-md space-y-5 rounded-2xl bg-white p-6 shadow-2xl">
            <header className="flex items-start gap-3">
              <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700"><FiMessageCircle size={20} /></span>
              <div>
                <h2 id="share-bill-title" className="text-lg font-extrabold text-slate-900">Share bill PDF</h2>
                <p className="mt-1 text-sm text-slate-500">The bill is ready to share as a document.</p>
              </div>
            </header>
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm">
              <p className="font-bold text-slate-800">{pendingBillShare.customer.name || "Customer"}</p>
              <p className="mt-1 text-slate-500">{pendingBillShare.customer.phone}</p>
              <p className="mt-3 break-all text-xs font-semibold text-slate-600">{pendingBillShare.file.name}</p>
            </div>
            <p className="text-xs leading-relaxed text-slate-500">Choose WhatsApp in the share options, then select this customer to send the attached PDF.</p>
            <footer className="flex justify-end gap-2">
              <button type="button" onClick={() => setPendingBillShare(null)} className="rounded-lg border border-slate-200 px-4 py-2.5 text-sm font-bold text-slate-600 hover:bg-slate-50">Cancel</button>
              <button type="button" onClick={confirmBillShare} className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2.5 text-sm font-bold text-white hover:bg-emerald-700">
                <FiMessageCircle /> Share PDF
              </button>
            </footer>
          </section>
        </div>
      )}
      {viewingPaymentHistoryBill && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4" onMouseDown={(event) => {
          if (event.target === event.currentTarget) setViewingPaymentHistoryBill(null);
        }}>
          <section role="dialog" aria-modal="true" aria-labelledby="payment-history-title" className="max-h-[90vh] w-full max-w-5xl space-y-5 overflow-y-auto rounded-2xl bg-white p-5 shadow-2xl sm:p-6">
            <header className="flex items-start justify-between gap-4">
              <div>
                <p className="text-xs font-medium text-slate-500">Invoice payment transactions</p>
                <h2 id="payment-history-title" className="mt-1 text-xl font-extrabold text-slate-900">Payment History</h2>
                <p className="mt-1 text-sm text-slate-600">{viewingPaymentHistoryBill.invoice_no}</p>
              </div>
              <div className="flex items-center gap-2">
                {Number(viewingPaymentHistoryBill.balance_due) > 0 && (
                  <button type="button" onClick={() => startPaymentCollection(viewingPaymentHistoryBill)} className="inline-flex items-center gap-1.5 rounded-lg bg-[#00695C] px-3 py-2 text-xs font-bold text-white hover:bg-[#008577]">
                    <FiDollarSign /> Collect Payment
                  </button>
                )}
                <button type="button" onClick={() => setViewingPaymentHistoryBill(null)} className="rounded-lg p-2 text-slate-500 hover:bg-slate-100" aria-label="Close payment history"><FiX /></button>
              </div>
            </header>
            <div className="grid gap-3 sm:grid-cols-3">
              <div className="rounded-xl bg-slate-50 p-4">
                <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Bill Amount</p>
                <p className="mt-1 text-lg font-extrabold text-slate-900">{currency(viewingPaymentHistoryBill.total_amount)}</p>
              </div>
              <div className="rounded-xl bg-emerald-50 p-4">
                <p className="text-xs font-semibold uppercase tracking-wide text-emerald-700">Paid To Date</p>
                <p className="mt-1 text-lg font-extrabold text-emerald-800">{currency(viewingPaymentHistoryBill.paid_amount)}</p>
              </div>
              <div className="rounded-xl bg-rose-50 p-4">
                <p className="text-xs font-semibold uppercase tracking-wide text-rose-700">Balance Due</p>
                <p className="mt-1 text-lg font-extrabold text-rose-800">{currency(viewingPaymentHistoryBill.balance_due)}</p>
              </div>
            </div>
            {billPaymentHistoryLoading ? (
              <p role="status" className="rounded-lg bg-slate-50 px-4 py-8 text-center text-sm text-slate-500">Loading payment history...</p>
            ) : billPaymentHistoryError ? (
              <p role="alert" className="rounded-lg bg-rose-50 px-4 py-4 text-sm text-rose-700">{billPaymentHistoryError}</p>
            ) : billPaymentHistory.length === 0 ? (
              <p className="rounded-lg bg-slate-50 px-4 py-8 text-center text-sm text-slate-500">No payment transactions have been recorded for this bill yet.</p>
            ) : (
              <div className="overflow-x-auto rounded-lg border border-slate-200">
                <table className="w-full min-w-[760px] text-left text-sm">
                  <thead className="bg-slate-50 text-xs uppercase text-slate-500">
                    <tr>
                      <th className="px-3 py-3">No.</th>
                      <th className="px-3 py-3">Date</th>
                      <th className="px-3 py-3">Transaction</th>
                      <th className="px-3 py-3 text-right">Amount</th>
                      <th className="px-3 py-3">Method / Reference</th>
                      <th className="px-3 py-3 text-right">Paid To Date</th>
                      <th className="px-3 py-3 text-right">Balance Due</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {billPaymentHistory.map((payment, index) => {
                      const paymentDateValue = payment.payment_date
                        ? new Date(String(payment.payment_date).replace(" ", "T"))
                        : null;
                      const formattedPaymentDate = paymentDateValue
                        && !Number.isNaN(paymentDateValue.getTime())
                        ? paymentDateValue.toLocaleString("en-IN")
                        : payment.payment_date || "—";
                      const isRefund = payment.payment_kind === "REFUND";
                      return (
                        <tr key={payment.id || `${payment.payment_date}-${index}`}>
                          <td className="px-3 py-3 text-slate-500">{index + 1}</td>
                          <td className="whitespace-nowrap px-3 py-3">{formattedPaymentDate}</td>
                          <td className="px-3 py-3">
                            <span className={`rounded-full px-2 py-1 text-xs font-bold ${isRefund ? "bg-rose-50 text-rose-700" : "bg-emerald-50 text-emerald-700"}`}>
                              {isRefund ? "Refund" : "Payment"}
                            </span>
                          </td>
                          <td className={`px-3 py-3 text-right font-bold ${isRefund ? "text-rose-700" : "text-slate-800"}`}>
                            {isRefund ? "−" : ""}{currency(payment.amount)}
                          </td>
                          <td className="px-3 py-3">
                            <span>{payment.payment_method || "—"}</span>
                            {payment.reference_number && <span className="mt-0.5 block text-xs text-slate-500">{payment.reference_number}</span>}
                          </td>
                          <td className="px-3 py-3 text-right text-emerald-700">{currency(payment.paid_total_after)}</td>
                          <td className="px-3 py-3 text-right font-bold text-rose-700">{currency(payment.balance_due_after)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      )}
      {viewingBill && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4" onMouseDown={(event) => {
          if (event.target === event.currentTarget) setViewingBill(null);
        }}>
          <section role="dialog" aria-modal="true" aria-labelledby="bill-view-title" className="max-h-[90vh] w-full max-w-3xl space-y-5 overflow-y-auto rounded-2xl bg-white p-6 shadow-2xl">
            <header className="flex items-start justify-between gap-4">
              <div>
                <p className="text-xs font-medium text-slate-500">Bill Details</p>
                <h2 id="bill-view-title" className="mt-1 text-xl font-extrabold text-slate-900">{viewingBill.invoice_no}</h2>
              </div>
              <div className="flex items-center gap-2">
                <button type="button" onClick={() => downloadBillPdf(viewingBill)} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50">
                  <FiDownload /> Download PDF
                </button>
                <button type="button" disabled={preparingShareBillId === String(viewingBill.id)} onClick={() => shareBillOnWhatsApp(viewingBill)} className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-2 text-xs font-bold text-white hover:bg-emerald-700 disabled:cursor-wait disabled:opacity-50">
                  <FiMessageCircle /> WhatsApp
                </button>
                {Number(viewingBill.balance_due) > 0 && (
                  <button type="button" onClick={() => startPaymentCollection(viewingBill)} className="inline-flex items-center gap-1.5 rounded-lg bg-[#00695C] px-3 py-2 text-xs font-bold text-white hover:bg-[#008577]">
                    <FiDollarSign /> Collect Payment
                  </button>
                )}
                <button type="button" onClick={() => setViewingBill(null)} className="rounded-lg p-2 text-slate-500 hover:bg-slate-100" aria-label="Close bill details"><FiX /></button>
              </div>
            </header>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="rounded-lg bg-slate-50 p-4">
                <h3 className="mb-2 text-sm font-bold text-slate-800">Customer(s)</h3>
                {decodeArray(viewingBill.customers).map((customer, index) => (
                  <div key={`${customer.email || customer.name}-${index}`} className="mb-3 text-sm text-slate-600 last:mb-0">
                    <p className="font-semibold text-slate-800">{customer.name}</p>
                    {customer.phone && <p>{customer.phone}</p>}
                    {customer.alternate_mobile && <p>Alternate: {customer.alternate_mobile}</p>}
                    {customer.email && <p>{customer.email}</p>}
                    {customer.address && <p>{customer.address}</p>}
                  </div>
                ))}
              </div>
              <div className="rounded-lg bg-slate-50 p-4 text-sm text-slate-600">
                <h3 className="mb-2 font-bold text-slate-800">Bill Information</h3>
                <p>Payment: {viewingBill.payment_type === "EXCHANGE_GOLD" ? "Exchange Gold" : "Full Payment"}</p>
                <p>Date: {viewingBill.created_at ? new Date(viewingBill.created_at).toLocaleDateString("en-IN") : "—"}</p>
              </div>
            </div>
            <div className="overflow-x-auto rounded-lg border border-slate-200">
              <table className="w-full min-w-[1350px] text-left text-sm">
                <thead className="bg-slate-50 text-xs uppercase text-slate-500">
                  <tr>
                    <th className="px-3 py-2">S.No.</th>
                    <th className="px-3 py-2">Item</th>
                    <th className="px-3 py-2 text-right">Qty</th>
                    <th className="px-3 py-2">Category</th>
                    <th className="px-3 py-2">Purity</th>
                    <th className="px-3 py-2 text-right">Making Charge</th>
                    <th className="px-3 py-2 text-right">Weight</th>
                    <th className="px-3 py-2 text-right">Wastage</th>
                    <th className="px-3 py-2 text-right">Net Weight</th>
                    <th className="px-3 py-2 text-right">Rate</th>
                    <th className="px-3 py-2 text-right">Amount</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {decodeArray(viewingBill.products).map((savedProduct, index) => {
                    const product = getProductWithCatalogDetails(savedProduct);
                    const productImage = getProductImage(product);
                    return (
                      <tr key={`view-product-${index}`}>
                        <td className="px-3 py-2 text-slate-500">{index + 1}</td>
                        <td className="px-3 py-2">
                          <div className="flex items-center gap-2">
                            {product.product_id && <div className="relative flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-md border border-slate-200 bg-slate-50 text-slate-300">
                              <FiImage size={16} aria-hidden="true" />
                              {productImage && (
                                <img
                                  src={productImage}
                                  alt={product.product_name || "Product"}
                                  className="absolute inset-0 h-full w-full object-cover"
                                  onError={(event) => { event.currentTarget.style.display = "none"; }}
                                />
                              )}
                            </div>}
                            <span>
                              {product.product_name}
                              {product.product_name_tamil && <span className="mt-0.5 block text-xs text-slate-500" lang="ta">{product.product_name_tamil}</span>}
                            </span>
                          </div>
                        </td>
                        <td className="px-3 py-2 text-right">{Number(product.quantity) || 1}</td>
                        <td className="px-3 py-2">{product.category || "—"}</td>
                        <td className="px-3 py-2">{product.purity || "—"}</td>
                        <td className="px-3 py-2 text-right">{formatMakingCharge(product)}</td>
                        <td className="px-3 py-2 text-right">{formatWeight(product.gross_weight, "g")}</td>
                        <td className="px-3 py-2 text-right">{formatWeight(product.stone_weight, "g")}</td>
                        <td className="px-3 py-2 text-right">{product.net_gold_weight == null ? "—" : formatWeight(product.net_gold_weight, "g")}</td>
                        <td className="px-3 py-2 text-right">{product.rate_per_gram == null ? "—" : `${currency(product.rate_per_gram)} / ${product.rate_unit || "gram"}`}</td>
                        <td className="px-3 py-2 text-right">{currency((Number(product.price) || 0) * (Number(product.quantity) || 1))}</td>
                      </tr>
                    );
                  })}
                  {decodeArray(viewingBill.exchanges).map((exchange, index) => (
                    <tr key={`view-exchange-${index}`} className="text-rose-700">
                      <td className="px-3 py-2 text-slate-500">{decodeArray(viewingBill.products).length + index + 1}</td>
                      <td className="px-3 py-2">
                        {exchange.product_name || "Exchange item"}
                        {exchange.product_name_tamil && <span className="mt-0.5 block text-xs text-slate-500" lang="ta">{exchange.product_name_tamil}</span>}
                      </td>
                      <td className="px-3 py-2 text-right">1</td>
                      <td className="px-3 py-2">{exchange.category || "—"}</td>
                      <td className="px-3 py-2">{exchange.metal_type} {exchange.purity}</td>
                      <td className="px-3 py-2 text-right">—</td>
                      <td className="px-3 py-2 text-right">{formatWeight(exchange.weight, exchange.weight_unit === "carat" ? "carat" : "g")}</td>
                      <td className="px-3 py-2 text-right">{formatWeight(exchange.wastage_weight, exchange.weight_unit === "carat" ? "carat" : "g")}</td>
                      <td className="px-3 py-2 text-right">{formatWeight(exchange.net_weight, exchange.weight_unit === "carat" ? "carat" : "g")}</td>
                      <td className="px-3 py-2 text-right">{currency(exchange.rate_per_unit)} / {exchange.rate_unit || "gram"}</td>
                      <td className="px-3 py-2 text-right font-semibold">−{currency(exchange.credit_amount)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-extrabold text-slate-900">Payment History</h3>
                  <p className="mt-0.5 text-xs text-slate-500">Each entry shows the remaining balance after that transaction.</p>
                </div>
                <span className="rounded-full bg-emerald-50 px-3 py-1 text-xs font-bold text-emerald-800">
                  {billPaymentHistory.length} {billPaymentHistory.length === 1 ? "transaction" : "transactions"}
                </span>
              </div>
              {billPaymentHistoryLoading ? (
                <p role="status" className="rounded-lg bg-slate-50 px-4 py-6 text-center text-sm text-slate-500">Loading payment history...</p>
              ) : billPaymentHistoryError ? (
                <p role="alert" className="rounded-lg bg-rose-50 px-4 py-3 text-sm text-rose-700">{billPaymentHistoryError}</p>
              ) : billPaymentHistory.length === 0 ? (
                <p className="rounded-lg bg-slate-50 px-4 py-6 text-center text-sm text-slate-500">
                  No payment transactions have been recorded for this bill yet.
                </p>
              ) : (
                <div className="overflow-x-auto rounded-lg border border-slate-200">
                  <table className="w-full min-w-[760px] text-left text-sm">
                    <thead className="bg-slate-50 text-xs uppercase text-slate-500">
                      <tr>
                        <th className="px-3 py-2">No.</th>
                        <th className="px-3 py-2">Date</th>
                        <th className="px-3 py-2">Transaction</th>
                        <th className="px-3 py-2 text-right">Amount</th>
                        <th className="px-3 py-2">Method / Reference</th>
                        <th className="px-3 py-2 text-right">Paid To Date</th>
                        <th className="px-3 py-2 text-right">Balance Due</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {billPaymentHistory.map((payment, index) => {
                        const paymentDateValue = payment.payment_date
                          ? new Date(String(payment.payment_date).replace(" ", "T"))
                          : null;
                        const formattedPaymentDate = paymentDateValue
                          && !Number.isNaN(paymentDateValue.getTime())
                          ? paymentDateValue.toLocaleString("en-IN")
                          : payment.payment_date || "—";
                        const isRefund = payment.payment_kind === "REFUND";
                        return (
                          <tr key={payment.id || `${payment.payment_date}-${index}`}>
                            <td className="px-3 py-2 text-slate-500">{index + 1}</td>
                            <td className="px-3 py-2 whitespace-nowrap">{formattedPaymentDate}</td>
                            <td className="px-3 py-2">
                              <span className={`rounded-full px-2 py-1 text-xs font-bold ${isRefund ? "bg-rose-50 text-rose-700" : "bg-emerald-50 text-emerald-700"}`}>
                                {isRefund ? "Refund" : "Payment"}
                              </span>
                            </td>
                            <td className={`px-3 py-2 text-right font-bold ${isRefund ? "text-rose-700" : "text-slate-800"}`}>
                              {isRefund ? "−" : ""}{currency(payment.amount)}
                            </td>
                            <td className="px-3 py-2">
                              <span>{payment.payment_method || "—"}</span>
                              {payment.reference_number && <span className="mt-0.5 block text-xs text-slate-500">{payment.reference_number}</span>}
                            </td>
                            <td className="px-3 py-2 text-right text-emerald-700">{currency(payment.paid_total_after)}</td>
                            <td className="px-3 py-2 text-right font-bold text-rose-700">{currency(payment.balance_due_after)}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
            <div className="ml-auto max-w-sm space-y-2 text-sm">
              <div className="flex justify-between text-slate-600"><span>Sub-Total</span><span>{currency(viewingBill.sub_total)}</span></div>
              {Number(viewingBill.discount_amount) > 0 && <div className="flex justify-between text-emerald-700"><span>Discount</span><span>−{currency(viewingBill.discount_amount)}</span></div>}
              {decodeArray(viewingBill.exchanges).length > 0 && <div className="flex justify-between text-amber-700"><span>Exchange Amount</span><span>−{currency(decodeArray(viewingBill.exchanges).reduce((sum, item) => sum + (Number(item.credit_amount) || 0), 0))}</span></div>}
              <div className="flex justify-between text-slate-600"><span>GST ({Number(viewingBill.gst_rate || 0)}%, {viewingBill.tax_mode || "Tax Exclusive"})</span><span>{currency(viewingBill.gst_amount)}</span></div>
              <div className="flex justify-between border-t border-slate-200 pt-2 text-lg font-extrabold text-slate-900"><span>Total</span><span>{currency(viewingBill.total_amount)}</span></div>
              <div className="flex justify-between text-emerald-700"><span>Paid</span><span>{currency(viewingBill.paid_amount)}</span></div>
              <div className="flex justify-between font-bold text-rose-700"><span>Balance due</span><span>{currency(viewingBill.balance_due)}</span></div>
            </div>
          </section>
        </div>
      )}
    </main>
  );
}
