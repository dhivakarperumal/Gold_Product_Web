import { useCallback, useEffect, useMemo, useState } from "react";
import {
    FiCheckCircle,
    FiEdit2,
    FiLink,
    FiLoader,
    FiPlus,
    FiPrinter,
    FiRefreshCw,
    FiShield,
    FiTrash2,
    FiX
} from "react-icons/fi";
import toast from "react-hot-toast";
import api from "../../api";
import {
    AGENT_TOKEN_KEY,
    AGENT_URL_KEY,
    callPrinterAgent,
    DEFAULT_PRINTER_AGENT_URL
} from "../printerAgent";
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
    const [history, setHistory] = useState([]);
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);
    const [form, setForm] = useState(EMPTY_FORM);
    const [editingId, setEditingId] = useState(null);
    const [formOpen, setFormOpen] = useState(false);
    const [previewPrinter, setPreviewPrinter] = useState(null);
    const [agentUrl, setAgentUrl] = useState(() => localStorage.getItem(AGENT_URL_KEY) || DEFAULT_PRINTER_AGENT_URL);
    const [agentToken, setAgentToken] = useState(() => localStorage.getItem(AGENT_TOKEN_KEY) || "");
    const [windowsPrinters, setWindowsPrinters] = useState([]);
    const [bluetoothDevices, setBluetoothDevices] = useState([]);
    const [devicesLoading, setDevicesLoading] = useState(false);
    const [busyPrinterId, setBusyPrinterId] = useState(null);

    const callAgent = useCallback(
        (path, body) => callPrinterAgent(path, body, { agentUrl, agentToken }),
        [agentToken, agentUrl]
    );

    const loadData = useCallback(async () => {
        try {
            const [printerResponse, historyResponse] = await Promise.all([
                api.get("/printers"),
                api.get("/printers/print-history")
            ]);
            setPrinters(printerResponse.data);
            setHistory(historyResponse.data);
        } catch (error) {
            toast.error(error.response?.data?.message || "Could not load printer settings");
        }
    }, []);

    useEffect(() => {
        let mounted = true;
        const loadInitialData = async () => {
            try {
                const [printerResponse, historyResponse] = await Promise.all([
                    api.get("/printers"),
                    api.get("/printers/print-history")
                ]);
                if (mounted) {
                    setPrinters(printerResponse.data);
                    setHistory(historyResponse.data);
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
        active: printers.filter((printer) => printer.isActive).length,
        defaults: printers.filter((printer) => printer.isDefault).length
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

    const saveAgentSettings = () => {
        localStorage.setItem(AGENT_URL_KEY, agentUrl.trim());
        localStorage.setItem(AGENT_TOKEN_KEY, agentToken.trim());
        toast.success("Local printer-agent settings saved on this browser");
    };

    const discoverDevices = async () => {
        setDevicesLoading(true);
        try {
            if (form.connectionType === "bluetooth") {
                const result = await callAgent("/api/v1/bluetooth/discover");
                setBluetoothDevices(result.devices || []);
            } else {
                const result = await callAgent("/api/v1/windows/printers");
                setWindowsPrinters(result.printers || []);
            }
        } catch (error) {
            toast.error(error.message || "Could not discover local printers");
        } finally {
            setDevicesLoading(false);
        }
    };

    const discoverWindowsPrinters = async () => {
        setDevicesLoading(true);
        try {
            const result = await callAgent("/api/v1/windows/printers");
            setWindowsPrinters(result.printers || []);
        } catch (error) {
            toast.error(error.message || "Could not discover Windows printers");
        } finally {
            setDevicesLoading(false);
        }
    };

    const pairBluetoothDevice = async () => {
        if (!form.bluetoothDeviceId) {
            toast.error("Choose a Bluetooth device first");
            return;
        }
        setDevicesLoading(true);
        try {
            const result = await callAgent("/api/v1/bluetooth/pair", {
                deviceId: form.bluetoothDeviceId
            });
            if (!result.paired) throw new Error(result.message || "Bluetooth pairing did not complete");
            toast.success("Bluetooth printer paired");
        } catch (error) {
            toast.error(error.message || "Could not pair this Bluetooth printer");
        } finally {
            setDevicesLoading(false);
        }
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

    const setDefault = async (printerId) => {
        try {
            await api.patch(`/printers/${printerId}/default`);
            toast.success("Default printer updated");
            await loadData();
        } catch (error) {
            toast.error(error.response?.data?.message || "Could not update default printer");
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

    const testConnection = async (printer) => {
        setBusyPrinterId(printer.id);
        let test;
        try {
            const startResponse = await api.post(`/printers/${printer.id}/test-connection`);
            test = startResponse.data;
            const result = await callAgent("/api/v1/test-connection", { printer: test.printer });
            if (result.connected !== true) {
                throw new Error(result.message || "Printer connection test failed");
            }
            await api.patch(`/printers/${printer.id}/test-connection`, {
                logId: test.id,
                connected: true,
                message: result.message || "Connection test completed"
            });
            toast.success(result.message || "Printer connection succeeded");
        } catch (error) {
            if (test?.id) {
                try {
                    await api.patch(`/printers/${printer.id}/test-connection`, {
                        logId: test.id,
                        connected: false,
                        message: error.message || "Connection test failed"
                    });
                } catch (recordError) {
                    toast.error(`${error.message || "Connection test failed"}; ${recordError.response?.data?.message || recordError.message || "the result could not be saved"}`);
                    setBusyPrinterId(null);
                    return;
                }
            }
            toast.error(error.response?.data?.message || error.message || "Connection test failed");
        } finally {
            setBusyPrinterId(null);
            await loadData();
        }
    };

    const testPrint = async (printer) => {
        setBusyPrinterId(printer.id);
        let job;
        try {
            const startResponse = await api.post(`/printers/${printer.id}/test-print`);
            job = startResponse.data;
            const result = await callAgent("/api/v1/test-print", {
                printer: job.printer,
                jobId: job.id
            });
            if (result.printed !== true) {
                throw new Error(result.message || "Test print failed");
            }
            await api.patch(`/printers/print-history/${job.id}`, {
                printed: true,
                message: result.message || "Test print sent"
            });
            toast.success(result.message || "Test print sent");
        } catch (error) {
            if (job?.id) {
                try {
                    await api.patch(`/printers/print-history/${job.id}`, {
                        printed: false,
                        message: error.message || "Test print failed"
                    });
                } catch (recordError) {
                    toast.error(`${error.message || "Test print failed"}; ${recordError.response?.data?.message || recordError.message || "the result could not be saved"}`);
                    setBusyPrinterId(null);
                    return;
                }
            }
            toast.error(error.response?.data?.message || error.message || "Test print failed");
        } finally {
            setBusyPrinterId(null);
            await loadData();
        }
    };

    const connectionFields = ["lan", "wifi"].includes(form.connectionType);
    const windowsFields = ["usb", "windows", "a4"].includes(form.connectionType);
    const htmlQueueFields = ["bluetooth", "lan", "wifi"].includes(form.connectionType);

    return (
        <main className="space-y-6">
            <header className="rounded-2xl bg-gradient-to-r from-[#003B3B] via-[#00594f] to-[#087568] px-5 py-6 text-white shadow-lg sm:px-7">
                <p className="text-xs font-bold uppercase tracking-[0.18em] text-emerald-200">Workstation printing</p>
                <div className="mt-1 flex flex-wrap items-end justify-between gap-4">
                    <div>
                        <h1 className="text-2xl font-black sm:text-3xl">Printer Management</h1>
                        <p className="mt-2 max-w-2xl text-sm text-white/75">Manage printer profiles for this shop account and connect through the Windows printer agent installed on this workstation.</p>
                    </div>
                    <button className="inline-flex items-center gap-2 rounded-lg bg-white px-4 py-2.5 text-sm font-extrabold text-[#00594f] transition hover:bg-emerald-50" onClick={openAddForm} type="button">
                        <FiPlus /> Add printer
                    </button>
                </div>
            </header>

            <section aria-label="Printer summary" className="grid gap-3 sm:grid-cols-3">
                {[
                    ["Configured printers", counts.total],
                    ["Active printers", counts.active],
                    ["Default profiles", counts.defaults]
                ].map(([label, value]) => (
                    <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm" key={label}>
                        <p className="text-xs font-bold uppercase tracking-wide text-slate-500">{label}</p>
                        <p className="mt-1 text-2xl font-black text-slate-900">{value}</p>
                    </div>
                ))}
            </section>

            <section className="rounded-xl border border-amber-200 bg-amber-50 p-4">
                <div className="flex items-start gap-3">
                    <FiShield className="mt-0.5 shrink-0 text-amber-700" />
                    <div className="w-full">
                        <h2 className="text-sm font-extrabold text-amber-950">Local printer agent</h2>
                        <p className="mt-1 text-sm text-amber-900">Start the local agent in a second terminal with <code className="rounded bg-amber-100 px-1">npm run dev:printer-agent</code>. On first start, copy its pairing token into this page and save it. The agent must stay running on this Windows workstation; browser-only access cannot discover or print directly to Bluetooth, USB, or network devices.</p>
                        <div className="mt-3 grid gap-2 md:grid-cols-[1fr_1fr_auto]">
                            <label className="text-xs font-bold text-amber-950">
                                Agent URL
                                <input className={fieldClass} onChange={(event) => setAgentUrl(event.target.value)} value={agentUrl} />
                            </label>
                            <label className="text-xs font-bold text-amber-950">
                                Pairing token
                                <input autoComplete="off" className={fieldClass} onChange={(event) => setAgentToken(event.target.value)} type="password" value={agentToken} />
                            </label>
                            <button className="mt-5 inline-flex items-center justify-center gap-2 rounded-lg border border-amber-300 bg-white px-3 py-2 text-sm font-bold text-amber-950 hover:bg-amber-100" onClick={saveAgentSettings} type="button">
                                <FiLink /> Save on this browser
                            </button>
                        </div>
                    </div>
                </div>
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
                                            {printer.isDefault && <span className="rounded-full bg-emerald-100 px-2.5 py-1 text-[11px] font-extrabold text-emerald-800">DEFAULT</span>}
                                            <span className={`rounded-full px-2.5 py-1 text-[11px] font-extrabold ${printer.isActive ? "bg-green-100 text-green-800" : "bg-slate-100 text-slate-600"}`}>{printer.isActive ? "ACTIVE" : "INACTIVE"}</span>
                                            <span className={`rounded-full px-2.5 py-1 text-[11px] font-extrabold ${printer.lastConnectionStatus === "connected" ? "bg-sky-100 text-sky-800" : printer.lastConnectionStatus === "failed" ? "bg-red-100 text-red-700" : "bg-slate-100 text-slate-600"}`}>{printer.lastConnectionStatus === "connected" ? "CONNECTED" : printer.lastConnectionStatus === "failed" ? "OFFLINE" : "NOT TESTED"}</span>
                                        </div>
                                        <p className="mt-1 text-sm text-slate-600">{CONNECTION_TYPES.find(([value]) => value === printer.connectionType)?.[1]} · {printer.paperSize} · {printer.printContext}</p>
                                        <p className="mt-1 break-all text-xs text-slate-500">{printer.ipAddress ? `${printer.ipAddress}:${printer.port}` : printer.bluetoothDeviceName || printer.windowsPrinterName || [printer.brand, printer.model].filter(Boolean).join(" ") || "No device details"}</p>
                                    </div>
                                </div>
                                <div className="flex flex-wrap gap-2">
                                    <button className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50" onClick={() => setPreviewPrinter({ ...printer, previewTime: new Date().toLocaleString() })} type="button">Preview</button>
                                    <button className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50" disabled={busyPrinterId === printer.id} onClick={() => testConnection(printer)} type="button">Test connection</button>
                                    <button className={buttonClass} disabled={!printer.isActive || busyPrinterId === printer.id} onClick={() => testPrint(printer)} type="button">{busyPrinterId === printer.id ? <FiLoader className="animate-spin" /> : <FiPrinter />} Test print</button>
                                    {!printer.isDefault && <button className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50" onClick={() => setDefault(printer.id)} type="button">Set default</button>}
                                    <button aria-label={`Edit ${printer.printerName}`} className="rounded-lg border border-slate-200 p-2 text-slate-600 hover:bg-slate-50" onClick={() => openEditForm(printer)} type="button"><FiEdit2 /></button>
                                    <button className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50" onClick={() => toggleStatus(printer)} type="button">{printer.isActive ? "Deactivate" : "Activate"}</button>
                                    <button aria-label={`Delete ${printer.printerName}`} className="rounded-lg border border-red-200 p-2 text-red-600 hover:bg-red-50" onClick={() => removePrinter(printer)} type="button"><FiTrash2 /></button>
                                </div>
                            </article>
                        ))}
                    </div>
                )}
            </section>

            <section className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
                <div className="border-b border-slate-200 px-4 py-4">
                    <h2 className="font-extrabold text-slate-900">Recent print jobs</h2>
                    <p className="mt-1 text-xs text-slate-500">The latest 100 jobs recorded by this account.</p>
                </div>
                {history.length === 0 ? (
                    <p className="p-6 text-center text-sm text-slate-500">No print jobs have been recorded.</p>
                ) : (
                    <div className="overflow-x-auto">
                        <table className="w-full text-left text-sm">
                            <thead className="bg-slate-50 text-xs uppercase text-slate-500">
                                <tr><th className="px-4 py-3">Printer</th><th className="px-4 py-3">Type</th><th className="px-4 py-3">Paper</th><th className="px-4 py-3">Status</th><th className="px-4 py-3">Date</th></tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100">
                                {history.map((job) => (
                                    <tr key={job.id}>
                                        <td className="px-4 py-3 font-semibold text-slate-800">{job.printerName || "Deleted printer"}</td>
                                        <td className="px-4 py-3 capitalize text-slate-600">{job.jobType}</td>
                                        <td className="px-4 py-3 text-slate-600">{job.paperSize} × {job.copies}</td>
                                        <td className="px-4 py-3"><span className={`rounded-full px-2 py-1 text-xs font-bold ${job.status === "completed" ? "bg-green-100 text-green-800" : job.status === "failed" ? "bg-red-100 text-red-700" : "bg-amber-100 text-amber-800"}`}>{job.status}</span>{job.message && <span className="ml-2 text-xs text-slate-500">{job.message}</span>}</td>
                                        <td className="whitespace-nowrap px-4 py-3 text-slate-500">{job.createdAt ? new Date(job.createdAt).toLocaleString() : "—"}</td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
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
                                <div className="sm:col-span-2">
                                    <div className="flex flex-wrap items-center justify-between gap-2">
                                        <label className="text-sm font-bold text-slate-700" htmlFor="bluetooth-device">Bluetooth device</label>
                                        <button className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50" disabled={devicesLoading} onClick={discoverDevices} type="button">{devicesLoading ? "Scanning…" : "Discover devices"}</button>
                                    </div>
                                    <select className={fieldClass} id="bluetooth-device" onChange={(event) => {
                                        const device = bluetoothDevices.find((item) => item.deviceId === event.target.value);
                                        updateForm("bluetoothDeviceId", event.target.value);
                                        updateForm("bluetoothDeviceName", device?.name || "");
                                    }} required value={form.bluetoothDeviceId || ""}>
                                        <option value="">Select a discovered printer</option>
                                        {bluetoothDevices.map((device) => <option key={device.deviceId} value={device.deviceId}>{device.name || device.deviceId}{device.isPaired ? " (Paired)" : " (Pair required)"}</option>)}
                                    </select>
                                    <button className="mt-2 rounded-lg border border-emerald-200 px-3 py-1.5 text-xs font-bold text-emerald-800 hover:bg-emerald-50" disabled={devicesLoading || !form.bluetoothDeviceId} onClick={pairBluetoothDevice} type="button">Pair selected device</button>
                                </div>
                            </>}
                            {windowsFields && <>
                                <div className="sm:col-span-2">
                                    <div className="flex items-center justify-between gap-2">
                                        <label className="text-sm font-bold text-slate-700" htmlFor="windows-printer">Installed Windows printer</label>
                                        <button className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50" disabled={devicesLoading} onClick={discoverWindowsPrinters} type="button">{devicesLoading ? "Loading…" : "Refresh printers"}</button>
                                    </div>
                                    <select className={fieldClass} id="windows-printer" onChange={(event) => updateForm("windowsPrinterName", event.target.value)} required value={form.windowsPrinterName || ""}>
                                        <option value="">Select an installed printer</option>
                                        {windowsPrinters.map((printer) => <option key={printer.name} value={printer.name}>{printer.name}{printer.isDefault ? " (Windows default)" : ""}</option>)}
                                        {form.windowsPrinterName && !windowsPrinters.some((printer) => printer.name === form.windowsPrinterName) && <option value={form.windowsPrinterName}>{form.windowsPrinterName}</option>}
                                    </select>
                                </div>
                            </>}
                            {htmlQueueFields && (
                                <div className="sm:col-span-2">
                                    <div className="flex items-center justify-between gap-2">
                                        <label className="text-sm font-bold text-slate-700" htmlFor="html-windows-printer">Windows print queue for HTML documents (optional)</label>
                                        <button className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50" disabled={devicesLoading} onClick={discoverWindowsPrinters} type="button">{devicesLoading ? "Loading…" : "Refresh printers"}</button>
                                    </div>
                                    <select className={fieldClass} id="html-windows-printer" onChange={(event) => updateForm("windowsPrinterName", event.target.value)} value={form.windowsPrinterName || ""}>
                                        <option value="">Not configured</option>
                                        {windowsPrinters.map((printer) => <option key={printer.name} value={printer.name}>{printer.name}{printer.isDefault ? " (Windows default)" : ""}</option>)}
                                        {form.windowsPrinterName && !windowsPrinters.some((printer) => printer.name === form.windowsPrinterName) && <option value={form.windowsPrinterName}>{form.windowsPrinterName}</option>}
                                    </select>
                                    <p className="mt-1 text-xs text-slate-500">Required to send existing HTML receipts and invoices to this saved printer. Install its Windows driver and select the matching queue.</p>
                                </div>
                            )}
                            <label className="text-sm font-bold text-slate-700">Paper size<select className={fieldClass} disabled={form.connectionType === "a4"} onChange={(event) => updateForm("paperSize", event.target.value)} value={form.paperSize}><option value="58mm">58mm Thermal</option><option value="80mm">80mm Thermal</option><option value="A4">A4</option></select></label>
                            <label className="text-sm font-bold text-slate-700">Print context<select className={fieldClass} onChange={(event) => updateForm("printContext", event.target.value)} value={form.printContext}><option value="all">All printing</option><option value="receipt">Customer receipts</option><option value="loan">Loan receipts</option><option value="invoice">Billing invoices</option></select></label>
                            <label className="text-sm font-bold text-slate-700">Print width (characters)<input className={fieldClass} max="120" min="16" onChange={(event) => updateForm("printWidth", event.target.value)} type="number" value={form.printWidth} /></label>
                            <label className="text-sm font-bold text-slate-700">Character encoding<input className={fieldClass} maxLength={40} onChange={(event) => updateForm("characterEncoding", event.target.value)} value={form.characterEncoding} /></label>
                            <label className="text-sm font-bold text-slate-700">Number of copies<input className={fieldClass} max="10" min="1" onChange={(event) => updateForm("copies", event.target.value)} type="number" value={form.copies} /></label>
                            <label className="flex items-center gap-2 self-end rounded-lg border border-slate-200 px-3 py-2.5 text-sm font-bold text-slate-700"><input checked={form.isDefault} onChange={(event) => updateForm("isDefault", event.target.checked)} type="checkbox" /> Set as default for this context</label>
                            <label className="flex items-center gap-2 self-end rounded-lg border border-slate-200 px-3 py-2.5 text-sm font-bold text-slate-700"><input checked={form.isActive} onChange={(event) => updateForm("isActive", event.target.checked)} type="checkbox" /> Active</label>
                        </div>
                        <div className="mt-6 flex justify-end gap-2">
                            <button className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-bold text-slate-700 hover:bg-slate-50" onClick={() => setFormOpen(false)} type="button">Cancel</button>
                            <button className={buttonClass} disabled={saving} type="submit">{saving ? <FiLoader className="animate-spin" /> : <FiCheckCircle />}{editingId ? "Save changes" : "Add printer"}</button>
                        </div>
                    </form>
                </div>
            )}

            {previewPrinter && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
                    <section aria-label="Print preview" className="w-full max-w-md rounded-2xl bg-white p-5 shadow-2xl">
                        <div className="flex items-center justify-between">
                            <div><h2 className="font-black text-slate-900">Print preview</h2><p className="text-xs text-slate-500">{previewPrinter.printerName} · {previewPrinter.paperSize}</p></div>
                            <button aria-label="Close preview" className="rounded-lg p-2 text-slate-500 hover:bg-slate-100" onClick={() => setPreviewPrinter(null)} type="button"><FiX /></button>
                        </div>
                        <pre className="mt-4 whitespace-pre-wrap rounded-lg border border-dashed border-slate-300 bg-white p-4 font-mono text-xs leading-relaxed text-slate-800">
{`          SRI GOLDS
        PRINTER TEST
--------------------------------
Printer: ${previewPrinter.printerName}
Paper:   ${previewPrinter.paperSize}
Time:    ${previewPrinter.previewTime}
--------------------------------
  This is a sample print preview.
  Existing receipt layouts remain
  unchanged.
--------------------------------
          Thank you`}
                        </pre>
                        <p className="mt-3 text-xs text-slate-500">This preview is a sample test ticket. Use “Test print” to send it through the configured printer agent.</p>
                    </section>
                </div>
            )}
        </main>
    );
};

export default PrinterManagement;
