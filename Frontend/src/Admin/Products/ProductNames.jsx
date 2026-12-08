import { useEffect, useMemo, useRef, useState } from "react";
import { FiCheck, FiDownload, FiEdit2, FiFileText, FiPlus, FiSearch, FiTag, FiUpload, FiX } from "react-icons/fi";
import { toast } from "react-hot-toast";
import api from "../../api";

const EMPTY_FORM = { name_english: "", name_tamil: "" };
const inputClass = "mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2.5 text-sm text-slate-800 outline-none transition focus:border-[#00695C] focus:ring-2 focus:ring-emerald-100";
const EXCEL_CONTENT_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const MAX_IMPORT_SIZE = 8 * 1024 * 1024;
const PRODUCT_NAME_COLUMNS = [
  { header: "English Name", key: "name_english", width: 32 },
  { header: "Tamil Name", key: "name_tamil", width: 32 },
  { header: "Status", key: "status", width: 16 }
];

function isCorruptedTamilName(value) {
  const name = String(value || "").trim();
  return !name || /^[?\uFFFD\s]+$/.test(name);
}

function normalizeTamilName(value) {
  return String(value || "").trim().normalize("NFC");
}

async function createProductNamesWorkbook(productNames = []) {
  const { default: ExcelJS } = await import("exceljs");
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "Gold Shop Product Names";
  workbook.created = new Date();
  const worksheet = workbook.addWorksheet("Product Names");
  worksheet.columns = PRODUCT_NAME_COLUMNS;
  worksheet.getRow(1).font = { bold: true, color: { argb: "FFFFFFFF" } };
  worksheet.getRow(1).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF07564B" } };
  for (const productName of productNames) {
    worksheet.addRow({
      name_english: productName.name_english,
      name_tamil: productName.name_tamil,
      status: productName.status || "Active"
    });
  }
  worksheet.views = [{ state: "frozen", ySplit: 1 }];
  const buffer = await workbook.xlsx.writeBuffer();
  return new Blob([buffer], { type: EXCEL_CONTENT_TYPE });
}

async function parseProductNamesWorkbook(file) {
  if (file.size > MAX_IMPORT_SIZE) throw new Error("Excel files must be 8 MB or smaller.");
  const { default: ExcelJS } = await import("exceljs");
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(await file.arrayBuffer());
  const worksheet = workbook.getWorksheet("Product Names") || workbook.worksheets[0];
  if (!worksheet || worksheet.rowCount < 1) throw new Error("The Excel file has no product-name worksheet.");
  const normalizeHeader = (value) => String(value || "").toLowerCase().replace(/[^a-z]/g, "");
  const headers = worksheet.getRow(1).values.slice(1).map(normalizeHeader);
  const englishColumn = headers.findIndex((header) => ["englishname", "nameenglish", "productnameenglish"].includes(header)) + 1;
  const tamilColumn = headers.findIndex((header) => ["tamilname", "nametamil", "productnametamil"].includes(header)) + 1;
  if (!englishColumn || !tamilColumn) {
    throw new Error("The Excel file must include English Name and Tamil Name columns.");
  }
  const cellText = (value) => {
    if (typeof value === "string" || typeof value === "number") return String(value).trim();
    if (value && typeof value === "object" && typeof value.text === "string") return value.text.trim();
    if (value && typeof value === "object" && Array.isArray(value.richText)) {
      return value.richText.map((part) => part.text || "").join("").trim();
    }
    return "";
  };
  const importedNames = [];
  for (let rowNumber = 2; rowNumber <= worksheet.rowCount; rowNumber += 1) {
    const row = worksheet.getRow(rowNumber);
    const nameEnglish = cellText(row.getCell(englishColumn).value);
    const nameTamil = cellText(row.getCell(tamilColumn).value);
    if (!nameEnglish && !nameTamil) continue;
    if (!nameEnglish || !nameTamil) {
      throw new Error(`Excel row ${rowNumber} must include both English and Tamil names.`);
    }
    if (nameEnglish.length > 150 || nameTamil.length > 150) {
      throw new Error(`Excel row ${rowNumber} names must be 150 characters or fewer.`);
    }
    importedNames.push({ name_english: nameEnglish, name_tamil: nameTamil });
  }
  return importedNames;
}

function downloadProductNamesFile(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

export default function ProductNames() {
  const [productNames, setProductNames] = useState([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [search, setSearch] = useState("");
  const [form, setForm] = useState(EMPTY_FORM);
  const [editingId, setEditingId] = useState(null);
  const [importing, setImporting] = useState(false);
  const [exporting, setExporting] = useState(false);
  const importInputRef = useRef(null);

  const exportNames = async (includeSavedNames, filename) => {
    setExporting(true);
    try {
      const workbook = await createProductNamesWorkbook(includeSavedNames ? productNames : []);
      downloadProductNamesFile(workbook, filename);
      toast.success(includeSavedNames ? "Product names exported." : "Excel template downloaded.");
    } catch (error) {
      console.error("Failed to export product names:", error);
      toast.error(error.message || "Could not create the Excel file.");
    } finally {
      setExporting(false);
    }
  };

  const importNames = async (event) => {
    const file = event.target.files?.[0];
    if (!file) return;
    setImporting(true);
    try {
      const parsedNames = await parseProductNamesWorkbook(file);
      const savedNamesByEnglish = new Map(
        productNames.map((item) => [item.name_english.toLocaleLowerCase(), item])
      );
      const savedNamesByTamil = new Map(
        productNames.map((item) => [normalizeTamilName(item.name_tamil), item])
      );
      const seenEnglishNames = new Set();
      const seenTamilNames = new Set();
      const uniqueNames = [];
      const namesToRepair = [];
      let skippedDuplicates = 0;
      for (const item of parsedNames) {
        const englishKey = item.name_english.toLocaleLowerCase();
        const tamilKey = normalizeTamilName(item.name_tamil);
        if (seenEnglishNames.has(englishKey) || seenTamilNames.has(tamilKey)) {
          skippedDuplicates += 1;
          continue;
        }
        seenEnglishNames.add(englishKey);
        seenTamilNames.add(tamilKey);
        const savedName = savedNamesByEnglish.get(englishKey);
        const savedTamilName = savedNamesByTamil.get(tamilKey);
        if (savedTamilName && savedTamilName.id !== savedName?.id) {
          skippedDuplicates += 1;
          continue;
        }
        if (!savedName) {
          uniqueNames.push(item);
        } else if (
          isCorruptedTamilName(savedName.name_tamil)
          && !isCorruptedTamilName(item.name_tamil)
        ) {
          namesToRepair.push({ ...item, id: savedName.id, status: savedName.status });
        } else {
          skippedDuplicates += 1;
        }
      }
      const operations = [
        ...uniqueNames.map((item) => ({ type: "create", item })),
        ...namesToRepair.map((item) => ({ type: "repair", item }))
      ];
      const results = [];
      for (let offset = 0; offset < operations.length; offset += 10) {
        const batch = operations.slice(offset, offset + 10);
        results.push(...await Promise.allSettled(batch.map(({ type, item }) => (
          type === "repair"
            ? api.put(`/product-names/${item.id}`, {
              name_english: item.name_english,
              name_tamil: item.name_tamil,
              status: item.status
            })
            : api.post("/product-names", item)
        ))));
      }
      const addedNames = [];
      const repairedNames = [];
      let serverDuplicates = 0;
      const failures = [];
      results.forEach((result, index) => {
        if (result.status === "fulfilled") {
          if (operations[index].type === "repair") repairedNames.push(result.value.data);
          else addedNames.push(result.value.data);
          return;
        }
        if (result.reason?.response?.status === 409) {
          serverDuplicates += 1;
          return;
        }
        failures.push({ name: operations[index].item.name_english, error: result.reason });
      });
      if (addedNames.length || repairedNames.length) {
        const repairedById = new Map(repairedNames.map((item) => [item.id, item]));
        setProductNames((items) => [
          ...items.map((item) => repairedById.get(item.id) || item),
          ...addedNames
        ].sort((a, b) => a.name_english.localeCompare(b.name_english)));
      }
      skippedDuplicates += serverDuplicates;
      if (failures.length) {
        failures.forEach(({ name, error }) => console.error(`Failed to import product name "${name}":`, error));
        toast.error(`${addedNames.length} imported, ${repairedNames.length} Tamil name(s) repaired, ${skippedDuplicates} duplicate(s) skipped, ${failures.length} failed. Check the console for failed names.`);
      } else {
        toast.success(`${addedNames.length} imported, ${repairedNames.length} Tamil name(s) repaired; ${skippedDuplicates} duplicate(s) skipped.`);
      }
    } catch (error) {
      console.error("Failed to import product names:", error);
      toast.error(error.response?.data?.message || error.message || "Could not import product names.");
    } finally {
      event.target.value = "";
      setImporting(false);
    }
  };

  useEffect(() => {
    let active = true;
    api.get("/product-names")
      .then(({ data }) => {
        if (!Array.isArray(data)) throw new Error("The server returned an invalid product name list.");
        if (active) setProductNames(data);
      })
      .catch((error) => {
        console.error("Failed to load product names:", error);
        if (active) toast.error(error.response?.data?.message || error.message || "Could not load product names.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, []);

  const visibleProductNames = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query) return productNames;
    return productNames.filter((item) => (
      `${item.name_english} ${item.name_tamil} ${item.status}`.toLowerCase().includes(query)
    ));
  }, [productNames, search]);

  const resetForm = () => {
    setForm(EMPTY_FORM);
    setEditingId(null);
  };

  const saveProductName = async (event) => {
    event.preventDefault();
    setSaving(true);
    try {
      const payload = {
        name_english: form.name_english.trim(),
        name_tamil: form.name_tamil.trim()
      };
      if (editingId) {
        const { data } = await api.put(`/product-names/${editingId}`, {
          ...payload,
          status: productNames.find((item) => item.id === editingId)?.status || "Active"
        });
        setProductNames((items) => items.map((item) => item.id === editingId ? data : item));
        toast.success("Product name updated.");
      } else {
        const { data } = await api.post("/product-names", payload);
        setProductNames((items) => [...items, data].sort((a, b) => a.name_english.localeCompare(b.name_english)));
        toast.success("Product name added.");
      }
      resetForm();
    } catch (error) {
      console.error("Failed to save product name:", error);
      toast.error(error.response?.data?.message || error.message || "Could not save product name.");
    } finally {
      setSaving(false);
    }
  };

  const editProductName = (item) => {
    setEditingId(item.id);
    setForm({ name_english: item.name_english, name_tamil: item.name_tamil });
    document.getElementById("product-name-english")?.focus();
  };

  const toggleProductNameStatus = async (item) => {
    const status = item.status === "Active" ? "Inactive" : "Active";
    try {
      const { data } = await api.put(`/product-names/${item.id}`, {
        name_english: item.name_english,
        name_tamil: item.name_tamil,
        status
      });
      setProductNames((items) => items.map((saved) => saved.id === item.id ? data : saved));
      toast.success(`Product name ${status.toLowerCase()}.`);
    } catch (error) {
      console.error("Failed to update product name status:", error);
      toast.error(error.response?.data?.message || error.message || "Could not update product name status.");
    }
  };

  return (
    <main className="space-y-5">
      <header className="rounded-2xl bg-gradient-to-r from-[#063f36] to-[#0b6b5b] px-6 py-6 text-white shadow-sm">
        <p className="text-[10px] font-extrabold uppercase tracking-[0.18em] text-emerald-200">Product setup</p>
        <h1 className="mt-1 text-2xl font-black">Product Names</h1>
        <p className="mt-2 text-sm text-white/75">Manage English and Tamil names used in manual billing.</p>
      </header>

      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
        <div className="mb-4 flex items-center gap-3">
          <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-100 text-emerald-800"><FiTag size={19} /></span>
          <h2 className="text-base font-extrabold text-slate-900">{editingId ? "Edit Product Name" : "Add Product Name"}</h2>
        </div>
        <form onSubmit={saveProductName} className="grid gap-4 md:grid-cols-2">
          <label className="text-xs font-semibold text-slate-600">
            Product Name (English)<span className="ml-1 text-rose-500">*</span>
            <input id="product-name-english" className={inputClass} value={form.name_english} maxLength={150} required placeholder="Example: Gold Necklace" onChange={(event) => setForm((current) => ({ ...current, name_english: event.target.value }))} />
          </label>
          <label className="text-xs font-semibold text-slate-600">
            Product Name (Tamil)<span className="ml-1 text-rose-500">*</span>
            <input className={inputClass} value={form.name_tamil} maxLength={150} required placeholder="Enter the Tamil product name" onChange={(event) => setForm((current) => ({ ...current, name_tamil: event.target.value }))} />
          </label>
          <div className="flex flex-wrap gap-2 md:col-span-2">
            <button type="submit" disabled={saving} className="inline-flex items-center gap-2 rounded-lg bg-[#00695C] px-4 py-2.5 text-sm font-bold text-white transition hover:bg-[#008577] disabled:opacity-60">
              {editingId ? <FiCheck /> : <FiPlus />}{saving ? "Saving..." : editingId ? "Save Changes" : "Add Name"}
            </button>
            {editingId && <button type="button" onClick={resetForm} className="inline-flex items-center gap-2 rounded-lg border border-slate-200 px-4 py-2.5 text-sm font-bold text-slate-600 hover:bg-slate-50"><FiX />Cancel</button>}
          </div>
        </form>
      </section>

      <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        <header className="flex flex-col gap-4 border-b border-slate-100 p-5">
          <div>
            <h2 className="text-base font-extrabold text-slate-900">Saved Product Names</h2>
            <p className="mt-1 text-xs text-slate-500">Inactive names stay on existing bills but are hidden from new selections. English and Tamil names must each be unique per shop; Excel imports skip duplicates without overwriting.</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded-full bg-sky-50 px-3 py-2 text-xs font-bold text-sky-700">{productNames.length} total</span>
            <input ref={importInputRef} type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" className="hidden" onChange={importNames} />
            <button type="button" onClick={() => importInputRef.current?.click()} disabled={importing} className="inline-flex items-center gap-2 rounded-lg border border-slate-200 px-3.5 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60">
              <FiUpload />{importing ? "Importing..." : "Import Excel"}
            </button>
            <button type="button" onClick={() => void exportNames(true, "product-names.xlsx")} disabled={exporting || productNames.length === 0} className="inline-flex items-center gap-2 rounded-lg border border-sky-200 bg-sky-50 px-3.5 py-2.5 text-sm font-semibold text-sky-800 hover:bg-sky-100 disabled:opacity-60">
              <FiDownload />{exporting ? "Preparing..." : "Export Excel"}
            </button>
            <button type="button" onClick={() => void exportNames(false, "product-names-template.xlsx")} disabled={exporting} className="inline-flex items-center gap-2 rounded-lg border border-slate-200 px-3.5 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60">
              <FiFileText />Template
            </button>
            <label className="relative block w-full sm:ml-auto sm:max-w-xs">
              <FiSearch className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <span className="sr-only">Search product names</span>
              <input className={`${inputClass} mt-0 pl-9`} value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search product names..." />
            </label>
          </div>
        </header>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[700px] text-left text-sm">
            <thead className="bg-[#063f36] text-[10px] uppercase tracking-wide text-white">
              <tr><th className="px-5 py-3.5">English Name</th><th className="px-5 py-3.5">Tamil Name</th><th className="px-5 py-3.5">Status</th><th className="px-5 py-3.5 text-right">Actions</th></tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr><td colSpan="4" className="px-5 py-12 text-center text-slate-500">Loading product names...</td></tr>
              ) : visibleProductNames.length === 0 ? (
                <tr><td colSpan="4" className="px-5 py-12 text-center text-slate-500">{productNames.length ? "No product names match your search." : "No saved product names yet. Add one above to use it in manual billing."}</td></tr>
              ) : visibleProductNames.map((item) => (
                <tr key={item.id} className="hover:bg-emerald-50/40">
                  <td className="px-5 py-4 font-semibold text-slate-800">{item.name_english}</td>
                  <td className="px-5 py-4 text-slate-700" lang="ta">{item.name_tamil}</td>
                  <td className="px-5 py-4"><span className={`rounded-full px-2.5 py-1 text-[10px] font-bold ${item.status === "Active" ? "bg-sky-50 text-sky-700" : "bg-slate-100 text-slate-500"}`}>{item.status}</span></td>
                  <td className="px-5 py-4">
                    <div className="flex items-center justify-end gap-3">
                      <button type="button" onClick={() => editProductName(item)} className="text-sky-700 hover:text-sky-900" aria-label={`Edit ${item.name_english}`} title="Edit"><FiEdit2 /></button>
                      <button type="button" onClick={() => void toggleProductNameStatus(item)} className={`text-xs font-semibold ${item.status === "Active" ? "text-rose-600 hover:text-rose-800" : "text-emerald-700 hover:text-emerald-900"}`}>{item.status === "Active" ? "Deactivate" : "Activate"}</button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </main>
  );
}
