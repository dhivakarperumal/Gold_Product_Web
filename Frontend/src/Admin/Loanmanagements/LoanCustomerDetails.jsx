import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { FiArrowLeft, FiCheckCircle, FiChevronDown, FiClock, FiCreditCard, FiDollarSign, FiDownload, FiEdit2, FiFileText, FiLayers, FiMapPin, FiPhone, FiShield, FiShoppingBag, FiUser } from "react-icons/fi";
import { toast } from "react-hot-toast";
import api, { getPrivateFile } from "../../api";
import { formatCurrency } from "../../utils/currency";
import PageLoadingSkeleton from "../../Components/CommenComponents/PageLoadingSkeleton.jsx";

const DOCUMENT_TYPE_LABELS = {
  aadhaar: "Aadhaar Card",
  pan: "PAN Card",
  voter_id: "Voter ID Card",
  driving_license: "Driving Licence",
  passport: "Passport",
  ration_card: "Ration Card",
  other: "Other Government-Issued ID"
};

function formatDate(value, includeTime = false) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.valueOf())
    ? "—"
    : date.toLocaleString("en-IN", includeTime ? undefined : { dateStyle: "medium" });
}

function maskDocumentNumber(value) {
  const documentNumber = String(value || "").replace(/\s/g, "");
  return documentNumber ? `•••• ${documentNumber.slice(-4)}` : "";
}

function parseArray(value) {
  if (Array.isArray(value)) return value;
  if (typeof value !== "string") return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function KycDocumentImage({ document }) {
  const [imageUrl, setImageUrl] = useState("");
  const [unavailable, setUnavailable] = useState(false);

  useEffect(() => {
    let requestActive = true;
    let objectUrl = "";
    getPrivateFile(document.file_ref, { responseType: "blob" })
      .then(({ data }) => {
        if (!requestActive) return;
        objectUrl = URL.createObjectURL(data);
        setImageUrl(objectUrl);
      })
      .catch((error) => {
        console.error("Failed to load customer KYC image:", error);
        if (requestActive) setUnavailable(true);
      });
    return () => {
      requestActive = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [document.file_ref]);

  if (unavailable) {
    return <div className="flex h-40 items-center justify-center rounded-lg bg-slate-50 text-xs text-slate-500">Image preview unavailable.</div>;
  }
  if (!imageUrl) {
    return <div className="flex h-40 items-center justify-center rounded-lg bg-slate-50 text-xs text-slate-500">Loading image...</div>;
  }
  return <img src={imageUrl} alt={`${document.document_side || "front"} side of KYC document`} className="h-40 w-full rounded-lg border border-slate-200 bg-slate-50 object-contain" />;
}

const CUSTOMER_DETAIL_TABS = [
  { id: "personal", label: "Personal & Contact", Icon: FiUser },
  { id: "guarantor", label: "Guarantor / Surety", Icon: FiShield },
  { id: "kyc", label: "KYC Documents", Icon: FiFileText },
  { id: "loans", label: "Loan History", Icon: FiMapPin },
  { id: "orders", label: "Take Order History", Icon: FiShoppingBag },
  { id: "billing", label: "Billing History", Icon: FiCreditCard }
];

function Detail({ label, value }) {
  return (
    <div className="group min-w-0 rounded-xl border border-slate-200/80 bg-white p-4 shadow-[0_2px_8px_rgba(15,23,42,0.03)] transition hover:border-emerald-200 hover:shadow-sm">
      <p className="text-[10px] font-extrabold uppercase tracking-[0.12em] text-slate-400">{label}</p>
      <p className="mt-2 break-words whitespace-pre-wrap text-sm font-bold leading-relaxed text-slate-800">{value || "—"}</p>
    </div>
  );
}

export default function LoanCustomerDetails() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [customer, setCustomer] = useState(null);
  const [activeTab, setActiveTab] = useState("personal");
  const [documents, setDocuments] = useState([]);
  const [documentNumbersState, setDocumentNumbersState] = useState(null);
  const [loans, setLoans] = useState([]);
  const [tackOrders, setTackOrders] = useState([]);
  const [billings, setBillings] = useState([]);
  const [expandedLoanIds, setExpandedLoanIds] = useState(() => new Set());
  const [photoPreview, setPhotoPreview] = useState({ reference: "", url: "" });
  const [guarantorPhotoPreview, setGuarantorPhotoPreview] = useState({ reference: "", url: "" });
  const [unavailablePhotoRef, setUnavailablePhotoRef] = useState("");
  const [loading, setLoading] = useState(true);
  const [activityLoading, setActivityLoading] = useState(true);
  const [activityError, setActivityError] = useState("");
  const [openingDocument, setOpeningDocument] = useState("");

  useEffect(() => {
    let active = true;
    Promise.all([
      api.get(`/loan-customers/${id}`),
      api.get(`/loan-customers/${id}/documents`),
      api.get(`/customers/${id}/loans`)
    ])
      .then(([customerResponse, documentsResponse, loansResponse]) => {
        if (!Array.isArray(documentsResponse.data) || !Array.isArray(loansResponse.data)) {
          throw new Error("The server returned invalid customer documents or loan history.");
        }
        if (!active) return;
        setCustomer(customerResponse.data);
        setDocuments(documentsResponse.data);
        setLoans(loansResponse.data);
      })
      .catch((error) => {
        console.error("Failed to load customer details page:", error);
        if (active) toast.error(error.response?.data?.message || error.message || "Could not load customer details.");
      })
      .finally(() => { if (active) setLoading(false); });
    api.get(`/loan-customers/${id}/documents/numbers`)
      .then(({ data }) => {
        if (!Array.isArray(data)) {
          throw new Error("The server returned invalid customer KYC document numbers.");
        }
        if (active) setDocumentNumbersState({ customerId: String(id), rows: data, error: "" });
      })
      .catch((error) => {
        console.error("Failed to load customer KYC document numbers:", error);
        if (active) {
          setDocumentNumbersState({
            customerId: String(id),
            rows: [],
            error: "KYC document numbers could not be loaded."
          });
        }
      });
    Promise.all([
      api.get("/tack-orders", { params: { customer_id: id } }),
      api.get("/billings", { params: { customer_id: id } })
    ])
      .then(([ordersResponse, billingsResponse]) => {
        if (!Array.isArray(ordersResponse.data) || !Array.isArray(billingsResponse.data)) {
          throw new Error("The server returned invalid purchase or billing history.");
        }
        if (!active) return;
        setTackOrders(ordersResponse.data);
        setBillings(billingsResponse.data);
      })
      .catch((error) => {
        console.error("Failed to load customer order and billing history:", error);
        if (active) setActivityError(error.response?.data?.message || error.message || "Could not load purchase history.");
      })
      .finally(() => { if (active) setActivityLoading(false); });
    return () => { active = false; };
  }, [id]);

  useEffect(() => {
    const photoReference = customer?.photo_url;
    if (!photoReference) return undefined;
    let active = true;
    let objectUrl = "";
    getPrivateFile(photoReference, { responseType: "blob" })
      .then(({ data }) => {
        if (!active) return;
        objectUrl = URL.createObjectURL(data);
        setPhotoPreview({ reference: photoReference, url: objectUrl });
        setUnavailablePhotoRef("");
      })
      .catch((error) => {
        console.error("Failed to load customer profile photo:", error);
        if (active) setUnavailablePhotoRef(photoReference);
      });
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [customer?.photo_url]);

  useEffect(() => {
    const photoReference = customer?.guarantor_photo_url;
    if (!photoReference) return undefined;
    let active = true;
    let objectUrl = "";
    getPrivateFile(photoReference, { responseType: "blob" })
      .then(({ data }) => {
        if (!active) return;
        objectUrl = URL.createObjectURL(data);
        setGuarantorPhotoPreview({ reference: photoReference, url: objectUrl });
      })
      .catch((error) => {
        console.error("Failed to load guarantor profile photo:", error);
      });
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [customer?.guarantor_photo_url]);

  const openDocument = async (document) => {
    setOpeningDocument(String(document.id));
    try {
      const { data } = await getPrivateFile(document.file_ref, { responseType: "blob" });
      const objectUrl = URL.createObjectURL(data);
      const opened = window.open(objectUrl, "_blank", "noopener,noreferrer");
      if (!opened) {
        URL.revokeObjectURL(objectUrl);
        toast.error("Allow pop-ups to open this document.");
        return;
      }
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 60_000);
    } catch (error) {
      console.error("Failed to open customer KYC document:", error);
      toast.error(error.response?.data?.message || "Could not open this document.");
    } finally {
      setOpeningDocument("");
    }
  };

  if (loading) {
    return <PageLoadingSkeleton label="Loading customer details" />;
  }

  if (!customer) {
    return (
      <main className="space-y-4 p-4 sm:p-6">
        <Link to="/admin/loans/customermanagement" className="inline-flex items-center gap-2 text-sm font-semibold text-[#008577]"><FiArrowLeft /> Customer Management</Link>
        <p className="rounded-xl bg-white p-6 text-sm text-slate-600 shadow-sm">Customer not found or could not be loaded.</p>
      </main>
    );
  }

  const address = [customer.address, customer.city, customer.district, customer.state, customer.pincode].filter(Boolean).join(", ");
  const activeLoans = loans.filter((loan) => loan.loan_status !== "Completed");
  const photoUrl = photoPreview.reference === customer.photo_url ? photoPreview.url : "";
  const guarantorPhotoUrl = guarantorPhotoPreview.reference === customer.guarantor_photo_url
    ? guarantorPhotoPreview.url
    : "";
  const currentDocumentNumbers = documentNumbersState?.customerId === String(id)
    ? documentNumbersState.rows
    : [];
  const loadingDocumentNumbers = documentNumbersState?.customerId !== String(id);
  const documentNumbersError = documentNumbersState?.customerId === String(id)
    ? documentNumbersState.error
    : "";
  const documentNumbersByType = new Map();
  documents.forEach((document) => {
    if (document.document_number && !documentNumbersByType.has(document.document_type)) {
      documentNumbersByType.set(document.document_type, document.document_number);
    }
  });
  currentDocumentNumbers.forEach((document) => {
    if (document.document_number && document.document_type) {
      documentNumbersByType.set(document.document_type, document.document_number);
    }
  });
  const kycDocumentTypes = Array.from(new Set([
    ...documents.map((document) => document.document_type),
    ...currentDocumentNumbers.map((document) => document.document_type)
  ]));
  const standaloneKycTypes = new Set(currentDocumentNumbers
    .filter((document) => !documents.some((savedDocument) => savedDocument.document_type === document.document_type))
    .map((document) => document.document_type));
  const tabCounts = {
    kyc: documents.length + standaloneKycTypes.size,
    loans: loans.length,
    orders: tackOrders.length,
    billing: billings.length
  };
  const loanSummary = loans.reduce((summary, loan) => {
    summary.loanAmountCents += Math.round((Number(loan.principal_amount) || 0) * 100);
    summary.paidAmountCents += Math.round((Number(loan.paid_amount) || 0) * 100);
    if (String(loan.loan_status || "").toLowerCase() === "pending") summary.pendingLoanCount += 1;
    return summary;
  }, { loanAmountCents: 0, paidAmountCents: 0, pendingLoanCount: 0 });

  return (
    <main className="mx-auto max-w-[1400px] space-y-5 p-3 text-slate-800 sm:p-5">
      <section aria-label="Customer profile overview" className="relative overflow-hidden rounded-[24px] bg-gradient-to-r from-[#064A41] via-[#08695B] to-[#087E6F] px-5 py-6 text-white shadow-[0_16px_40px_rgba(0,59,59,0.18)] sm:px-8 sm:py-7">
        <div className="pointer-events-none absolute -right-10 -top-20 h-64 w-64 rounded-full border border-white/10" />
        <div className="pointer-events-none absolute -right-1 -top-12 h-48 w-48 rounded-full border border-white/10" />
        <div className="relative flex flex-wrap items-center justify-between gap-5">
          <div className="flex w-full min-w-0 items-center gap-4 xl:w-auto xl:flex-1">
          <div className="relative flex h-16 w-16 shrink-0 items-center justify-center rounded-2xl bg-white/15 text-2xl font-black text-white ring-2 ring-white/30 shadow-md sm:h-20 sm:w-20 sm:text-3xl">
            {photoUrl ? (
              <img src={photoUrl} alt={`${customer.full_name} profile`} className="h-full w-full rounded-2xl object-cover" />
            ) : (
              customer.full_name?.trim().charAt(0).toUpperCase() || <FiUser />
            )}
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-[11px] font-extrabold uppercase tracking-[0.2em] text-emerald-100">Loan Management · Customer Profile</p>
            <h1 className="mt-2 break-words text-2xl font-black tracking-tight sm:text-3xl">{customer.full_name}</h1>
            <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm text-emerald-50/90">
              <span>Customer Code: <strong className="font-bold text-white">{customer.customer_code || "—"}</strong></span>
              <span>Customer ID: <strong className="font-bold text-white">{customer.id}</strong></span>
              <span className="inline-flex items-center gap-1"><FiPhone size={13} /> {customer.mobile || "Mobile unavailable"}</span>
            </div>
            {unavailablePhotoRef === customer.photo_url && <p className="mt-2 text-xs font-medium text-amber-100">Profile photo unavailable. Showing customer initials instead.</p>}
          </div>
          </div>
          <div className="flex w-full flex-wrap items-center gap-2 xl:w-auto xl:justify-end">
            <span className={`inline-flex min-h-10 items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-extrabold ${customer.kyc_status === "Verified" ? "bg-emerald-100 text-emerald-900" : customer.kyc_status === "Rejected" ? "bg-rose-100 text-rose-900" : "bg-amber-100 text-amber-900"}`}>
              <FiShield size={14} /> KYC {customer.kyc_status}
            </span>
            <Link to="/admin/loans/customermanagement" className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-white/40 bg-white/10 px-4 py-3 text-sm font-extrabold text-white transition hover:bg-white/20 focus:outline-none focus:ring-4 focus:ring-white/30">
              <FiArrowLeft /> Customer Management
            </Link>
            <button
              type="button"
              onClick={() => navigate("/admin/loans/customermanagement", { state: { editCustomerId: customer.id } })}
              className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-white px-5 py-3 text-sm font-extrabold text-[#064A41] shadow-lg shadow-black/10 transition hover:-translate-y-0.5 hover:bg-emerald-50 focus:outline-none focus:ring-4 focus:ring-white/30"
            >
              <FiEdit2 /> Edit Customer
            </button>
          </div>
        </div>
      </section>

      <section aria-label="Customer loan summary" className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <article className="flex items-center justify-between gap-3 rounded-2xl border border-emerald-100 bg-white p-4 shadow-sm">
          <div className="min-w-0">
            <p className="text-xs font-bold uppercase tracking-wide text-slate-500">Total Loan Amount</p>
            <p className="mt-2 truncate text-xl font-black text-[#064A41]">{formatCurrency(loanSummary.loanAmountCents / 100)}</p>
            <p className="mt-1 text-xs text-slate-500">Original principal across loans</p>
          </div>
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700"><FiDollarSign size={20} /></span>
        </article>
        <article className="flex items-center justify-between gap-3 rounded-2xl border border-sky-100 bg-white p-4 shadow-sm">
          <div className="min-w-0">
            <p className="text-xs font-bold uppercase tracking-wide text-slate-500">Amount Paid</p>
            <p className="mt-2 truncate text-xl font-black text-sky-800">{formatCurrency(loanSummary.paidAmountCents / 100)}</p>
            <p className="mt-1 text-xs text-slate-500">Collected from loan payments</p>
          </div>
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-sky-50 text-sky-700"><FiCheckCircle size={20} /></span>
        </article>
        <article className="flex items-center justify-between gap-3 rounded-2xl border border-amber-100 bg-white p-4 shadow-sm">
          <div className="min-w-0">
            <p className="text-xs font-bold uppercase tracking-wide text-slate-500">Pending Loans</p>
            <p className="mt-2 text-xl font-black text-amber-700">{loanSummary.pendingLoanCount}</p>
            <p className="mt-1 text-xs text-slate-500">Awaiting approval or processing</p>
          </div>
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-amber-50 text-amber-700"><FiClock size={20} /></span>
        </article>
        <article className="flex items-center justify-between gap-3 rounded-2xl border border-violet-100 bg-white p-4 shadow-sm">
          <div className="min-w-0">
            <p className="text-xs font-bold uppercase tracking-wide text-slate-500">Loan Count</p>
            <p className="mt-2 text-xl font-black text-violet-800">{loans.length}</p>
            <p className="mt-1 text-xs text-slate-500">All recorded loans</p>
          </div>
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-violet-50 text-violet-700"><FiLayers size={20} /></span>
        </article>
      </section>

      <div className="grid items-start gap-4 md:grid-cols-[220px_minmax(0,1fr)]">
        <nav aria-label="Customer details sections" className="flex gap-2 overflow-x-auto pb-2 md:sticky md:top-4 md:flex-col md:overflow-visible md:pb-0">
          {CUSTOMER_DETAIL_TABS.map(({ id: tabId, label, Icon }) => (
            <button
              key={tabId}
              type="button"
              aria-current={activeTab === tabId ? "page" : undefined}
              aria-controls="customer-details-panel"
              onClick={() => setActiveTab(tabId)}
              className={`flex min-h-11 shrink-0 items-center gap-3 rounded-xl border px-3.5 py-3 text-left text-sm font-bold transition md:w-full ${activeTab === tabId
                ? "border-[#064A41] bg-[#064A41] text-white shadow-md shadow-emerald-950/10"
                : "border-slate-200 bg-white text-slate-600 hover:border-emerald-200 hover:bg-emerald-50/70 hover:text-[#064A41]"
                }`}
            >
              <Icon size={17} className="shrink-0" />
              <span className="min-w-0 flex-1">{label}</span>
              {tabCounts[tabId] != null && (
                <span className={`rounded-full px-2 py-0.5 text-[11px] font-extrabold ${activeTab === tabId ? "bg-white/15 text-white" : "bg-slate-100 text-slate-500"}`}>
                  {tabCounts[tabId]}
                </span>
              )}
            </button>
          ))}
        </nav>

        <div id="customer-details-panel" aria-live="polite" className="min-w-0 space-y-4 md:max-h-[max(12rem,calc(100dvh-18rem))] md:overflow-y-auto md:overscroll-contain md:pr-2">
      <section hidden={activeTab !== "personal"} className="rounded-2xl border border-slate-200/80 bg-slate-50/70 p-4 shadow-sm sm:p-6">
        <h2 className="mb-4 flex items-center gap-3 text-base font-extrabold text-[#003B3B]">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-100 text-[#008577]"><FiUser /></span>
          Personal & Contact Details
        </h2>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          <Detail label="Full Name" value={customer.full_name} />
          <Detail label="Primary Mobile" value={customer.mobile} />
          <Detail label="Alternate Mobile" value={customer.alternate_mobile} />
          <Detail label="Email" value={customer.email} />
          <Detail label="Date of Birth" value={formatDate(customer.date_of_birth)} />
          <Detail label="Gender" value={customer.gender} />
          <Detail label="Occupation" value={customer.occupation} />
          <Detail label="KYC Status" value={customer.kyc_status} />
          <div className="sm:col-span-2 lg:col-span-3">
            <Detail label="Residential Address" value={address || "Address not provided"} />
          </div>
          <div className="sm:col-span-2 lg:col-span-3">
            <Detail label="Internal Notes" value={customer.notes} />
          </div>
          <Detail label="Customer Since" value={formatDate(customer.created_at, true)} />
          <Detail label="Last Updated" value={formatDate(customer.updated_at, true)} />
        </div>
      </section>

      <section hidden={activeTab !== "guarantor"} className="rounded-2xl border border-slate-200/80 bg-slate-50/70 p-4 shadow-sm sm:p-6">
        <h2 className="mb-4 flex items-center gap-3 text-base font-extrabold text-[#003B3B]">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-sky-100 text-sky-700"><FiShield /></span>
          Guarantor / Surety Details
        </h2>
        {customer.guarantor_photo_url && (
          <div className="mb-4 flex items-center gap-3 rounded-xl border border-slate-200 bg-white p-4">
            <div className="flex h-16 w-16 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-sky-50 text-xl font-bold text-sky-700">
              {guarantorPhotoUrl ? (
                <img src={guarantorPhotoUrl} alt={`${customer.guarantor_name || "Guarantor"} profile`} className="h-full w-full object-cover" />
              ) : (
                customer.guarantor_name?.trim().charAt(0).toUpperCase() || <FiUser />
              )}
            </div>
            <p className="text-sm font-bold text-slate-700">Guarantor Profile Photo</p>
          </div>
        )}
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          <Detail label="Guarantor Name" value={customer.guarantor_name} />
          <Detail label="Guarantor Mobile" value={customer.guarantor_mobile} />
          <Detail label="Relationship to Customer" value={customer.guarantor_relationship} />
          <div className="sm:col-span-2 lg:col-span-3">
            <Detail label="Guarantor Address" value={customer.guarantor_address} />
          </div>
        </div>
      </section>

      <section hidden={activeTab !== "kyc"} className="rounded-2xl border border-slate-200/80 bg-slate-50/70 p-4 shadow-sm sm:p-6">
        <h2 className="mb-4 flex items-center gap-3 text-base font-extrabold text-[#003B3B]">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-amber-100 text-amber-700"><FiFileText /></span>
          KYC Documents <span className="rounded-full bg-white px-2.5 py-1 text-xs font-bold text-slate-500 ring-1 ring-slate-200">{tabCounts.kyc}</span>
        </h2>
        {documentNumbersError && (
          <p className="mb-3 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">{documentNumbersError}</p>
        )}
        {loadingDocumentNumbers ? (
          <p className="rounded-lg bg-white p-4 text-sm text-slate-500">Loading KYC details...</p>
        ) : kycDocumentTypes.length === 0 ? (
          <p className="rounded-lg bg-white p-4 text-sm text-slate-500">No KYC document details saved.</p>
        ) : (
          <div className="space-y-4">
            {kycDocumentTypes.map((documentType) => {
              const typeDocuments = documents.filter((document) => document.document_type === documentType);
              const documentNumber = documentNumbersByType.get(documentType);
              return (
                <article key={documentType} className="rounded-xl border border-slate-200/80 bg-white p-4 shadow-sm">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-extrabold text-slate-800">
                        {DOCUMENT_TYPE_LABELS[documentType] || documentType}
                      </h3>
                      <p className="mt-1 text-xs text-slate-500">
                        {documentNumber
                          ? `Document No: ${maskDocumentNumber(documentNumber)}`
                          : "No document number saved."}
                      </p>
                    </div>
                    {typeDocuments.length === 0 && (
                      <p className="text-xs text-slate-500">No document image uploaded.</p>
                    )}
                  </div>
                  {typeDocuments.length > 0 && (
                    <div className="mt-3 grid gap-3 sm:grid-cols-2">
                      {typeDocuments.map((document) => (
                        <div key={document.id} className="min-w-0 rounded-lg border border-slate-200 p-3">
                          <div className="mb-2 flex items-center justify-between gap-2">
                            <p className="text-xs font-bold uppercase text-slate-600">{document.document_side || "front"} side</p>
                            <p className="text-[11px] text-slate-500">{document.mime_type?.startsWith("image/") ? "Image" : "File"}</p>
                          </div>
                          {document.mime_type?.startsWith("image/") ? (
                            activeTab === "kyc"
                              ? <KycDocumentImage document={document} />
                              : <div className="h-40 rounded-lg bg-slate-50" />
                          ) : (
                            <div className="flex h-40 items-center justify-center rounded-lg bg-slate-50 text-slate-500">
                              <FiFileText size={28} />
                            </div>
                          )}
                          <p className="mt-2 truncate text-xs text-slate-500">{document.original_name}</p>
                          <button
                            type="button"
                            onClick={() => openDocument(document)}
                            disabled={openingDocument === String(document.id)}
                            className="mt-2 inline-flex min-h-9 items-center gap-2 rounded-lg border border-emerald-100 bg-emerald-50 px-3 py-2 text-xs font-bold text-[#008577] transition hover:bg-emerald-100 disabled:opacity-50"
                          >
                            <FiDownload /> {openingDocument === String(document.id) ? "Opening..." : "Open file"}
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </section>

      <section hidden={activeTab !== "loans"} className="rounded-2xl border border-slate-200/80 bg-slate-50/70 p-4 shadow-sm sm:p-6">
        <h2 className="mb-2 flex items-center gap-3 text-base font-extrabold text-[#003B3B]">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-violet-100 text-violet-700"><FiMapPin /></span>
          Loan History
        </h2>
        <p className="mb-4 ml-12 text-xs font-medium text-slate-500">{activeLoans.length} unfinished loan{activeLoans.length === 1 ? "" : "s"} · {loans.length} total</p>
        {loans.length === 0 ? (
          <p className="rounded-lg bg-white p-4 text-sm text-slate-500">No loans found for this customer.</p>
        ) : (
          <div className="space-y-4">
            {loans.map((loan) => {
              const detailsId = `loan-details-${loan.id}`;
              const isExpanded = expandedLoanIds.has(String(loan.id));
              const weightUnit = loan.rate_unit === "carat" ? "ct" : "g";
              const goldDetails = [
                ["Jewellery / Item", loan.jewellery_type],
                ["Metal", loan.metal_type],
                ["Purity", loan.gold_purity],
                ["Gross Weight", loan.gross_weight == null ? "—" : `${loan.gross_weight} ${weightUnit}`],
                ["Stone Weight", loan.stone_weight == null ? "—" : `${loan.stone_weight} ${weightUnit}`],
                ["Net Pledged Weight", loan.net_gold_weight == null ? "—" : `${loan.net_gold_weight} ${weightUnit}`],
                ["Gold Valuation", formatCurrency(loan.gold_valuation)],
                ["Rate at Loan Date", loan.gold_rate_per_gram == null
                  ? "—"
                  : `${formatCurrency(loan.gold_rate_per_gram)} / ${weightUnit}`],
                ["Rate Date", formatDate(loan.gold_rate_date)]
              ];
              const financeDetails = [
                ["Loan Amount", formatCurrency(loan.principal_amount)],
                ["Outstanding Principal", formatCurrency(loan.outstanding_principal)],
                ["Interest Method", loan.interest_type],
                ["Interest Rate", loan.interest_rate == null ? "—" : `${loan.interest_rate}%`],
                [loan.interest_type === "fixed" ? "Fixed Interest Amount" : "Projected Interest at Maturity", formatCurrency(loan.fixed_interest_amount)],
                ["Interest Frequency", loan.interest_frequency?.replaceAll("_", " ")],
                ["Processing Fee", formatCurrency(loan.processing_fee)],
                ["Other Charges", formatCurrency(loan.other_charges)],
                ["Payment Frequency", loan.payment_frequency],
                ["Loan Date", formatDate(loan.loan_date)],
                ["Interest Starts", formatDate(loan.interest_calculation_start_date)],
                ["Maturity Date", formatDate(loan.maturity_date)]
              ];
              const releaseDetails = [
                ["Release Status", loan.release_status],
                ["Gold Released To", loan.gold_released_to],
                ["Released At", formatDate(loan.gold_released_at, true)],
                ["Created At", formatDate(loan.created_at, true)]
              ];
              return (
                <article key={loan.id} className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
                  <header className="flex flex-wrap items-center justify-between gap-3 bg-gradient-to-r from-[#064A41] to-[#087568] px-4 py-3 text-white">
                    <div>
                      <p className="text-sm font-extrabold">{loan.loan_number}</p>
                      <p className="mt-0.5 text-xs text-emerald-100">Pledge Number: {loan.gold_pledge_number || "—"}</p>
                    </div>
                    <div className="flex items-center gap-3">
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1.5 text-xs font-bold">
                        <FiCheckCircle size={13} /> {loan.loan_status}
                      </span>
                      <button
                        type="button"
                        aria-label={`${isExpanded ? "Hide" : "Show"} details for loan ${loan.loan_number}`}
                        aria-expanded={isExpanded}
                        aria-controls={detailsId}
                        onClick={() => setExpandedLoanIds((current) => {
                          const next = new Set(current);
                          if (isExpanded) next.delete(String(loan.id));
                          else next.add(String(loan.id));
                          return next;
                        })}
                        className="flex h-9 w-9 items-center justify-center rounded-lg border border-white/25 text-white transition hover:bg-white/15 focus:outline-none focus:ring-2 focus:ring-white/70"
                      >
                        <FiChevronDown className={`transition-transform ${isExpanded ? "rotate-180" : ""}`} />
                      </button>
                      <Link to={`/admin/loans/details/${loan.id}`} className="rounded-lg bg-white px-3 py-2 text-xs font-bold text-[#064A41] hover:bg-emerald-50">
                        Open Loan
                      </Link>
                    </div>
                  </header>
                  <div id={detailsId} hidden={!isExpanded} className="space-y-4 p-4">
                    {[
                      ["Pledged Gold / Item", goldDetails],
                      ["Loan & Repayment", financeDetails],
                      ["Release & Record", releaseDetails]
                    ].map(([title, details]) => (
                      <section key={title}>
                        <h3 className="mb-2 text-xs font-extrabold uppercase tracking-wide text-slate-500">{title}</h3>
                        <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
                          {details.map(([label, value]) => <Detail key={label} label={label} value={value} />)}
                        </div>
                      </section>
                    ))}
                    {loan.notes && <Detail label="Loan Notes" value={loan.notes} />}
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      <section hidden={activeTab !== "orders"} className="rounded-2xl border border-slate-200/80 bg-slate-50/70 p-4 shadow-sm sm:p-6">
        <h2 className="mb-4 flex items-center gap-3 text-base font-extrabold text-[#003B3B]">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-teal-100 text-teal-700"><FiFileText /></span>
          Take Order History <span className="rounded-full bg-white px-2.5 py-1 text-xs font-bold text-slate-500 ring-1 ring-slate-200">{tackOrders.length}</span>
        </h2>
        {activityLoading ? (
          <p className="rounded-lg bg-white p-4 text-sm text-slate-500">Loading purchase history...</p>
        ) : activityError ? (
          <p role="alert" className="rounded-lg border border-rose-100 bg-rose-50 p-4 text-sm text-rose-700">{activityError}</p>
        ) : tackOrders.length === 0 ? (
          <p className="rounded-lg bg-white p-4 text-sm text-slate-500">No take orders found for this customer.</p>
        ) : (
          <div className="space-y-3">
            {tackOrders.map((order) => (
              <article key={order.id} className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
                <header className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-4 py-3">
                  <div>
                    <p className="text-sm font-extrabold text-slate-800">{order.order_no || `Order #${order.id}`}</p>
                    <p className="mt-1 text-xs text-slate-500">{formatDate(order.created_at, true)}</p>
                  </div>
                  <div className="text-right">
                    <p className="text-sm font-extrabold text-[#064A41]">{formatCurrency(order.total_amount)}</p>
                    <p className="mt-1 text-xs font-semibold text-slate-500">{order.order_status} · {order.payment_status}</p>
                  </div>
                </header>
                <div className="divide-y divide-slate-100 px-4">
                  {parseArray(order.items).map((product, index) => {
                    const quantity = Number(product.quantity) || 1;
                    const total = product.total_price == null
                      ? (Number(product.price) || 0) * quantity
                      : Number(product.total_price);
                    return (
                      <div key={`${product.product_id || product.product_name}-${index}`} className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm">
                        <div>
                          <p className="font-bold text-slate-700">{product.product_name || "Product"}</p>
                          <p className="mt-0.5 text-xs text-slate-500">
                            Qty {quantity}
                            {product.variant_color ? ` · ${product.variant_color}` : ""}
                            {product.variant_size ? ` · ${product.variant_size}` : ""}
                            {product.net_gold_weight ? ` · ${product.net_gold_weight} g` : ""}
                          </p>
                        </div>
                        <p className="font-bold text-slate-700">{formatCurrency(total)}</p>
                      </div>
                    );
                  })}
                </div>
              </article>
            ))}
          </div>
        )}
      </section>

      <section hidden={activeTab !== "billing"} className="rounded-2xl border border-slate-200/80 bg-slate-50/70 p-4 shadow-sm sm:p-6">
        <h2 className="mb-4 flex items-center gap-3 text-base font-extrabold text-[#003B3B]">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-indigo-100 text-indigo-700"><FiFileText /></span>
          Billing History <span className="rounded-full bg-white px-2.5 py-1 text-xs font-bold text-slate-500 ring-1 ring-slate-200">{billings.length}</span>
        </h2>
        {activityLoading ? (
          <p className="rounded-lg bg-white p-4 text-sm text-slate-500">Loading billing history...</p>
        ) : activityError ? (
          <p role="alert" className="rounded-lg border border-rose-100 bg-rose-50 p-4 text-sm text-rose-700">{activityError}</p>
        ) : billings.length === 0 ? (
          <p className="rounded-lg bg-white p-4 text-sm text-slate-500">No bills found for this customer.</p>
        ) : (
          <div className="space-y-3">
            {billings.map((bill) => (
              <article key={bill.id} className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
                <header className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-4 py-3">
                  <div>
                    <p className="text-sm font-extrabold text-slate-800">{bill.invoice_no}</p>
                    <p className="mt-1 text-xs text-slate-500">{formatDate(bill.created_at, true)}</p>
                  </div>
                  <div className="text-right">
                    <p className="text-sm font-extrabold text-[#064A41]">{formatCurrency(bill.total_amount)}</p>
                    <p className="mt-1 text-xs font-semibold text-slate-500">{bill.payment_status}</p>
                  </div>
                </header>
                <div className="divide-y divide-slate-100 px-4">
                  {parseArray(bill.products).map((product, index) => {
                    const quantity = Number(product.quantity) || 1;
                    const total = product.total_price == null
                      ? (Number(product.price) || 0) * quantity
                      : Number(product.total_price);
                    return (
                      <div key={`${product.product_id || product.product_name}-${index}`} className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm">
                        <div>
                          <p className="font-bold text-slate-700">{product.product_name || "Product"}</p>
                          <p className="mt-0.5 text-xs text-slate-500">
                            Qty {quantity}
                            {product.purity ? ` · ${product.purity}` : ""}
                            {product.net_gold_weight ? ` · ${product.net_gold_weight} g` : ""}
                          </p>
                        </div>
                        <p className="font-bold text-slate-700">{formatCurrency(total)}</p>
                      </div>
                    );
                  })}
                </div>
              </article>
            ))}
          </div>
        )}
      </section>
        </div>
      </div>
    </main>
  );
}
