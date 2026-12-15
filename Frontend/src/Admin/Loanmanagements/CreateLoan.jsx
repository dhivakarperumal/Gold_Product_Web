import CustomSelect from "../../Components/CustomSelect.jsx";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";
import { FiAlertCircle, FiArrowLeft, FiCalendar, FiCamera, FiCheck, FiChevronDown, FiPlus, FiPrinter, FiSearch, FiTrash2, FiUploadCloud, FiUserPlus } from "react-icons/fi";
import { toast } from "react-hot-toast";
import imageCompression from "browser-image-compression";
import api, { getPrivateFile } from "../../api";
import { formatRateDate, getRateForPurity } from "../../PrivateRouter/goldRateUtils";
import useGoldRates from "../../PrivateRouter/useGoldRates";
import { printLoanAgreement, printLoanDraft } from "./loanPrint";
import { formatCurrency } from "../../utils/currency";

function formatLoanCurrency(value) {
  return formatCurrency(value);
}

const INTEREST_FREQUENCIES = [
  ["daily", "Daily"], ["weekly", "Weekly"], ["monthly", "Monthly"],
  ["quarterly", "Quarterly"], ["half_yearly", "Half-Yearly"], ["yearly", "Yearly"],
  ["custom_period", "Custom Period"]
];
const PAYMENT_FREQUENCIES = [
  ["daily", "Daily"], ["weekly", "Weekly"], ["monthly", "Monthly"],
  ["quarterly", "Quarterly"], ["half_yearly", "Half-Yearly"], ["yearly", "Yearly"],
  ["bullet", "At Maturity (Bullet)"]
];
const COMPOUND_FREQUENCIES = [
  ["daily", "Daily"], ["weekly", "Weekly"], ["monthly", "Monthly"],
  ["quarterly", "Quarterly"], ["half_yearly", "Half-Yearly"], ["yearly", "Yearly"]
];
const JEWELLERY_TYPE_OPTIONS = [
  ["Bangles", "Bangles"],
  ["Chains", "Chains"],
  ["Necklaces", "Necklaces"],
  ["Earrings", "Earrings"],
  ["Rings", "Rings"],
  ["Bracelets", "Bracelets"],
  ["Coins & Bars", "Coins & Bars"],
  ["Other", "Other"]
];
const LOAN_METAL_TYPES = ["Gold", "Silver", "Platinum", "Diamond"];
const LOAN_FORM_TABS = ["Customer", "Pledged Jewellery", "Loan Schedule", "Preview"];
const LOAN_FORM_TAB_SECTIONS = [[0], [1], [2, 3], [4]];
const fieldClass = "mt-1.5 min-h-11 w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm font-medium text-slate-800 outline-none transition placeholder:font-normal placeholder:text-slate-400 hover:border-slate-300 focus:border-[#008577] focus:ring-4 focus:ring-emerald-700/10 disabled:cursor-not-allowed disabled:bg-slate-50 disabled:text-slate-500";
const labelClass = "block text-[13px] font-semibold leading-5 text-slate-700";

function createPledgedProduct(overrides = {}) {
  return {
    id: crypto.randomUUID(),
    product_name: "",
    ...overrides
  };
}

function parsePledgedProducts(value, fallback = {}) {
  let products = value;
  if (typeof products === "string") {
    try {
      products = JSON.parse(products);
    } catch {
      products = [];
    }
  }
  if (!Array.isArray(products) || !products.length) {
    return [createPledgedProduct(fallback)];
  }
  return products.map((product) => createPledgedProduct({
    product_name: product.product_name || product.jewellery_type || ""
  }));
}

function localDate(date = new Date()) {
  const offset = date.getTimezoneOffset() * 60000;
  return new Date(date.getTime() - offset).toISOString().slice(0, 10);
}

function normalizeLoanMetalType(value) {
  const normalized = String(value || "").trim().toLowerCase();
  return LOAN_METAL_TYPES.find((metal) => metal.toLowerCase() === normalized) || "";
}

function formDate(value) {
  if (value instanceof Date) {
    return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, "0")}-${String(value.getDate()).padStart(2, "0")}`;
  }
  const text = String(value || "");
  if (/^\d{4}-\d{2}-\d{2}/.test(text)) return text.slice(0, 10);
  const parsed = new Date(value);
  return Number.isNaN(parsed.valueOf()) ? "" : formDate(parsed);
}

function formatDisplayDate(value) {
  const date = formDate(value);
  if (!date) return "—";
  const [year, month, day] = date.split("-");
  return `${day}-${month}-${year}`;
}

function addMonthsToDate(value, months) {
  const [year, month, day] = String(value || "").split("-").map(Number);
  if (!year || !month || !day) return "";
  const monthIndex = year * 12 + month - 1 + months;
  const targetYear = Math.floor(monthIndex / 12);
  const targetMonth = monthIndex % 12 + 1;
  const lastDay = new Date(Date.UTC(targetYear, targetMonth, 0)).getUTCDate();
  return `${targetYear}-${String(targetMonth).padStart(2, "0")}-${String(Math.min(day, lastDay)).padStart(2, "0")}`;
}

function addDaysToDate(value, days) {
  const date = new Date(`${value}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function actualDaysBetween(start, end) {
  return Math.max(0, Math.round((Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / 86400000));
}

function monthPeriodsBetween(start, end) {
  const [startYear, startMonth] = start.split("-").map(Number);
  const [endYear, endMonth] = end.split("-").map(Number);
  let fullMonths = (endYear - startYear) * 12 + endMonth - startMonth;
  while (fullMonths > 0 && addMonthsToDate(start, fullMonths) > end) fullMonths -= 1;
  const periodStart = addMonthsToDate(start, fullMonths);
  const nextPeriod = addMonthsToDate(periodStart, 1);
  return fullMonths + actualDaysBetween(periodStart, end) / Math.max(1, actualDaysBetween(periodStart, nextPeriod));
}

function periodsBetweenDates(start, end, frequency, customDays) {
  const days = actualDaysBetween(start, end);
  switch (frequency) {
    case "daily": return days;
    case "weekly": return days / 7;
    case "quarterly": return monthPeriodsBetween(start, end) / 3;
    case "half_yearly": return monthPeriodsBetween(start, end) / 6;
    case "yearly":
    case "annual": return monthPeriodsBetween(start, end) / 12;
    case "custom_period": return days / Math.max(1, Number(customDays) || 30);
    case "monthly":
    default: return monthPeriodsBetween(start, end);
  }
}

function initialLoan() {
  const today = localDate();
  return {
    manual_bill_no: "",
    jewellery_type: "",
    metal_type: "Gold",
    gold_purity: "",
    gold_rate_per_gram: "",
    gross_weight: "",
    stone_weight: "0",
    gold_valuation: "",
    principal_amount: "",
    interest_type: "",
    interest_rate: "",
    fixed_interest_amount: "",
    interest_frequency: "monthly",
    custom_period_days: "30",
    interest_calculation_start_date: today,
    compounding_frequency: "monthly",
    day_count_convention: "actual_365",
    grace_period_days: "0",
    late_payment_interest_rate: "",
    interest_free_days: "0",
    minimum_interest_amount: "",
    maximum_interest_amount: "",
    processing_fee: "0",
    other_charges: "0",
    loan_date: today,
    maturity_date: addMonthsToDate(today, 11),
    payment_frequency: "monthly",
    loan_status: "Active",
    notes: ""
  };
}

function elapsedDays(from, to, convention) {
  if (!from || !to || to <= from) return 0;
  if (convention === "30_360") {
    const [fromYear, fromMonth, fromDay] = from.split("-").map(Number);
    const [toYear, toMonth, toDay] = to.split("-").map(Number);
    return Math.max(0, (toYear - fromYear) * 360 + (toMonth - fromMonth) * 30 + Math.min(toDay, 30) - Math.min(fromDay, 30));
  }
  return Math.max(0, (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000);
}

function calculateEstimate(form, interestType) {
  const principal = Number(form.principal_amount);
  const rate = Number(form.interest_rate);
  if (!interestType || !(principal > 0) || !(rate >= 0) || !form.interest_calculation_start_date || !form.maturity_date) return null;
  const days = elapsedDays(form.interest_calculation_start_date, form.maturity_date, form.day_count_convention);
  const eligibleDays = Math.max(0, days - Number(form.interest_free_days || 0) - Number(form.grace_period_days || 0));
  const eligibleStartDate = addDaysToDate(
    form.interest_calculation_start_date,
    Number(form.interest_free_days || 0) + Number(form.grace_period_days || 0)
  );
  const interestStartDate = eligibleStartDate > form.maturity_date ? form.maturity_date : eligibleStartDate;
  const periods = periodsBetweenDates(interestStartDate, form.maturity_date, form.interest_frequency, form.custom_period_days);
  let interest = 0;
  let basis = "Original principal";
  if (interestType === "compound") {
    const compoundPeriods = periodsBetweenDates(interestStartDate, form.maturity_date, form.compounding_frequency || "monthly", form.custom_period_days);
    const ratePerCompoundPeriod = rate / 100 * periods / Math.max(compoundPeriods, Number.EPSILON);
    interest = principal * ((1 + ratePerCompoundPeriod) ** compoundPeriods - 1);
    basis = `Original principal, compounded ${compoundPeriods.toFixed(2)} periods`;
  } else if (interestType === "fixed") {
    interest = Number(form.fixed_interest_amount || 0) * periods;
    basis = "Configured fixed amount per interest period";
  } else if (interestType === "reducing_balance") {
    const paymentPeriods = form.payment_frequency === "bullet" ? 1 : Math.max(1, periodsBetweenDates(interestStartDate, form.maturity_date, form.payment_frequency, form.custom_period_days));
    const principalPerPeriod = principal / paymentPeriods;
    for (let i = 0; i < paymentPeriods; i += 1) {
      const outstanding = Math.max(0, principal - principalPerPeriod * i);
      interest += outstanding * rate / 100 * (periods / paymentPeriods);
    }
    basis = `Estimated equal-principal schedule across ${paymentPeriods.toFixed(0)} payment periods`;
  } else {
    interest = principal * rate / 100 * periods;
    if (interestType === "flat") basis = "Original principal for the full agreed term";
    else if (interestType === "slab_based") basis = "Rate entered for the selected principal slab";
    else if (interestType === "custom") basis = "Administrator-entered rate and selected period";
    else basis = `Original principal, ${form.interest_frequency.replaceAll("_", " ")} rate period`;
  }
  if (Number(form.minimum_interest_amount) > 0) interest = Math.max(interest, Number(form.minimum_interest_amount));
  if (Number(form.maximum_interest_amount) > 0) interest = Math.min(interest, Number(form.maximum_interest_amount));
  interest = Math.round(interest * 100) / 100;
  const fee = Number(form.processing_fee || 0);
  const charges = Number(form.other_charges || 0);
  return {
    principal, interest, fee, charges,
    total: principal + interest + fee + charges,
    days, eligibleDays, basis
  };
}

function FormField({ label, name, form, onChange, type = "text", required = false, min, step, maxLength, help, readOnly = false, placeholder }) {
  const fieldPlaceholder = placeholder || (type === "date"
    ? `Select ${label.toLowerCase()}`
    : type === "number"
      ? `Enter ${label.toLowerCase()}`
      : `Enter ${label.toLowerCase()}`);
  return (
    <label className={labelClass}>
      {label}{required && <span className="ml-1 text-rose-500">*</span>}
      <input
        className={fieldClass}
        name={name}
        type={type}
        value={form[name] ?? ""}
        onChange={onChange}
        required={required}
        min={min}
        step={step}
        maxLength={maxLength}
        readOnly={readOnly}
        placeholder={fieldPlaceholder}
        title={type === "date" ? fieldPlaceholder : undefined}
      />
      {help && <span className="mt-1 block text-[11px] font-normal text-slate-400">{help}</span>}
    </label>
  );
}

function FormSelect({ label, name, form, onChange, options, required = false, disabled = false, help, placeholder }) {
  const selectOptions = options.some(([value]) => value === "")
    ? options
    : [["", placeholder || `Select ${label.toLowerCase()}`], ...options];
  return (
    <label className={labelClass}>
      {label}{required && <span className="ml-1 text-rose-500">*</span>}
      <CustomSelect className={fieldClass} name={name} value={form[name] ?? ""} onChange={onChange} required={required} disabled={disabled}>
        {selectOptions.map(([value, text, disabled]) => <option key={value} value={value} disabled={disabled}>{text}</option>)}
      </CustomSelect>
      {help && <span className="mt-1 block text-[11px] font-normal text-slate-400">{help}</span>}
    </label>
  );
}

export default function CreateLoan() {
  const { id } = useParams();
  const location = useLocation();
  const preselectedCustomerId = location.state?.customerId;
  const navigate = useNavigate();
  const [customers, setCustomers] = useState([]);
  const [interestTypes, setInterestTypes] = useState([]);
  const [metalTypes, setMetalTypes] = useState([]);
  const [productNames, setProductNames] = useState([]);
  const [pledgedProducts, setPledgedProducts] = useState(() => [createPledgedProduct()]);
  const [customerQuery, setCustomerQuery] = useState("");
  const [customer, setCustomer] = useState(null);
  const [customerLoans, setCustomerLoans] = useState([]);
  const [allowExistingUnfinishedLoan, setAllowExistingUnfinishedLoan] = useState(false);
  const [pendingCustomerConfirmation, setPendingCustomerConfirmation] = useState(null);
  const [availableFundBalance, setAvailableFundBalance] = useState(null);
  const [fundBalanceLoading, setFundBalanceLoading] = useState(true);
  const [fundBalanceError, setFundBalanceError] = useState("");
  const [loanAmountError, setLoanAmountError] = useState("");
  const [form, setForm] = useState(initialLoan);
  const [otherJewelleryType, setOtherJewelleryType] = useState("");
  const [loanAmountMode, setLoanAmountMode] = useState("manual");
  const [loadingCustomers, setLoadingCustomers] = useState(true);
  const [customerLoadError, setCustomerLoadError] = useState("");
  const [loadingCustomer, setLoadingCustomer] = useState(false);
  const [showCustomerMenu, setShowCustomerMenu] = useState(false);
  const [saving, setSaving] = useState(false);
  const [loanRecord, setLoanRecord] = useState(null);
  const [loadedFor, setLoadedFor] = useState(null);
  const [goldImageFile, setGoldImageFile] = useState(null);
  const [goldImagePreview, setGoldImagePreview] = useState(null);
  const [compressingGoldImage, setCompressingGoldImage] = useState(false);
  const [activeLoanTab, setActiveLoanTab] = useState(0);
  const loanTabRefs = useRef([]);
  const customerSearchRef = useRef(null);
  const goldImageInput = useRef(null);
  const goldImageCameraInput = useRef(null);
  const selectedGoldImagePreview = useRef("");
  const loanRequestKey = useRef(null);
  const createLoanIntent = useRef(false);
  const submitInFlightRef = useRef(false);
  const { current: activeRateSet, loading: ratesLoading, error: ratesError } = useGoldRates();

  const applyCustomerSelection = (selectedCustomer, loans, allowExistingLoan = false) => {
    setCustomer(selectedCustomer);
    setCustomerQuery(`${selectedCustomer.customer_code || selectedCustomer.id} · ${selectedCustomer.full_name}`);
    setCustomerLoans(loans);
    setAllowExistingUnfinishedLoan(allowExistingLoan);
  };

  const resolveCustomerConfirmation = (approved) => {
    if (approved && pendingCustomerConfirmation) {
      applyCustomerSelection(
        pendingCustomerConfirmation.customer,
        pendingCustomerConfirmation.loans,
        true
      );
    }
    setPendingCustomerConfirmation(null);
  };

  const refreshAvailableFundBalance = useCallback(async () => {
    setFundBalanceLoading(true);
    try {
      const { data } = await api.get("/funds/summary");
      const balance = Number(data.current_balance);
      if (!Number.isFinite(balance)) throw new Error("The server returned an invalid fund balance.");
      setAvailableFundBalance(balance);
      setFundBalanceError("");
      return balance;
    } catch (error) {
      const message = error.response?.data?.message || error.message || "Could not load the available fund balance.";
      setFundBalanceError(message);
      throw new Error(message);
    } finally {
      setFundBalanceLoading(false);
    }
  }, []);

  useEffect(() => {
    const refresh = () => {
      refreshAvailableFundBalance().catch((error) => {
        console.error("Failed to refresh available fund balance:", error);
      });
    };
    refresh();
    const interval = window.setInterval(refresh, 30000);
    window.addEventListener("focus", refresh);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener("focus", refresh);
    };
  }, [refreshAvailableFundBalance]);

  useEffect(() => {
    let active = true;
    Promise.all([
      api.get("/customers"),
      api.get("/loans/interest-types"),
      api.get("/metals/manage"),
      api.get("/product-names"),
      id ? api.get(`/loans/${id}`) : Promise.resolve(null)
    ])
      .then(async ([customerResponse, interestResponse, metalResponse, productNameResponse, loanResponse]) => {
        if (!active) return;
        if (!Array.isArray(customerResponse.data) || !Array.isArray(interestResponse.data)) {
          throw new Error("The server returned invalid customer or interest-method data.");
        }
        if (!Array.isArray(metalResponse.data)) {
          throw new Error("The server returned invalid metal type data.");
        }
        if (!Array.isArray(productNameResponse.data)) {
          throw new Error("The server returned invalid product name data.");
        }
        setCustomers(customerResponse.data);
        const activeMetalTypes = metalResponse.data.reduce((types, metal) => {
          const name = normalizeLoanMetalType(metal.name);
          if (String(metal.status || "Active").toLowerCase() === "active"
            && name
            && !types.includes(name)) {
            types.push(name);
          }
          return types;
        }, []);
        setMetalTypes(activeMetalTypes);
        setProductNames(productNameResponse.data.filter((item) => item.status === "Active"));
        const availableInterestTypes = loanResponse
          ? interestResponse.data.filter((type) => (
            type.enabled || type.type_key === loanResponse.data.interest_type
          ))
          : interestResponse.data.filter((type) => type.enabled && type.type_key === "simple");
        setInterestTypes(availableInterestTypes);
        if (!loanResponse) {
          setLoanRecord(null);
          setCustomer(null);
          setCustomerQuery("");
          setCustomerLoans([]);
          setAllowExistingUnfinishedLoan(false);
          setPendingCustomerConfirmation(null);
          setLoanAmountMode("manual");
          setPledgedProducts([createPledgedProduct()]);
          setOtherJewelleryType("");
          setForm({
            ...initialLoan(),
            metal_type: activeMetalTypes.find((metal) => metal === "Gold") || activeMetalTypes[0] || "",
            interest_type: availableInterestTypes[0]?.type_key || ""
          });
          if (preselectedCustomerId) {
            const customerDetails = customerResponse.data.find(
              (item) => String(item.id) === String(preselectedCustomerId)
            ) || (await api.get(`/customers/${preselectedCustomerId}`)).data;
            const customerLoanResponse = await api.get(`/customers/${customerDetails.id}/loans`);
            if (!active) return;
            const unfinishedLoan = customerLoanResponse.data.find((loan) => loan.loan_status !== "Completed");
            if (unfinishedLoan) {
              setPendingCustomerConfirmation({
                customer: customerDetails,
                loan: unfinishedLoan,
                loans: customerLoanResponse.data
              });
              return;
            }
            applyCustomerSelection(customerDetails, customerLoanResponse.data);
          }
          return;
        }

        const loan = loanResponse.data;
        const [customerDetails, customerLoanResponse] = await Promise.all([
          api.get(`/customers/${loan.customer_id}`),
          api.get(`/customers/${loan.customer_id}/loans`)
        ]);
        if (!active) return;
        setLoanRecord(loan);
        setLoanAmountMode("manual");
        setPledgedProducts(parsePledgedProducts(loan.pledged_products, {
          product_name: loan.jewellery_type,
          gold_purity: loan.gold_purity,
          gross_weight: loan.gross_weight,
          stone_weight: loan.stone_weight,
          gold_rate_per_gram: loan.gold_rate_per_gram
        }));
        const savedJewelleryType = String(loan.jewellery_type || "");
        const isKnownJewelleryType = JEWELLERY_TYPE_OPTIONS.some(([value]) => value === savedJewelleryType && value !== "Other");
        setOtherJewelleryType(isKnownJewelleryType ? "" : savedJewelleryType);
        setCustomer(customerDetails.data);
        setCustomerQuery(`${customerDetails.data.customer_code || customerDetails.data.id} · ${customerDetails.data.full_name}`);
        setCustomerLoans(customerLoanResponse.data);
        setAllowExistingUnfinishedLoan(false);
        setForm({
          ...initialLoan(),
          ...Object.fromEntries(Object.keys(initialLoan()).map((field) => {
            const value = loan[field];
            if (field === "metal_type") return [field, normalizeLoanMetalType(loan.metal_type) || ""];
            if (field === "jewellery_type") {
              return [field, !savedJewelleryType ? "" : isKnownJewelleryType ? savedJewelleryType : "Other"];
            }
            if (value == null) return [field, ""];
            if (["loan_date", "maturity_date", "interest_calculation_start_date"].includes(field)) {
              return [field, formDate(value)];
            }
            return [field, String(value)];
          }))
        });
      })
      .catch((error) => {
        console.error("Failed to load create-loan options:", error);
        if (active) {
          if (id) setLoanRecord(null);
          setCustomerLoadError(error.response?.data?.message || "Could not load customers or interest methods.");
          toast.error(error.response?.data?.message || "Could not load customers or interest methods.");
        }
      })
      .finally(() => {
        if (active) {
          setLoadingCustomers(false);
          setLoadedFor(id);
        }
      });
    return () => { active = false; };
  }, [id, preselectedCustomerId]);

  useEffect(() => {
    let active = true;
    let previewUrl = "";
    if (goldImageFile || !loanRecord?.gold_image_url) return undefined;
    if (loanRecord?.gold_image_url) {
      getPrivateFile(loanRecord.gold_image_url, { responseType: "blob" })
        .then(({ data }) => {
          if (!active) return;
          previewUrl = URL.createObjectURL(data);
          setGoldImagePreview({ key: loanRecord.gold_image_url, url: previewUrl });
        })
        .catch((error) => {
          console.error("Failed to load pledged gold image:", error);
          if (active) toast.error(error.response?.data?.message || "Could not load the saved gold image.");
        });
    }
    return () => {
      active = false;
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [goldImageFile, loanRecord?.gold_image_url]);

  useEffect(() => () => {
    if (selectedGoldImagePreview.current) URL.revokeObjectURL(selectedGoldImagePreview.current);
  }, []);

  const goldImagePreviewUrl = goldImageFile
    ? (goldImagePreview && goldImagePreview.key === goldImageFile ? goldImagePreview.url : "")
    : (goldImagePreview && goldImagePreview.key === loanRecord?.gold_image_url ? goldImagePreview.url : "");

  const handleGoldImageSelect = async (event) => {
    const input = event.currentTarget;
    const file = input.files?.[0];
    input.value = "";
    if (!file) return;
    if (!["image/png", "image/jpeg"].includes(file.type)) {
      toast.error("Choose a PNG or JPG gold image.");
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      toast.error("Gold image must be 5 MB or smaller.");
      return;
    }
    setCompressingGoldImage(true);
    try {
      const compressedImage = await imageCompression(file, {
        maxSizeMB: 0.35,
        maxWidthOrHeight: 1200,
        useWebWorker: true,
        fileType: "image/jpeg"
      });
      const optimizedFile = new File(
        [compressedImage],
        `${file.name.replace(/\.[^.]+$/, "")}.jpg`,
        { type: "image/jpeg", lastModified: Date.now() }
      );
      if (selectedGoldImagePreview.current) URL.revokeObjectURL(selectedGoldImagePreview.current);
      selectedGoldImagePreview.current = URL.createObjectURL(optimizedFile);
      setGoldImagePreview({ key: optimizedFile, url: selectedGoldImagePreview.current });
      setGoldImageFile(optimizedFile);
    } catch (error) {
      console.error("Failed to optimize pledged gold image:", error);
      toast.error(error.message || "Could not optimize the gold image. Please choose another image.");
    } finally {
      setCompressingGoldImage(false);
    }
  };

  const filteredCustomers = useMemo(() => {
    const search = customerQuery.trim().toLowerCase();
    if (!search) return customers;
    return customers.filter((item) => [
      item.id, item.customer_code, item.full_name, item.mobile, item.alternate_mobile
    ].some((value) => String(value || "").toLowerCase().includes(search)));
  }, [customers, customerQuery]);

  const metalTypeOptions = metalTypes.map((metal) => [metal, metal]);
  const savedLoanMetalType = normalizeLoanMetalType(loanRecord?.metal_type);
  if (savedLoanMetalType && !metalTypes.includes(savedLoanMetalType)) {
    metalTypeOptions.push([savedLoanMetalType, `${savedLoanMetalType} (saved)`]);
  }
  const activePurityOptions = (activeRateSet?.rates || [])
    .filter((rate) => rate.metal_type.toLowerCase() === form.metal_type.toLowerCase())
    .map((rate) => [rate.purity, rate.purity]);
  const appliedRateUnit = form.metal_type === "Diamond" ? "carat" : "gram";
  const weightUnit = appliedRateUnit === "carat" ? "ct" : "g";
  const grossWeight = Number(form.gross_weight || 0);
  const stoneWeight = Number(form.stone_weight || 0);
  const netWeight = Math.max(0, grossWeight - stoneWeight);
  const appliedGoldRate = Number(form.gold_rate_per_gram || 0) || null;
  const estimatedGoldValuation = netWeight * Number(appliedGoldRate || 0);
  useEffect(() => {
    if (loanAmountMode !== "manual" || loanRecord) return;
    setForm((current) => {
      const nextAmount = estimatedGoldValuation > 0 ? estimatedGoldValuation.toFixed(2) : "";
      if (String(current.principal_amount ?? "") === nextAmount) return current;
      return { ...current, principal_amount: nextAmount };
    });
  }, [estimatedGoldValuation, loanAmountMode, loanRecord]);
  const calculatedLoanAmount = Number.isFinite(estimatedGoldValuation) && estimatedGoldValuation > 0
    ? (Math.round(estimatedGoldValuation * 50) / 100).toFixed(2)
    : "";
  const loanAmountInput = loanAmountMode === "auto" ? calculatedLoanAmount : form.principal_amount;
  const estimate = useMemo(
    () => calculateEstimate({
      ...form,
      principal_amount: loanAmountMode === "auto" ? calculatedLoanAmount : form.principal_amount
    }, form.interest_type),
    [form, loanAmountMode, calculatedLoanAmount]
  );
  const selectCustomer = async (selected) => {
    setCustomer(null);
    setCustomerQuery("");
    setCustomerLoans([]);
    setAllowExistingUnfinishedLoan(false);
    setPendingCustomerConfirmation(null);
    setShowCustomerMenu(false);
    setLoadingCustomer(true);
    try {
      const [customerResponse, loansResponse] = await Promise.all([
        api.get(`/customers/${selected.id}`),
        api.get(`/customers/${selected.id}/loans`)
      ]);
      const unfinishedLoan = loansResponse.data.find((loan) => loan.loan_status !== "Completed");
      if (unfinishedLoan) {
        setPendingCustomerConfirmation({
          customer: customerResponse.data,
          loan: unfinishedLoan,
          loans: loansResponse.data
        });
        return;
      }
      applyCustomerSelection(customerResponse.data, loansResponse.data);
    } catch (error) {
      console.error("Failed to load selected customer details:", error);
      toast.error(error.response?.data?.message || "Could not load customer details and loan history.");
      setCustomer(null);
      setCustomerLoans([]);
    } finally {
      setLoadingCustomer(false);
    }
  };

  const handleChange = (event) => {
    const { name, value } = event.target;
    setForm((current) => {
      if (name === "gold_purity") {
        const selectedRate = getRateForPurity(activeRateSet, value, current.metal_type);
        const rateValue = selectedRate?.rate_per_unit ?? selectedRate?.rate_per_gram;
        return {
          ...current,
          gold_purity: value,
          gold_rate_per_gram: rateValue == null ? "" : String(rateValue)
        };

      }
      if (name === "loan_date") {
        return {
          ...current,
          loan_date: value
        };
      }
      if (name === "interest_calculation_start_date") {
        return {
          ...current,
          interest_calculation_start_date: value,
          maturity_date: addMonthsToDate(value, 11)
        };
      }
      return name === "metal_type"
        ? { ...current, metal_type: value, gold_purity: "", gold_rate_per_gram: "" }
        : { ...current, [name]: value };
    });
  };

  const updatePledgedProduct = (id, name, value) => {
    setPledgedProducts((current) => current.map((product) => (
      product.id === id ? { ...product, [name]: value } : product
    )));
  };

  const addPledgedProduct = () => {
    setPledgedProducts((current) => [...current, createPledgedProduct()]);
  };

  const removePledgedProduct = (id) => {
    setPledgedProducts((current) => current.length === 1
      ? current
      : current.filter((product) => product.id !== id));
  };

  const handleLoanAmountModeChange = (mode) => {
    setLoanAmountError("");
    setLoanAmountMode(mode);
    if (mode === "manual") {
      setForm((current) => ({
        ...current,
        principal_amount: current.principal_amount
          || (estimatedGoldValuation > 0 ? estimatedGoldValuation.toFixed(2) : "")
      }));
    }
  };

  const handleReset = () => {
    setForm({
      ...initialLoan(),
      metal_type: metalTypes.find((metal) => metal === "Gold") || metalTypes[0] || ""
    });
    setActiveLoanTab(0);
    setLoanAmountError("");
    loanRequestKey.current = null;
    setOtherJewelleryType("");
    setLoanAmountMode("manual");
    setCustomer(null);
    setCustomerQuery("");
    setCustomerLoans([]);
    setAllowExistingUnfinishedLoan(false);
    setGoldImageFile(null);
    setPledgedProducts([createPledgedProduct()]);
    if (selectedGoldImagePreview.current) URL.revokeObjectURL(selectedGoldImagePreview.current);
    selectedGoldImagePreview.current = "";
    setGoldImagePreview(null);
    if (goldImageInput.current) goldImageInput.current.value = "";
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (!createLoanIntent.current) {
      if (activeLoanTab !== LOAN_FORM_TABS.length - 1 && validateActiveLoanTab()) {
        setActiveLoanTab((current) => current + 1);
      }
      return;
    }
    createLoanIntent.current = false;
    if (submitInFlightRef.current) return;
    if (activeLoanTab !== LOAN_FORM_TABS.length - 1) {
      if (validateActiveLoanTab()) setActiveLoanTab((current) => current + 1);
      return;
    }
    submitInFlightRef.current = true;
    const releaseSubmissionLock = () => {
      submitInFlightRef.current = false;
    };
    if (!customer || loadingCustomer) {
      releaseSubmissionLock();
      setActiveLoanTab(0);
      toast.error("Choose a registered customer from the customer list before saving.");
      requestAnimationFrame(() => customerSearchRef.current?.focus());
      return;
    }
    if (creationBlocked) {
      releaseSubmissionLock();
      setActiveLoanTab(0);
      toast.error("This customer has an unfinished loan and cannot receive a new loan yet.");
      return;
    }
    const metalType = normalizeLoanMetalType(form.metal_type);
    if (!metalType) {
      releaseSubmissionLock();
      setActiveLoanTab(1);
      toast.error("Choose a supported metal type before saving the loan.");
      return;
    }
    const invalidTab = LOAN_FORM_TAB_SECTIONS.findIndex((sectionIndexes) => sectionIndexes.some(
      (sectionIndex) => loanTabRefs.current[sectionIndex]?.querySelector(":invalid")
    ));
    if (invalidTab !== -1) {
      releaseSubmissionLock();
      setActiveLoanTab(invalidTab);
      requestAnimationFrame(() => {
        const invalidControl = LOAN_FORM_TAB_SECTIONS[invalidTab]
          .map((sectionIndex) => loanTabRefs.current[sectionIndex]?.querySelector(":invalid"))
          .find(Boolean);
        invalidControl?.focus();
        invalidControl?.reportValidity();
      });
      return;
    }
    const invalidProduct = pledgedProducts.find((product) => (
      !product.product_name.trim()
    ));
    if (invalidProduct) {
      releaseSubmissionLock();
      toast.error("Enter a product name for every pledged product.");
      return;
    }
    if (!loanRecord && !(appliedGoldRate > 0)) {
      releaseSubmissionLock();
      toast.error("An active daily gold rate for the selected purity is required before creating a loan.");
      return;
    }
    const requestedAmount = Number(loanAmountInput);
    if (loanAmountInput == null || String(loanAmountInput).trim() === ""
      || !Number.isFinite(requestedAmount) || requestedAmount <= 0) {
      releaseSubmissionLock();
      const message = "Enter a valid loan amount greater than zero.";
      setLoanAmountError(message);
      toast.error(message);
      return;
    }
    setSaving(true);
    setLoanAmountError("");
    try {
      if (!loanRecord) {
        let latestAvailableBalance;
        try {
          latestAvailableBalance = await refreshAvailableFundBalance();
        } catch (error) {
          toast.error(error.message || "Could not verify the available fund balance.");
          return;
        }
        if (requestedAmount > latestAvailableBalance + 0.001) {
          const message = `Loan amount exceeds available funds (${formatLoanCurrency(latestAvailableBalance)}).`;
          setLoanAmountError(message);
          toast.error(message, { position: "top-center", duration: 5000 });
          return;
        }
      }
      if (!loanRecord && !loanRequestKey.current) {
        loanRequestKey.current = crypto.randomUUID();
      }
      const loanData = {
        ...form,
        metal_type: metalType,
        jewellery_type: pledgedProducts[0].product_name.trim(),
        gold_purity: form.gold_purity.trim(),
        gross_weight: grossWeight.toFixed(3),
        stone_weight: stoneWeight.toFixed(3),
        net_gold_weight: netWeight.toFixed(3),
        gold_rate_per_gram: form.gold_rate_per_gram,
        pledged_products: JSON.stringify(pledgedProducts.map(({ product_name }) => ({
          product_name: product_name.trim(),
          gold_purity: form.gold_purity.trim(),
          gross_weight: grossWeight,
          stone_weight: stoneWeight,
          gold_rate_per_gram: Number(form.gold_rate_per_gram)
        }))),
        customer_id: String(customer.id),
        gold_valuation: estimatedGoldValuation.toFixed(2),
        principal_amount: loanAmountMode === "auto" ? calculatedLoanAmount : form.principal_amount,
        loan_amount_mode: loanAmountMode,
        ...(!loanRecord ? {
          idempotency_key: loanRequestKey.current,
          allow_existing_loan: allowExistingUnfinishedLoan
        } : {})
      };
      let payload = loanData;
      if (goldImageFile) {
        payload = new FormData();
        Object.entries(loanData).forEach(([key, value]) => payload.append(key, value ?? ""));
        payload.append("gold_image", goldImageFile);
      }
      const response = loanRecord
        ? await api.put(`/loans/${loanRecord.id}`, payload)
        : await api.post("/loans", payload);
      if (!loanRecord) {
        loanRequestKey.current = null;
        try {
          await refreshAvailableFundBalance();
        } catch (error) {
          console.error("Loan was created, but the fund balance refresh failed:", error);
          toast.error("Loan created, but the displayed fund balance could not be refreshed.");
        }
      }
      toast.success(loanRecord
        ? `Loan ${response.data.loan_number} updated successfully.`
        : `Loan ${response.data.loan_number} created successfully.`);
      navigate(loanRecord ? `/admin/loans/details/${response.data.id}` : "/admin/loans/allloans");
    } catch (error) {
      console.error(loanRecord ? "Failed to update loan:" : "Failed to create loan:", error);
      let message = error.response?.data?.message || `Could not ${loanRecord ? "update" : "create"} loan. Please try again.`;
      if (!loanRecord && error.response?.status === 409 && error.response?.data?.available_balance != null) {
        message = `Loan amount exceeds available funds (${formatLoanCurrency(error.response.data.available_balance)}).`;
        setLoanAmountError(message);
      }
      toast.error(message, { position: "top-center", duration: 5000 });
    } finally {
      submitInFlightRef.current = false;
      setSaving(false);
    }
  };

  const validateActiveLoanTab = () => {
    if (activeLoanTab === 0 && (!customer || loadingCustomer)) {
      toast.error("Choose a registered customer from the customer list before continuing.");
      requestAnimationFrame(() => customerSearchRef.current?.focus());
      return false;
    }
    if (activeLoanTab === 0 && creationBlocked) {
      toast.error("This customer has an unfinished loan and cannot receive a new loan yet.");
      return false;
    }
    const invalidControl = LOAN_FORM_TAB_SECTIONS[activeLoanTab]
      .map((sectionIndex) => loanTabRefs.current[sectionIndex]?.querySelector(":invalid"))
      .find(Boolean);
    if (invalidControl) {
      invalidControl.reportValidity();
      return false;
    }
    if (activeLoanTab === 1) {
      const gross = Number(form.gross_weight);
      const stone = Number(form.stone_weight || 0);
      if (gross <= 0 || stone < 0 || stone >= gross) {
        toast.error("Enter valid weights. Net gold weight must be greater than zero.");
        return false;
      }
    }
    return true;
  };

  const handleLoanTabChange = (tabIndex) => {
    if (tabIndex <= activeLoanTab) {
      setActiveLoanTab(tabIndex);
      return;
    }
    if (!validateActiveLoanTab()) return;
    setActiveLoanTab(tabIndex);
  };

  const handlePrintLoan = () => {
    if (loanRecord) {
      printLoanAgreement(loanRecord.id);
      return;
    }
    if (!customer) {
      toast.error("Select a registered customer before printing the loan draft.");
      return;
    }

    printLoanDraft({
      ...form,
      id: null,
      loan_number: "Draft - number assigned after saving",
      gold_pledge_number: "Assigned after saving",
      jewellery_type: form.jewellery_type === "Other" ? otherJewelleryType : form.jewellery_type,
      principal_amount: loanAmountMode === "auto" ? calculatedLoanAmount : form.principal_amount,
      gold_valuation: estimatedGoldValuation,
      net_gold_weight: Math.max(0, Number(form.gross_weight || 0) - Number(form.stone_weight || 0)).toFixed(3),
      gold_rate_per_gram: appliedGoldRate,
      gold_rate_date: activeRateSet?.rate_date,
      rate_unit: appliedRateUnit,
      gold_image_url: goldImageFile || loanRecord?.gold_image_url,
      customer_id: customer.id,
      customer_code: customer.customer_code,
      customer_name: customer.full_name,
      customer_mobile: customer.mobile,
      customer_alternate_mobile: customer.alternate_mobile,
      customer_email: customer.email,
      customer_date_of_birth: customer.date_of_birth,
      customer_gender: customer.gender,
      customer_occupation: customer.occupation,
      customer_address: customer.address,
      customer_city: customer.city,
      customer_district: customer.district,
      customer_state: customer.state,
      customer_pincode: customer.pincode,
      customer_kyc_status: customer.kyc_status,
      guarantor_name: customer.guarantor_name,
      guarantor_mobile: customer.guarantor_mobile,
      guarantor_email: customer.guarantor_email,
      guarantor_relationship: customer.guarantor_relationship,
      guarantor_address: customer.guarantor_address
    });
  };

  const activeLoans = customerLoans.filter((loan) => loan.loan_status === "Active");
  const unfinishedLoans = customerLoans.filter((loan) => loan.loan_status !== "Completed");
  const creationBlocked = !loanRecord && unfinishedLoans.length > 0 && !allowExistingUnfinishedLoan;

  const loadingForm = loadingCustomers || loadedFor !== id;
  if (loadingForm) {
    return <main className="p-6 text-sm text-slate-500">{id ? "Loading loan details..." : "Loading loan options..."}</main>;
  }
  if (id && !loanRecord) {
    return (
      <main className="space-y-3 p-6">
        <p className="text-sm text-rose-600">{customerLoadError || "Loan not found."}</p>
        <Link to="/admin/loans/allloans" className="inline-flex items-center gap-2 text-sm font-semibold text-[#008577]"><FiArrowLeft /> All Loans</Link>
      </main>
    );
  }

  return (
    <main className="mx-auto w-full max-w-[1600px] space-y-6 p-2 sm:p-2 lg:p-2">
      <header className="relative isolate overflow-hidden rounded-3xl bg-gradient-to-br from-[#064A41] via-[#056458] to-[#087568] px-5 py-3 text-white shadow-lg shadow-emerald-950/10 sm:px-8 sm:py-4">
        <div className="pointer-events-none absolute -right-12 -top-24 -z-10 h-64 w-64 rounded-full border-[30px] border-white/5" />
        <div className="pointer-events-none absolute inset-y-0 right-0 -z-10 w-1/2 bg-gradient-to-l from-white/[0.06] to-transparent" />
        <div className="relative flex flex-col items-start justify-between gap-5 sm:flex-row sm:items-end">
          <div>
            <Link to="/admin/loans/allloans" className="relative mb-2 inline-flex min-h-9 items-center gap-2 rounded-xl border border-white/20 bg-white/10 px-3.5 py-2 text-xs font-semibold text-white/90 transition hover:border-white/35 hover:bg-white/15">
              <FiArrowLeft /> Back to All Loans
            </Link>
            <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-emerald-200">Loan Management</p>
            <h1 className="mt-0.5 text-2xl font-extrabold tracking-tight sm:text-3xl">{loanRecord ? `Edit Loan ${loanRecord.loan_number}` : "Create Gold Loan"}</h1>
            <p className="mt-1 max-w-2xl text-sm leading-relaxed text-white/75">{loanRecord ? "Update the customer, pledged jewellery and agreed loan terms." : "Add customer details, record pledged jewellery and define the loan terms."}</p>
          </div>
          <button type="button" onClick={handlePrintLoan} className="inline-flex min-h-11 shrink-0 items-center gap-2 rounded-xl border border-white/20 bg-white/10 px-4 py-2.5 text-sm font-bold text-white transition hover:bg-white/20 focus:outline-none focus:ring-4 focus:ring-white/20">
            <FiPrinter /> {loanRecord ? "Print / Download PDF" : "Print Draft / Download PDF"}
          </button>
        </div>
      </header>

      <form noValidate onSubmit={handleSubmit} className="space-y-5">
        <nav aria-label="Loan form steps" className="overflow-x-auto rounded-2xl border border-slate-200 bg-white p-2 shadow-sm">
          <div role="tablist" aria-label="Create loan steps" className="grid min-w-[640px] grid-cols-4 gap-2">
            {LOAN_FORM_TABS.map((tab, index) => (
              <button
                key={tab}
                id={`loan-tab-${index}`}
                type="button"
                role="tab"
                aria-selected={activeLoanTab === index}
                aria-controls={`loan-tab-panel-${index}`}
                tabIndex={activeLoanTab === index ? 0 : -1}
                onClick={() => handleLoanTabChange(index)}
                className={`flex min-h-12 items-center justify-center gap-2 rounded-xl px-3 py-2 text-sm font-bold transition ${
                  activeLoanTab === index
                    ? "bg-[#064A41] text-white shadow-sm"
                    : "text-slate-600 hover:bg-emerald-50 hover:text-[#064A41]"
                }`}
              >
                <span className={`grid h-6 w-6 shrink-0 place-items-center rounded-full text-xs ${
                  activeLoanTab === index ? "bg-white/20 text-white" : "bg-slate-100 text-slate-600"
                }`}>{index + 1}</span>
                <span className="truncate">{tab}</span>
              </button>
            ))}
          </div>
        </nav>
        <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-2 lg:items-stretch lg:gap-6">
        <div className="contents">
        <section ref={(element) => { loanTabRefs.current[0] = element; }} id="loan-tab-panel-0" role="tabpanel" aria-labelledby="loan-tab-0" tabIndex={0} hidden={activeLoanTab !== 0} className="order-1 rounded-2xl border border-slate-200/80 border-t-4 border-t-emerald-500 bg-white p-5 shadow-[0_8px_24px_rgba(15,23,42,0.045)] transition-shadow hover:shadow-[0_12px_30px_rgba(15,23,42,0.07)] sm:p-6 lg:col-span-2">
          <div className="mb-5 flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
            <div className="flex items-center gap-3">
              <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-emerald-100 text-sm font-black text-[#006b62] ring-4 ring-emerald-50">01</span>
              <div>
                <h2 className="text-base font-extrabold text-[#003B3B]">Customer</h2>
                <p className="mt-0.5 text-xs text-slate-500">Choose the registered customer for this loan.</p>
              </div>
            </div>
            <Link to="/admin/loans/customermanagement" className="inline-flex min-h-10 items-center justify-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2 text-sm font-bold text-[#006b62] transition hover:border-emerald-300 hover:bg-emerald-100 focus:outline-none focus:ring-4 focus:ring-emerald-700/10">
              <FiUserPlus /> Add Customer
            </Link>
          </div>
          <div className="relative max-w-2xl">
            <label className={labelClass}>
              Select Customer<span className="ml-1 text-rose-500">*</span>
              <div className="relative mt-1.5">
                <FiSearch className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  ref={customerSearchRef}
                  className={`${fieldClass} mt-0 pl-9 pr-10`}
                  value={customerQuery}
                  placeholder={loadingCustomers ? "Loading customers..." : "Select a Customer"}
                  disabled={Boolean(id)}
                  onFocus={() => setShowCustomerMenu(true)}
                  onChange={(event) => {
                    setCustomerQuery(event.target.value);
                    setCustomer(null);
                    setCustomerLoans([]);
                    setAllowExistingUnfinishedLoan(false);
                    setPendingCustomerConfirmation(null);
                    setShowCustomerMenu(true);
                  }}
                  autoComplete="off"
                  aria-expanded={showCustomerMenu}
                  aria-label="Search customers by ID, name, or mobile"
                />
                <FiChevronDown className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400" />
              </div>
            </label>
            {showCustomerMenu && !id && (
              <div className="absolute z-20 mt-2 max-h-64 w-full overflow-y-auto rounded-xl border border-slate-200 bg-white p-1.5 shadow-xl shadow-slate-900/10">
                {loadingCustomers ? (
                  <p className="p-3 text-sm text-slate-500">Loading registered customers...</p>
                ) : customerLoadError ? (
                  <p className="p-3 text-sm text-rose-600">{customerLoadError}</p>
                ) : customers.length === 0 ? (
                  <div className="p-3 text-sm text-slate-600">
                    <p>No registered customers are available.</p>
                    <Link to="/admin/loans/customermanagement" className="mt-2 inline-flex items-center gap-1 font-bold text-[#008577]">
                      <FiUserPlus /> Add New Customer
                    </Link>
                  </div>
                ) : filteredCustomers.length === 0 ? (
                  <p className="p-3 text-sm text-slate-500">No customers match your search.</p>
                ) : filteredCustomers.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => selectCustomer(item)}
                    className="flex w-full items-center justify-between gap-3 rounded-lg px-3 py-2.5 text-left transition hover:bg-emerald-50"
                  >
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-semibold text-slate-800">{item.full_name}</span>
                      <span className="block text-xs text-slate-500">{item.customer_code || `ID ${item.id}`} · {item.mobile}</span>
                    </span>
                    <span className="shrink-0 text-xs text-slate-400">ID {item.id}</span>
                  </button>
                ))}
                {customers.length > 0 && (
                  <Link to="/admin/loans/customermanagement" className="flex items-center gap-2 border-t border-slate-100 px-3 py-2.5 text-sm font-bold text-[#008577] hover:bg-emerald-50">
                    <FiUserPlus /> + Add New Customer
                  </Link>
                )}
              </div>
            )}
          </div>
          {customer && (
            <div className="mt-5 overflow-hidden rounded-2xl border border-emerald-200/80 bg-white shadow-sm">
              {loadingCustomer ? <p className="text-sm text-slate-500">Loading customer account and loan history...</p> : (
                <>
                  <div className="flex flex-wrap items-center gap-3 border-b border-emerald-100 bg-gradient-to-r from-emerald-50/80 to-white p-4 sm:px-5">
                    <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-emerald-100 text-lg font-black text-[#007568]">
                      {customer.full_name?.trim().charAt(0).toUpperCase() || "?"}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="text-[10px] font-extrabold uppercase tracking-[0.15em] text-emerald-700">Selected borrower</p>
                      <p className="mt-0.5 truncate text-base font-extrabold text-[#003B3B]">{customer.full_name}</p>
                      <p className="text-xs text-slate-500">{customer.customer_code || `Customer ID ${customer.id}`} · {customer.mobile || "Mobile unavailable"}</p>
                    </div>
                    <span className={`rounded-full px-3 py-1.5 text-xs font-extrabold ${customer.kyc_status === "Verified" ? "bg-emerald-100 text-emerald-800" : customer.kyc_status === "Rejected" ? "bg-rose-100 text-rose-800" : "bg-amber-100 text-amber-800"}`}>
                      KYC {customer.kyc_status || "Pending"}
                    </span>
                  </div>
                  <div className="grid gap-3 p-4 sm:grid-cols-2 sm:p-5">
                    {[
                      ["Customer ID", customer.customer_code || customer.id],
                      ["Email", customer.email]
                    ].map(([label, value]) => (
                      <div key={label} className="rounded-xl border border-slate-100 bg-slate-50/70 p-3">
                        <p className="text-[10px] font-bold uppercase tracking-wide text-slate-400">{label}</p>
                        <p className="mt-1 break-words text-sm font-bold text-slate-800">{value || "—"}</p>
                      </div>
                    ))}
                    <div className="rounded-xl border border-slate-100 bg-slate-50/70 p-3 sm:col-span-2">
                      <p className="text-[10px] font-bold uppercase tracking-wide text-slate-400">Address</p>
                      <p className="mt-1 text-sm font-semibold leading-relaxed text-slate-700">{[customer.address, customer.city, customer.district, customer.state, customer.pincode].filter(Boolean).join(", ") || "Address not provided"}</p>
                    </div>
                  </div>
                  {allowExistingUnfinishedLoan && unfinishedLoans.length > 0 && (
                    <p role="status" className="mx-4 mb-4 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm font-semibold text-amber-800 sm:mx-5">
                      Admin confirmation received. This customer already has an unfinished loan ({unfinishedLoans[0].loan_number}); a new loan can be created.
                    </p>
                  )}
                  <div className="grid gap-4 border-t border-slate-100 bg-slate-50/40 p-4 sm:p-5 lg:grid-cols-2">
                    <div>
                      <h3 className="mb-2 text-[10px] font-extrabold uppercase tracking-[0.12em] text-slate-500">Active loans <span className="ml-1 rounded-full bg-white px-2 py-0.5 text-slate-700 ring-1 ring-slate-200">{activeLoans.length}</span></h3>
                      {activeLoans.length ? activeLoans.map((loan) => (
                        <Link key={loan.id} to={`/admin/loans/details/${loan.id}`} className="mb-1 flex justify-between gap-2 rounded-lg bg-white px-3 py-2 text-xs hover:bg-emerald-100">
                          <span className="font-semibold">{loan.loan_number}</span><span>{formatLoanCurrency(Number(loan.principal_amount))}</span>
                        </Link>
                      )) : <p className="text-xs text-slate-500">No active loans.</p>}
                    </div>
                    <div>
                      <h3 className="mb-2 text-[10px] font-extrabold uppercase tracking-[0.12em] text-slate-500">Previous loan history <span className="ml-1 rounded-full bg-white px-2 py-0.5 text-slate-700 ring-1 ring-slate-200">{customerLoans.length}</span></h3>
                      {customerLoans.length ? customerLoans.slice(0, 4).map((loan) => (
                        <Link key={loan.id} to={`/admin/loans/details/${loan.id}`} className="mb-1 flex justify-between gap-2 rounded-lg bg-white px-3 py-2 text-xs hover:bg-emerald-100">
                          <span className="font-semibold">{loan.loan_number}</span><span>{loan.loan_status}</span>
                        </Link>
                      )) : <p className="text-xs text-slate-500">No previous loan history.</p>}
                    </div>
                  </div>
                </>
              )}
            </div>
          )}
        </section>

        <section ref={(element) => { loanTabRefs.current[2] = element; }} id="loan-tab-panel-2" role="tabpanel" aria-labelledby="loan-tab-2" tabIndex={0} hidden={activeLoanTab !== 2} className="order-3 h-full rounded-2xl border border-slate-200/80 border-t-4 border-t-sky-500 bg-white p-5 shadow-[0_8px_24px_rgba(15,23,42,0.045)] transition-shadow hover:shadow-[0_12px_30px_rgba(15,23,42,0.07)] sm:p-6 lg:col-start-1 lg:row-start-3">
          <div className="mb-5 flex items-center gap-3 border-b border-slate-100 pb-4">
            <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-sky-100 text-sm font-black text-sky-700 ring-4 ring-sky-50">03</span>
            <div>
              <h2 className="text-base font-extrabold text-[#003B3B]">Interest & Contract Terms</h2>
              <p className="mt-0.5 text-xs text-slate-500">Set the interest method, rate and authorized charges.</p>
            </div>
          </div>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-2">
            <FormSelect label="Interest Type" name="interest_type" form={form} onChange={handleChange} required options={[["", "Select interest type"], ...interestTypes.map(({ type_key, label, enabled }) => [type_key, label, !enabled && type_key !== form.interest_type])]} />
            {form.interest_type !== "fixed" && <FormField label="Interest Rate (%)" name="interest_rate" form={form} onChange={handleChange} type="number" min="0" step="0.0001" required />}
            <FormSelect label="Interest Calculation Frequency" name="interest_frequency" form={form} onChange={handleChange} options={INTEREST_FREQUENCIES} required />
            {form.interest_frequency === "custom_period" && <FormField label="Custom Period (days)" name="custom_period_days" form={form} onChange={handleChange} type="number" min="1" max="3650" step="1" required />}
            {form.interest_type === "fixed" && <FormField label="Fixed Interest Amount (₹/period)" name="fixed_interest_amount" form={form} onChange={handleChange} type="number" min="0.01" step="0.01" required />}
            {form.interest_type === "compound" && <FormSelect label="Compounding Frequency" name="compounding_frequency" form={form} onChange={handleChange} options={COMPOUND_FREQUENCIES} required />}
            <FormField
              label="Calculation Start Date"
              name="interest_calculation_start_date"
              form={form}
              onChange={handleChange}
              type="date"
              required
              help="Past dates are allowed. Maturity is set to 11 months after this date."
            />
            <FormField
              label={`Late Payment Rate (% / ${form.interest_frequency.replaceAll("_", " ")})`}
              name="late_payment_interest_rate"
              form={form}
              onChange={handleChange}
              type="number"
              min="0"
              step="0.0001"
              help="Optional simple charge on outstanding principal, applied from the day after maturity. It is not compounded."
            />
            <FormSelect label="Loan Status" name="loan_status" form={form} onChange={handleChange} options={(loanRecord ? ["Active", "Pending", "Inactive", "Completed"] : ["Active", "Pending"]).map((status) => [status, status])} required />
            <FormField label="Other Authorized Charges (₹)" name="other_charges" form={form} onChange={handleChange} type="number" min="0" step="0.01" />
          </div>
          {!loadingCustomers && interestTypes.length === 0 && (
            <p className="mt-4 rounded-lg bg-rose-50 p-3 text-xs text-rose-700">
              Simple Interest is not enabled. An administrator must enable it in Interest Management before creating a loan.
            </p>
          )}
          {(form.interest_type === "slab_based" || form.interest_type === "custom") && (
            <p className="mt-4 rounded-lg bg-amber-50 p-3 text-xs text-amber-800">
              {form.interest_type === "slab_based"
                ? "Enter the applicable authorized slab rate above. Verify the customer's principal falls within the configured slab before saving."
                : "Enter the authorized custom rate and record the governing terms in Notes."}
            </p>
          )}
        </section>
        <section ref={(element) => { loanTabRefs.current[4] = element; }} id="loan-tab-panel-3" role="tabpanel" aria-labelledby="loan-tab-3" tabIndex={0} hidden={activeLoanTab !== 3} className="order-5 rounded-2xl border border-amber-200/80 bg-gradient-to-br from-amber-50/70 to-white p-5 shadow-[0_2px_12px_rgba(15,23,42,0.04)] sm:p-6 lg:col-span-2">
          <div className="mb-5 flex items-center gap-3 border-b border-amber-100 pb-4">
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-amber-100 text-sm font-black text-amber-800">05</span>
            <div>
              <h2 className="text-base font-bold text-[#003B3B]">Loan Preview</h2>
              <p className="mt-0.5 text-xs text-slate-600">Review the customer, pledged jewellery, loan terms, schedule, and estimate before saving.</p>
            </div>
          </div>
          <div className="mb-5 grid gap-4 lg:grid-cols-2">
            <section className="rounded-xl border border-slate-200 bg-white p-4">
              <h3 className="mb-3 text-sm font-extrabold text-[#003B3B]">Customer</h3>
              <dl className="grid grid-cols-2 gap-3 text-sm">
                <div><dt className="text-xs text-slate-500">Name</dt><dd className="mt-1 font-semibold text-slate-800">{customer?.full_name || "—"}</dd></div>
                <div><dt className="text-xs text-slate-500">Customer Code</dt><dd className="mt-1 font-semibold text-slate-800">{customer?.customer_code || "—"}</dd></div>
                <div><dt className="text-xs text-slate-500">Mobile</dt><dd className="mt-1 font-semibold text-slate-800">{customer?.mobile || "—"}</dd></div>
                <div><dt className="text-xs text-slate-500">KYC Status</dt><dd className="mt-1 font-semibold text-slate-800">{customer?.kyc_status || "—"}</dd></div>
              </dl>
              <p className="mt-3 border-t border-slate-100 pt-3 text-xs leading-relaxed text-slate-600">
                Address: {[customer?.address, customer?.city, customer?.district, customer?.state, customer?.pincode].filter(Boolean).join(", ") || "—"}
              </p>
            </section>
            <section className="rounded-xl border border-slate-200 bg-white p-4">
              <h3 className="mb-3 text-sm font-extrabold text-[#003B3B]">Pledged Jewellery</h3>
              <dl className="grid grid-cols-2 gap-3 text-sm">
                <div><dt className="text-xs text-slate-500">Item</dt><dd className="mt-1 font-semibold text-slate-800">{form.jewellery_type === "Other" ? otherJewelleryType || "Other" : form.jewellery_type || "—"}</dd></div>
                <div><dt className="text-xs text-slate-500">Metal / Purity</dt><dd className="mt-1 font-semibold text-slate-800">{form.metal_type} / {form.gold_purity || "—"}</dd></div>
                <div><dt className="text-xs text-slate-500">Gross Weight</dt><dd className="mt-1 font-semibold text-slate-800">{form.gross_weight ? `${form.gross_weight} ${weightUnit}` : "—"}</dd></div>
                <div><dt className="text-xs text-slate-500">Stone Weight</dt><dd className="mt-1 font-semibold text-slate-800">{Number(form.stone_weight || 0).toFixed(3)} {weightUnit}</dd></div>
                <div><dt className="text-xs text-slate-500">Net Weight</dt><dd className="mt-1 font-semibold text-slate-800">{Math.max(0, Number(form.gross_weight || 0) - Number(form.stone_weight || 0)).toFixed(3)} {weightUnit}</dd></div>
                <div><dt className="text-xs text-slate-500">Valuation</dt><dd className="mt-1 font-semibold text-slate-800">{formatLoanCurrency(estimatedGoldValuation)}</dd></div>
                <div><dt className="text-xs text-slate-500">Applied Rate</dt><dd className="mt-1 font-semibold text-slate-800">{appliedGoldRate ? `${formatLoanCurrency(appliedGoldRate)} / ${appliedRateUnit}` : "—"}</dd></div>
                <div><dt className="text-xs text-slate-500">Gold Image</dt><dd className="mt-1 break-words font-semibold text-slate-800">{goldImageFile?.name || (loanRecord?.gold_image_url ? "Saved image" : "Not selected")}</dd></div>
              </dl>
              {goldImagePreviewUrl && <img src={goldImagePreviewUrl} alt="Pledged jewellery preview" className="mt-3 h-24 w-24 rounded-lg border border-slate-200 object-cover" />}
            </section>
            <section className="rounded-xl border border-slate-200 bg-white p-4">
              <h3 className="mb-3 text-sm font-extrabold text-[#003B3B]">Loan Terms</h3>
              <dl className="grid grid-cols-2 gap-3 text-sm">
                <div><dt className="text-xs text-slate-500">Loan Amount</dt><dd className="mt-1 font-semibold text-slate-800">{String(loanAmountInput ?? "").trim() && Number(loanAmountInput) > 0 ? formatLoanCurrency(Number(loanAmountInput)) : "—"}</dd></div>
                <div><dt className="text-xs text-slate-500">Interest Type</dt><dd className="mt-1 font-semibold text-slate-800">{interestTypes.find((type) => type.type_key === form.interest_type)?.label || "—"}</dd></div>
                <div><dt className="text-xs text-slate-500">Interest Rate</dt><dd className="mt-1 font-semibold text-slate-800">{form.interest_type === "fixed" ? `${formatLoanCurrency(Number(form.fixed_interest_amount || 0))} / ${form.interest_frequency.replaceAll("_", " ")}` : `${form.interest_rate || "—"}%`}</dd></div>
                <div><dt className="text-xs text-slate-500">Interest Frequency</dt><dd className="mt-1 font-semibold capitalize text-slate-800">{form.interest_frequency.replaceAll("_", " ")}</dd></div>
                <div><dt className="text-xs text-slate-500">Loan Status</dt><dd className="mt-1 font-semibold text-slate-800">{form.loan_status || "—"}</dd></div>
                <div><dt className="text-xs text-slate-500">Compounding</dt><dd className="mt-1 font-semibold capitalize text-slate-800">{form.interest_type === "compound" ? form.compounding_frequency.replaceAll("_", " ") : "—"}</dd></div>
                <div><dt className="text-xs text-slate-500">Processing Fee</dt><dd className="mt-1 font-semibold text-slate-800">{formatLoanCurrency(Number(form.processing_fee || 0))}</dd></div>
                <div><dt className="text-xs text-slate-500">Other Charges</dt><dd className="mt-1 font-semibold text-slate-800">{formatLoanCurrency(Number(form.other_charges || 0))}</dd></div>
                <div><dt className="text-xs text-slate-500">Late Payment Rate</dt><dd className="mt-1 font-semibold text-slate-800">{form.late_payment_interest_rate ? `${form.late_payment_interest_rate}%` : "—"}</dd></div>
                <div><dt className="text-xs text-slate-500">Day Count Convention</dt><dd className="mt-1 font-semibold capitalize text-slate-800">{form.day_count_convention.replaceAll("_", " ")}</dd></div>
                <div><dt className="text-xs text-slate-500">Grace / Interest-Free Days</dt><dd className="mt-1 font-semibold text-slate-800">{form.grace_period_days || 0} / {form.interest_free_days || 0}</dd></div>
                {form.interest_frequency === "custom_period" && <div><dt className="text-xs text-slate-500">Custom Period</dt><dd className="mt-1 font-semibold text-slate-800">{form.custom_period_days} days</dd></div>}
                {form.minimum_interest_amount && <div><dt className="text-xs text-slate-500">Minimum Interest</dt><dd className="mt-1 font-semibold text-slate-800">{formatLoanCurrency(Number(form.minimum_interest_amount))}</dd></div>}
                {form.maximum_interest_amount && <div><dt className="text-xs text-slate-500">Maximum Interest</dt><dd className="mt-1 font-semibold text-slate-800">{formatLoanCurrency(Number(form.maximum_interest_amount))}</dd></div>}
              </dl>
            </section>
            <section className="rounded-xl border border-slate-200 bg-white p-4">
              <h3 className="mb-3 text-sm font-extrabold text-[#003B3B]">Loan Schedule</h3>
              <dl className="grid grid-cols-2 gap-3 text-sm">
                <div><dt className="text-xs text-slate-500">Loan Number</dt><dd className="mt-1 font-semibold text-slate-800">{loanRecord?.loan_number || "Assigned on save"}</dd></div>
                <div><dt className="text-xs text-slate-500">Manual Bill No</dt><dd className="mt-1 font-semibold text-slate-800">{form.manual_bill_no.trim() || "—"}</dd></div>
                <div><dt className="text-xs text-slate-500">Loan Start Date</dt><dd className="mt-1 font-semibold text-slate-800">{formatDisplayDate(form.loan_date)}</dd></div>
                <div><dt className="text-xs text-slate-500">Interest Start Date</dt><dd className="mt-1 font-semibold text-slate-800">{formatDisplayDate(form.interest_calculation_start_date)}</dd></div>
                <div><dt className="text-xs text-slate-500">End / Maturity Date</dt><dd className="mt-1 font-semibold text-slate-800">{formatDisplayDate(form.maturity_date)}</dd></div>
                <div><dt className="text-xs text-slate-500">Payment Frequency</dt><dd className="mt-1 font-semibold capitalize text-slate-800">{form.payment_frequency?.replaceAll("_", " ") || "—"}</dd></div>
              </dl>
            </section>
          </div>
          {form.notes && <div className="mb-5 rounded-xl border border-slate-200 bg-white p-4"><h3 className="text-sm font-extrabold text-[#003B3B]">Notes</h3><p className="mt-2 whitespace-pre-wrap break-words text-sm text-slate-700">{form.notes}</p></div>}
          <div className="mb-5 flex items-center gap-3 border-b border-amber-100 pb-4">
            <div>
              <h3 className="text-sm font-extrabold text-[#003B3B]">Estimated Interest</h3>
              <p className="mt-0.5 text-xs text-slate-600">Estimated amount due at maturity, assuming no payments.</p>
            </div>
          </div>
          {estimate ? (
            <div className="overflow-hidden rounded-xl border border-amber-100 bg-white shadow-sm">
              <div className="grid gap-x-6 px-4 sm:grid-cols-2 sm:px-5">
                {[
                  ["Principal Amount", formatLoanCurrency(estimate.principal)],
                  ["Interest Type", interestTypes.find((type) => type.type_key === form.interest_type)?.label || "—"],
                  ["Applicable Rate", form.interest_type === "fixed"
                    ? `${formatLoanCurrency(Number(form.fixed_interest_amount || 0))} / ${form.interest_frequency.replaceAll("_", " ")}`
                    : `${Number(form.interest_rate || 0)}% / ${form.interest_frequency.replaceAll("_", " ")}`],
                  ["Accrued Interest at Maturity", formatLoanCurrency(estimate.interest)],
                  ["Processing Fee", formatLoanCurrency(estimate.fee)],
                  ["Other Charges", formatLoanCurrency(estimate.charges)],
                  ["Payments Received", formatLoanCurrency(0)],
                  ["Outstanding Principal", formatLoanCurrency(estimate.principal)]
                ].map(([label, value]) => (
                  <div key={label} className="flex items-center justify-between gap-3 border-b border-slate-100 py-3">
                    <p className="text-xs text-slate-500">{label}</p>
                    <p className="text-right text-sm font-semibold text-slate-800">{value}</p>
                  </div>
                ))}
              </div>
              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-amber-100 bg-amber-50/70 px-4 py-4 sm:px-5">
                <div>
                  <p className="text-xs font-bold text-slate-600">Total Amount Due · Settlement Estimate</p>
                  <p className="mt-1 text-xl font-extrabold tabular-nums text-[#003B3B]">{formatLoanCurrency(estimate.total)}</p>
                </div>
                <span className="rounded-full bg-white px-3 py-1 text-xs font-semibold text-amber-800">Estimated at maturity</span>
              </div>
              <div className="border-t border-slate-100 bg-slate-50/70 px-4 py-3 text-xs leading-relaxed text-slate-600 sm:px-5">
                <p><FiCalendar className="mr-1 inline" />Interest calculation: {formatDisplayDate(form.interest_calculation_start_date)} to {formatDisplayDate(form.maturity_date)}; {estimate.days} convention days and {estimate.eligibleDays} interest-bearing days after configured grace and interest-free days.</p>
                <p className="mt-1">Principal basis: {estimate.basis}. Values round to two decimal places for display. This estimate assumes no payments received and does not allocate payments; it is not a settlement quote. Review the signed contract terms before disbursement.</p>
              </div>
            </div>
          ) : <p className="text-sm text-slate-500">Enter the loan amount, interest rate, and dates to see the estimate.</p>}
        </section>
        </div>

        <div className="contents">
        <section ref={(element) => { loanTabRefs.current[1] = element; }} id="loan-tab-panel-1" role="tabpanel" aria-labelledby="loan-tab-1" tabIndex={0} hidden={activeLoanTab !== 1} className="order-2 rounded-2xl border border-slate-200/80 border-t-4 border-t-amber-500 bg-white p-5 shadow-[0_8px_24px_rgba(15,23,42,0.045)] transition-shadow hover:shadow-[0_12px_30px_rgba(15,23,42,0.07)] sm:p-6 lg:col-span-2 lg:row-start-2">
          <div className="mb-5 flex items-center gap-3 border-b border-slate-100 pb-4">
            <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-amber-100 text-sm font-black text-amber-700 ring-4 ring-amber-50">02</span>
            <div>
              <h2 className="text-base font-extrabold text-[#003B3B]">Pledged Jewellery</h2>
              <p className="mt-0.5 text-xs text-slate-500">Enter the collateral details to calculate its current valuation.</p>
            </div>
          </div>
          {activeRateSet && <p className="mb-4 rounded-lg bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-800">
            Global rate set effective {formatRateDate(activeRateSet.rate_date)}. Valuation uses eligible net {form.metal_type.toLowerCase()} weight × its configured rate; retail charges are excluded.
          </p>}
          {ratesError && <p role="alert" className="mb-4 rounded-lg bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700">Could not refresh rates: {ratesError}</p>}
          <div className="grid gap-4 sm:grid-cols-2">
            <FormSelect label="Metal Type" name="metal_type" form={form} onChange={handleChange} required options={metalTypeOptions} />
            <div className="sm:col-span-2">
              <div className="mb-3 flex items-center justify-between gap-3">
                <div>
                  <p className={labelClass}>Pledged Products</p>
                  <p className="mt-1 text-xs text-slate-500">Select a saved product name or enter a custom name.</p>
                </div>
                <button type="button" onClick={addPledgedProduct} className="inline-flex items-center gap-2 rounded-lg bg-[#006B62] px-3 py-2 text-xs font-bold text-white">
                  <FiPlus /> Add Product Name
                </button>
              </div>
              <div className="space-y-2">
                {pledgedProducts.map((product, index) => (
                  <div key={product.id} className="flex items-center gap-2">
                    <input
                      aria-label={`Product name ${index + 1}`}
                      className={fieldClass}
                      list={`pledged-product-names-${product.id}`}
                      value={product.product_name}
                      onChange={(event) => updatePledgedProduct(product.id, "product_name", event.target.value)}
                      required
                      placeholder="Select or enter product name"
                    />
                    <datalist id={`pledged-product-names-${product.id}`}>
                      {productNames.map((item) => <option key={item.id} value={item.name_english} />)}
                    </datalist>
                    {pledgedProducts.length > 1 && (
                      <button type="button" onClick={() => removePledgedProduct(product.id)} aria-label={`Remove product ${index + 1}`} className="shrink-0 rounded-lg p-2.5 text-rose-600 hover:bg-rose-50">
                        <FiTrash2 />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>
            <FormSelect
              label={`${form.metal_type} Purity / Quality`}
              name="gold_purity"
              form={form}
              onChange={handleChange}
              help={`Select the ${form.metal_type.toLowerCase()} purity or quality, or leave it blank.`}
              options={[
                ["", "Not required"],
                ...(!activePurityOptions.some(([value]) => value === form.gold_purity) && form.gold_purity
                  ? [[form.gold_purity, `${form.gold_purity} (saved)`]]
                  : []),
                ...activePurityOptions
              ]}
            />
            <FormField label={`Gross Weight (${weightUnit})`} name="gross_weight" form={form} onChange={handleChange} type="number" min="0.001" step="0.001" required />
            <FormField label={`Stone Weight (${weightUnit})`} name="stone_weight" form={form} onChange={handleChange} type="number" min="0" step="0.001" />
            <label className={labelClass}>Net Weight ({weightUnit})<input className={`${fieldClass} bg-slate-50`} value={netWeight.toFixed(3)} readOnly /></label>
            <FormField
              label={`${form.metal_type} Rate / ${appliedRateUnit === "carat" ? "Carat" : "Gram"} (₹)`}
              name="gold_rate_per_gram"
              form={form}
              onChange={handleChange}
              type="number"
              min="0.01"
              step="0.01"
              required
              placeholder="Enter rate manually"
            />
            <FormField label={`${form.metal_type} Valuation (₹)`} name="gold_valuation" form={{ gold_valuation: estimatedGoldValuation.toFixed(2) }} onChange={() => {}} readOnly required min="0.01" step="0.01" help="Sum of each product's net weight × manual rate." />
          </div>
          <div className="mt-5 grid gap-4 sm:grid-cols-2">
            <div className="rounded-2xl border border-emerald-200/80 bg-gradient-to-br from-emerald-50/80 to-white p-4 shadow-sm sm:p-5">
              <span className={labelClass}>Loan Amount (₹)<span className="ml-1 text-rose-500">*</span></span>
              <div className="mt-1.5 inline-flex rounded-lg border border-slate-200 bg-slate-50 p-1" role="radiogroup" aria-label="Loan amount calculation mode">
                {[
                  ["auto", "Auto calculate (50%)"],
                  ["manual", "Enter manually"]
                ].map(([mode, label]) => (
                  <button
                    key={mode}
                    type="button"
                    role="radio"
                    aria-checked={loanAmountMode === mode}
                    onClick={() => handleLoanAmountModeChange(mode)}
                    className={`rounded-md px-3 py-2 text-xs font-semibold transition ${loanAmountMode === mode ? "bg-[#003B3B] text-white shadow-sm" : "text-slate-600 hover:bg-white"}`}
                  >
                    {label}
                  </button>
                ))}
              </div>
              {loanAmountMode === "auto" ? (
                <>
                  <input className={`${fieldClass} bg-slate-50`} type="number" value={calculatedLoanAmount} readOnly aria-label="Available loan amount, automatically calculated as 50% of pledged value" placeholder="Enter weight and select an active metal rate" />
                  <p className="mt-1 text-[11px] font-normal text-slate-500">
                    {calculatedLoanAmount
                      ? `Available loan amount: 50% of pledged metal value (${formatLoanCurrency(estimatedGoldValuation)}).`
                      : ratesLoading
                        ? "Loading the active metal rate to calculate the available loan amount..."
                        : appliedGoldRate > 0
                          ? "Enter a valid gross weight to calculate the available loan amount."
                          : "Select a purity with an active metal rate to calculate the available loan amount."}
                  </p>
                </>
              ) : (
                <FormField label="Loan Amount (₹)" name="principal_amount" form={form} onChange={handleChange} type="number" min="0.01" step="0.01" required placeholder="Enter loan amount" help="Enter the loan amount to disburse." />
              )}
              <div className="mt-3 grid gap-2 rounded-lg border border-emerald-100 bg-white p-3 sm:grid-cols-3" aria-live="polite">
                <div>
                  <p className="text-[11px] font-semibold text-slate-500">Available Fund Balance</p>
                  <p className="mt-1 text-sm font-bold text-[#064A41]">
                    {availableFundBalance == null
                      ? fundBalanceLoading ? "Loading..." : "Unavailable"
                      : formatLoanCurrency(availableFundBalance)}
                    {fundBalanceLoading && availableFundBalance != null && <span className="ml-1 text-[10px] font-normal text-slate-400">Updating</span>}
                  </p>
                </div>
                <div>
                  <p className="text-[11px] font-semibold text-slate-500">Loan Amount</p>
                  <p className="mt-1 text-sm font-bold text-slate-800">
                    {Number.isFinite(Number(loanAmountInput)) && String(loanAmountInput ?? "").trim() !== "" && Number(loanAmountInput) > 0
                      ? formatLoanCurrency(Number(loanAmountInput))
                      : "—"}
                  </p>
                </div>
                <div>
                  <p className="text-[11px] font-semibold text-slate-500">Remaining Balance</p>
                  <p className={`mt-1 text-sm font-bold ${availableFundBalance != null && Number(loanAmountInput) > availableFundBalance ? "text-rose-600" : "text-slate-800"}`}>
                    {availableFundBalance == null ? "—" : formatLoanCurrency(availableFundBalance - (Number(loanAmountInput) || 0))}
                  </p>
                </div>
              </div>
              {fundBalanceError && (
                <p role="alert" className="mt-2 text-xs font-medium text-rose-600">
                  Fund balance unavailable: {fundBalanceError}
                </p>
              )}
              {loanAmountError && <p role="alert" className="mt-2 text-xs font-semibold text-rose-600">{loanAmountError}</p>}
            </div>
            <div
              id="pledged-gold-image"
              className="rounded-xl border border-dashed border-slate-300 bg-slate-50/70 p-4"
            >
              <p className={labelClass}>Gold Image <span className="font-normal text-slate-400">(optional, PNG or JPG up to 5 MB)</span></p>
              {compressingGoldImage && <p role="status" className="mt-2 text-xs font-medium text-emerald-700">Optimizing image for faster upload and viewing...</p>}
              <input
                ref={goldImageInput}
                className="sr-only"
                type="file"
                accept="image/png,image/jpeg"
                aria-required={!loanRecord}
                title="Choose a PNG or JPG image of the pledged gold"
                onChange={handleGoldImageSelect}
              />
              <input
                ref={goldImageCameraInput}
                className="sr-only"
                type="file"
                accept="image/png,image/jpeg"
                capture="environment"
                title="Take a photo of the pledged gold"
                onChange={handleGoldImageSelect}
              />
              <div className="mt-2 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => goldImageInput.current?.click()}
                  className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-white"
                >
                  <FiUploadCloud className="text-[#008577]" />
                  {goldImageFile ? "Choose a different image" : loanRecord?.gold_image_url ? "Replace gold image" : "Upload gold image"}
                </button>
                <button
                  type="button"
                  onClick={() => goldImageCameraInput.current?.click()}
                  className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-[#008577]/30 px-3 py-2 text-sm font-semibold text-[#00695C] hover:bg-emerald-50"
                >
                  <FiCamera />
                  Take photo
                </button>
              </div>
              {goldImagePreviewUrl && (
                <img src={goldImagePreviewUrl} alt="Pledged gold preview" className="mt-3 h-40 w-40 rounded-lg border border-slate-200 object-cover" />
              )}
            </div>
          </div>
        </section>

        <section ref={(element) => { loanTabRefs.current[3] = element; }} id="loan-tab-panel-2-schedule" role="tabpanel" aria-labelledby="loan-tab-2" tabIndex={0} hidden={activeLoanTab !== 2} className="order-4 h-full rounded-2xl border border-slate-200/80 border-t-4 border-t-violet-500 bg-white p-5 shadow-[0_8px_24px_rgba(15,23,42,0.045)] transition-shadow hover:shadow-[0_12px_30px_rgba(15,23,42,0.07)] sm:p-6 lg:col-start-2 lg:row-start-3">
          <div className="mb-5 flex items-center gap-3 border-b border-slate-100 pb-4">
            <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-violet-100 text-sm font-black text-violet-700 ring-4 ring-violet-50">04</span>
            <div>
              <h2 className="text-base font-extrabold text-[#003B3B]">Loan Schedule</h2>
              <p className="mt-0.5 text-xs text-slate-500">Choose the loan dates and repayment frequency.</p>
            </div>
          </div>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-2">
            <label className={labelClass}>Loan Number<input className={`${fieldClass} bg-slate-50`} value={loanRecord?.loan_number || "Auto-generated on save"} readOnly placeholder="Auto-generated on save" /></label>
            <FormField label="Manual Bill No" name="manual_bill_no" form={form} onChange={handleChange} maxLength={100} help="Optional reference from your paper bill." />
            <FormField label="Loan Date" name="loan_date" form={form} onChange={handleChange} type="date" required />
            <FormField label="Maturity Date" name="maturity_date" form={form} onChange={handleChange} type="date" required readOnly help="Automatically set to 11 months after the calculation start date." />
            <FormSelect label="Payment Frequency" name="payment_frequency" form={form} onChange={handleChange} options={PAYMENT_FREQUENCIES} required />
          </div>
          <label className={`${labelClass} mt-4`}>Notes<textarea className={fieldClass} name="notes" rows="3" maxLength="5000" value={form.notes} onChange={handleChange} placeholder="Enter any additional loan notes (optional)" /></label>
        </section>
        </div>

        </div>
        <div className="sticky bottom-3 z-10 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-200/90 bg-white/95 p-3 shadow-xl shadow-slate-900/10 backdrop-blur-md sm:p-4">
          <p className="mr-auto text-xs font-semibold text-slate-500">Step {activeLoanTab + 1} of {LOAN_FORM_TABS.length}</p>
          <button type="button" onClick={() => navigate("/admin/loans/allloans")} disabled={saving} className="min-h-11 rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-semibold text-slate-600 transition hover:border-slate-300 hover:bg-slate-50 disabled:opacity-50">Cancel</button>
          {!loanRecord && <button type="button" onClick={handleReset} disabled={saving} className="min-h-11 rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-semibold text-slate-600 transition hover:border-slate-300 hover:bg-slate-50 disabled:opacity-50">Reset</button>}
          {activeLoanTab > 0 && <button type="button" onClick={() => setActiveLoanTab((current) => current - 1)} disabled={saving} className="min-h-11 rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-semibold text-slate-600 transition hover:border-slate-300 hover:bg-slate-50 disabled:opacity-50">Previous</button>}
          {activeLoanTab < LOAN_FORM_TABS.length - 1 ? (
            <button type="button" onClick={() => {
              if (!validateActiveLoanTab()) return;
              setActiveLoanTab((current) => current === LOAN_FORM_TABS.length - 2 ? LOAN_FORM_TABS.length - 1 : current + 1);
            }} disabled={saving || compressingGoldImage} className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-gradient-to-r from-[#064A41] to-[#087568] px-5 py-2.5 text-sm font-bold text-white shadow-md shadow-emerald-950/15 transition hover:-translate-y-0.5 hover:shadow-lg focus:outline-none focus:ring-4 focus:ring-emerald-700/20 disabled:cursor-not-allowed disabled:opacity-50">
              {activeLoanTab === LOAN_FORM_TABS.length - 2 ? "Preview Loan" : "Continue"} <FiArrowLeft className="rotate-180" />
            </button>
          ) : (
            <button type="submit" onClick={() => { createLoanIntent.current = true; }} disabled={saving || compressingGoldImage || loadingCustomer} className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-gradient-to-r from-[#064A41] to-[#087568] px-5 py-2.5 text-sm font-bold text-white shadow-md shadow-emerald-950/15 transition hover:-translate-y-0.5 hover:shadow-lg focus:outline-none focus:ring-4 focus:ring-emerald-700/20 disabled:cursor-not-allowed disabled:opacity-50">
              <FiCheck /> {saving ? (loanRecord ? "Updating Loan..." : "Creating Loan...") : (loanRecord ? "Update Loan" : "Create Loan")}
            </button>
          )}
        </div>
      </form>
      {pendingCustomerConfirmation && (
        <div className="fixed inset-0 z-[130] flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-sm">
          <section
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="existing-loan-confirmation-title"
            aria-describedby="existing-loan-confirmation-description"
            className="w-full max-w-lg overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-2xl shadow-slate-950/30"
          >
            <div className="h-2 bg-gradient-to-r from-amber-400 via-orange-400 to-rose-400" />
            <div className="p-5 sm:p-7">
              <div className="flex items-start gap-4">
                <span className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-amber-100 text-amber-700 ring-4 ring-amber-50">
                  <FiAlertCircle size={24} />
                </span>
                <div className="min-w-0">
                  <h2 id="existing-loan-confirmation-title" className="text-xl font-extrabold tracking-tight text-slate-900">
                    Existing loan found
                  </h2>
                  <p id="existing-loan-confirmation-description" className="mt-2 text-sm leading-6 text-slate-600">
                    <strong className="text-slate-900">{pendingCustomerConfirmation.customer.full_name}</strong> already has
                    {" "}{pendingCustomerConfirmation.loan.loan_status === "Active" ? "an active" : "an unfinished"} loan.
                    Do you want to continue creating another loan for this customer?
                  </p>
                </div>
              </div>
              <div className="mt-5 rounded-2xl border border-amber-200 bg-amber-50/80 p-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <p className="text-[11px] font-bold uppercase tracking-[0.12em] text-amber-700">Current loan</p>
                    <p className="mt-1 text-sm font-extrabold text-slate-900">{pendingCustomerConfirmation.loan.loan_number}</p>
                  </div>
                  <span className="rounded-full bg-amber-100 px-3 py-1 text-xs font-extrabold text-amber-800">
                    {pendingCustomerConfirmation.loan.loan_status}
                  </span>
                </div>
              </div>
              <p className="mt-4 text-xs leading-5 text-slate-500">
                Continuing will let you select this customer and create an additional loan. Choosing no will leave the customer unselected.
              </p>
              <div className="mt-6 flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
                <button
                  type="button"
                  autoFocus
                  onClick={() => resolveCustomerConfirmation(false)}
                  className="min-h-11 rounded-xl border border-slate-300 bg-white px-5 py-2.5 text-sm font-bold text-slate-700 transition hover:bg-slate-50 focus:outline-none focus:ring-4 focus:ring-slate-200"
                >
                  No, don't create
                </button>
                <button
                  type="button"
                  onClick={() => resolveCustomerConfirmation(true)}
                  className="min-h-11 rounded-xl bg-gradient-to-r from-[#064A41] to-[#087568] px-5 py-2.5 text-sm font-bold text-white shadow-md shadow-emerald-950/15 transition hover:-translate-y-0.5 hover:shadow-lg focus:outline-none focus:ring-4 focus:ring-emerald-700/20"
                >
                  Yes, continue
                </button>
              </div>
            </div>
          </section>
        </div>
      )}
    </main>
  );
}
