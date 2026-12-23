import { toast } from "react-hot-toast";
import api, { getPrivateFile } from "../../api";
import { formatCurrency as money } from "../../utils/currency";
import { printHtmlDocument } from "../printerAgent";
import { getReceiptSettings } from "../Pages/receiptSettings";
import { getLoanPrintWeights } from "./loanWeights";
import { amountInWords } from "./loanAmountWords";

const SHOP_NAME = "Sri Golds";
const SHOP_ADDRESS = "No.58 Vaitheeshwaran Nagar, Tirupattur - 635653";
const SHOP_PHONE = "9659133504";

const escapeHtml = (value) => String(value ?? "—")
  .replaceAll("&", "&amp;")
  .replaceAll("<", "&lt;")
  .replaceAll(">", "&gt;")
  .replaceAll('"', "&quot;")
  .replaceAll("'", "&#39;");

const dateText = (value) => {
  if (!value) return "—";
  const text = String(value);
  const date = /^\d{4}-\d{2}-\d{2}/.test(text)
    ? new Date(`${text.slice(0, 10)}T00:00:00`)
    : new Date(value);
  return Number.isNaN(date.valueOf()) ? escapeHtml(value) : date.toLocaleDateString("en-IN");
};

const rateText = (value) => {
  if (value == null || value === "") return "—";
  const rate = Number(value);
  return Number.isFinite(rate) ? rate.toFixed(2) : "—";
};

function translated(english, tamil) {
  return `<span class="translation-en">${escapeHtml(english)}</span><span class="translation-ta" lang="ta">${escapeHtml(tamil)}</span>`;
}

function receiptLogoUrl(reference) {
  if (!reference) return "";
  if (/^data:image\/(?:png|jpeg|webp);base64,/i.test(reference)) return reference;
  const url = new URL(reference, window.location.origin);
  if (!["http:", "https:"].includes(url.protocol)) {
    throw new Error("Receipt logo URL must use HTTP or HTTPS.");
  }
  return url.href;
}

async function prepareLoanImage(loan) {
  if (!loan.gold_image_url) return loan;
  if (typeof loan.gold_image_url === "string" && loan.gold_image_url.startsWith("data:image/")) {
    return { ...loan, gold_image_data_url: loan.gold_image_url };
  }

  try {
    const imageBlob = typeof Blob !== "undefined" && loan.gold_image_url instanceof Blob
      ? loan.gold_image_url
      : (await getPrivateFile(loan.gold_image_url, { responseType: "blob" })).data;
    if (!imageBlob.type.startsWith("image/")) {
      throw new Error("The pledged gold attachment is not a supported image.");
    }
    return {
      ...loan,
      gold_image_data_url: await blobToDataUrl(imageBlob)
    };
  } catch (error) {
    console.error("Could not load the pledged gold image for printing:", error);
    toast.error("The pledged gold image could not be loaded; printing will continue without it.");
    return { ...loan, gold_image_data_url: "" };
  }
}

function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error("The pledged gold image could not be prepared for printing."));
    reader.readAsDataURL(blob);
  });
}

function parsePledgedProducts(value) {
  if (Array.isArray(value)) return value;
  if (typeof value !== "string" || !value.trim()) return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function createDocument(loan, settings) {
  const unit = loan.rate_unit === "carat" ? "ct" : "g";
  const { net_gold_weight: netWeight } = getLoanPrintWeights(loan);
  const shopName = escapeHtml(settings.shopName || SHOP_NAME);
  const shopAddress = escapeHtml(settings.address || SHOP_ADDRESS);
  const shopPhone = escapeHtml(settings.phone || SHOP_PHONE);
  const shopEmail = escapeHtml(settings.email || "");
  const shopGstNumber = escapeHtml(settings.gstNumber || "");
  const shopLicenseNumber = escapeHtml(settings.licenseNumber || "");
  const shopLogo = receiptLogoUrl(settings.logoUrl || "");
  const loanNumber = escapeHtml(loan.loan_number || "—");
  const billNumber = escapeHtml(loan.manual_bill_no || loan.manual_bill_number || "—");
  const customerName = escapeHtml(loan.customer_name || "—");
  const customerAddress = [
    loan.customer_address,
    loan.customer_city,
    loan.customer_district,
    loan.customer_state,
    loan.customer_pincode
  ].filter(Boolean).join(", ");
  const pledgedProducts = parsePledgedProducts(loan.pledged_products);
  const pledgedItems = pledgedProducts
    .map((product) => {
      const name = String(product?.product_name || "").trim();
      if (!name) return "";
      const metal = String(product?.metal_type || loan.metal_type || "Gold").trim();
      const purity = String(product?.gold_purity || loan.gold_purity || "—").trim();
      return `<li><strong>${escapeHtml(name)}</strong> <span>(${escapeHtml(metal)} · ${escapeHtml(purity)})</span></li>`;
    })
    .filter(Boolean);
  if (!pledgedItems.length) {
    const name = String(loan.jewellery_type || "").trim() || "—";
    pledgedItems.push(`<li><strong>${escapeHtml(name)}</strong> <span>(${escapeHtml(loan.metal_type || "Gold")} · ${escapeHtml(loan.gold_purity || "—")})</span></li>`);
  }
  const weight = Number(netWeight);
  const netWeightText = Number.isFinite(weight) ? `${weight.toFixed(2)} ${unit}` : "—";
  const loanAmountWords = amountInWords(loan.principal_amount);
  const loanAmount = escapeHtml(money(loan.principal_amount));
  const maturityDate = dateText(loan.maturity_date);
  const interestFrequency = String(loan.interest_frequency || "").replaceAll("_", " ").toLowerCase();
  const interestRate = `${rateText(loan.interest_rate)}%${interestFrequency ? ` / ${escapeHtml(interestFrequency)}` : ""}`;
  const firstMonthCollected = Boolean(Number(loan.waive_first_month_interest));
  const numberedRow = (number, englishLabel, tamilLabel, valueMarkup, extraClass = "") => `
    <section class="record-row ${extraClass}">
      <div class="record-label">
        <span class="row-number">${number}.</span>
        <span class="bilingual-label">${translated(englishLabel, tamilLabel)}</span>
      </div>
      <span class="record-divider" aria-hidden="true"></span>
      <div class="record-value">${valueMarkup}</div>
    </section>
  `;

  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>Gold Loan Receipt - ${loanNumber}</title>
  <style>
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 18px;
      color: #17314f;
      font: 11px/1.35 Arial, "Nirmala UI", "Latha", "Noto Sans Tamil", sans-serif;
      background: #eef2f8;
    }
    .toolbar {
      display: flex;
      justify-content: center;
      align-items: center;
      gap: 10px;
      margin: 0 auto 14px;
    }
    .toolbar button, .toolbar select {
      border: 1px solid #bdcbd9;
      border-radius: 6px;
      padding: 8px 12px;
      background: #fff;
      color: #17314f;
      font: inherit;
    }
    .toolbar button {
      border-color: #123f78;
      background: #123f78;
      color: #fff;
      font-weight: 700;
      cursor: pointer;
    }
    .toolbar button.secondary { border-color: #52625e; background: #52625e; }
    .page {
      position: relative;
      isolation: isolate;
      display: flex;
      width: 100%;
      max-width: 210mm;
      min-height: 280mm;
      flex-direction: column;
      gap: 3mm;
      margin: 0 auto;
      padding: 6mm;
      overflow: hidden;
      border: 1px solid #9db4ca;
      outline: 1px solid #d5dee8;
      outline-offset: -4px;
      background: #fff;
      box-shadow: 0 8px 28px #17314f20;
      break-inside: avoid;
      page-break-inside: avoid;
    }
    .page-watermark {
      position: absolute;
      z-index: 0;
      top: 50%;
      left: 50%;
      width: 100mm;
      height: 100mm;
      max-width: 75%;
      object-fit: contain;
      transform: translate(-50%, -50%);
      opacity: .12;
      pointer-events: none;
      user-select: none;
    }
    .page > :not(.page-watermark) { position: relative; z-index: 1; }
    .shop-header {
      flex: none;
      padding-bottom: 3mm;
      border-bottom: 1px solid #b6c8d9;
      text-align: center;
    }
    .shop-header-row {
      display: grid;
      grid-template-columns: minmax(0, 1fr) 30mm minmax(0, 1fr);
      align-items: center;
      gap: 3mm;
      margin-bottom: 1.5mm;
    }
    .brand-logo {
      display: block;
      width: 30mm;
      height: 30mm;
      margin: 0 auto;
      object-fit: contain;
    }
    .brand-name {
      margin: 0;
      color: #173f73;
      font: 700 24px Georgia, "Nirmala UI", "Latha", serif;
    }
    .shop-contact {
      margin: 1mm 0 0;
      color: #52625e;
      font-size: 10px;
      line-height: 1.3;
    }
    .shop-license { font-weight: 700; }
    .reference-cell {
      min-width: 0;
      width: fit-content;
      max-width: 100%;
      padding: 1mm 1.5mm;
      border: 2px solid #c69741;
      border-radius: 1.5mm;
      background: #fff8e6;
      text-align: left;
    }
    .reference-cell-right { justify-self: end; text-align: right; }
    .reference-label { color: #123f78; font-size: 16px; font-weight: 800; }
    .reference-label .translation-en, .reference-label .translation-ta { display: block; }
    .reference-value {
      margin-top: 1mm;
      color: #c62828;
      font-size: 24px;
      font-weight: 800;
      overflow-wrap: anywhere;
    }
    .summary-row {
      display: grid;
      flex: none;
      grid-template-columns: minmax(0, 1fr) auto;
      align-items: center;
      gap: 4mm;
      padding: 2.5mm 1mm;
      border-bottom: 1px solid #d5dee8;
    }
    .summary-label { color: #52625e; font-size: 12px; font-weight: 700; }
    .summary-label .translation-en, .summary-label .translation-ta { display: block; }
    .summary-value { color: #c62828; font-size: 16px; font-weight: 800; text-align: right; }
    .amount-row {
      align-items: start;
      border: 1px solid #e8c36c;
      border-bottom: 2px solid #17508d;
      border-radius: 2mm;
      background: #fff8e6;
    }
    .amount-value { color: #c62828; font-size: 20px; }
    .amount-words {
      margin-top: 1mm;
      color: #52625e;
      font-size: 10px;
      font-weight: 500;
      line-height: 1.35;
    }
    .amount-words .translation-en, .amount-words .translation-ta { display: block; }
    .receipt-title {
      flex: none;
      padding: 2mm 3mm;
      border-radius: 2mm;
      background: linear-gradient(90deg, #064a41, #008577);
      color: #fff;
      text-align: center;
    }
    .receipt-title-en { margin-top: .5mm; font-size: 10px; font-weight: 700; letter-spacing: .08em; }
    .receipt-title-ta { font-size: 16px; font-weight: 800; }
    .record-list {
      display: flex;
      flex: 1;
      min-height: 0;
      flex-direction: column;
      overflow: hidden;
      border: 1px solid #b6c8d9;
      border-radius: 2mm;
      background: rgb(248 250 252 / 94%);
    }
    .record-row {
      display: grid;
      flex: 1;
      grid-template-columns: 42% 2px minmax(0, 1fr);
      align-items: center;
      gap: 2mm;
      min-height: 16mm;
      padding: 2mm 2.5mm;
      border-bottom: 1.5px solid #b6c8d9;
      break-inside: avoid;
      page-break-inside: avoid;
    }
    .record-row:last-child { border-bottom: 0; }
    .record-label { display: flex; min-width: 0; align-items: flex-start; gap: 2mm; }
    .record-divider { align-self: stretch; margin: -2mm 0; background: #b6c8d9; }
    .row-number {
      display: inline-flex;
      width: 6mm;
      height: 6mm;
      flex: 0 0 6mm;
      align-items: center;
      justify-content: center;
      border: 1px solid #c8dced;
      border-radius: 1.2mm;
      background: #eaf3fb;
      color: #17508d;
      font-size: 11px;
      font-weight: 800;
      line-height: 1;
    }
    .bilingual-label { min-width: 0; color: #17508d; font-size: 12px; font-weight: 800; }
    .bilingual-label .translation-en, .bilingual-label .translation-ta { display: block; }
    .bilingual-label .translation-ta { margin-top: .5mm; font-weight: 600; }
    .record-value { min-width: 0; color: #27394d; font-size: 15px; font-weight: 700; overflow-wrap: anywhere; }
    .value-secondary { margin-top: .5mm; color: #52625e; font-size: 12px; font-weight: 500; }
    .pledged-value { display: flex; align-items: flex-start; justify-content: space-between; gap: 3mm; }
    .pledged-items { min-width: 0; margin: 0; padding: 0; list-style: none; }
    .pledged-items li + li { margin-top: .8mm; }
    .pledged-items strong { font-size: 12px; }
    .pledged-items span { font-size: 10px; font-weight: 600; }
    .net-weight {
      flex: 0 0 auto;
      padding: 1mm 1.5mm;
      border: 1px solid #e8c36c;
      border-radius: 1mm;
      background: #fff8e6;
      white-space: nowrap;
      font-size: 16px;
    }
    .value-highlight { color: #c62828; font-size: 18px; font-weight: 800; }
    .interest-status { color: #16834a; font-size: 12px; font-weight: 700; }
    .signatures {
      display: grid;
      flex: none;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 3mm;
      margin-top: auto;
      padding-top: 2mm;
    }
    .signature {
      display: flex;
      min-height: 18mm;
      flex-direction: column;
      justify-content: flex-end;
      padding: 2mm 3mm;
      border: 1px solid #cbd8e5;
      border-radius: 1.5mm;
      color: #52625e;
      text-align: center;
    }
    .signature-line { height: 6mm; border-bottom: 1px solid #8da9c5; }
    .signature-label { margin-top: 1mm; font-size: 11px; font-weight: 600; }
    .signature-label .translation-en, .signature-label .translation-ta { display: block; }
    .translation-ta { color: #52625e; }
    body.tamil .translation-en { display: none !important; }
    body.english .translation-ta { display: none !important; }
    @page { size: 210mm 297mm; margin: 0; }
    @media print {
      html, body {
        width: 210mm;
        height: 297mm;
        margin: 0;
        padding: 0;
        overflow: hidden;
        background: #fff;
        print-color-adjust: exact;
        -webkit-print-color-adjust: exact;
      }
      .toolbar { display: none !important; }
      .page {
        box-sizing: border-box;
        width: 202mm;
        height: 289mm;
        min-height: 289mm;
        max-width: none;
        margin: 4mm;
        padding: 5mm;
        border: 1px solid #9db4ca;
        outline-offset: -4px;
        box-shadow: none;
        transform: scale(.5);
        transform-origin: top left;
      }
    }
    @media screen and (max-width: 650px) {
      body { padding: 8px; }
      .page { min-height: 0; padding: 12px; }
      .record-row { grid-template-columns: 40% minmax(0, 1fr); }
      .brand-name { font-size: 20px; }
      .record-value { font-size: 11px; }
    }
  </style>
</head>
<body>
  <div class="toolbar">
    <label for="print-language">Language / மொழி</label>
    <select id="print-language" aria-label="Print language" onchange="document.body.classList.toggle('tamil', this.value === 'ta'); document.body.classList.toggle('english', this.value === 'en'); document.documentElement.lang = this.value === 'ta' ? 'ta' : 'en'">
      <option value="both" selected>English + தமிழ்</option>
      <option value="en">English</option>
      <option value="ta">தமிழ்</option>
    </select>
    <button type="button" onclick="window.print()">Print / Download PDF</button>
    <button type="button" class="secondary" onclick="window.close()">Close</button>
  </div>
  <article class="page">
    ${shopLogo ? `<img class="page-watermark" src="${escapeHtml(shopLogo)}" alt="" aria-hidden="true">` : ""}
    <header class="shop-header">
      <div class="shop-header-row">
        <div class="reference-cell">
          <div class="reference-label">${translated("Loan No", "கடன் எண்")}</div>
          <div class="reference-value">${loanNumber}</div>
        </div>
      ${shopLogo ? `<img class="brand-logo" src="${escapeHtml(shopLogo)}" alt="${shopName} logo">` : ""}
        <div class="reference-cell reference-cell-right">
          <div class="reference-label">${translated("Bill No", "ரசீது எண்")}</div>
          <div class="reference-value">${billNumber}</div>
        </div>
      </div>
      <h1 class="brand-name">${shopName}</h1>
      ${shopAddress ? `<p class="shop-contact">${shopAddress}</p>` : ""}
      ${shopPhone ? `<p class="shop-contact">${translated("Phone:", "தொலைபேசி:")} ${shopPhone}</p>` : ""}
      ${shopEmail || shopGstNumber ? `<p class="shop-contact">${[shopEmail, shopGstNumber && `GSTIN: ${shopGstNumber}`].filter(Boolean).join(" · ")}</p>` : ""}
      ${shopLicenseNumber ? `<p class="shop-contact shop-license">License Number: ${shopLicenseNumber}</p>` : ""}
    </header>

    <div class="receipt-title">
      <div class="receipt-title-ta" lang="ta">அடகு சீட்டு</div>
      <div class="receipt-title-en">GOLD LOAN PLEDGE RECEIPT</div>
    </div>

    <div class="summary-row">
      <div class="summary-label">${translated("Loan date", "அடகு வைத்த தேதி")}</div>
      <div class="summary-value">${dateText(loan.loan_date)}</div>
    </div>
    <div class="summary-row amount-row">
      <div class="summary-label">${translated("Loan amount", "கடன் தொகை")}</div>
      <div>
        <div class="summary-value amount-value">${loanAmount}</div>
        <div class="amount-words">${translated(loanAmountWords.english, loanAmountWords.tamil)}</div>
      </div>
    </div>

    <div class="record-list">
      ${numberedRow(1, "Customer name & address", "வாடிக்கையாளர் பெயர் மற்றும் முகவரி", `
        <div>${customerName}</div>
        ${customerAddress ? `<div class="value-secondary">${escapeHtml(customerAddress)}</div>` : ""}
      `)}
      ${numberedRow(2, "Phone number", "தொலைபேசி எண்", escapeHtml(loan.customer_mobile || "—"))}
      ${numberedRow(3, "Pledged item details", "அடகு வைத்த நகைகளின் விவரம்", `
        <div class="pledged-value">
          <ul class="pledged-items">${pledgedItems.join("")}</ul>
          <strong class="net-weight">${escapeHtml(netWeightText)}</strong>
        </div>
      `, "pledged-row")}
      ${numberedRow(4, "Gold Valuation (₹)", "தங்க மதிப்பு (₹)", `<span class="value-highlight">${escapeHtml(money(loan.gold_valuation))}</span>`)}
      ${numberedRow(5, "Interest rate", "வட்டி விகிதம்", escapeHtml(interestRate))}
      ${numberedRow(6, "First-month interest", "முதல் மாத வட்டி", `<span class="interest-status">${translated(
        firstMonthCollected ? "Collected" : "Not collected",
        firstMonthCollected ? "முதல் மாத வட்டி வசூலிக்கப்பட்டது" : "முதல் மாத வட்டி வசூலிக்கப்படவில்லை"
      )}</span>`)}
      ${numberedRow(7, "Due date", "செலுத்த வேண்டிய தேதி", escapeHtml(maturityDate))}
    </div>

    <footer class="signatures">
      <div class="signature">
        <span class="signature-line"></span>
        <span class="signature-label">${translated("Borrower signature / thumb impression", "கடன் பெறுபவர் கையொப்பம் / விரல் ரேகை")}</span>
      </div>
      <div class="signature">
        <span class="signature-line"></span>
        <span class="signature-label">${translated("Authorized representative", "அங்கீகரிக்கப்பட்ட பிரதிநிதி")}</span>
      </div>
    </footer>
  </article>
</body>
</html>`;
  return html;
}

export async function printLoanAgreement(loanId) {
  const printWindow = window.open("", "_blank");
  if (!printWindow) {
    toast.error("Allow pop-ups for this site to print or download the loan document.");
    return;
  }

  showLoading(printWindow);

  try {
    const [{ data: loan }, receiptSettings] = await Promise.all([
      api.get(`/loans/${loanId}`),
      getReceiptSettings()
    ]);
    if (!loan || !loan.id) throw new Error("The server returned invalid loan details.");
    await showPrintDocument(printWindow, await prepareLoanImage(loan), receiptSettings);
  } catch (error) {
    console.error("Failed to prepare loan document:", error);
    printWindow.close();
    toast.error(error.response?.data?.message || error.message || "Could not prepare the loan document.");
  }
}

function showLoading(printWindow) {
  printWindow.document.write("<!doctype html><title>Loading loan document</title><p style='font:16px Arial;padding:24px'>Loading loan document...</p>");
  printWindow.document.close();
}

function waitForPrintImage(image) {
  return new Promise((resolve) => {
    if (image.complete) {
      resolve(image.naturalWidth > 0);
      return;
    }

    let timeoutId;
    const finish = (loaded) => {
      window.clearTimeout(timeoutId);
      image.removeEventListener("load", handleLoad);
      image.removeEventListener("error", handleError);
      resolve(loaded);
    };
    const handleLoad = () => finish(true);
    const handleError = () => finish(false);

    image.addEventListener("load", handleLoad, { once: true });
    image.addEventListener("error", handleError, { once: true });
    timeoutId = window.setTimeout(() => finish(false), 5000);
  });
}

async function showPrintDocument(printWindow, loan, receiptSettings) {
  if (printWindow.closed) return;
  let documentHtml;
  try {
    documentHtml = createDocument(loan, receiptSettings);
    const routed = await printHtmlDocument(documentHtml, {
      context: "loan",
      title: `Loan receipt ${loan.loan_number || ""}`
    });
    if (routed) {
      printWindow.close();
      return;
    }
  } catch (error) {
    printWindow.close();
    toast.error(error.response?.data?.message || error.message || "Could not print the loan document.");
    return;
  }

  printWindow.document.open();
  printWindow.document.write(documentHtml);
  printWindow.document.close();
  const printWhenReady = () => {
    if (printWindow.closed) return;
    printWindow.focus();
    printWindow.print();
  };
  const images = Array.from(printWindow.document.images);
  Promise.all(images.map(waitForPrintImage)).then((imageResults) => {
    const failedImages = images.filter((_, index) => !imageResults[index]);
    failedImages.forEach((image) => image.remove());
    if (failedImages.length) {
      toast.error("A document image could not be loaded; continuing to print without it.");
    }
    window.setTimeout(printWhenReady, 100);
  });
}

export async function printLoanDraft(loan) {
  const printWindow = window.open("", "_blank");
  if (!printWindow) {
    toast.error("Allow pop-ups for this site to print or download the loan document.");
    return;
  }

  showLoading(printWindow);
  try {
    const receiptSettings = await getReceiptSettings();
    await showPrintDocument(printWindow, await prepareLoanImage(loan), receiptSettings);
  } catch (error) {
    console.error("Failed to prepare pledged gold image:", error);
    printWindow.close();
    toast.error(error.response?.data?.message || error.message || "Could not load the pledged gold image.");
  }
}
