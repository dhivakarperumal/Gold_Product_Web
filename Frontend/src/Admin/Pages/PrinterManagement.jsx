import { useCallback, useEffect, useMemo, useState } from "react";
import {
    FiCheckCircle,
    FiEdit2,
    FiLoader,
    FiPlus,
    FiPrinter,
    FiRefreshCw,
    FiTrash2,
    FiX
} from "react-icons/fi";
import toast from "react-hot-toast";
import api from "../../api";
const CONNECTION_TYPES = [
    ["bluetooth", "Bluetooth Thermal Printer"],
    ["lan", "LAN / Ethernet Thermal Printer"],
    ["wifi", "Wi-Fi Thermal Printer"],
    ["usb", "USB Thermal Printer"],
    ["windows", "Windows Printer"],
    ["a4", "A4 Printer"]
];
const EMPTY_FORM = {
    printerName: "",
    connectionType: "windows",
    brand: "",
    model: "",
    ipAddress: "",
    port: "9100",
    bluetoothDeviceId: "",
    bluetoothDeviceName: "",
    windowsPrinterName: "",
    paperSize: "80mm",
    printWidth: "48",
    characterEncoding: "CP437",
    copies: "1",
    printContext: "all",
    isDefault: false,
    isActive: true
};

const fieldClass = "mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800 outline-none transition focus:border-emerald-700 focus:ring-2 focus:ring-emerald-100";
const buttonClass = "inline-flex items-center justify-center gap-2 rounded-lg bg-[#00695C] px-4 py-2 text-sm font-bold text-white transition hover:bg-[#00574c] disabled:cursor-not-allowed disabled:opacity-50";

const PrinterManagement = () => {
    const [printers, setPrinters] = useState([]);
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);
    const [form, setForm] = useState(EMPTY_FORM);
    const [editingId, setEditingId] = useState(null);
    const [formOpen, setFormOpen] = useState(false);

    const loadData = useCallback(async () => {
        try {
            const printerResponse = await api.get("/printers");
            setPrinters(printerResponse.data);
        } catch (error) {
            toast.error(error.response?.data?.message || "Could not load printer settings");
        }
    }, []);

    useEffect(() => {
        let mounted = true;
        const loadInitialData = async () => {
            try {
                const printerResponse = await api.get("/printers");
                if (mounted) {
                    setPrinters(printerResponse.data);
                }
            } catch (error) {
                if (mounted) toast.error(error.response?.data?.message || "Could not load printer settings");
            } finally {
                if (mounted) setLoading(false);
            }
        };
        loadInitialData();
        return () => {
            mounted = false;
        };
    }, []);

    const counts = useMemo(() => ({
        total: printers.length,
        active: printers.filter((printer) => printer.isActive).length
    }), [printers]);

    const updateForm = (key, value) => setForm((current) => ({ ...current, [key]: value }));

    const openAddForm = () => {
        setEditingId(null);
        setForm({ ...EMPTY_FORM });
        setFormOpen(true);
    };

    const openEditForm = (printer) => {
        setEditingId(printer.id);
        setForm({
            ...printer,
            port: String(printer.port || 9100),
            printWidth: String(printer.printWidth),
            copies: String(printer.copies)
        });
        setFormOpen(true);
    };

    const submitForm = async (event) => {
        event.preventDefault();
        setSaving(true);
        const payload = {
            ...form,
            port: form.port ? Number(form.port) : null,
            printWidth: Number(form.printWidth),
            copies: Number(form.copies)
        };
        try {
            if (editingId) {
                await api.put(`/printers/${editingId}`, payload);
            } else {
                await api.post("/printers", payload);
            }
            toast.success(editingId ? "Printer updated" : "Printer added");
            setFormOpen(false);
            await loadData();
        } catch (error) {
            toast.error(error.response?.data?.message || "Could not save printer");
        } finally {
            setSaving(false);
        }
    };

    const toggleStatus = async (printer) => {
        try {
            await api.patch(`/printers/${printer.id}/status`, { isActive: !printer.isActive });
            toast.success(printer.isActive ? "Printer deactivated" : "Printer activated");
            await loadData();
        } catch (error) {
            toast.error(error.response?.data?.message || "Could not update printer status");
        }
    };

    const removePrinter = async (printer) => {
        if (!window.confirm(`Delete "${printer.printerName}"? Its print history will remain.`)) return;
        try {
            await api.delete(`/printers/${printer.id}`);
            toast.success("Printer deleted");
            await loadData();
        } catch (error) {
            toast.error(error.response?.data?.message || "Could not delete printer");
        }
    };

    const connectionFields = ["lan", "wifi"].includes(form.connectionType);
    const windowsFields = ["usb", "windows", "a4"].includes(form.connectionType);

    return (
        <main className="space-y-6">
            <header className="rounded-2xl bg-gradient-to-r from-[#003B3B] via-[#00594f] to-[#087568] px-5 py-6 text-white shadow-lg sm:px-7">
                <p className="text-xs font-bold uppercase tracking-[0.18em] text-emerald-200">Saved settings</p>
                <div className="mt-1 flex flex-wrap items-end justify-between gap-4">
                    <div>
                        <h1 className="text-2xl font-black sm:text-3xl">Printer Management</h1>
                        <p className="mt-2 max-w-2xl text-sm text-white/75">Manage printer profiles for this shop account. Select the actual printer from your browser's print dialog when printing documents.</p>
                    </div>
                    <button className="inline-flex items-center gap-2 rounded-lg bg-white px-4 py-2.5 text-sm font-extrabold text-[#00594f] transition hover:bg-emerald-50" onClick={openAddForm} type="button">
                        <FiPlus /> Add printer
                    </button>
                </div>
            </header>

            <section aria-label="Printer summary" className="grid gap-3 sm:grid-cols-2">
                {[
                    ["Configured printers", counts.total],
                    ["Active profiles", counts.active]
                ].map(([label, value]) => (
                    <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm" key={label}>
                        <p className="text-xs font-bold uppercase tracking-wide text-slate-500">{label}</p>
                        <p className="mt-1 text-2xl font-black text-slate-900">{value}</p>
                    </div>
                ))}
            </section>

            <section className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
                <div className="flex items-center justify-between border-b border-slate-200 px-4 py-4">
                    <div>
                        <h2 className="font-extrabold text-slate-900">Your printers</h2>
                        <p className="mt-1 text-xs text-slate-500">Each profile is private to your admin account.</p>
                    </div>
                    <button aria-label="Refresh printer list" className="rounded-lg border border-slate-200 p-2 text-slate-600 hover:bg-slate-50" onClick={loadData} type="button">
                        <FiRefreshCw />
                    </button>
                </div>
                {loading ? (
                    <div className="flex justify-center p-12"><FiLoader className="animate-spin text-2xl text-emerald-700" /></div>
                ) : printers.length === 0 ? (
                    <div className="p-10 text-center">
                        <FiPrinter className="mx-auto text-3xl text-slate-300" />
                        <p className="mt-3 font-bold text-slate-800">No printers configured</p>
                        <p className="mt-1 text-sm text-slate-500">Add a printer profile to get started.</p>
                    </div>
                ) : (
                    <div className="divide-y divide-slate-100">
                        {printers.map((printer) => (
                            <article className="flex flex-col gap-4 px-4 py-4 lg:flex-row lg:items-center lg:justify-between" key={printer.id}>
                                <div className="flex min-w-0 items-start gap-3">
                                    <span className="rounded-xl bg-emerald-50 p-3 text-xl text-[#00695C]"><FiPrinter /></span>
                                    <div className="min-w-0">
                                        <div className="flex flex-wrap items-center gap-2">
                                            <h3 className="font-extrabold text-slate-900">{printer.printerName}</h3>
                                            <span className={`rounded-full px-2.5 py-1 text-[11px] font-extrabold ${printer.isActive ? "bg-green-100 text-green-800" : "bg-slate-100 text-slate-600"}`}>{printer.isActive ? "ACTIVE" : "INACTIVE"}</span>
                                        </div>
                                        <p className="mt-1 text-sm text-slate-600">{CONNECTION_TYPES.find(([value]) => value === printer.connectionType)?.[1]} · {printer.paperSize} · {printer.printContext}</p>
                                        <p className="mt-1 break-all text-xs text-slate-500">{printer.ipAddress ? `${printer.ipAddress}:${printer.port}` : printer.bluetoothDeviceName || printer.windowsPrinterName || [printer.brand, printer.model].filter(Boolean).join(" ") || "No device details"}</p>
                                    </div>
                                </div>
                                <div className="flex flex-wrap gap-2">
                                    <button aria-label={`Edit ${printer.printerName}`} className="rounded-lg border border-slate-200 p-2 text-slate-600 hover:bg-slate-50" onClick={() => openEditForm(printer)} type="button"><FiEdit2 /></button>
                                    <button className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50" onClick={() => toggleStatus(printer)} type="button">{printer.isActive ? "Deactivate" : "Activate"}</button>
                                    <button aria-label={`Delete ${printer.printerName}`} className="rounded-lg border border-red-200 p-2 text-red-600 hover:bg-red-50" onClick={() => removePrinter(printer)} type="button"><FiTrash2 /></button>
                                </div>
                            </article>
                        ))}
                    </div>
                )}
            </section>

            {formOpen && (
                <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-slate-950/50 p-4" role="presentation">
                    <form className="my-auto max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-2xl bg-white p-5 shadow-2xl sm:p-6" onSubmit={submitForm}>
                        <div className="flex items-start justify-between gap-4">
                            <div>
                                <h2 className="text-xl font-black text-slate-900">{editingId ? "Edit printer" : "Add printer"}</h2>
                                <p className="mt-1 text-sm text-slate-500">Fields update to match the selected connection type.</p>
                            </div>
                            <button aria-label="Close form" className="rounded-lg p-2 text-slate-500 hover:bg-slate-100" onClick={() => setFormOpen(false)} type="button"><FiX /></button>
                        </div>
                        <div className="mt-5 grid gap-4 sm:grid-cols-2">
                            <label className="text-sm font-bold text-slate-700">Printer name<input className={fieldClass} maxLength={120} onChange={(event) => updateForm("printerName", event.target.value)} required value={form.printerName} /></label>
                            <label className="text-sm font-bold text-slate-700">Connection type<select className={fieldClass} onChange={(event) => setForm((current) => ({ ...current, connectionType: event.target.value, paperSize: event.target.value === "a4" ? "A4" : current.paperSize === "A4" && ["bluetooth", "lan", "wifi", "usb"].includes(event.target.value) ? "80mm" : current.paperSize }))} value={form.connectionType}>{CONNECTION_TYPES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
                            <label className="text-sm font-bold text-slate-700">Brand<input className={fieldClass} maxLength={100} onChange={(event) => updateForm("brand", event.target.value)} value={form.brand || ""} /></label>
                            <label className="text-sm font-bold text-slate-700">Model<input className={fieldClass} maxLength={100} onChange={(event) => updateForm("model", event.target.value)} value={form.model || ""} /></label>
                            {connectionFields && <>
                                <label className="text-sm font-bold text-slate-700">IP address<input className={fieldClass} maxLength={45} onChange={(event) => updateForm("ipAddress", event.target.value)} placeholder="192.168.1.100" required value={form.ipAddress || ""} /></label>
                                <label className="text-sm font-bold text-slate-700">Port<input className={fieldClass} max="65535" min="1" onChange={(event) => updateForm("port", event.target.value)} required type="number" value={form.port || "9100"} /></label>
                            </>}
                            {form.connectionType === "bluetooth" && <>
                                <label className="text-sm font-bold text-slate-700">Bluetooth device name<input className={fieldClass} maxLength={120} onChange={(event) => updateForm("bluetoothDeviceName", event.target.value)} value={form.bluetoothDeviceName || ""} /></label>
                            </>}
                            {windowsFields && <>
                                <label className="text-sm font-bold text-slate-700">Printer or queue name<input className={fieldClass} maxLength={255} onChange={(event) => updateForm("windowsPrinterName", event.target.value)} value={form.windowsPrinterName || ""} /></label>
                            </>}
                            <label className="text-sm font-bold text-slate-700">Paper size<select className={fieldClass} disabled={form.connectionType === "a4"} onChange={(event) => updateForm("paperSize", event.target.value)} value={form.paperSize}><option value="58mm">58mm Thermal</option><option value="80mm">80mm Thermal</option><option value="A4">A4</option></select></label>
                            <label className="text-sm font-bold text-slate-700">Print context<select className={fieldClass} onChange={(event) => updateForm("printContext", event.target.value)} value={form.printContext}><option value="all">All printing</option><option value="receipt">Customer receipts</option><option value="loan">Loan receipts</option><option value="invoice">Billing invoices</option></select></label>
                            <label className="text-sm font-bold text-slate-700">Print width (characters)<input className={fieldClass} max="120" min="16" onChange={(event) => updateForm("printWidth", event.target.value)} type="number" value={form.printWidth} /></label>
                            <label className="text-sm font-bold text-slate-700">Character encoding<input className={fieldClass} maxLength={40} onChange={(event) => updateForm("characterEncoding", event.target.value)} value={form.characterEncoding} /></label>
                            <label className="text-sm font-bold text-slate-700">Number of copies<input className={fieldClass} max="10" min="1" onChange={(event) => updateForm("copies", event.target.value)} type="number" value={form.copies} /></label>
                            <label className="flex items-center gap-2 self-end rounded-lg border border-slate-200 px-3 py-2.5 text-sm font-bold text-slate-700"><input checked={form.isActive} onChange={(event) => updateForm("isActive", event.target.checked)} type="checkbox" /> Active</label>
                        </div>
                        <div className="mt-6 flex justify-end gap-2">
                            <button className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-bold text-slate-700 hover:bg-slate-50" onClick={() => setFormOpen(false)} type="button">Cancel</button>
                            <button className={buttonClass} disabled={saving} type="submit">{saving ? <FiLoader className="animate-spin" /> : <FiCheckCircle />}{editingId ? "Save changes" : "Add printer"}</button>
                        </div>
                    </form>
                </div>
            )}

        </main>
    );
};

export default PrinterManagement;
