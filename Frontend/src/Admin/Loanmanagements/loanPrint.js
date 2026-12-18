import { toast } from "react-hot-toast";
import api, { getPrivateFile } from "../../api";
import { formatCurrency as money } from "../../utils/currency";
import { printHtmlDocument } from "../printerAgent";
import { getReceiptSettings } from "../Pages/receiptSettings";
import { getLoanPrintWeights } from "./loanWeights";

const SHOP_NAME = "Sri Golds";
const SHOP_ADDRESS = "No.58 Vaitheeshwaran Nagar, Tirupattur - 635653";
const SHOP_PHONE = "9659133504";
const TAMIL_LABELS = {
  "Fixed Interest Amount": "நிலையான வட்டி தொகை",
  "Custom Interest Period": "தனிப்பயன் வட்டி காலம்",
  "Compounding Frequency": "கூட்டு வட்டி இடைவெளி",
  "Grace Period": "சலுகைக் காலம்",
  "Interest-Free Period": "வட்டியில்லா காலம்",
  "Late Payment Rate": "தாமதக் கட்டண வட்டி விகிதம்",
  "Minimum Interest": "குறைந்தபட்ச வட்டி",
  "Maximum Interest": "அதிகபட்ச வட்டி",
  "Customer name": "வாடிக்கையாளர் பெயர்",
  "Customer ID": "வாடிக்கையாளர் எண்",
  "Mobile number": "கைபேசி எண்",
  "Alternate mobile": "மாற்று கைபேசி எண்",
  Email: "மின்னஞ்சல்",
  "Date of birth": "பிறந்த தேதி",
  Gender: "பாலினம்",
  Occupation: "தொழில்",
  "Manual bill number": "கைமுறை பில் எண்",
  "Investor shop": "முதலீட்டாளர் கடை",
  "KYC status": "KYC நிலை",
  Address: "முகவரி",
  "Guarantor name": "உத்தரவாததாரர் பெயர்",
  "Guarantor mobile": "உத்தரவாததாரர் கைபேசி எண்",
  "Guarantor email": "உத்தரவாததாரர் மின்னஞ்சல்",
  "Guarantor relationship": "உத்தரவாததாரருடனான உறவு",
  "Guarantor address": "உத்தரவாததாரர் முகவரி",
  "Jewellery type": "நகை வகை",
  Metal: "உலோகம்",
  "Purity / quality": "தூய்மை / தரம்",
  "Gross weight": "மொத்த எடை",
  "Stone weight": "கல் எடை",
  "Net weight": "நிகர எடை",
  "Rate snapshot": "பதிவு செய்யப்பட்ட விலை",
  "Rate effective date": "விலை அமலான தேதி",
  "Pledged gold image": "அடகு நகை படம்",
  "Pledged photo": "அடகு நகை படம்",
  "Principal amount": "கடன் அசல் தொகை",
  "Loan amount in words": "கடன் தொகை எழுத்துகளில்",
  "Interest method": "வட்டி முறை",
  "Interest rate": "வட்டி விகிதம்",
  "Calculation start date": "கணக்கீடு தொடங்கும் தேதி",
  "First-month interest": "முதல் மாத வட்டி",
  "First-month interest status": "முதல் மாத வட்டி நிலை",
  "Day-count convention": "நாள் கணக்கீட்டு முறை",
  "Payment frequency": "செலுத்தும் இடைவெளி",
  "Initial loan term": "ஆரம்ப கடன் காலம்",
  "Loan date": "கடன் தேதி",
  "Maturity date": "முதிர்வு தேதி",
  "Processing fee": "செயலாக்கக் கட்டணம்",
  "Other authorized charges": "பிற அங்கீகரிக்கப்பட்ட கட்டணங்கள்",
  Notes: "குறிப்புகள்",
  "Late-payment terms": "தாமதக் கட்டண விதிமுறைகள்",
  "15-month review date": "15 மாத மதிப்பாய்வு தேதி",
  "Review process": "மதிப்பாய்வு நடைமுறை"
};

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

const titleCase = (value) => String(value || "—")
  .replaceAll("_", " ")
  .replace(/\b\w/g, (character) => character.toUpperCase());

const tamilFrequency = (value) => ({
  daily: "தினசரி",
  weekly: "வாரந்தோறும்",
  monthly: "மாதந்தோறும்",
  quarterly: "காலாண்டுக்கு ஒருமுறை",
  half_yearly: "அரையாண்டுக்கு ஒருமுறை",
  yearly: "ஆண்டுதோறும்",
  custom_period: "தனிப்பயன் காலம்",
  bullet: "முதிர்வில் ஒருமுறை"
}[String(value || "").toLowerCase()] || titleCase(value));

const tamilLoanStatus = (value) => ({
  active: "செயலில்",
  inactive: "செயலற்றது",
  suspended: "இடைநிறுத்தப்பட்டது",
  completed: "முடிக்கப்பட்டது"
}[String(value || "").toLowerCase()] || titleCase(value));

const rateText = (value) => {
  if (value == null || value === "") return "—";
  const rate = Number(value);
  return Number.isFinite(rate) ? rate.toFixed(2) : "—";
};

const ENGLISH_UNITS = [
  "Zero", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine",
  "Ten", "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen"
];
const ENGLISH_TENS = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];
const ENGLISH_INDIAN_SCALES = ["Thousand", "Lakh", "Crore", "Arab", "Kharab", "Neel", "Padma", "Shankh"];
const TAMIL_UNDER_TWENTY = [
  "பூஜ்ஜியம்", "ஒன்று", "இரண்டு", "மூன்று", "நான்கு", "ஐந்து", "ஆறு", "ஏழு", "எட்டு", "ஒன்பது",
  "பத்து", "பதினொன்று", "பன்னிரண்டு", "பதின்மூன்று", "பதினான்கு", "பதினைந்து", "பதினாறு", "பதினேழு", "பதினெட்டு", "பத்தொன்பது"
];
const TAMIL_TENS = ["", "", "இருபது", "முப்பது", "நாற்பது", "ஐம்பது", "அறுபது", "எழுபது", "எண்பது", "தொண்ணூறு"];
const TAMIL_TENS_PREFIXES = ["", "", "இருப", "முப்ப", "நாற்ப", "ஐம்ப", "அறுப", "எழுப", "எண்ப", "தொண்ணூ"];
const TAMIL_TENS_SUFFIXES = ["", "த்தொன்று", "த்திரண்டு", "த்திமூன்று", "த்திநான்கு", "த்தைந்து", "த்தாறு", "த்தேழு", "த்தெட்டு", "த்தொன்பது"];
const TAMIL_NINETIES_SUFFIXES = ["", "ற்றொன்று", "ற்றிரண்டு", "ற்றிமூன்று", "ற்றிநான்கு", "ற்றைந்து", "ற்றாறு", "ற்றேழு", "ற்றெட்டு", "ற்றொன்பது"];
const TAMIL_HUNDREDS = ["", "நூறு", "இருநூறு", "முந்நூறு", "நானூறு", "ஐநூறு", "அறுநூறு", "எழுநூறு", "எண்ணூறு", "தொள்ளாயிரம்"];
const TAMIL_HUNDREDS_PREFIXES = ["", "நூற்று", "இருநூற்று", "முந்நூற்று", "நானூற்று", "ஐநூற்று", "அறுநூற்று", "எழுநூற்று", "எண்ணூற்று", "தொள்ளாயிரத்து"];
const TAMIL_INDIAN_SCALES = ["ஆயிரம்", "லட்சம்", "கோடி", "அரபு", "கராப்", "நீலம்", "பத்மம்", "சங்கு"];

function englishUnderThousand(value) {
  if (value < 20) return ENGLISH_UNITS[value];
  if (value < 100) {
    const remainder = value % 10;
    return `${ENGLISH_TENS[Math.floor(value / 10)]}${remainder ? `-${ENGLISH_UNITS[remainder]}` : ""}`;
  }
  const remainder = value % 100;
  return `${ENGLISH_UNITS[Math.floor(value / 100)]} Hundred${remainder ? ` ${englishUnderThousand(remainder)}` : ""}`;
}

function tamilUnderHundred(value) {
  if (value < 20) return TAMIL_UNDER_TWENTY[value];
  const tens = Math.floor(value / 10);
  const units = value % 10;
  if (!units) return TAMIL_TENS[tens];
  const suffixes = tens === 9 ? TAMIL_NINETIES_SUFFIXES : TAMIL_TENS_SUFFIXES;
  return `${TAMIL_TENS_PREFIXES[tens]}${suffixes[units]}`;
}

function tamilUnderThousand(value) {
  if (value < 100) return tamilUnderHundred(value);
  const hundreds = Math.floor(value / 100);
  const remainder = value % 100;
  return remainder
    ? `${TAMIL_HUNDREDS_PREFIXES[hundreds]} ${tamilUnderHundred(remainder)}`
    : TAMIL_HUNDREDS[hundreds];
}

function indianNumberGroups(value) {
  const groups = [{ value: value % 1000, scale: "", tamilScale: "" }];
  let remainder = Math.floor(value / 1000);
  ENGLISH_INDIAN_SCALES.forEach((scale, index) => {
    groups.push({ value: remainder % 100, scale, tamilScale: TAMIL_INDIAN_SCALES[index] });
    remainder = Math.floor(remainder / 100);
  });
  if (remainder > 0) return null;
  return groups.filter((group) => group.value > 0).reverse();
}

function amountInWords(value) {
  const amount = Number(value);
  const totalPaise = Math.round(amount * 100);
  if (!Number.isFinite(amount) || amount < 0 || !Number.isSafeInteger(totalPaise)) {
    return { english: "—", tamil: "—" };
  }

  const rupees = Math.floor(totalPaise / 100);
  const paise = totalPaise % 100;
  const groups = indianNumberGroups(rupees);
  if (!groups) return { english: "—", tamil: "—" };

  const englishRupees = groups.length
    ? groups.map(({ value: groupValue, scale }) => `${englishUnderThousand(groupValue)}${scale ? ` ${scale}` : ""}`).join(" ")
    : "Zero";
  const tamilRupees = groups.length
    ? groups.map(({ value: groupValue, scale, tamilScale }) => `${groupValue === 1 ? "ஒரு" : tamilUnderThousand(groupValue)}${scale ? ` ${tamilScale}` : ""}`).join(", ")
    : "பூஜ்ஜியம்";
  const english = `Rupees ${englishRupees}${paise ? ` and ${englishUnderThousand(paise)} Paise` : ""} Only`;
  const tamil = `${tamilRupees} ரூபாய்${paise ? ` மற்றும் ${tamilUnderThousand(paise)} பைசா` : ""} மட்டும்`;

  return { english, tamil };
}

function detail(label, value, tamilValue, className = "") {
  const tamilLabel = TAMIL_LABELS[label] || label;
  const valueMarkup = tamilValue == null
    ? escapeHtml(value)
    : `<span class="translation-en">${escapeHtml(value)}</span><span class="translation-ta">${escapeHtml(tamilValue)}</span>`;
  return `<div class="detail ${className}"><span class="detail-label"><span class="translation-en">${escapeHtml(label)}</span><span class="translation-ta">${escapeHtml(tamilLabel)}</span></span><strong>${valueMarkup}</strong></div>`;
}

function translated(english, tamil) {
  return `<span class="translation-en">${escapeHtml(english)}</span><span class="translation-ta">${escapeHtml(tamil)}</span>`;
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

function createDocument(loan, settings) {
  const unit = loan.rate_unit === "carat" ? "ct" : "g";
  const {
    gross_weight: grossWeight,
    stone_weight: stoneWeight,
    net_gold_weight: netWeight
  } = getLoanPrintWeights(loan);
  const shopName = escapeHtml(settings.shopName || SHOP_NAME);
  const shopAddress = escapeHtml(settings.address || SHOP_ADDRESS);
  const shopPhone = escapeHtml(settings.phone || SHOP_PHONE);
  const shopEmail = escapeHtml(settings.email || "");
  const shopGstNumber = escapeHtml(settings.gstNumber || "");
  const shopLicenseNumber = escapeHtml(settings.licenseNumber || "");
  const shopLogo = receiptLogoUrl(settings.logoUrl || "");
  const shopFooter = escapeHtml(settings.footerMessage || "");
  const loanConditions = Array.isArray(settings.loanConditions)
    ? settings.loanConditions.filter((condition) => (
      condition
      && (String(condition.english || "").trim() || String(condition.tamil || "").trim())
    ))
    : [];
  const loanTermsColumn = `
    <aside class="conditions-column">
      <header class="terms-header">
        <p class="terms-copy">${translated("CUSTOMER COPY · TERMS AND CONDITIONS", "வாடிக்கையாளர் நகல் · விதிமுறைகள் மற்றும் நிபந்தனைகள்")}</p>
        <h2>${translated("Loan Terms and Conditions", "கடன் விதிமுறைகள் மற்றும் நிபந்தனைகள்")}</h2>
        <p class="terms-loan-number">${translated("Loan number:", "கடன் எண்:")} ${escapeHtml(loan.loan_number || "—")}</p>
      </header>
      ${loanConditions.length ? `
        <ol class="loan-conditions">
          ${loanConditions.map((condition) => `
            <li>
              ${condition.english ? `<p class="translation-en">${escapeHtml(condition.english)}</p>` : ""}
              ${condition.tamil ? `<p class="translation-ta" lang="ta">${escapeHtml(condition.tamil)}</p>` : ""}
            </li>
          `).join("")}
        </ol>
      ` : `<p class="empty-conditions">${translated("No loan conditions configured.", "கடன் விதிமுறைகள் அமைக்கப்படவில்லை.")}</p>`}
      <footer class="terms-footer">${translated("Customer acknowledgment", "வாடிக்கையாளர் ஒப்புதல்")}: ____________________<br>${translated("Date:", "தேதி:")} ____________________</footer>
    </aside>
  `;
  const customerAddress = [
    loan.customer_address,
    loan.customer_city,
    loan.customer_district,
    loan.customer_state,
    loan.customer_pincode
  ].filter(Boolean).join(", ") || "—";
  let pledgedProducts = [];
  if (typeof loan.pledged_products === "string") {
    try {
      pledgedProducts = JSON.parse(loan.pledged_products);
    } catch {
      pledgedProducts = [];
    }
  } else if (Array.isArray(loan.pledged_products)) {
    pledgedProducts = loan.pledged_products;
  }
  const pledgedProductNames = pledgedProducts
    .map((product) => String(product?.product_name || "").trim())
    .filter(Boolean);
  const jewelleryType = pledgedProductNames.length
    ? pledgedProductNames.join(", ")
    : loan.jewellery_type || "—";
  const rateSnapshot = loan.gold_rate_per_gram == null
    ? "Not recorded"
    : `${money(loan.gold_rate_per_gram)} / ${unit}`;
  const rateSnapshotTamil = loan.gold_rate_per_gram == null ? "பதிவு செய்யப்படவில்லை" : rateSnapshot;
  const loanAmountWords = amountInWords(loan.principal_amount);
  const manualBillNumber = loan.manual_bill_no || loan.manual_bill_number || "—";
  const isDraft = !loan.id;
  const firstMonthWaiverEnabled = Boolean(Number(loan.waive_first_month_interest));

  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>Loan Agreement - ${escapeHtml(loan.loan_number || "Draft")}</title>
  <style>
    * { box-sizing: border-box; }
    body { margin: 0; padding: 18px; color: #17314f; font: 10px/1.3 Arial, "Nirmala UI", "Latha", "Noto Sans Tamil", sans-serif; background: #eef2f8; }
    .toolbar { display: flex; justify-content: center; align-items: center; gap: 10px; margin: 0 auto 14px; }
    .toolbar button { border: 0; border-radius: 5px; padding: 9px 16px; background: #123f78; color: white; font-weight: 700; cursor: pointer; }
    .toolbar button.secondary { background: #52625e; }
    .toolbar select { border: 1px solid #bdcbd9; border-radius: 5px; padding: 7px 10px; background: white; color: #17314f; font: inherit; }
    .translation-ta { display: inline; margin-left: 3px; color: #52625e; font-size: .9em; font-weight: 400; }
    body.tamil .translation-en { display: none !important; }
    body.english .translation-ta { display: none !important; }
    .detail .translation-en, .detail .translation-ta { display: inline; }
    .page { position: relative; isolation: isolate; display: flex; width: 100%; max-width: 210mm; height: 138mm; min-height: 138mm; flex-direction: column; margin: 0 auto 1mm; padding: 4mm 5mm; border: 2px solid #17508d; background: white; box-shadow: 0 8px 28px #17314f20; overflow: hidden; break-inside: avoid; page-break-inside: avoid; }
    .page-watermark { position: absolute; z-index: 0; top: 50%; left: 50%; width: 85mm; height: 85mm; max-width: 80%; object-fit: contain; transform: translate(-50%, -50%); opacity: .055; pointer-events: none; user-select: none; }
    .page > :not(.page-watermark) { position: relative; z-index: 1; }
    .shop { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding-bottom: 4px; border-bottom: 2px solid #173f73; }
    .brand-identity { display: flex; min-width: 0; align-items: center; gap: 7px; }
    .brand-logo { width: 56px; height: 56px; flex: 0 0 auto; padding: 3px; object-fit: contain; background: #fff; border: 1px solid #d7e0eb; border-radius: 6px; }
    .brand { margin: 0; color: #173f73; font: 700 20px Georgia, serif; }
    .shop p, .meta p { margin: 2px 0 0; color: #4b617a; font-size: 8px; }
    .doc-title { max-width: 55%; text-align: right; }
    .copy-line, .pledge-line { color: #173f73; font-size: 7px; font-weight: 700; letter-spacing: .04em; }
    .doc-title h2 { margin: 2px 0; color: #123f78; font-size: 12px; text-transform: uppercase; }
    .doc-title p { margin: 0; font-size: 8px; font-weight: 700; }
    .client-copy { height: 144mm; min-height: 144mm; overflow: hidden; }
    .customer-copy-columns { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 4mm; flex: 1; min-height: 0; margin-top: 3px; }
    .loan-details-column, .conditions-column { min-width: 0; }
    .client-copy .grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .client-copy .pledge-meta { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .client-copy .signatures { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .client-copy .client-hidden, .client-copy .pledge-meta, .client-copy .pledge-layout, .client-copy .notes, .client-copy .footer { display: none !important; }
    .client-copy .detail span { font-size: 7.5px; }
    .client-copy .detail strong { font-size: 9px; line-height: 1.25; }
    .client-copy .section h3 { font-size: 10px; }
    .client-copy .pledge-table th { font-size: 7.5px; }
    .client-copy .pledge-table td { font-size: 9px; }
    .conditions-column { display: flex; flex-direction: column; padding-left: 4mm; border-left: 1px solid #b6c8d9; color: #17314f; }
    .terms-header { padding-bottom: 3mm; border-bottom: 2px solid #173f73; text-align: center; }
    .terms-copy { margin: 0; color: #52625e; font-size: 7px; font-weight: 700; letter-spacing: .04em; }
    .terms-header h2 { margin: 2mm 0; color: #123f78; font-size: 11px; }
    .terms-loan-number { margin: 1mm 0 0; color: #52625e; font-size: 7px; }
    .loan-conditions { margin: 3mm 0; padding-left: 5mm; }
    .loan-conditions li { margin: 0 0 3mm; padding-left: 1mm; break-inside: avoid; page-break-inside: avoid; }
    .loan-conditions li::marker { color: #123f78; font-size: 8px; font-weight: 700; }
    .loan-conditions p { margin: 0; color: #17314f; font-size: 7px; line-height: 1.3; white-space: pre-wrap; overflow-wrap: anywhere; }
    .loan-conditions .translation-ta { margin: 1mm 0 0; color: #34516e; font-size: 7px; line-height: 1.4; }
    .empty-conditions { margin: 4mm 0; color: #52625e; font-size: 8px; }
    .terms-footer { margin-top: auto; padding-top: 3mm; border-top: 1px solid #c4d2e0; color: #34516e; font-size: 7px; line-height: 1.8; }
    .meta { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 4px; margin: 3px 0; padding: 3px 5px; border: 1px solid #c4d2e0; border-left: 3px solid #c69741; background: #f5f8fb; }
    .section { margin-top: 3px; break-inside: avoid; page-break-inside: avoid; }
    .section h3 { margin: 0 0 3px; padding-bottom: 2px; border-bottom: 1px solid #b6c8d9; color: #123f78; font-size: 9px; text-transform: uppercase; }
    .grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 3px 7px; }
    .detail { min-width: 0; padding: 1px 0; }
    .wide { grid-column: span 2; }
    .full-line { grid-column: 1 / -1; }
    .detail span { display: block; margin-bottom: 1px; color: #60738a; font-size: 6.5px; text-transform: uppercase; }
    .detail strong { display: block; overflow-wrap: anywhere; color: #17314f; font-size: 8px; line-height: 1.15; }
    .detail.loan-amount-highlight { padding: 3px 4px; border: 1px solid #d6aa00; border-radius: 2px; background: #fff2a8; }
    .detail.loan-amount-highlight .detail-label { color: #17314f; font-weight: 900; }
    .detail.loan-amount-highlight strong { color: #17314f; font-size: 9px; font-weight: 900; }
    .first-month-waived strong, .first-month-waived strong * { color: #b91c1c !important; }
    .first-month-charged strong, .first-month-charged strong * { color: #15803d !important; }
    .pledge-table { width: 100%; border-collapse: collapse; table-layout: fixed; }
    .pledge-table th, .pledge-table td { border: 1px solid #aebfd0; padding: 3px 4px; text-align: left; vertical-align: top; overflow-wrap: anywhere; }
    .pledge-table th { background: #f0f5f9; color: #34516e; font-size: 6.5px; text-transform: uppercase; }
    .pledge-table td { color: #17314f; font-size: 8px; font-weight: 700; }
    .pledge-table th.valuation-label { font-weight: 400; text-transform: none; }
    .pledge-table td.valuation-amount { font-weight: 400; }
    .section h3 .valuation-label { font-weight: 400; letter-spacing: 0; text-transform: none; }
    .pledge-meta { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 4px 8px; margin-top: 4px; }
    .pledge-layout { display: grid; grid-template-columns: minmax(0, 1fr) 28mm; gap: 4px; margin-top: 3px; }
    .photo-box { display: flex; min-height: 18mm; align-items: center; justify-content: center; gap: 7px; border: 1px solid #b6c8d9; background: #f8fafc; }
    .photo-label { color: #60738a; font-size: 7px; text-transform: uppercase; }
    .pledged-image { display: block; max-width: 55mm; max-height: 17mm; object-fit: contain; }
    .no-photo { color: #60738a; font-size: 8px; }
    .valuation-summary { padding: 3px 5px; border: 1px solid #b6c8d9; background: #f8fafc; }
    .valuation-summary .detail + .detail { margin-top: 4px; padding-top: 3px; border-top: 1px solid #d6e0e9; }
    .notes { margin-top: 4px; white-space: pre-wrap; }
    .terms-banner { margin: 4px 0; padding: 4px 6px; border: 1px solid #8da9c5; color: #173f73; font-size: 7px; font-weight: 700; text-align: center; }
    .terms-review { display: grid; grid-template-columns: 1fr 1fr; gap: 5px; margin-top: 4px; }
    .terms-review > div { padding: 4px; border: 1px solid #c4d2e0; }
    .acknowledgment { margin: 3px 0 0; padding: 3px 5px; border: 1px solid #c4d2e0; color: #34516e; font-size: 7px; line-height: 1.2; }
    .draft { margin: 5px 0; padding: 5px 7px; border: 1px solid #e8c36c; background: #fff9e9; color: #805400; font-weight: 700; text-align: center; }
    .signatures { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 8px; margin-top: 6px; break-inside: avoid; page-break-inside: avoid; }
    .signature { min-width: 0; padding-top: 3px; border-top: 1px solid #173f73; }
    .signature strong { display: block; overflow-wrap: anywhere; color: #17314f; font-size: 8px; }
    .signature span { display: block; margin-top: 2px; color: #60738a; font-size: 6.5px; }
    .footer { margin-top: auto; padding-top: 5px; border-top: 1px solid #c4d2e0; color: #60738a; text-align: center; font-size: 6.5px; }
    @page { size: A4 portrait; margin: 0; }
    @media print {
      body { padding: 0; background: white; font-size: 9px; line-height: 1.15; print-color-adjust: exact; -webkit-print-color-adjust: exact; }
      .toolbar { display: none !important; }
      .page { width: 210mm; max-width: 210mm; height: 144mm; min-height: 144mm; margin: 0 auto 1mm; padding: 4mm 5mm; border: 0; box-shadow: none; overflow: hidden; break-after: avoid; page-break-after: avoid; }
      .client-copy { width: 210mm; max-width: 210mm; height: 144mm; min-height: 144mm; margin: 0 auto 1mm; padding: 4mm 2mm; border: 0; box-shadow: none; overflow: hidden; break-before: auto; page-break-before: auto; break-inside: avoid; page-break-inside: avoid; }
      .pledge-table, .meta, .photo-box, .valuation-summary, .terms-banner, .terms-review, .acknowledgment, .terms-header, .terms-footer { break-inside: avoid; page-break-inside: avoid; }
      body.tamil .detail-label, body.tamil .section h3 { letter-spacing: 0; text-transform: none; }
    }
    @media (max-width: 650px) {
      body { padding: 8px; }
      .page { width: 100%; min-height: 0; padding: 10px; }
      .brand-logo { width: 44px; height: 44px; }
      .shop { align-items: flex-start; }
      .meta, .grid, .pledge-meta { grid-template-columns: repeat(2, minmax(0, 1fr)); }
      .pledge-layout { grid-template-columns: minmax(0, 1fr) 25mm; }
      .signatures { grid-template-columns: repeat(2, minmax(0, 1fr)); }
      .customer-copy-columns { grid-template-columns: minmax(0, 1fr); }
      .conditions-column { padding: 4mm 0 0; border-top: 1px solid #b6c8d9; border-left: 0; }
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
    <button type="button" onclick="printAgreementPage()">Print / Download PDF</button>
    <button type="button" class="secondary" onclick="window.close()">Close</button>
  </div>
  <article class="page">
    ${shopLogo ? `<img class="page-watermark" src="${escapeHtml(shopLogo)}" alt="" aria-hidden="true">` : ""}
    <header class="shop">
      <div class="brand-identity">
        ${shopLogo ? `<img class="brand-logo" src="${escapeHtml(shopLogo)}" alt="${shopName} logo">` : ""}
        <div>
          <h1 class="brand">${shopName}</h1>
          ${shopAddress ? `<p>${shopAddress}</p>` : ""}
          ${shopPhone ? `<p>${translated("Phone:", "தொலைபேசி:")} ${shopPhone}</p>` : ""}
          ${shopEmail || shopGstNumber ? `<p>${[shopEmail, shopGstNumber && `GSTIN: ${shopGstNumber}`].filter(Boolean).join(" · ")}</p>` : ""}
          ${shopLicenseNumber ? `<p><strong>License Number:</strong> ${shopLicenseNumber}</p>` : ""}
        </div>
      </div>
      <div class="doc-title">
        <div class="copy-line">${translated("GOLD LOAN AGREEMENT", "தங்கக் கடன் ஒப்பந்தம்")}</div>
        <div class="pledge-line">${translated("PLEDGE FORM", "அடகு படிவம்")}</div>
        <h2>${isDraft ? translated("GOLD LOAN PLEDGE FORM · DRAFT", "தங்கக் கடன் அடகு படிவம் · வரைவு") : translated("GOLD LOAN PLEDGE FORM", "தங்கக் கடன் அடகு படிவம்")}</h2>
        <p>${escapeHtml(loan.loan_number || "Number assigned after saving")}</p>
      </div>
    </header>
    ${isDraft ? `<p class="draft">${translated("DRAFT — This document is not a saved loan agreement.", "வரைவு — இது சேமிக்கப்பட்ட கடன் ஒப்பந்தம் அல்ல.")}</p>` : ""}
    <div class="meta">
      <p><strong>${translated("Agreement date:", "ஒப்பந்த தேதி:")}</strong> ${dateText(loan.loan_date)}</p>
      <p class="client-hidden"><strong>${translated("Loan status:", "கடன் நிலை:")}</strong> ${translated(titleCase(loan.loan_status), tamilLoanStatus(loan.loan_status))}</p>
      <p><strong>${translated("Pledge number:", "அடகு எண்:")}</strong> ${escapeHtml(loan.gold_pledge_number)}</p>
      <p><strong>${translated("Manual bill number:", "கைமுறை பில் எண்:")}</strong> ${escapeHtml(manualBillNumber)}</p>
    </div>
    <section class="section">
      <h3>${translated("Borrower details", "கடன் பெறுபவர் விவரங்கள்")}</h3>
      <div class="grid">
        ${detail("Customer name", loan.customer_name)}
        ${detail("Customer ID", loan.customer_code || loan.customer_id, null, "client-hidden")}
        ${detail("Mobile number", loan.customer_mobile)}
        <div class="wide client-hidden">${detail("Address", customerAddress)}</div>
      </div>
    </section>
    <section class="section">
      <h3><span class="translation-en">Pledged jewellery and </span><span class="translation-en valuation-label">valuation</span><span class="translation-ta">அடகு நகை மற்றும் </span><span class="translation-ta valuation-label">மதிப்பீடு</span></h3>
      <table class="pledge-table">
        <thead><tr>
          <th>${translated("Jewellery / article name", "நகை / பொருள் பெயர்")}</th>
          <th>${translated("Metal / purity", "உலோகம் / தூய்மை")}</th>
          <th class="client-hidden">${translated("Gross weight", "மொத்த எடை")}</th>
          <th class="client-hidden">${translated("Stone weight", "கல் எடை")}</th>
          <th>${translated("Net weight", "நிகர எடை")}</th>
          <th class="valuation-label">${translated("Valuation", "மதிப்பீடு")}</th>
        </tr></thead>
        <tbody><tr>
          <td>${escapeHtml(jewelleryType)}</td>
          <td>${escapeHtml(`${loan.metal_type || "Gold"} · ${loan.gold_purity || "—"}`)}</td>
          <td class="client-hidden">${escapeHtml(grossWeight == null ? "—" : `${grossWeight} ${unit}`)}</td>
          <td class="client-hidden">${escapeHtml(`${stoneWeight || 0} ${unit}`)}</td>
          <td>${escapeHtml(netWeight == null ? "—" : `${netWeight} ${unit}`)}</td>
          <td class="valuation-amount">${escapeHtml(money(loan.gold_valuation))}</td>
        </tr></tbody>
      </table>
      <div class="pledge-meta">
        ${detail("Rate snapshot", rateSnapshot, rateSnapshotTamil)}
        ${detail("Rate effective date", dateText(loan.gold_rate_date))}
        ${detail("Manual bill number", manualBillNumber)}
      </div>
      <div class="pledge-layout">
        <div class="photo-box">
          <span class="photo-label">${translated("Pledged gold image", "அடகு நகை படம்")}</span>
          ${loan.gold_image_data_url
            ? `<img class="pledged-image" src="${escapeHtml(loan.gold_image_data_url)}" alt="${escapeHtml(`Pledged ${jewelleryType} item`)}">`
            : `<span class="no-photo">${translated("No image attached", "படம் இணைக்கப்படவில்லை")}</span>`}
        </div>
        <aside class="valuation-summary">
          ${detail("Principal amount", money(loan.principal_amount), null, "loan-amount-highlight")}
          ${detail("Maturity date", dateText(loan.maturity_date))}
        </aside>
      </div>
    </section>
    <section class="section">
      <h3>${translated("Loan details", "கடன் விவரங்கள்")}</h3>
      <div class="grid">
        ${detail("Principal amount", money(loan.principal_amount), null, "loan-amount-highlight")}
        ${detail("Loan amount in words", loanAmountWords.english, loanAmountWords.tamil, "full-line")}
        ${detail("Interest method", titleCase(loan.interest_type), ({
          simple: "எளிய வட்டி",
          compound: "கூட்டு வட்டி",
          fixed: "நிலையான வட்டி",
          flat: "நிலையான வட்டி முறை",
          reducing_balance: "குறையும் இருப்பு முறை",
          slab_based: "தொகுப்பு அடிப்படையிலான முறை",
          custom: "தனிப்பயன் முறை"
        }[String(loan.interest_type || "").toLowerCase()] || titleCase(loan.interest_type)))}
        ${detail("Interest rate", `${rateText(loan.interest_rate)}% per ${titleCase(loan.interest_frequency)}`, `${rateText(loan.interest_rate)}% · ${tamilFrequency(loan.interest_frequency)}`)}
        ${detail("Calculation start date", dateText(loan.interest_calculation_start_date))}
        ${detail(
          "First-month interest status",
          firstMonthWaiverEnabled ? "Collected" : "Not collected",
          firstMonthWaiverEnabled
            ? "முதல் மாத வட்டி வசூலிக்கப்பட்டது"
            : "முதல் மாத வட்டி வசூலிக்கப்படவில்லை",
          firstMonthWaiverEnabled ? "first-month-waived" : "first-month-charged"
        )}
        ${detail("Payment frequency", titleCase(loan.payment_frequency), tamilFrequency(loan.payment_frequency))}
        ${detail("Loan date", dateText(loan.loan_date), null, "client-hidden")}
        ${detail("Maturity date", dateText(loan.maturity_date))}
      </div>
      ${loan.notes ? `<div class="notes">${detail("Notes", loan.notes)}</div>` : ""}
    </section>
    <p class="acknowledgment">${translated("The borrower confirms the saved customer, pledged-item, loan, and repayment details. Both parties should sign and keep a copy.", "சேமிக்கப்பட்ட வாடிக்கையாளர், அடகு பொருள், கடன் மற்றும் திருப்பிச் செலுத்தும் விவரங்களை கடன் பெறுபவர் உறுதிப்படுத்துகிறார். இரு தரப்பினரும் கையொப்பமிட்டு ஒரு பிரதியை வைத்திருக்க வேண்டும்.")}</p>
    <div class="signatures">
      <div class="signature"><strong>${escapeHtml(loan.customer_name)}</strong><span>${translated("Borrower signature / thumb impression", "கடன் பெறுபவர் கையொப்பம் / விரல் ரேகை")}</span><span>${translated("Date:", "தேதி:")} ____________________</span></div>
      <div class="signature"><strong>${shopName}</strong><span>${translated("Authorized shop representative signature", "அங்கீகரிக்கப்பட்ட கடை பிரதிநிதி கையொப்பம்")}</span><span>${translated("Date:", "தேதி:")} ____________________</span></div>
      <div class="signature client-hidden"><strong>${translated("Witness 1", "சாட்சி 1")}</strong><span>${translated("Name and signature", "பெயர் மற்றும் கையொப்பம்")}</span></div>
      <div class="signature client-hidden"><strong>${translated("Witness 2", "சாட்சி 2")}</strong><span>${translated("Name and signature", "பெயர் மற்றும் கையொப்பம்")}</span></div>
    </div>
    <div class="footer">
      ${shopFooter ? `<div>${shopFooter}</div>` : ""}
      ${translated(`Generated from the loan record on ${new Date().toLocaleString("en-IN")}. This document reflects the saved loan terms.`, `${new Date().toLocaleString("ta-IN")} அன்று கடன் பதிவிலிருந்து உருவாக்கப்பட்டது. இந்த ஆவணம் சேமிக்கப்பட்ட கடன் விதிமுறைகளைக் காட்டுகிறது.`)}
    </div>
  </article>
  <script>
    function printAgreementPage() {
      window.print();
    }
  </script>
</body>
</html>`;

  const articleStart = html.indexOf('<article class="page">');
  const articleEnd = html.indexOf("</article>", articleStart);
  if (articleStart < 0 || articleEnd < 0) return html;
  const article = html.slice(articleStart, articleEnd + "</article>".length);
  const shopCopy = article
    .replaceAll("GOLD LOAN AGREEMENT", "SHOP COPY")
    .replaceAll("தங்கக் கடன் ஒப்பந்தம்", "கடை நகல்");
  const clientCopy = article
    .replace('<article class="page">', '<article class="page client-copy">')
    .replaceAll("GOLD LOAN AGREEMENT", "CLIENT COPY")
    .replaceAll("தங்கக் கடன் ஒப்பந்தம்", "வாடிக்கையாளர் நகல்");
  const clientHeaderEnd = clientCopy.indexOf("</header>");
  const clientArticleEnd = clientCopy.lastIndexOf("</article>");
  const customerCopy = clientHeaderEnd >= 0 && clientArticleEnd >= 0
    ? `${clientCopy.slice(0, clientHeaderEnd + "</header>".length)}
      <div class="customer-copy-columns">
        <div class="loan-details-column">${clientCopy.slice(clientHeaderEnd + "</header>".length, clientArticleEnd)}</div>
        ${loanTermsColumn}
      </div>
      </article>`
    : clientCopy;
  return `${html.slice(0, articleStart)}${shopCopy}${customerCopy}${html.slice(articleEnd + "</article>".length)}`;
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
      title: `Loan agreement ${loan.loan_number || ""}`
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
