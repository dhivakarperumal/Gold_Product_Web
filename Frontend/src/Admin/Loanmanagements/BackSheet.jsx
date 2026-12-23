import { useEffect, useState } from "react";
import { FiArrowLeft, FiPrinter, FiRefreshCw, FiSettings } from "react-icons/fi";
import { Link } from "react-router-dom";
import { toast } from "react-hot-toast";
import { getReceiptSettings } from "../Pages/receiptSettings";

const EMPTY_CONDITIONS = [];

export default function BackSheet() {
  const [conditions, setConditions] = useState(EMPTY_CONDITIONS);
  const [logoUrl, setLogoUrl] = useState("");
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [refreshVersion, setRefreshVersion] = useState(0);

  useEffect(() => {
    let active = true;
    getReceiptSettings()
      .then((settings) => {
        if (!active) return;
        const savedConditions = Array.isArray(settings.loanConditions) ? settings.loanConditions : [];
        setLogoUrl(typeof settings.logoUrl === "string" ? settings.logoUrl.trim() : "");
        setConditions(savedConditions.filter((condition) => (
          condition
          && (String(condition.english || "").trim() || String(condition.tamil || "").trim())
        )));
        setLoadError("");
      })
      .catch((error) => {
        console.error("Failed to load loan terms for printing:", error);
        const message = error.response?.data?.message || error.message || "Could not load saved loan terms.";
        if (active) {
          setLoadError(message);
          toast.error(message);
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, [refreshVersion]);

  return (
    <main className="back-sheet-page mx-auto max-w-7xl space-y-5">
      <style>{`
        .back-sheet-paper {
          box-sizing: border-box;
          display: grid;
          grid-template-columns: repeat(2, minmax(0, 1fr));
          grid-template-rows: repeat(2, minmax(0, 1fr));
          width: min(100%, 210mm);
          aspect-ratio: 210 / 297;
          margin: 0 auto;
          padding: 4mm;
          background: #fff;
          box-shadow: 0 8px 30px rgb(15 23 42 / 12%);
        }
        .back-sheet-copy {
          box-sizing: border-box;
          position: relative;
          isolation: isolate;
          display: flex;
          min-width: 0;
          min-height: 0;
          flex-direction: column;
          padding: 3mm;
          border: 1px dashed #9aaec3;
          color: #17314f;
          overflow-wrap: anywhere;
        }
        .back-sheet-watermark {
          position: absolute;
          z-index: 0;
          top: 50%;
          left: 50%;
          width: 38mm;
          height: 38mm;
          transform: translate(-50%, -50%);
          object-fit: contain;
          opacity: 0.07;
          filter: grayscale(100%);
          pointer-events: none;
        }
        .back-sheet-copy > :not(.back-sheet-watermark) {
          position: relative;
          z-index: 1;
        }
        .back-sheet-copy-header {
          position: relative;
          display: flex;
          flex: none;
          min-height: 15mm;
          flex-direction: column;
          align-items: center;
          justify-content: center;
          padding: 4mm 1mm 2mm;
          border-bottom: 1px solid #c4d2e0;
          background: linear-gradient(180deg, #f8fafc 0%, #fff 100%);
          text-align: center;
        }
        .back-sheet-copy-label {
          position: absolute;
          top: 1mm;
          right: 1mm;
          margin: 0;
          padding: 0.6mm 1mm;
          border-radius: 1mm;
          background: #edf2f7;
          color: #52625e;
          font-size: 7px;
          font-weight: 700;
          line-height: 1.2;
        }
        .back-sheet-copy-title {
          margin: 0;
          color: #123f78;
          font-size: 11px;
          font-weight: 800;
          line-height: 1.2;
        }
        .back-sheet-copy-tamil-title {
          margin: 1mm 0 0;
          color: #123f78;
          font-size: 10px;
          font-weight: 700;
          line-height: 1.25;
        }
        .back-sheet-conditions {
          flex: 1;
          min-height: 0;
          list-style: decimal outside;
          margin: 2mm 0;
          padding: 2mm 2mm 2mm 7mm;
          border: 1px solid #d5dee8;
          border-left: 2px solid #c69741;
          border-radius: 2mm;
          font-size: 7px;
          line-height: 1.25;
        }
        .back-sheet-conditions li::marker {
          color: #123f78;
          font-weight: 700;
        }
        .back-sheet-conditions li {
          padding-left: 1mm;
        }
        .back-sheet-conditions li + li {
          margin-top: 1.5mm;
        }
        .back-sheet-note {
          flex: none;
          margin: 0 0 1.5mm;
          padding: 1.5mm 2mm;
          border: 1px solid #e8c36c;
          border-left: 2px solid #c69741;
          border-radius: 1.5mm;
          background: #fff8e6;
          color: #684b12;
          font-size: 7px;
          line-height: 1.3;
        }
        .back-sheet-note-title {
          margin: 0 0 0.6mm;
          font-weight: 800;
        }
        .back-sheet-note p {
          margin: 0;
          white-space: pre-wrap;
        }
        .back-sheet-english {
          margin: 0;
          white-space: pre-wrap;
        }
        .back-sheet-tamil {
          margin: 0.6mm 0 0;
          color: #34516e;
          white-space: pre-wrap;
        }
        .back-sheet-empty {
          color: #64748b;
          font-style: italic;
        }
        .back-sheet-acknowledgment {
          flex: none;
          margin: 0 0 1.5mm;
          padding: 1.5mm 2mm;
          border: 1px solid #d5dee8;
          border-left: 2px solid #c69741;
          border-radius: 1.5mm;
          background: rgb(248 250 252 / 78%);
          color: #17314f;
          font-size: 7px;
          line-height: 1.3;
        }
        .back-sheet-acknowledgment p {
          margin: 0;
          white-space: pre-wrap;
        }
        .back-sheet-ack-signature {
          display: flex;
          width: 42mm;
          max-width: 55%;
          flex-direction: column;
          align-items: stretch;
          gap: 1mm;
          margin: 1.5mm 0 0 auto !important;
          text-align: center;
          font-weight: 600;
        }
        .back-sheet-ack-signature-line {
          height: 3mm;
          border-bottom: 1px solid #8da9c5;
        }
        .back-sheet-signatures {
          display: grid;
          flex: none;
          grid-template-columns: 1fr 1fr;
          gap: 5mm;
          padding-top: 2mm;
          font-size: 6px;
          color: #52625e;
        }
        .back-sheet-signature-label {
          min-height: 7mm;
          border-bottom: 1px solid #8da9c5;
          padding-bottom: 1mm;
        }
        @media print {
          @page {
            size: A4 portrait;
            margin: 0;
          }
          html, body {
            width: 210mm !important;
            height: 297mm !important;
            margin: 0 !important;
            padding: 0 !important;
            background: #fff !important;
            overflow: visible !important;
            print-color-adjust: exact;
            -webkit-print-color-adjust: exact;
          }
          body * {
            visibility: hidden !important;
          }
          .back-sheet-page,
          .back-sheet-page * {
            visibility: visible !important;
          }
          .back-sheet-page {
            position: fixed !important;
            inset: 0 auto auto 0 !important;
            z-index: 99999 !important;
            display: block !important;
            width: 210mm !important;
            max-width: none !important;
            margin: 0 !important;
            padding: 0 !important;
          }
          .back-sheet-toolbar {
            display: none !important;
          }
          .back-sheet-paper {
            width: 210mm !important;
            height: 297mm !important;
            aspect-ratio: auto !important;
            margin: 0 !important;
            padding: 4mm !important;
            box-shadow: none !important;
            break-inside: avoid;
            page-break-inside: avoid;
          }
          .back-sheet-copy {
            padding: 2.5mm !important;
            break-inside: avoid;
            page-break-inside: avoid;
          }
          .back-sheet-copy-header {
            display: flex !important;
          }
        }
      `}</style>

      <header className="back-sheet-toolbar flex flex-wrap items-center justify-between gap-4 rounded-2xl bg-gradient-to-r from-[#003B3B] via-[#00594f] to-[#087568] px-5 py-5 text-white shadow-lg sm:px-7">
        <div>
          <Link to="/admin/settings" className="inline-flex items-center gap-2 text-sm font-semibold text-white/80 transition hover:text-white">
            <FiArrowLeft /> All Settings
          </Link>
          <p className="mt-3 text-xs font-bold uppercase tracking-[0.18em] text-emerald-200">Loan documents</p>
          <h1 className="mt-1 text-2xl font-black sm:text-3xl">Print Loan Sheet</h1>
          <p className="mt-2 text-sm text-white/75">Four cut-ready copies using the saved Loan Terms &amp; Conditions.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link to="/admin/settings/loan-terms" className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-white/40 bg-white/10 px-4 py-2.5 text-sm font-bold text-white transition hover:bg-white/20">
            <FiSettings /> Edit loan terms
          </Link>
          <button type="button" onClick={() => window.print()} disabled={loading || Boolean(loadError)} className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-white px-4 py-2.5 text-sm font-bold text-[#064A41] transition hover:bg-emerald-50 disabled:cursor-not-allowed disabled:opacity-50">
            <FiPrinter /> Print sheet
          </button>
        </div>
      </header>

      {loading ? (
        <p role="status" className="rounded-xl border border-slate-200 bg-white p-5 text-sm text-slate-600">Loading saved loan terms...</p>
      ) : loadError ? (
        <section role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50 p-5 text-sm text-rose-800">
          <p>{loadError}</p>
          <button type="button" onClick={() => {
            setLoading(true);
            setLoadError("");
            setRefreshVersion((current) => current + 1);
          }} className="inline-flex items-center gap-2 rounded-lg bg-white px-3 py-2 font-bold text-rose-800 shadow-sm">
            <FiRefreshCw /> Try again
          </button>
        </section>
      ) : (
        <>
          <p className="back-sheet-toolbar text-center text-sm text-slate-500">
            {conditions.length
              ? `${conditions.length} saved condition${conditions.length === 1 ? "" : "s"} · A4 portrait · 4 copies per sheet`
              : "No conditions are configured yet. Add them in Loan Terms & Conditions to include them here."}
          </p>
          <section className="back-sheet-paper" aria-label="Four-copy loan terms print preview">
            {[1, 2, 3, 4].map((copyNumber) => (
              <article className="back-sheet-copy" key={copyNumber}>
                {logoUrl && <img className="back-sheet-watermark" src={logoUrl} alt="" aria-hidden="true" />}
                <header className="back-sheet-copy-header">
                  <p className="back-sheet-copy-label">TERM COPY {copyNumber}</p>
                  <h2 className="back-sheet-copy-title">Loan terms &amp; conditions</h2>
                  <p className="back-sheet-copy-tamil-title" lang="ta">கடன் விதிமுறைகள் மற்றும் நிபந்தனைகள்</p>
                </header>
                {conditions.length ? (
                  <ol className="back-sheet-conditions">
                    {conditions.map((condition, index) => (
                      <li key={`${copyNumber}-${index}`}>
                        {condition.english && <p className="back-sheet-english">{condition.english}</p>}
                        {condition.tamil && <p lang="ta" className="back-sheet-tamil">{condition.tamil}</p>}
                      </li>
                    ))}
                  </ol>
                ) : (
                  <p className="back-sheet-conditions back-sheet-empty">No loan conditions configured.</p>
                )}
                <aside className="back-sheet-note" aria-label="குறிப்பு">
                  <p lang="ta" className="back-sheet-note-title">குறிப்பு</p>
                  <p lang="ta">மூன்று மாதங்களுக்கு ஒருமுறை வட்டி கட்ட வேண்டும்.</p>
                  <p lang="ta">ரூபாய் பேங்க் மூலம் (G-Pay &amp; PhonePay) பணப்பரிவர்த்தனை செய்ய இயலாது.</p>
                </aside>
                <section className="back-sheet-acknowledgment" aria-label="Borrower acknowledgment">
                  <p lang="ta">இதில் கண்ட அசல் வட்டி தொகையை செலுத்தி மேற் கொண்ட அடகு பொருளைப் மீண்டும் பெற்றுக் கொண்டேன்.</p>
                  <div lang="ta" className="back-sheet-ack-signature">
                    <span>கையெழுத்து</span>
                    <span className="back-sheet-ack-signature-line" aria-hidden="true" />
                  </div>
                </section>
                <footer className="back-sheet-signatures">
                  <div className="back-sheet-signature-label">
                    Borrower signature / thumb impression
                    <p lang="ta" className="mt-1">கடன் பெறுபவர் கையொப்பம் / கைரேகை</p>
                  </div>
                  <div className="back-sheet-signature-label">
                    Authorized representative
                    <p lang="ta" className="mt-1">அங்கீகரிக்கப்பட்ட பிரதிநிதி</p>
                  </div>
                </footer>
              </article>
            ))}
          </section>
        </>
      )}
    </main>
  );
}
