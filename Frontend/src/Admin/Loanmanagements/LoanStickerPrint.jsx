import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, Download, LoaderCircle, Printer, Search, X } from "lucide-react";
import { toast } from "react-hot-toast";
import api from "../../api";
import { printHtmlDocument } from "../printerAgent";
import "./LoanStickerPrint.css";

const dateText = (value) => {
  if (!value) return "—";
  const text = String(value).slice(0, 10);
  const date = /^\d{4}-\d{2}-\d{2}$/.test(text)
    ? new Date(`${text}T00:00:00`)
    : new Date(value);
  return Number.isNaN(date.valueOf()) ? "—" : date.toLocaleDateString("en-IN");
};

const moneyText = (value) => `INR ${Number(value || 0).toLocaleString("en-IN", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2
})}`;

function stickerCss(width, height, paper) {
  const pageRule = paper === "a4"
    ? "@page{size:A4 portrait;margin:8mm}"
    : `@page{size:${width}mm ${height}mm;margin:0}`;
  return `${pageRule}
    *{box-sizing:border-box}
    html,body{margin:0;padding:0;background:#fff;color:#111;font-family:Arial,sans-serif}
    p{margin:0;padding:0}
    .loan-sticker-sheet{display:grid;width:100%;grid-template-columns:${paper === "a4" ? `repeat(auto-fill,${width}mm)` : `${width}mm`};gap:2mm;align-content:start}
    .loan-sticker-card{position:relative;display:flex;align-items:center;gap:2mm;width:${width}mm;height:${height}mm;overflow:hidden;padding:2.5mm;border:0.25mm solid #cbd5e1;border-radius:1.5mm;background:#fff;color:#111;break-inside:avoid;page-break-inside:avoid;-webkit-print-color-adjust:exact;print-color-adjust:exact}
    .loan-sticker-copy{display:flex;min-width:0;flex:1;flex-direction:column;justify-content:center;gap:.8mm;overflow:hidden}
    .loan-sticker-shop,.loan-sticker-number,.loan-sticker-customer,.loan-sticker-line{display:block;max-width:100%;margin:0;padding:0;overflow:hidden;text-overflow:ellipsis;line-height:1;white-space:nowrap}
    .loan-sticker-dates{display:flex;justify-content:flex-start;gap:2mm}
    .loan-sticker-label{color:#111;font-weight:800}
    .loan-sticker-shop,.loan-sticker-number,.loan-sticker-customer{font-size:9pt}
    .loan-sticker-line{font-size:9pt}
    @media print{html,body{width:auto}.loan-sticker-sheet{gap:2mm}.loan-sticker-card{margin:0}}
  `;
}

export default function LoanStickerPrint({ onClose, standalone = false }) {
  const [loans, setLoans] = useState([]);
  const [shopNames, setShopNames] = useState({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [mode, setMode] = useState("customer");
  const [customerId, setCustomerId] = useState("");
  const [search, setSearch] = useState("");
  const [selectedIds, setSelectedIds] = useState([]);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [paper, setPaper] = useState("a4");
  const [width, setWidth] = useState(70);
  const [height, setHeight] = useState(25);
  const [exporting, setExporting] = useState(false);
  const previewRef = useRef(null);

  useEffect(() => {
    let active = true;
    const loadStickerData = async () => {
      try {
        const { data } = await api.get("/loans");
        if (!Array.isArray(data)) throw new Error("The server returned an invalid loan list.");
        if (active) setLoans(data);
        const { data: firstPage } = await api.get("/reports", {
          params: { type: "all", page: 1, pageSize: 100 }
        });
        if (!Array.isArray(firstPage?.rows)) throw new Error("The server returned invalid shop names for loans.");
        const pages = [firstPage];
        const totalPages = Number(firstPage.pagination?.totalPages) || 1;
        if (totalPages > 1) {
          const remainingPages = await Promise.all(Array.from({ length: totalPages - 1 }, (_, index) =>
            api.get("/reports", { params: { type: "all", page: index + 2, pageSize: 100 } })
          ));
          pages.push(...remainingPages.map((response) => response.data));
        }
        const names = Object.fromEntries(pages.flatMap((page) => page.rows || [])
          .filter((loan) => loan.id != null && loan.shop_name)
          .map((loan) => [String(loan.id), loan.shop_name]));
        if (active) setShopNames(names);
      } catch (requestError) {
        console.error("Loan stickers could not be loaded:", requestError);
        if (active) setError(requestError.response?.data?.message || requestError.message || "Unable to load loans.");
      } finally {
        if (active) setLoading(false);
      }
    };
    void loadStickerData();
    return () => { active = false; };
  }, []);

  const customers = useMemo(() => {
    const byId = new Map();
    loans.forEach((loan) => {
      if (!byId.has(String(loan.customer_id))) {
        byId.set(String(loan.customer_id), {
          id: String(loan.customer_id),
          name: loan.customer_name || "Unknown customer",
          mobile: loan.customer_mobile || ""
        });
      }
    });
    return [...byId.values()].sort((a, b) => a.name.localeCompare(b.name));
  }, [loans]);

  const customerLoans = useMemo(
    () => mode === "all" ? loans : loans.filter((loan) => String(loan.customer_id) === customerId),
    [loans, mode, customerId]
  );
  const visibleLoans = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query) return customerLoans;
    return customerLoans.filter((loan) => [
      loan.loan_number, loan.customer_name, loan.customer_mobile, loan.jewellery_type
    ].some((value) => String(value || "").toLowerCase().includes(query)));
  }, [customerLoans, search]);
  const selectedLoans = useMemo(() => {
    const selected = new Set(selectedIds);
    return loans.filter((loan) => selected.has(String(loan.id)));
  }, [loans, selectedIds]);
  const allVisibleSelected = visibleLoans.length > 0
    && visibleLoans.every((loan) => selectedIds.includes(String(loan.id)));
  const changeMode = (nextMode) => {
    setMode(nextMode);
    setSearch("");
    setCustomerId("");
    setSelectedIds([]);
    setPreviewOpen(false);
  };

  const toggleLoan = (id) => {
    const value = String(id);
    setSelectedIds((current) => current.includes(value)
      ? current.filter((item) => item !== value)
      : [...current, value]);
  };

  const toggleVisible = () => {
    const visibleIds = new Set(visibleLoans.map((loan) => String(loan.id)));
    setSelectedIds((current) => allVisibleSelected
      ? current.filter((id) => !visibleIds.has(id))
      : [...new Set([...current, ...visibleIds])]);
  };

  const printStickers = async () => {
    const sheet = previewRef.current?.querySelector(".loan-sticker-sheet");
    if (!sheet || selectedLoans.length === 0) return;
    const printWindow = window.open("", "_blank");
    if (!printWindow) {
      toast.error("Allow pop-ups to open the sticker print preview.");
      return;
    }
    const html = `<!doctype html><html><head><title>Loan Identification Stickers</title><style>${stickerCss(width, height, paper)}</style></head><body><main class="loan-sticker-sheet">${sheet.innerHTML}</main></body></html>`;
    try {
      const routed = await printHtmlDocument(html, {
        context: "loan",
        title: "Loan identification stickers"
      });
      if (routed) {
        printWindow.close();
        return;
      }
      printWindow.document.open();
      printWindow.document.write(html);
      printWindow.document.close();
      printWindow.focus();
      printWindow.print();
    } catch (error) {
      printWindow.close();
      toast.error(error.response?.data?.message || error.message || "Could not print loan stickers.");
    }
  };

  const downloadPdf = async () => {
    if (selectedLoans.length === 0) return;
    setExporting(true);
    try {
      const { jsPDF } = await import("jspdf");
      const doc = paper === "a4"
        ? new jsPDF({ orientation: "portrait", unit: "mm", format: "a4", compress: true })
        : new jsPDF({ orientation: "portrait", unit: "mm", format: [width, height], compress: true });
      const pageWidth = paper === "a4" ? 210 : width;
      const pageHeight = paper === "a4" ? 297 : height;
      const margin = paper === "a4" ? 8 : 0;
      const gap = paper === "a4" ? 2 : 0;
      const columns = paper === "a4" ? Math.max(1, Math.floor((pageWidth - margin * 2 + gap) / (width + gap))) : 1;
      const rows = paper === "a4" ? Math.max(1, Math.floor((pageHeight - margin * 2 + gap) / (height + gap))) : 1;
      const perPage = columns * rows;

      for (let index = 0; index < selectedLoans.length; index += 1) {
        const loan = selectedLoans[index];
        if (index > 0 && index % perPage === 0) doc.addPage();
        const position = index % perPage;
        const x = paper === "a4" ? margin + (position % columns) * (width + gap) : 0;
        const y = paper === "a4" ? margin + Math.floor(position / columns) * (height + gap) : 0;
        const padding = Math.max(2, Math.min(3, height * 0.075));
        const copyWidth = width - padding * 2;
        const lines = [
          { size: 9, parts: [{ text: "Shop Name:", bold: true }, { text: ` ${loan.shop_name || loan.gold_shop_name || shopNames[String(loan.id)] || "—"}` }] },
          { size: 9, parts: [{ text: "Loan No:", bold: true }, { text: ` ${loan.loan_number || loan.id}` }] },
          { size: 9, parts: [{ text: "Name:", bold: true }, { text: ` ${loan.customer_name || "Unknown customer"}` }] },
          { size: 9, parts: [{ text: "Phone:", bold: true }, { text: ` ${loan.customer_mobile || "—"}` }] },
          { size: 9, parts: [
            { text: "Start:", bold: true },
            { text: ` ${dateText(loan.loan_date)}  ` },
            { text: "End:", bold: true },
            { text: ` ${dateText(loan.maturity_date)}` }
          ] }
        ];
        let textY = y + padding + 2;
        for (const line of lines) {
          let textX = x + padding;
          for (const part of line.parts) {
            doc.setFont("helvetica", part.bold ? "bold" : "normal");
            doc.setFontSize(line.size);
            doc.setTextColor(17, 17, 17);
            const availableWidth = Math.max(0, copyWidth - (textX - (x + padding)));
            const wrapped = doc.splitTextToSize(part.text, availableWidth);
            const text = wrapped[0] || "";
            doc.text(text, textX, textY, { maxWidth: availableWidth });
            textX += doc.getTextWidth(text);
          }
          textY += line.size ? 3.2 : 2.7;
        }
        doc.setDrawColor(203, 213, 225);
        doc.setLineWidth(0.25);
        doc.roundedRect(x + 0.15, y + 0.15, width - 0.3, height - 0.3, 1, 1, "S");
      }
      doc.save("loan-identification-stickers.pdf");
    } catch (requestError) {
      console.error("Loan sticker PDF export failed:", requestError);
      toast.error(requestError.message || "Unable to create the sticker PDF.");
    } finally {
      setExporting(false);
    }
  };

  const stickerMarkup = (loan, index) => (
    <article className="loan-sticker-card" data-loan-sticker={loan.id} key={`${loan.id}-${index}`} style={{ width: `${width}mm`, height: `${height}mm` }}>
      <div className="loan-sticker-copy">
        <p className="loan-sticker-shop"><strong className="loan-sticker-label">Shop Name:</strong> {loan.shop_name || loan.gold_shop_name || shopNames[String(loan.id)] || "—"}</p>
        <p className="loan-sticker-number"><strong className="loan-sticker-label">Loan No:</strong> {loan.loan_number || loan.id}</p>
        <p className="loan-sticker-customer"><strong className="loan-sticker-label">Name:</strong> {loan.customer_name || "Unknown customer"}</p>
        <p className="loan-sticker-line"><strong className="loan-sticker-label">Phone:</strong> {loan.customer_mobile || "—"}</p>
        <p className="loan-sticker-line loan-sticker-dates">
          <span><strong className="loan-sticker-label">Start:</strong> {dateText(loan.loan_date)}</span>
          <span><strong className="loan-sticker-label">End:</strong> {dateText(loan.maturity_date)}</span>
        </p>
      </div>
    </article>
  );

  return <div className={`loan-sticker-overlay${standalone ? " loan-sticker-page" : ""}`} role="presentation" onMouseDown={(event) => {
    if (!standalone && event.target === event.currentTarget && !previewOpen) onClose();
  }}>
    {standalone && !previewOpen && <section aria-label="Sticker print page heading" className="relative mb-4 w-full overflow-hidden rounded-[24px] bg-gradient-to-r from-[#064A41] via-[#08695B] to-[#087E6F] px-5 py-6 text-white shadow-[0_16px_40px_rgba(0,59,59,0.18)] sm:px-8 sm:py-7">
      <div className="pointer-events-none absolute -right-10 -top-20 h-64 w-64 rounded-full border border-white/10" />
      <div className="pointer-events-none absolute -right-1 -top-12 h-48 w-48 rounded-full border border-white/10" />
      <div className="relative flex flex-wrap items-center justify-between gap-5">
        <div className="min-w-0">
          <p className="text-[11px] font-extrabold uppercase tracking-[0.2em] text-emerald-100">Loan Management · Printing</p>
          <h1 className="mt-2 text-2xl font-black tracking-tight sm:text-3xl">Loan Identification Sticker Print</h1>
          <p className="mt-2 max-w-2xl text-sm text-emerald-50/90">Select loans, preview sticker layouts, and print or download identification stickers.</p>
        </div>
        <button type="button" onClick={onClose} className="inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-xl border border-white/40 bg-white/10 px-4 py-3 text-sm font-extrabold text-white transition hover:bg-white/20 focus:outline-none focus:ring-4 focus:ring-white/30">
          <ArrowLeft size={16} /> Back to All Loans
        </button>
      </div>
    </section>}
    <section className={`loan-sticker-dialog${standalone ? " loan-sticker-page-dialog" : ""}`} role={standalone ? undefined : "dialog"} aria-modal={standalone ? undefined : true} aria-label={standalone ? "Loan Identification Sticker Print" : undefined} aria-labelledby={standalone ? undefined : "loan-sticker-title"}>
      {!standalone && <header className="loan-sticker-header">
        <div>
          <p className="text-xs font-bold uppercase tracking-[0.16em] text-emerald-100">Loan Management</p>
          <h2 id="loan-sticker-title" className="mt-1 text-xl font-black">Loan Identification Sticker Print</h2>
        </div>
        <button type="button" onClick={onClose} aria-label="Close sticker printing" className="rounded-lg p-2 text-white/80 hover:bg-white/10 hover:text-white"><X size={20} /></button>
      </header>}

      {!previewOpen ? <div className="space-y-4 p-4 sm:p-6">
        <div className="grid gap-3 sm:grid-cols-2" role="group" aria-label="Sticker printing option">
          <button type="button" onClick={() => changeMode("customer")} aria-pressed={mode === "customer"} className={`rounded-xl border p-4 text-left transition ${mode === "customer" ? "border-emerald-700 bg-emerald-50 ring-2 ring-emerald-700/10" : "border-slate-200 hover:border-emerald-300"}`}>
            <span className="block font-bold text-slate-900">Particular Customer</span><span className="mt-1 block text-xs text-slate-500">Choose a customer and select their loans.</span>
          </button>
          <button type="button" onClick={() => changeMode("all")} aria-pressed={mode === "all"} className={`rounded-xl border p-4 text-left transition ${mode === "all" ? "border-emerald-700 bg-emerald-50 ring-2 ring-emerald-700/10" : "border-slate-200 hover:border-emerald-300"}`}>
            <span className="block font-bold text-slate-900">All Customers</span><span className="mt-1 block text-xs text-slate-500">Select loans across all accessible customers.</span>
          </button>
        </div>

        {mode === "customer" && <label className="block space-y-1.5">
          <span className="text-xs font-bold text-slate-600">Select customer</span>
          <select value={customerId} onChange={(event) => { setCustomerId(event.target.value); setSelectedIds([]); }} className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2.5 text-sm focus:border-emerald-700 focus:outline-none focus:ring-2 focus:ring-emerald-700/15">
            <option value="">Choose customer</option>
            {customers.map((customer) => <option key={customer.id} value={customer.id}>{customer.name}{customer.mobile ? ` · ${customer.mobile}` : ""}</option>)}
          </select>
        </label>}

        <div className="grid gap-3 sm:grid-cols-3">
          <label className="block space-y-1.5"><span className="text-xs font-bold text-slate-600">Paper</span><select value={paper} onChange={(event) => setPaper(event.target.value)} className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2.5 text-sm"><option value="a4">A4 sheet</option><option value="thermal">Thermal sticker</option></select></label>
          <label className="block space-y-1.5"><span className="text-xs font-bold text-slate-600">Sticker width (mm)</span><input type="number" min="50" max="100" value={width} onChange={(event) => setWidth(Math.min(100, Math.max(50, Number(event.target.value) || 50)))} className="w-full rounded-lg border border-slate-200 px-3 py-2.5 text-sm" /></label>
          <label className="block space-y-1.5"><span className="text-xs font-bold text-slate-600">Sticker height (mm)</span><input type="number" min="20" max="70" value={height} onChange={(event) => setHeight(Math.min(70, Math.max(20, Number(event.target.value) || 20)))} className="w-full rounded-lg border border-slate-200 px-3 py-2.5 text-sm" /></label>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <label className="relative min-w-[220px] flex-1">
            <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search loan or customer" className="w-full rounded-lg border border-slate-200 py-2.5 pl-9 pr-3 text-sm focus:border-emerald-700 focus:outline-none" />
          </label>
          <button type="button" disabled={loading || visibleLoans.length === 0} onClick={toggleVisible} className="rounded-lg border border-emerald-800 px-3 py-2 text-xs font-bold text-emerald-900 disabled:opacity-40">{allVisibleSelected ? "Deselect All" : "Select All"}</button>
        </div>

        <div className="max-h-64 overflow-auto rounded-xl border border-slate-200">
          {loading ? <div className="flex items-center justify-center gap-2 p-8 text-sm text-slate-500"><LoaderCircle className="animate-spin" size={18} /> Loading loans...</div>
            : error ? <div role="alert" className="p-5 text-sm text-rose-700">{error}</div>
              : visibleLoans.length === 0 ? <p className="p-8 text-center text-sm text-slate-500">{mode === "customer" && !customerId ? "Select a customer to view their loans." : "No loans found."}</p>
                : visibleLoans.map((loan) => <label key={loan.id} className="flex cursor-pointer items-center gap-3 border-b border-slate-100 p-3 last:border-0 hover:bg-emerald-50/50">
                  <input type="checkbox" checked={selectedIds.includes(String(loan.id))} onChange={() => toggleLoan(loan.id)} className="h-4 w-4 accent-emerald-800" />
                  <span className="min-w-0 flex-1"><span className="block truncate text-sm font-bold text-slate-800">{loan.loan_number || `Loan ${loan.id}`} · {loan.customer_name || "Unknown customer"}</span><span className="block text-xs text-slate-500">{loan.customer_mobile || "—"} · {dateText(loan.loan_date)} · {moneyText(loan.principal_amount)}</span></span>
                </label>)}
        </div>
        <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-4">
          <p className="text-sm font-semibold text-slate-600">{selectedIds.length} loan{selectedIds.length === 1 ? "" : "s"} selected</p>
          <button type="button" disabled={selectedLoans.length === 0} onClick={() => setPreviewOpen(true)} className="rounded-lg bg-[#064A41] px-4 py-2.5 text-sm font-bold text-white disabled:cursor-not-allowed disabled:opacity-40">Print Preview</button>
        </footer>
      </div> : <div className="space-y-4 p-4 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <button type="button" onClick={() => setPreviewOpen(false)} className="rounded-lg border border-slate-200 px-3 py-2 text-sm font-bold text-slate-700">Back to selection</button>
          <p className="text-sm font-semibold text-slate-600">{selectedLoans.length} sticker{selectedLoans.length === 1 ? "" : "s"} · {paper === "a4" ? "A4" : "Thermal"} · {width} × {height} mm</p>
          <div className="flex gap-2">
            <button type="button" onClick={printStickers} className="inline-flex items-center gap-2 rounded-lg border border-emerald-800 px-3 py-2 text-sm font-bold text-emerald-900"><Printer size={16} /> Print Selected</button>
            <button type="button" disabled={exporting} onClick={downloadPdf} className="inline-flex items-center gap-2 rounded-lg bg-[#064A41] px-3 py-2 text-sm font-bold text-white disabled:opacity-50">{exporting ? <LoaderCircle className="animate-spin" size={16} /> : <Download size={16} />} Download PDF</button>
          </div>
        </div>
        <div ref={previewRef} className="loan-sticker-preview max-h-[60vh] overflow-auto rounded-xl border border-slate-200 bg-slate-100 p-4">
          <div className="loan-sticker-sheet" style={{ gridTemplateColumns: paper === "a4" ? `repeat(auto-fill, ${width}mm)` : `${width}mm`, gap: "2mm" }}>
            {selectedLoans.map(stickerMarkup)}
          </div>
        </div>
      </div>}
    </section>
  </div>;
}
