import toast from "react-hot-toast";
import api from "../api";

export const DEFAULT_PRINTER_AGENT_URL = "http://127.0.0.1:17891";
export const AGENT_URL_KEY = "printerAgentUrl";
export const AGENT_TOKEN_KEY = "printerAgentToken";

export async function callPrinterAgent(path, body, options = {}) {
    const storedUrl = localStorage.getItem("printerAgentUrl") || DEFAULT_PRINTER_AGENT_URL;
    const storedToken = localStorage.getItem("printerAgentToken") || "";
    const baseUrl = (options.agentUrl ?? storedUrl).trim().replace(/\/+$/, "");
    const token = (options.agentToken ?? storedToken).trim();
    if (!/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(baseUrl)) {
        throw new Error("The printer agent URL must use localhost or 127.0.0.1");
    }
    if (!path.startsWith("/api/v1/")) {
        throw new Error("Printer-agent route is invalid");
    }
    let response;
    try {
        response = await fetch(`${baseUrl}${path}`, {
            method: body === undefined ? "GET" : "POST",
            headers: {
                "Content-Type": "application/json",
                ...(token ? { Authorization: `Bearer ${token}` } : {})
            },
            body: body === undefined ? undefined : JSON.stringify(body),
            mode: "cors",
            credentials: "omit"
        });
    } catch (error) {
        if (error instanceof TypeError) {
            throw new Error(
                `Cannot connect to the local printer agent at ${baseUrl}. Run "npm run dev:printer-agent"; if it is already running, check its allowed origin and pairing token.`
            );
        }
        throw error;
    }
    const text = await response.text();
    let payload;
    try {
        payload = text ? JSON.parse(text) : {};
    } catch {
        throw new Error("The local printer agent returned an invalid response");
    }
    if (!response.ok) {
        throw new Error(payload.message || payload.detail || payload.title || `Printer agent request failed (${response.status})`);
    }
    return payload;
}

export async function printHtmlDocument(htmlOrFactory, { context, title }) {
    if (typeof htmlOrFactory !== "string" && typeof htmlOrFactory !== "function") {
        throw new Error("Print document is empty");
    }
    if (typeof htmlOrFactory === "string" && !htmlOrFactory.trim()) {
        throw new Error("Print document is empty");
    }
    if (!["receipt", "loan", "invoice", "reprint"].includes(context)) {
        throw new Error("Print context is invalid");
    }

    let printer;
    try {
        const { data } = await api.get("/printers/default", { params: { context } });
        if (data?.configured === false) return false;
        printer = data;
    } catch (error) {
        if (error.response?.data?.code === "PRINTER_DEFAULT_NOT_FOUND") return false;
        throw error;
    }
    if (!printer?.id) throw new Error("The server returned an invalid default-printer profile");
    const html = typeof htmlOrFactory === "function" ? await htmlOrFactory() : htmlOrFactory;
    if (typeof html !== "string" || !html.trim()) {
        throw new Error("Print document is empty");
    }

    const { data: job } = await api.post(`/printers/${printer.id}/print`, {
        jobType: context,
        documentTitle: title
    });
    try {
        const result = await callPrinterAgent("/api/v1/print-html", {
            html,
            baseUrl: `${window.location.origin}/`,
            printer: job.printer,
            ...(context === "loan" ? { copies: 1 } : {})
        });
        if (result.printed !== true) {
            throw new Error(result.message || "Printer did not accept the document");
        }
        await api.patch(`/printers/print-history/${job.id}`, {
            printed: true,
            message: result.message || "Document sent to printer"
        });
        toast.success(result.message || `Sent to ${job.printer.printerName}`);
        return true;
    } catch (error) {
        const message = (error.message || "Print failed").slice(0, 500);
        try {
            await api.patch(`/printers/print-history/${job.id}`, {
                printed: false,
                message
            });
        } catch (recordError) {
            throw new Error(`${message}; could not save the print result: ${recordError.response?.data?.message || recordError.message}`);
        }
        throw error;
    }
}
