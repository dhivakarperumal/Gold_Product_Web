import { useCallback, useEffect, useState } from "react";
import { ArrowLeft, Download, ImageOff, LoaderCircle, Package, Search } from "lucide-react";
import { Link } from "react-router-dom";
import { jsPDF } from "jspdf";
import { toast } from "react-hot-toast";
import api from "../../api";
import { getProductImageUrl, resolveBackendImageUrl } from "../../Components/Home/productDisplay";
import { formatCurrency } from "../../utils/currency";
import { DEFAULT_RECEIPT_SETTINGS, getReceiptSettings } from "../Pages/receiptSettings";

const PRODUCTS_PAGE_SIZE = 100;
const REQUEST_BATCH_SIZE = 4;
const PAGE_WIDTH = 210;
const PAGE_HEIGHT = 297;
const PAGE_MARGIN = 15;
const CONTENT_TOP = 31;
const CONTENT_BOTTOM = 279;
const CONTENT_WIDTH = PAGE_WIDTH - PAGE_MARGIN * 2;

async function fetchCatalogProducts({ search, category, signal }) {
  const params = {
    page: 1,
    limit: PRODUCTS_PAGE_SIZE,
    status: "All",
    category,
    search,
    sortBy: "name",
    sortOrder: "asc"
  };
  const requestPage = async (page) => {
    const response = await api.get("/products/mine", {
      params: { ...params, page },
      signal
    });
    const data = response.data;
    if (!data || !Array.isArray(data.products)
      || !Number.isInteger(data.pagination?.totalPages)
      || data.pagination.totalPages < 1) {
      throw new Error("The server returned an invalid product catalog.");
    }
    return data;
  };

  const firstPage = await requestPage(1);
  const products = [...firstPage.products];
  for (let firstPageNumber = 2; firstPageNumber <= firstPage.pagination.totalPages; firstPageNumber += REQUEST_BATCH_SIZE) {
    const pageNumbers = Array.from(
      { length: Math.min(REQUEST_BATCH_SIZE, firstPage.pagination.totalPages - firstPageNumber + 1) },
      (_, index) => firstPageNumber + index
    );
    const pages = await Promise.all(pageNumbers.map(requestPage));
    pages.forEach((page) => products.push(...page.products));
  }

  return {
    products,
    categories: Array.isArray(firstPage.filters?.categories) ? firstPage.filters.categories : []
  };
}

function specificationValue(value) {
  if (value == null || value === "") return "";
  if (Array.isArray(value)) return value.map(specificationValue).filter(Boolean).join(", ");
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

function getProductSpecifications(product) {
  const entries = [];
  const knownFields = [
    ["Metal", product.metal_type],
    ["Purity", product.purity],
    ["Gross weight", product.gross_weight ? `${product.gross_weight} g` : ""],
    ["Net gold weight", product.net_gold_weight ? `${product.net_gold_weight} g` : ""],
    ["Material", product.material],
    ["Size", product.product_size || product.available_sizes],
    ["Warranty", product.warranty],
    ["Certificate", product.certificate],
    ["Making charge", product.making_charge],
    ["Stone type", product.stone_type]
  ];
  knownFields.forEach(([label, value]) => {
    const formattedValue = specificationValue(value);
    if (formattedValue) entries.push(`${label}: ${formattedValue}`);
  });

  let specifications = product.specifications;
  if (typeof specifications === "string") {
    try {
      specifications = JSON.parse(specifications);
    } catch {
      if (specifications.trim()) entries.push(`Specifications: ${specifications.trim()}`);
      specifications = null;
    }
  }
  if (Array.isArray(specifications)) {
    specifications.forEach((item) => {
      if (item && typeof item === "object") {
        const label = item.label || item.name || item.key;
        const value = item.value ?? item.description;
        if (label && specificationValue(value)) {
          entries.push(`${label}: ${specificationValue(value)}`);
        }
      } else if (specificationValue(item)) {
        entries.push(specificationValue(item));
      }
    });
  } else if (specifications && typeof specifications === "object") {
    Object.entries(specifications).forEach(([label, value]) => {
      const formattedValue = specificationValue(value);
      if (formattedValue) entries.push(`${label.replace(/[_-]+/g, " ")}: ${formattedValue}`);
    });
  }
  if (Array.isArray(product.highlights)) {
    product.highlights.forEach((highlight) => {
      const formattedHighlight = specificationValue(highlight);
      if (formattedHighlight) entries.push(`Highlight: ${formattedHighlight}`);
    });
  }
  return [...new Set(entries)];
}

function formatPdfPrice(value) {
  const amount = Number(value);
  return Number.isFinite(amount) ? `INR ${amount.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : "Not set";
}

async function loadCompressedImage(reference) {
  const imageUrl = resolveBackendImageUrl(reference);
  const blob = imageUrl.startsWith("data:")
    ? await (await fetch(imageUrl)).blob()
    : (await api.get(imageUrl, { responseType: "blob" })).data;
  if (!blob?.size) throw new Error("The image response is empty.");

  const objectUrl = URL.createObjectURL(blob);
  try {
    const image = await new Promise((resolve, reject) => {
      const element = new Image();
      element.onload = () => resolve(element);
      element.onerror = () => reject(new Error("The image could not be decoded."));
      element.src = objectUrl;
    });
    const maxDimension = 420;
    const scale = Math.min(1, maxDimension / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("The browser could not prepare the image for the PDF.");
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return {
      data: canvas.toDataURL("image/jpeg", 0.76),
      width: canvas.width,
      height: canvas.height
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

function addContainedImage(doc, image, x, y, maxWidth, maxHeight) {
  const scale = Math.min(maxWidth / image.width, maxHeight / image.height);
  const width = image.width * scale;
  const height = image.height * scale;
  doc.addImage(image.data, "JPEG", x + (maxWidth - width) / 2, y + (maxHeight - height) / 2, width, height, undefined, "FAST");
}

function drawCatalogCover(doc, settings, productCount, filters, logoData) {
  doc.setFillColor(0, 59, 59);
  doc.rect(0, 0, PAGE_WIDTH, 124, "F");
  doc.setTextColor(255, 255, 255);
  if (logoData) addContainedImage(doc, logoData, PAGE_MARGIN, 18, 30, 30);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(15);
  const shopNameX = logoData ? 52 : PAGE_MARGIN;
  const shopNameLines = doc.splitTextToSize(
    settings.shopName || DEFAULT_RECEIPT_SETTINGS.shopName,
    PAGE_WIDTH - shopNameX - PAGE_MARGIN
  );
  doc.text(shopNameLines, shopNameX, 31);
  doc.setFontSize(11);
  doc.setTextColor(190, 235, 220);
  doc.text("PRODUCT CATALOG", PAGE_MARGIN, 77);
  doc.setFontSize(27);
  doc.setTextColor(255, 255, 255);
  doc.text("Product Catalog", PAGE_MARGIN, 94);

  doc.setTextColor(31, 41, 55);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(14);
  doc.text(`${productCount.toLocaleString("en-IN")} products`, PAGE_MARGIN, 154);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(10);
  doc.setTextColor(75, 85, 99);
  doc.text(`Generated: ${new Date().toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}`, PAGE_MARGIN, 164);
  const appliedFilters = [
    filters.category ? `Category: ${filters.category}` : "",
    filters.search ? `Search: ${filters.search}` : ""
  ].filter(Boolean);
  if (appliedFilters.length) {
    doc.text(doc.splitTextToSize(`Filters: ${appliedFilters.join(" | ")}`, CONTENT_WIDTH), PAGE_MARGIN, 176);
  } else {
    doc.text("Complete product listing", PAGE_MARGIN, 176);
  }
  doc.setDrawColor(16, 185, 129);
  doc.setLineWidth(0.7);
  doc.line(PAGE_MARGIN, 188, PAGE_WIDTH - PAGE_MARGIN, 188);
  doc.setFontSize(9);
  doc.text(settings.address || "", PAGE_MARGIN, 198, { maxWidth: CONTENT_WIDTH });
}

function drawProductCatalogEntry(doc, product, imageData, startY) {
  let y = startY + 70 > CONTENT_BOTTOM ? CONTENT_TOP : startY;
  if (y !== startY) doc.addPage();
  const left = PAGE_MARGIN;
  const right = PAGE_WIDTH - PAGE_MARGIN;
  const imageSize = 36;
  const imageX = left + 4;
  const textX = imageX + imageSize + 8;
  const textWidth = right - textX - 4;
  const title = product.name || "Unnamed product";
  const code = product.product_code || product.sku_barcode || "Not set";
  const category = product.category || "Uncategorized";
  const status = product.status || "Unknown";
  const stock = Number(product.total_stock || 0);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(12);
  const titleLines = doc.splitTextToSize(title, textWidth);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.5);
  const metaLines = doc.splitTextToSize(`Code: ${code}  |  Category: ${category}  |  Stock: ${stock}  |  Status: ${status}`, textWidth);
  const headerTextHeight = titleLines.length * 6 + metaLines.length * 4.5;
  const headerHeight = Math.max(imageSize, headerTextHeight) + 8;
  if (y + headerHeight + 20 > CONTENT_BOTTOM && y > CONTENT_TOP) {
    doc.addPage();
    y = CONTENT_TOP;
  }
  const imageY = y + 4;

  doc.setDrawColor(209, 213, 219);
  doc.setLineWidth(0.35);
  doc.line(left, y, right, y);
  if (imageData) {
    addContainedImage(doc, imageData, imageX, imageY, imageSize, imageSize);
  } else {
    doc.setFillColor(243, 244, 246);
    doc.roundedRect(imageX, imageY, imageSize, imageSize, 2, 2, "F");
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7);
    doc.setTextColor(107, 114, 128);
    doc.text("Image unavailable", imageX + imageSize / 2, imageY + imageSize / 2, { align: "center", maxWidth: imageSize - 4 });
  }

  doc.setFont("helvetica", "bold");
  doc.setFontSize(12);
  doc.setTextColor(17, 24, 39);
  doc.text(titleLines, textX, y + 9);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.5);
  doc.setTextColor(75, 85, 99);
  doc.text(metaLines, textX, y + 9 + titleLines.length * 6);
  y += headerHeight + 2;

  const addPageIfNeeded = (lineHeight) => {
    if (y + lineHeight <= CONTENT_BOTTOM) return;
    doc.addPage();
    y = CONTENT_TOP;
    doc.setFont("helvetica", "bold");
    doc.setFontSize(8);
    doc.setTextColor(107, 114, 128);
    doc.text(doc.splitTextToSize(`${title} (${code}) - continued`, CONTENT_WIDTH), left, y);
    y += 8;
  };
  const drawLabel = (label) => {
    addPageIfNeeded(6);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(8.5);
    doc.setTextColor(0, 105, 92);
    doc.text(label.toUpperCase(), left + 2, y);
    y += 5;
  };
  const drawParagraph = (text, fontSize = 8.5, color = [55, 65, 81]) => {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(fontSize);
    const lines = doc.splitTextToSize(text || "Not provided", CONTENT_WIDTH - 4);
    lines.forEach((line) => {
      addPageIfNeeded(4.5);
      doc.setFont("helvetica", "normal");
      doc.setFontSize(fontSize);
      doc.setTextColor(...color);
      doc.text(line, left + 2, y);
      y += 4.5;
    });
  };

  drawLabel("Description");
  drawParagraph(product.full_description || product.description || "No description provided.");
  addPageIfNeeded(7);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(9);
  doc.setTextColor(17, 24, 39);
  const priceLines = doc.splitTextToSize(
    `MRP: ${formatPdfPrice(product.mrp)}  |  Offer price: ${Number(product.offer_price) > 0 ? formatPdfPrice(product.offer_price) : "Not set"}`,
    CONTENT_WIDTH - 4
  );
  priceLines.forEach((line) => {
    addPageIfNeeded(5);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(9);
    doc.setTextColor(17, 24, 39);
    doc.text(line, left + 2, y);
    y += 5;
  });

  drawLabel("Specifications");
  const specifications = getProductSpecifications(product);
  if (specifications.length) {
    specifications.forEach((specification) => drawParagraph(`- ${specification}`, 8, [55, 65, 81]));
  } else {
    drawParagraph("No additional specifications provided.", 8, [107, 114, 128]);
  }
  addPageIfNeeded(8);
  y += 5;
  return y;
}

async function createCatalogPdf(products, settings, filters, onProgress) {
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4", compress: true });
  let logoData = null;
  let logoFailed = false;
  if (settings.logoUrl) {
    try {
      logoData = await loadCompressedImage(settings.logoUrl);
    } catch (error) {
      console.error("Could not load the shop logo for the catalog PDF:", error);
      logoFailed = true;
    }
  }
  drawCatalogCover(doc, settings, products.length, filters, logoData);
  doc.addPage();
  let y = CONTENT_TOP;
  const failedProductImages = [];

  for (const [index, product] of products.entries()) {
    let imageData = null;
    const imageUrl = getProductImageUrl(product);
    if (imageUrl) {
      try {
        imageData = await loadCompressedImage(imageUrl);
      } catch (error) {
        console.error(`Could not load catalog image for product ${product.product_code || product.name}:`, error);
        failedProductImages.push(product.product_code || product.name || `Product ${index + 1}`);
      }
    }
    y = drawProductCatalogEntry(doc, product, imageData, y);
    onProgress(index + 1);
  }

  const pageCount = doc.getNumberOfPages();
  for (let pageNumber = 1; pageNumber <= pageCount; pageNumber += 1) {
    doc.setPage(pageNumber);
    if (pageNumber > 1) {
      doc.setFont("helvetica", "bold");
      doc.setFontSize(8);
      doc.setTextColor(0, 59, 59);
      doc.text(settings.shopName || DEFAULT_RECEIPT_SETTINGS.shopName, PAGE_MARGIN, 15);
      doc.setFont("helvetica", "normal");
      doc.setTextColor(107, 114, 128);
      doc.text("PRODUCT CATALOG", PAGE_WIDTH - PAGE_MARGIN, 15, { align: "right" });
      doc.setDrawColor(209, 213, 219);
      doc.setLineWidth(0.3);
      doc.line(PAGE_MARGIN, 20, PAGE_WIDTH - PAGE_MARGIN, 20);
    }
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8);
    doc.setTextColor(107, 114, 128);
    doc.text(
      `Generated ${new Date().toLocaleDateString("en-IN")}  |  Page ${pageNumber} of ${pageCount}`,
      PAGE_WIDTH / 2,
      PAGE_HEIGHT - 8,
      { align: "center" }
    );
  }

  const filenameShop = (settings.shopName || "shop").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  const date = new Date().toISOString().slice(0, 10);
  doc.save(`${filenameShop || "shop"}-product-catalog-${date}.pdf`);
  return { failedProductImages, logoFailed };
}

function ProductCard({ product }) {
  const [imageFailed, setImageFailed] = useState(false);
  const imageUrl = getProductImageUrl(product);
  const specifications = getProductSpecifications(product);
  const statusIsActive = String(product.status).toLowerCase() === "active";
  return (
    <article className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm transition hover:-translate-y-0.5 hover:shadow-md">
      <div className="flex aspect-[4/3] items-center justify-center bg-slate-50">
        {imageUrl && !imageFailed ? (
          <img
            src={imageUrl}
            alt={product.name || "Product"}
            loading="lazy"
            className="h-full w-full object-contain p-3"
            onError={() => setImageFailed(true)}
          />
        ) : (
          <ImageOff className="h-10 w-10 text-slate-300" aria-hidden="true" />
        )}
      </div>
      <div className="space-y-3 p-4">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <h2 className="break-words text-base font-extrabold text-slate-900">{product.name || "Unnamed product"}</h2>
            <p className="mt-1 break-all text-xs font-semibold text-slate-500">Code: {product.product_code || product.sku_barcode || "—"}</p>
          </div>
          <span className={`shrink-0 rounded-full px-2.5 py-1 text-[10px] font-bold ${statusIsActive ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-600"}`}>
            {product.status || "Unknown"}
          </span>
        </div>
        <div className="flex flex-wrap gap-2 text-xs">
          <span className="rounded-full bg-teal-50 px-2.5 py-1 font-semibold text-teal-800">{product.category || "Uncategorized"}</span>
          <span className="rounded-full bg-slate-100 px-2.5 py-1 text-slate-600">Stock: {Number(product.total_stock || 0)}</span>
        </div>
        <p className="whitespace-pre-line break-words text-sm leading-relaxed text-slate-600">
          {product.full_description || product.description || "No description provided."}
        </p>
        <div className="grid grid-cols-2 gap-3 rounded-xl bg-slate-50 p-3">
          <div>
            <p className="text-[10px] font-bold uppercase tracking-wide text-slate-400">MRP</p>
            <p className="mt-1 text-sm font-bold text-slate-700">{formatCurrency(product.mrp || 0)}</p>
          </div>
          <div>
            <p className="text-[10px] font-bold uppercase tracking-wide text-slate-400">Offer price</p>
            <p className="mt-1 text-sm font-black text-emerald-800">
              {Number(product.offer_price) > 0 ? formatCurrency(product.offer_price) : "—"}
            </p>
          </div>
        </div>
        {specifications.length > 0 && (
          <details className="rounded-xl border border-slate-100 px-3 py-2">
            <summary className="cursor-pointer text-xs font-bold text-slate-700">Specifications ({specifications.length})</summary>
            <ul className="mt-2 space-y-1 text-xs leading-relaxed text-slate-600">
              {specifications.map((specification) => <li key={specification}>{specification}</li>)}
            </ul>
          </details>
        )}
      </div>
    </article>
  );
}

export default function Catalog() {
  const [products, setProducts] = useState([]);
  const [categories, setCategories] = useState([]);
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("");
  const [loadedFilters, setLoadedFilters] = useState({ search: "", category: "" });
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [reloadCount, setReloadCount] = useState(0);
  const [receiptSettings, setReceiptSettings] = useState({ ...DEFAULT_RECEIPT_SETTINGS });
  const [receiptSettingsLoading, setReceiptSettingsLoading] = useState(true);
  const [receiptSettingsError, setReceiptSettingsError] = useState(false);
  const [generatingPdf, setGeneratingPdf] = useState(false);
  const [pdfProgress, setPdfProgress] = useState(0);

  useEffect(() => {
    let active = true;
    getReceiptSettings()
      .then((settings) => {
        if (active) setReceiptSettings(settings);
      })
      .catch((error) => {
        console.error("Failed to load receipt settings for the catalog:", error);
        if (active) {
          setReceiptSettingsError(true);
          toast.error(error.response?.data?.message || "Could not load shop branding. The catalog will use default branding.");
        }
      })
      .finally(() => {
        if (active) setReceiptSettingsLoading(false);
      });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setLoading(true);
      setLoadError("");
      try {
        const result = await fetchCatalogProducts({
          search: search.trim(),
          category,
          signal: controller.signal
        });
        if (controller.signal.aborted) return;
        setProducts(result.products);
        setCategories(result.categories);
        setLoadedFilters({ search: search.trim(), category });
      } catch (error) {
        if (controller.signal.aborted) return;
        console.error("Failed to load the complete product catalog:", error);
        const message = error.response?.data?.message || error.message || "Could not load products.";
        setLoadError(message);
        setProducts([]);
        toast.error(message);
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }, 250);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [search, category, reloadCount]);

  const handleDownload = useCallback(async () => {
    if (generatingPdf || products.length === 0) return;
    setGeneratingPdf(true);
    setPdfProgress(0);
    try {
      const result = await createCatalogPdf(
        products,
        receiptSettings,
        { category, search: search.trim() },
        setPdfProgress
      );
      if (result.failedProductImages.length || result.logoFailed) {
        const failedCount = result.failedProductImages.length + Number(result.logoFailed);
        toast.error(`PDF downloaded, but ${failedCount} image${failedCount === 1 ? "" : "s"} could not be included.`);
      } else {
        toast.success("Product catalog PDF downloaded.");
      }
    } catch (error) {
      console.error("Failed to generate the product catalog PDF:", error);
      toast.error(error.message || "Could not generate the product catalog PDF.");
    } finally {
      setGeneratingPdf(false);
      setPdfProgress(0);
    }
  }, [category, generatingPdf, products, receiptSettings, search]);
  const currentFiltersLoaded = loadedFilters.search === search.trim() && loadedFilters.category === category;

  return (
    <main className="space-y-6">
      <header className="rounded-2xl bg-gradient-to-r from-[#003B3B] via-[#00594f] to-[#087568] px-5 py-6 text-white shadow-lg sm:px-7">
        <Link to="/admin/settings" className="inline-flex items-center gap-2 text-sm font-semibold text-white/75 transition hover:text-white">
          <ArrowLeft size={16} aria-hidden="true" /> Back to settings
        </Link>
        <div className="mt-4 flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.18em] text-emerald-200">Product library</p>
            <h1 className="mt-1 text-2xl font-black sm:text-3xl">Product Catalog</h1>
            <p className="mt-2 max-w-2xl text-sm text-white/75">Browse and download your complete product catalog with images, prices, and specifications.</p>
          </div>
          <button
            type="button"
            onClick={handleDownload}
            disabled={loading || receiptSettingsLoading || generatingPdf || !currentFiltersLoaded || products.length === 0}
            className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-white px-4 py-2.5 text-sm font-extrabold text-[#00594f] shadow-sm transition hover:bg-emerald-50 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {generatingPdf || receiptSettingsLoading ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
            {generatingPdf
              ? `Preparing PDF ${pdfProgress}/${products.length}`
              : receiptSettingsLoading ? "Loading shop details..." : "Download PDF Catalog"}
          </button>
        </div>
      </header>

      {receiptSettingsError && (
        <p role="status" className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
          Shop branding could not be loaded. The PDF will use the default shop name and logo.
        </p>
      )}

      <section aria-label="Catalog search and filters" className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:flex-row">
        <label className="relative min-w-0 flex-1">
          <span className="sr-only">Search products</span>
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" aria-hidden="true" />
          <input
            value={search}
            onChange={(event) => {
              setLoading(true);
              setSearch(event.target.value);
            }}
            disabled={generatingPdf}
            placeholder="Search name, code, category, or purity"
            className="min-h-11 w-full rounded-xl border border-slate-200 py-2 pl-10 pr-3 text-sm outline-none transition focus:border-emerald-500 focus:ring-2 focus:ring-emerald-100"
          />
        </label>
        <label className="sm:w-64">
          <span className="sr-only">Filter by category</span>
          <select
            value={category}
            onChange={(event) => {
              setLoading(true);
              setCategory(event.target.value);
            }}
            disabled={generatingPdf}
            className="min-h-11 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm outline-none transition focus:border-emerald-500 focus:ring-2 focus:ring-emerald-100"
          >
            <option value="">All categories</option>
            {categories.map((option) => <option key={option} value={option}>{option}</option>)}
          </select>
        </label>
      </section>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm font-semibold text-slate-600" aria-live="polite">
          {loading ? "Loading all matching products..." : `${products.length.toLocaleString("en-IN")} product${products.length === 1 ? "" : "s"} loaded`}
        </p>
      </div>

      {loading ? (
        <div role="status" className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {Array.from({ length: 6 }, (_, index) => (
            <div key={index} className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
              <div className="aspect-[4/3] animate-pulse bg-slate-100" />
              <div className="space-y-3 p-4">
                <div className="h-4 w-2/3 animate-pulse rounded bg-slate-100" />
                <div className="h-3 w-1/2 animate-pulse rounded bg-slate-100" />
                <div className="h-16 animate-pulse rounded bg-slate-100" />
              </div>
            </div>
          ))}
        </div>
      ) : loadError ? (
        <section role="alert" className="rounded-2xl border border-rose-200 bg-white p-8 text-center shadow-sm">
          <p className="font-bold text-rose-800">Could not load the product catalog</p>
          <p className="mt-2 text-sm text-slate-600">{loadError}</p>
          <button
            type="button"
            onClick={() => {
              setLoading(true);
              setLoadError("");
              setReloadCount((count) => count + 1);
            }}
            className="mt-4 rounded-lg bg-[#00695C] px-4 py-2 text-sm font-bold text-white hover:bg-[#00574d]"
          >
            Try again
          </button>
        </section>
      ) : products.length === 0 ? (
        <section className="rounded-2xl border border-slate-200 bg-white p-10 text-center shadow-sm">
          <Package className="mx-auto h-10 w-10 text-slate-300" aria-hidden="true" />
          <h2 className="mt-3 text-lg font-bold text-slate-800">No products found</h2>
          <p className="mt-1 text-sm text-slate-500">Try another search or category filter.</p>
        </section>
      ) : (
        <section aria-label="All matching products" className="grid items-start gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {products.map((product) => <ProductCard key={product.id} product={product} />)}
        </section>
      )}
    </main>
  );
}