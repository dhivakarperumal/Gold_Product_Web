import { useEffect, useState } from "react";
import { FiArrowLeft, FiHash, FiSave } from "react-icons/fi";
import { Link } from "react-router-dom";
import { toast } from "react-hot-toast";
import api from "../../api";

const CODE_TYPES = [
  { key: "product", label: "Product" },
  { key: "tackOrder", label: "Take Order" },
  { key: "billing", label: "Billing" },
  { key: "loan", label: "Loan" },
  { key: "customer", label: "Customer" },
  { key: "category", label: "Category" },
  { key: "metal", label: "Metal" }
];

function getSettingsPayload(settings) {
  return {
    ...settings,
    codes: Object.fromEntries(CODE_TYPES.map(({ key }) => [
      key,
      { ...settings.codes[key], digits: Number(settings.codes[key].digits) }
    ]))
  };
}

const CodeSettings = () => {
  const [settings, setSettings] = useState(null);
  const [savedSettings, setSavedSettings] = useState(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let active = true;
    api.get("/code-settings")
      .then(({ data }) => {
        if (active) {
          setSettings(data);
          setSavedSettings(data);
        }
      })
      .catch((error) => {
        console.error("Failed to load code settings:", error);
        toast.error(error.response?.data?.message || "Could not load code settings.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, []);

  const updateSetting = (field, value) => {
    setSettings((current) => ({ ...current, [field]: value }));
  };

  const updateCode = (key, field, value) => {
    setSettings((current) => ({
      ...current,
      codes: {
        ...current.codes,
        [key]: { ...current.codes[key], [field]: value }
      }
    }));
  };

  const saveSettings = async (event) => {
    event.preventDefault();
    if (!settings || saving || !hasChanges) return;
    setSaving(true);
    try {
      const payload = getSettingsPayload(settings);
      const { data } = await api.put("/code-settings", payload);
      setSettings(data);
      setSavedSettings(data);
      toast.success("Code settings updated successfully.");
    } catch (error) {
      console.error("Failed to save code settings:", error);
      toast.error(error.response?.data?.message || "Could not save code settings.");
    } finally {
      setSaving(false);
    }
  };

  const hasChanges = settings && savedSettings
    ? JSON.stringify(getSettingsPayload(settings)) !== JSON.stringify(getSettingsPayload(savedSettings))
    : false;

  return (
    <main className="mx-auto max-w-5xl space-y-6">
      <header className="rounded-2xl bg-gradient-to-r from-[#003B3B] via-[#00594f] to-[#087568] px-5 py-6 text-white shadow-lg sm:px-7">
        <Link to="/admin/settings" className="inline-flex items-center gap-2 text-sm font-semibold text-white/80 transition hover:text-white">
          <FiArrowLeft /> All Settings
        </Link>
        <p className="mt-4 text-xs font-bold uppercase tracking-[0.18em] text-emerald-200">Admin preferences</p>
        <h1 className="mt-1 text-2xl font-black sm:text-3xl">Code Generation</h1>
        <p className="mt-2 max-w-2xl text-sm text-white/75">Choose code settings for products, orders, loans, customers, categories, and metals. Billing invoices use the fixed shop-name, date, and continuous sequence format.</p>
      </header>

      <form onSubmit={saveSettings} className="space-y-6 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-7">
        {loading ? (
          <p className="text-sm text-slate-500">Loading code settings...</p>
        ) : settings ? (
          <>
            <section className="grid gap-5 sm:grid-cols-2">
              <label className="block text-sm font-semibold text-slate-700">
                Shop prefix
                <input
                  value={settings.shopPrefix}
                  onChange={(event) => updateSetting("shopPrefix", event.target.value.toUpperCase())}
                  maxLength={10}
                  required
                  className="mt-2 block w-full rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm font-normal uppercase text-slate-800 outline-none focus:border-[#008577] focus:bg-white focus:ring-2 focus:ring-emerald-100"
                />
                <span className="mt-1 block text-xs font-normal text-slate-500">Defaults to the first two characters of your shop name.</span>
              </label>
              <label className="block text-sm font-semibold text-slate-700">
                Separator
                <select
                  value={settings.separator}
                  onChange={(event) => updateSetting("separator", event.target.value)}
                  className="mt-2 block w-full rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm font-normal text-slate-800 outline-none focus:border-[#008577] focus:bg-white focus:ring-2 focus:ring-emerald-100"
                >
                  <option value="-">Hyphen (-)</option>
                  <option value="_">Underscore (_)</option>
                  <option value="/">Slash (/)</option>
                </select>
              </label>
            </section>

            <section className="overflow-x-auto rounded-xl border border-slate-200">
              <div className="min-w-[540px]">
              <div className="grid grid-cols-[minmax(100px,1fr)_minmax(90px,1fr)_minmax(90px,1fr)_minmax(150px,1.3fr)] gap-3 bg-slate-50 px-4 py-3 text-xs font-bold uppercase tracking-wide text-slate-500">
                <span>Record type</span>
                <span>Type code</span>
                <span>Number length</span>
                <span>Example</span>
              </div>
              {CODE_TYPES.map(({ key, label }) => {
                const config = settings.codes[key];
                if (key === "billing") {
                  return (
                    <div key={key} className="grid grid-cols-[minmax(100px,1fr)_minmax(90px,1fr)_minmax(90px,1fr)_minmax(150px,1.3fr)] items-center gap-3 border-t border-slate-100 px-4 py-3">
                      <span className="text-sm font-bold text-slate-800">{label}</span>
                      <span className="col-span-2 text-xs font-medium text-slate-500">Fixed: shop prefix + YYYYMMDD + continuous sequence</span>
                      <span className="flex items-center gap-2 truncate rounded-lg bg-emerald-50 px-3 py-2 font-mono text-sm font-bold text-emerald-900">
                        <FiHash className="shrink-0" /> MS-YYYYMMDD-001
                      </span>
                    </div>
                  );
                }
                const preview = [
                  settings.shopPrefix || "SR",
                  config.prefix || "PR",
                  "1".padStart(Number(config.digits) || 3, "0")
                ].join(settings.separator);
                return (
                  <div key={key} className="grid grid-cols-[minmax(100px,1fr)_minmax(90px,1fr)_minmax(90px,1fr)_minmax(150px,1.3fr)] items-center gap-3 border-t border-slate-100 px-4 py-3">
                    <span className="text-sm font-bold text-slate-800">{label}</span>
                    <input
                      aria-label={`${label} type code`}
                      value={config.prefix}
                      onChange={(event) => updateCode(key, "prefix", event.target.value.toUpperCase())}
                      maxLength={12}
                      required
                      className="min-w-0 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm uppercase outline-none focus:border-[#008577] focus:ring-2 focus:ring-emerald-100"
                    />
                    <input
                      aria-label={`${label} number length`}
                      type="number"
                      min="1"
                      max="8"
                      value={config.digits}
                      onChange={(event) => updateCode(key, "digits", event.target.value)}
                      required
                      className="min-w-0 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm outline-none focus:border-[#008577] focus:ring-2 focus:ring-emerald-100"
                    />
                    <span className="flex items-center gap-2 truncate rounded-lg bg-emerald-50 px-3 py-2 font-mono text-sm font-bold text-emerald-900">
                      <FiHash className="shrink-0" /> {preview}
                    </span>
                  </div>
                );
              })}
              </div>
            </section>

            <div className="flex justify-end border-t border-slate-100 pt-5">
              <button type="submit" disabled={saving || !hasChanges} className="inline-flex items-center gap-2 rounded-xl bg-[#00695C] px-5 py-3 text-sm font-bold text-white shadow-sm transition hover:bg-[#008577] disabled:cursor-not-allowed disabled:opacity-50">
                <FiSave /> {saving ? "Saving..." : "Save Code Settings"}
              </button>
            </div>
          </>
        ) : (
          <p role="alert" className="text-sm text-rose-700">Code settings could not be loaded.</p>
        )}
      </form>
    </main>
  );
};

export default CodeSettings;
