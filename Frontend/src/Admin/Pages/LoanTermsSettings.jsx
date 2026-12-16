import { useEffect, useState } from "react";
import { FiArrowLeft, FiPlus, FiSave, FiTrash2 } from "react-icons/fi";
import { Link } from "react-router-dom";
import { toast } from "react-hot-toast";
import { DEFAULT_RECEIPT_SETTINGS, getReceiptSettings, saveReceiptSettings } from "./receiptSettings";

const MAX_LOAN_CONDITIONS = 20;
const MAX_CONDITION_LENGTH = 1500;
const fieldClass = "mt-2 block w-full rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm font-normal text-slate-800 outline-none transition focus:border-[#008577] focus:bg-white focus:ring-2 focus:ring-emerald-100";

const LoanTermsSettings = () => {
  const [settings, setSettings] = useState({ ...DEFAULT_RECEIPT_SETTINGS });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let active = true;
    getReceiptSettings()
      .then((savedSettings) => {
        if (active) {
          setSettings({
            ...savedSettings,
            loanConditions: Array.isArray(savedSettings.loanConditions) ? savedSettings.loanConditions : []
          });
        }
      })
      .catch((error) => {
        console.error("Failed to load loan terms:", error);
        toast.error(error.response?.data?.message || "Could not load loan terms.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, []);

  const updateCondition = (index, field, value) => {
    setSettings((current) => ({
      ...current,
      loanConditions: current.loanConditions.map((condition, conditionIndex) => (
        conditionIndex === index ? { ...condition, [field]: value } : condition
      ))
    }));
  };

  const addCondition = () => {
    setSettings((current) => ({
      ...current,
      loanConditions: [...current.loanConditions, { english: "", tamil: "" }]
    }));
  };

  const removeCondition = (index) => {
    setSettings((current) => ({
      ...current,
      loanConditions: current.loanConditions.filter((_, conditionIndex) => conditionIndex !== index)
    }));
  };

  const saveSettings = async (event) => {
    event.preventDefault();
    if (saving || loading) return;
    setSaving(true);
    try {
      const savedSettings = await saveReceiptSettings(settings);
      setSettings({
        ...savedSettings,
        loanConditions: Array.isArray(savedSettings.loanConditions) ? savedSettings.loanConditions : []
      });
      toast.success("Loan terms and conditions saved.");
    } catch (error) {
      console.error("Failed to save loan terms:", error);
      toast.error(error.response?.data?.message || error.message || "Could not save loan terms.");
    } finally {
      setSaving(false);
    }
  };

  const conditions = settings.loanConditions.filter((condition) => condition.english.trim() || condition.tamil.trim());

  return (
    <main className="mx-auto max-w-7xl space-y-6">
      <header className="rounded-2xl bg-gradient-to-r from-[#003B3B] via-[#00594f] to-[#087568] px-5 py-6 text-white shadow-lg sm:px-7">
        <Link to="/admin/settings" className="inline-flex items-center gap-2 text-sm font-semibold text-white/80 transition hover:text-white">
          <FiArrowLeft /> All Settings
        </Link>
        <p className="mt-4 text-xs font-bold uppercase tracking-[0.18em] text-emerald-200">Loan document preferences</p>
        <h1 className="mt-1 text-2xl font-black sm:text-3xl">Loan Terms &amp; Conditions</h1>
        <p className="mt-2 max-w-2xl text-sm text-white/75">Add, edit, and remove bilingual clauses printed as a separate terms page in the customer copy of the loan agreement.</p>
      </header>

      <div className="grid items-start gap-6 xl:grid-cols-2">
        <form onSubmit={saveSettings} className="space-y-5 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-7">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-extrabold text-slate-900">Conditions</h2>
              <p className="mt-1 text-xs text-slate-500">Enter the approved wording in English, Tamil, or both. Conditions are numbered automatically.</p>
            </div>
            <button
              type="button"
              onClick={addCondition}
              disabled={loading || saving || settings.loanConditions.length >= MAX_LOAN_CONDITIONS}
              className="inline-flex items-center gap-2 rounded-lg bg-[#00695C] px-4 py-2.5 text-sm font-bold text-white transition hover:bg-[#008577] disabled:cursor-not-allowed disabled:opacity-50"
            >
              <FiPlus /> Add condition
            </button>
          </div>

          {loading ? (
            <p className="text-sm text-slate-500">Loading loan conditions...</p>
          ) : settings.loanConditions.length ? (
            <ol className="space-y-4">
              {settings.loanConditions.map((condition, index) => (
                <li key={index} className="rounded-xl border border-slate-200 bg-slate-50 p-4">
                  <div className="mb-3 flex items-center justify-between">
                    <span className="text-sm font-bold text-slate-700">Condition {index + 1}</span>
                    <button
                      type="button"
                      onClick={() => removeCondition(index)}
                      disabled={saving}
                      aria-label={`Remove condition ${index + 1}`}
                      className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-bold text-rose-700 transition hover:bg-rose-50 disabled:opacity-50"
                    >
                      <FiTrash2 /> Remove
                    </button>
                  </div>
                  <label className="block text-sm font-semibold text-slate-700">
                    English
                    <textarea
                      value={condition.english}
                      onChange={(event) => updateCondition(index, "english", event.target.value)}
                      maxLength={MAX_CONDITION_LENGTH}
                      rows={3}
                      disabled={saving}
                      placeholder="Enter the approved English condition"
                      className={fieldClass}
                    />
                    <span className="mt-1 block text-right text-xs font-normal text-slate-400">{condition.english.length}/{MAX_CONDITION_LENGTH}</span>
                  </label>
                  <label className="mt-3 block text-sm font-semibold text-slate-700">
                    Tamil
                    <textarea
                      value={condition.tamil}
                      onChange={(event) => updateCondition(index, "tamil", event.target.value)}
                      maxLength={MAX_CONDITION_LENGTH}
                      rows={3}
                      disabled={saving}
                      placeholder="அங்கீகரிக்கப்பட்ட நிபந்தனையை உள்ளிடவும்"
                      className={fieldClass}
                    />
                    <span className="mt-1 block text-right text-xs font-normal text-slate-400">{condition.tamil.length}/{MAX_CONDITION_LENGTH}</span>
                  </label>
                </li>
              ))}
            </ol>
          ) : (
            <p className="rounded-xl border border-dashed border-slate-300 bg-slate-50 px-4 py-8 text-center text-sm text-slate-500">
              No loan conditions added yet. Add the approved wording to include it in customer loan copies.
            </p>
          )}

          <p className="text-xs text-slate-500">Up to {MAX_LOAN_CONDITIONS} conditions. Blank conditions are ignored. Saved changes appear in newly generated loan documents.</p>
          <div className="flex justify-end border-t border-slate-100 pt-5">
            <button type="submit" disabled={saving || loading} className="inline-flex items-center gap-2 rounded-xl bg-[#00695C] px-5 py-3 text-sm font-bold text-white shadow-sm transition hover:bg-[#008577] disabled:cursor-not-allowed disabled:opacity-50">
              <FiSave /> {saving ? "Saving..." : "Save Loan Conditions"}
            </button>
          </div>
        </form>

        <aside className="space-y-3 xl:sticky xl:top-6">
          <div>
            <h2 className="text-lg font-extrabold text-slate-900">Customer Copy Preview</h2>
            <p className="mt-1 text-xs text-slate-500">This is how the extra terms page will appear in the printed customer copy.</p>
          </div>
          <section aria-label="Loan conditions preview" className="min-h-72 rounded-xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
            <p className="text-center text-xs font-bold uppercase tracking-widest text-[#00695C]">Customer Copy</p>
            <h3 className="mt-2 border-b border-slate-200 pb-3 text-center text-lg font-black text-slate-900">Loan Terms &amp; Conditions</h3>
            {conditions.length ? (
              <ol className="mt-5 list-decimal space-y-4 pl-5 text-sm leading-relaxed text-slate-700">
                {conditions.map((condition, index) => (
                  <li key={`${index}-${condition.english}`}>
                    {condition.english && <p className="whitespace-pre-wrap">{condition.english}</p>}
                    {condition.tamil && <p lang="ta" className="mt-1 whitespace-pre-wrap text-slate-600">{condition.tamil}</p>}
                  </li>
                ))}
              </ol>
            ) : (
              <p className="mt-6 text-center text-sm text-slate-400">Add conditions to preview the customer document.</p>
            )}
          </section>
        </aside>
      </div>
    </main>
  );
};

export default LoanTermsSettings;
