import { useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import {
    ArrowLeft,
    Box,
    ClipboardList,
    Clock3,
    CreditCard,
    Download,
    FileText,
    History,
    ReceiptText,
    Store,
    UserRound,
    UsersRound,
    WalletCards,
    Wallet,
} from "lucide-react";
import api from "../../api";
import { formatCurrency } from "../../utils/currency";
import { toast } from "react-hot-toast";

function formatDate(value) {
    if (!value) return "Not available";
    const date = new Date(value);
    return Number.isNaN(date.getTime())
        ? "Not available"
        : date.toLocaleString("en-IN", {
            day: "2-digit",
            month: "short",
            year: "numeric",
            hour: "2-digit",
            minute: "2-digit",
        });
}

function formatActivityKey(key) {
    const labels = {
        plan_id: "Plan ID",
        subscription_id: "Subscription ID",
        duration: "Billing cycle",
        duration_days: "Plan duration",
        trial_days: "Trial period",
        trial_end_date: "Trial end date",
        start_date: "Start date",
        end_date: "End date",
    };
    return labels[key] || String(key).replace(/[_-]+/g, " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function formatActivityValue(key, value) {
    if (value == null || value === "") return "Not set";
    if (typeof value === "boolean") return value ? "Yes" : "No";
    if (Array.isArray(value)) return value.map((item) => formatActivityValue(key, item)).join(", ");
    if (typeof value === "object") {
        return Object.entries(value)
            .map(([nestedKey, nestedValue]) => `${formatActivityKey(nestedKey)}: ${formatActivityValue(nestedKey, nestedValue)}`)
            .join(" · ");
    }

    if (key === "amount" && Number.isFinite(Number(value))) return formatCurrency(Number(value));
    if (["duration_days", "trial_days"].includes(key) && Number.isFinite(Number(value))) {
        const days = Number(value);
        return `${days} ${days === 1 ? "day" : "days"}`;
    }
    if (key.endsWith("_date") || key === "start_date" || key === "end_date") {
        const dateMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value));
        if (dateMatch) {
            return new Date(`${value}T00:00:00`).toLocaleDateString("en-IN", {
                day: "2-digit",
                month: "short",
                year: "numeric",
            });
        }
    }
    if (key === "duration") {
        return String(value).replace(/[_-]+/g, " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
    }
    return String(value);
}

function ActivityDetails({ details }) {
    let parsedDetails = details;
    if (typeof details === "string") {
        try {
            parsedDetails = JSON.parse(details);
        } catch {
            parsedDetails = details;
        }
    }

    if (parsedDetails == null || parsedDetails === "") return null;
    if (typeof parsedDetails !== "object" || Array.isArray(parsedDetails)) {
        return <p className="mt-2 text-sm text-slate-600">{formatActivityValue("details", parsedDetails)}</p>;
    }

    const entries = Object.entries(parsedDetails);
    if (!entries.length) return null;

    return (
        <dl className="mt-3 grid gap-2 sm:grid-cols-2">
            {entries.map(([key, value]) => (
                <div key={key} className="rounded-lg border border-slate-100 bg-slate-50 px-3 py-2">
                    <dt className="text-[10px] font-bold uppercase tracking-wide text-slate-400">{formatActivityKey(key)}</dt>
                    <dd className="mt-1 break-words text-sm font-medium text-slate-700">{formatActivityValue(key, value)}</dd>
                </div>
            ))}
        </dl>
    );
}

function DetailCard({ label, value, wide = false }) {
    return (
        <div className={`rounded-2xl border border-slate-200 bg-white p-4 ${wide ? "sm:col-span-2" : ""}`}>
            <dt className="text-[10px] font-bold uppercase tracking-[0.14em] text-slate-400">{label}</dt>
            <dd className="mt-2 break-words whitespace-pre-wrap text-sm font-semibold text-slate-800">
                {value || "Not provided"}
            </dd>
        </div>
    );
}

function StatusBadge({ status }) {
    const normalizedStatus = String(status || "unknown").toLowerCase();
    const tone = ["active", "approved", "paid", "completed"].includes(normalizedStatus)
        ? "bg-emerald-100 text-emerald-800"
        : ["pending", "partial", "unpaid"].includes(normalizedStatus)
            ? "bg-amber-100 text-amber-800"
            : "bg-rose-100 text-rose-800";
    return (
        <span className={`inline-flex items-center gap-2 rounded-full px-3 py-1.5 text-xs font-bold ${tone}`}>
            <span className="h-2 w-2 rounded-full bg-current" />
            {status || "Unknown"}
        </span>
    );
}

function SectionHeading({ icon: Icon, title, description }) {
    return (
        <div className="flex items-start gap-3 border-b border-slate-100 pb-5">
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-emerald-50 text-emerald-800">
                <Icon size={20} />
            </span>
            <div>
                <h2 className="text-lg font-bold text-slate-900">{title}</h2>
                <p className="mt-1 text-sm text-slate-500">{description}</p>
            </div>
        </div>
    );
}

function EmptyState({ children }) {
    return (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-slate-50 px-5 py-10 text-center text-sm text-slate-500">
            {children}
        </div>
    );
}

function ShopDataState({ loading, error, shop, onRetry, children }) {
    if (loading) {
        return (
            <div role="status" className="flex min-h-48 items-center justify-center text-sm font-medium text-slate-500">
                <span className="mr-2 h-5 w-5 animate-spin rounded-full border-2 border-emerald-200 border-t-emerald-700" />
                Loading shop details…
            </div>
        );
    }
    if (error) {
        return (
            <div role="alert" className="rounded-2xl border border-rose-200 bg-rose-50 p-6 text-center">
                <p className="font-semibold text-rose-800">{error}</p>
                <button type="button" onClick={onRetry} className="mt-3 rounded-lg bg-rose-700 px-4 py-2 text-sm font-bold text-white">
                    Retry
                </button>
            </div>
        );
    }
    if (!shop) return <EmptyState>No shop is linked to this account.</EmptyState>;
    return children;
}

function CountCard({ label, count, icon: Icon }) {
    return (
        <article className="flex items-center justify-between gap-4 rounded-2xl border border-slate-200 bg-gradient-to-br from-white to-slate-50 p-5 shadow-sm">
            <div>
                <p className="text-[10px] font-extrabold uppercase tracking-[0.14em] text-slate-500">{label}</p>
                <p className="mt-2 text-3xl font-black tracking-tight text-slate-900">
                    {Number(count || 0).toLocaleString("en-IN")}
                </p>
            </div>
            <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-emerald-100 text-emerald-800">
                <Icon size={21} />
            </span>
        </article>
    );
}

export default function Usermanagementdetails() {
    const { id } = useParams();
    const navigate = useNavigate();
    const [details, setDetails] = useState({ id: null, user: null, loading: true, error: "" });
    const [shopDetails, setShopDetails] = useState({ id: null, shop: null, loading: false, error: "" });
    const [retryCount, setRetryCount] = useState(0);
    const [activeTab, setActiveTab] = useState("account");

    useEffect(() => {
        const controller = new AbortController();
        const loadDetails = async () => {
            try {
                const { data } = await api.get(`/auth/users/${id}`, { signal: controller.signal });
                if (!data?.user) throw new TypeError("User details response is invalid");
                setDetails({ id, user: data.user, loading: false, error: "" });

                if (data.user.gold_shop_id == null) {
                    setShopDetails({ id: null, shop: null, loading: false, error: "" });
                    return;
                }

                const shopId = String(data.user.gold_shop_id);
                setShopDetails({ id: shopId, shop: null, loading: true, error: "" });
                try {
                    const { data: shopData } = await api.get(`/super-admin/gold-shops/${shopId}`, {
                        signal: controller.signal,
                    });
                    if (!shopData?.shop) throw new TypeError("Gold shop details response is invalid");
                    setShopDetails({ id: shopId, shop: shopData.shop, loading: false, error: "" });
                } catch (shopError) {
                    if (controller.signal.aborted) return;
                    console.error("Failed to load linked gold shop details:", shopError);
                    setShopDetails({
                        id: shopId,
                        shop: null,
                        loading: false,
                        error: shopError.response?.data?.message || "Could not load this shop's details.",
                    });
                }
            } catch (error) {
                if (controller.signal.aborted) return;
                console.error("Failed to load user details:", error);
                setDetails({
                    id,
                    user: null,
                    loading: false,
                    error: error.response?.data?.message || "Could not load this user's details.",
                });
            }
        };
        loadDetails();
        return () => controller.abort();
    }, [id, retryCount]);

    const loading = details.id !== id || details.loading;
    const user = details.id === id ? details.user : null;
    const error = details.id === id ? details.error : "";
    const linkedShopId = user?.gold_shop_id == null ? null : String(user.gold_shop_id);
    const shop = linkedShopId && shopDetails.id === linkedShopId ? shopDetails.shop : null;
    const shopLoading = Boolean(linkedShopId) && (
        shopDetails.id !== linkedShopId || shopDetails.loading
    );
    const shopError = linkedShopId && shopDetails.id === linkedShopId ? shopDetails.error : "";
    const initials = String(user?.name || user?.username || "U")
        .trim()
        .split(/\s+/)
        .slice(0, 2)
        .map((part) => part[0]?.toUpperCase())
        .join("");

    const retryShopDetails = () => setRetryCount((count) => count + 1);

    const downloadShopDocument = async (document) => {
        if (!linkedShopId) return;
        try {
            const { data } = await api.get(
                `/super-admin/gold-shops/${linkedShopId}/documents/${document.id}`,
                { responseType: "blob" }
            );
            const url = window.URL.createObjectURL(data);
            const link = window.document.createElement("a");
            link.href = url;
            link.download = document.original_name;
            link.click();
            window.setTimeout(() => window.URL.revokeObjectURL(url), 1000);
        } catch (downloadError) {
            console.error("Failed to download shop document:", downloadError);
            toast.error(downloadError.response?.data?.message || "Could not download this document.");
        }
    };

    return (
        <main className="mx-auto w-full max-w-[1200px] space-y-5 pb-8">
            {loading ? (
                <div role="status" className="flex min-h-72 items-center justify-center rounded-3xl border border-slate-200 bg-white text-sm font-medium text-slate-500">
                    <span className="mr-2 h-5 w-5 animate-spin rounded-full border-2 border-emerald-200 border-t-emerald-700" />
                    Loading user details…
                </div>
            ) : error ? (
                <div role="alert" className="rounded-3xl border border-rose-200 bg-rose-50 p-8 text-center">
                    <p className="font-semibold text-rose-800">{error}</p>
                    <button
                        type="button"
                        onClick={() => {
                            setDetails({ id: null, user: null, loading: true, error: "" });
                            setRetryCount((count) => count + 1);
                        }}
                        className="mt-3 rounded-lg bg-rose-700 px-4 py-2 text-sm font-bold text-white"
                    >
                        Retry
                    </button>
                </div>
            ) : user ? (
                <>
                    <header className="overflow-hidden rounded-[28px] bg-gradient-to-br from-[#063E38] via-[#00695C] to-[#008577] p-6 text-white shadow-lg sm:p-8">
                        <div className="flex flex-col gap-5 sm:flex-row sm:items-center sm:justify-between">
                            <div className="flex min-w-0 items-center gap-4">
                                {user.profile_image ? (
                                    <img src={user.profile_image} alt="" className="h-16 w-16 shrink-0 rounded-2xl object-cover ring-2 ring-white/30" />
                                ) : (
                                    <span className="flex h-16 w-16 shrink-0 items-center justify-center rounded-2xl bg-amber-200 text-xl font-black text-emerald-950">
                                        {initials}
                                    </span>
                                )}
                                <div className="min-w-0">
                                    <p className="text-[10px] font-extrabold uppercase tracking-[0.2em] text-emerald-100">Account profile</p>
                                    <h1 className="mt-1 break-words text-2xl font-black sm:text-3xl">{user.name || user.username}</h1>
                                    <p className="mt-1 text-sm text-white/70">User ID #{user.id} · {user.username}</p>
                                </div>
                            </div>
                            <div className="flex flex-wrap items-center gap-2">
                                <StatusBadge status={user.status} />
                                <span className="rounded-full border border-white/20 bg-white/10 px-3 py-1.5 text-xs font-bold capitalize">{user.role}</span>
                                <button
                                    type="button"
                                    onClick={() => navigate("/superadmin/users")}
                                    className="inline-flex items-center gap-2 rounded-xl border border-white/20 bg-white/10 px-3 py-2 text-xs font-bold text-white transition hover:bg-white/20"
                                >
                                    <ArrowLeft size={15} /> Back to users
                                </button>
                            </div>
                        </div>
                    </header>

                    <div className="grid items-start gap-5 lg:grid-cols-[240px_minmax(0,1fr)]">
                        <nav aria-label="User details sections" className="rounded-3xl border border-slate-200 bg-white p-3 shadow-sm lg:sticky lg:top-4">
                            <p className="px-3 pb-3 pt-2 text-[10px] font-extrabold uppercase tracking-[0.18em] text-emerald-700">User information</p>
                            <div role="tablist" aria-label="User detail sections" className="flex gap-1.5 overflow-x-auto border-t border-slate-100 pt-2 lg:flex-col">
                                {[
                                    { id: "account", label: "Account details", icon: UserRound },
                                    { id: "shop-overview", label: "Shop overview", icon: Store },
                                    { id: "subscriptions", label: "Subscriptions", icon: CreditCard },
                                    { id: "payments", label: "Payments", icon: Wallet },
                                    { id: "documents", label: "Documents", icon: FileText },
                                    { id: "activity", label: "Activity history", icon: History },
                                    { id: "counts", label: "Business counts", icon: ClipboardList },
                                ].map(({ id: tabId, label, icon: Icon }) => (
                                    <button
                                        key={tabId}
                                        type="button"
                                        role="tab"
                                        id={`user-details-tab-${tabId}`}
                                        aria-selected={activeTab === tabId}
                                        aria-controls={`user-details-panel-${tabId}`}
                                        onClick={() => setActiveTab(tabId)}
                                        className={`inline-flex min-w-max items-center gap-3 rounded-2xl px-3 py-3 text-left text-sm font-semibold transition lg:w-full ${activeTab === tabId ? "bg-[#063E38] text-white shadow-md" : "text-slate-600 hover:bg-slate-50 hover:text-slate-900"}`}
                                    >
                                        <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-xl ${activeTab === tabId ? "bg-white/10 text-amber-200" : "bg-slate-100 text-slate-500"}`}>
                                            <Icon size={16} />
                                        </span>
                                        <span>{label}</span>
                                    </button>
                                ))}
                            </div>
                        </nav>

                        <section
                            role="tabpanel"
                            id={`user-details-panel-${activeTab}`}
                            aria-labelledby={`user-details-tab-${activeTab}`}
                            className="min-w-0 space-y-5 rounded-3xl border border-slate-200 bg-white p-5 shadow-sm sm:p-7"
                        >
                            {activeTab === "account" ? (
                                <>
                                    <div className="flex items-start gap-3 border-b border-slate-100 pb-5">
                                        <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-emerald-50 text-emerald-800">
                                            <UserRound size={20} />
                                        </span>
                                        <div>
                                            <h2 className="text-lg font-bold text-slate-900">Account information</h2>
                                            <p className="mt-1 text-sm text-slate-500">Contact, access, profile, and account activity details.</p>
                                        </div>
                                    </div>
                                    <dl className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                                        <DetailCard label="Database user ID" value={user.id} />
                                        <DetailCard label="User UUID" value={user.user_id} />
                                        <DetailCard label="Username" value={user.username} />
                                        <DetailCard label="Full name" value={user.name} />
                                        <DetailCard label="Email address" value={user.email} />
                                        <DetailCard label="Phone number" value={user.phone} />
                                        <DetailCard label="Role" value={user.role} />
                                        <DetailCard label="Account status" value={<StatusBadge status={user.status} />} />
                                        <DetailCard label="Gold shop ID" value={user.gold_shop_id} />
                                        <DetailCard label="Address" value={user.address} wide />
                                        <DetailCard label="Created" value={formatDate(user.created_at)} />
                                        <DetailCard label="Last updated" value={formatDate(user.updated_at)} />
                                    </dl>
                                </>
                            ) : activeTab === "shop-overview" ? (
                                <ShopDataState
                                    loading={shopLoading}
                                    error={shopError}
                                    shop={shop}
                                    onRetry={retryShopDetails}
                                >
                                    {shop && (
                                        <>
                                            <SectionHeading icon={Store} title="Shop overview" description="Shop identity, owner, contact, and location details." />
                                            <dl className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                                                <DetailCard label="Shop name" value={shop.shop_name} />
                                                <DetailCard label="Shop code" value={shop.shop_code} />
                                                <DetailCard label="Shop UUID" value={shop.shop_uuid} />
                                                <DetailCard label="Owner name" value={shop.owner_name} />
                                                <DetailCard label="Mobile" value={shop.mobile} />
                                                <DetailCard label="Shop email" value={shop.email} />
                                                <DetailCard label="Owner account email" value={shop.owner_email} />
                                                <DetailCard label="Owner login username" value={shop.owner_username} />
                                                <DetailCard label="GST number" value={shop.gst_number} />
                                                <DetailCard label="City / District / State" value={[shop.city, shop.district, shop.state].filter(Boolean).join(", ")} />
                                                <DetailCard label="Pincode" value={shop.pincode} />
                                                <DetailCard label="Address" value={shop.address} wide />
                                                <DetailCard label="Approval status" value={<StatusBadge status={shop.approval_status || (shop.approved_at ? "approved" : "pending")} />} />
                                                <DetailCard label="Operational status" value={<StatusBadge status={shop.status} />} />
                                                <DetailCard label="Maximum branches" value={shop.max_branches} />
                                                <DetailCard label="Maximum staff" value={shop.max_staff} />
                                                <DetailCard label="Created by" value={shop.created_by_name} />
                                                <DetailCard label="Updated by" value={shop.updated_by_name} />
                                                <DetailCard label="Created at" value={formatDate(shop.created_at)} />
                                                <DetailCard label="Updated at" value={formatDate(shop.updated_at)} />
                                                <DetailCard label="Admin notes" value={shop.notes} wide />
                                            </dl>
                                        </>
                                    )}
                                </ShopDataState>
                            ) : activeTab === "subscriptions" ? (
                                <ShopDataState
                                    loading={shopLoading}
                                    error={shopError}
                                    shop={shop}
                                    onRetry={retryShopDetails}
                                >
                                    {shop && (
                                        <div className="space-y-5">
                                            <SectionHeading icon={CreditCard} title="Subscriptions" description="Current plan and previous subscription history." />
                                            {shop.subscriptions?.length ? (
                                                <div className="overflow-x-auto rounded-2xl border border-slate-200">
                                                    <table className="w-full min-w-[700px] text-left text-sm">
                                                        <thead className="bg-slate-50 text-[10px] font-bold uppercase tracking-[0.12em] text-slate-500">
                                                            <tr><th className="p-3">Plan</th><th className="p-3">Duration</th><th className="p-3">Amount</th><th className="p-3">Period</th><th className="p-3">Payment</th><th className="p-3">Status</th></tr>
                                                        </thead>
                                                        <tbody className="divide-y divide-slate-100">
                                                            {shop.subscriptions.map((item) => (
                                                                <tr key={item.id} className="hover:bg-emerald-50/40">
                                                                    <td className="p-4 font-bold text-slate-800">{item.plan_name}</td>
                                                                    <td className="p-4 capitalize text-slate-600">{item.duration?.replaceAll("_", " ") || "—"}</td>
                                                                    <td className="p-4 font-semibold text-slate-800">{formatCurrency(item.amount)}</td>
                                                                    <td className="p-4 text-slate-600">{formatDate(item.start_date)} – {formatDate(item.end_date)}</td>
                                                                    <td className="p-4"><StatusBadge status={item.payment_status} /></td>
                                                                    <td className="p-4"><StatusBadge status={item.subscription_status} /></td>
                                                                </tr>
                                                            ))}
                                                        </tbody>
                                                    </table>
                                                </div>
                                            ) : <EmptyState>No subscription history is recorded for this shop.</EmptyState>}
                                        </div>
                                    )}
                                </ShopDataState>
                            ) : activeTab === "payments" ? (
                                <ShopDataState
                                    loading={shopLoading}
                                    error={shopError}
                                    shop={shop}
                                    onRetry={retryShopDetails}
                                >
                                    {shop && (
                                        <div className="space-y-5">
                                            <SectionHeading icon={Wallet} title="Payments" description="Subscription payment history and verification details." />
                                            {shop.payments?.length ? (
                                                <div className="overflow-x-auto rounded-2xl border border-slate-200">
                                                    <table className="w-full min-w-[760px] text-left text-sm">
                                                        <thead className="bg-slate-50 text-[10px] font-bold uppercase tracking-[0.12em] text-slate-500">
                                                            <tr><th className="p-3">Transaction</th><th className="p-3">Amount</th><th className="p-3">Method</th><th className="p-3">Status</th><th className="p-3">Date</th><th className="p-3">Verified by</th></tr>
                                                        </thead>
                                                        <tbody className="divide-y divide-slate-100">
                                                            {shop.payments.map((payment) => (
                                                                <tr key={payment.id} className="hover:bg-emerald-50/40">
                                                                    <td className="p-4 font-medium text-slate-700">{payment.transaction_id || payment.razorpay_order_id || "Awaiting confirmation"}</td>
                                                                    <td className="p-4 font-bold text-slate-800">{formatCurrency(payment.amount)}</td>
                                                                    <td className="p-4 capitalize text-slate-600">{payment.payment_method?.replaceAll("_", " ") || "—"}</td>
                                                                    <td className="p-4"><StatusBadge status={payment.payment_status} /></td>
                                                                    <td className="p-4 text-slate-600">{formatDate(payment.payment_date || payment.created_at)}</td>
                                                                    <td className="p-4 text-slate-600">
                                                                        {payment.verified_by_name || "—"}
                                                                        {payment.verified_at && <p className="mt-1 text-xs text-slate-400">{formatDate(payment.verified_at)}</p>}
                                                                        {payment.verification_remarks && <p className="mt-1 text-xs text-slate-500">{payment.verification_remarks}</p>}
                                                                    </td>
                                                                </tr>
                                                            ))}
                                                        </tbody>
                                                    </table>
                                                </div>
                                            ) : <EmptyState>No payments are recorded for this shop.</EmptyState>}
                                        </div>
                                    )}
                                </ShopDataState>
                            ) : activeTab === "documents" ? (
                                <ShopDataState
                                    loading={shopLoading}
                                    error={shopError}
                                    shop={shop}
                                    onRetry={retryShopDetails}
                                >
                                    {shop && (
                                        <div className="space-y-5">
                                            <SectionHeading icon={FileText} title="Documents" description="Private files uploaded for this shop." />
                                            {shop.documents?.length ? (
                                                <ul className="space-y-3">
                                                    {shop.documents.map((document) => (
                                                        <li key={document.id} className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4">
                                                            <div className="flex min-w-0 items-center gap-3">
                                                                <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-amber-50 text-amber-700"><FileText size={19} /></span>
                                                                <div className="min-w-0">
                                                                    <p className="truncate text-sm font-semibold text-slate-800">{document.original_name}</p>
                                                                    <p className="mt-1 text-xs capitalize text-slate-500">
                                                                        {document.document_type?.replaceAll("_", " ")} · {document.mime_type || "File"} · {formatDate(document.created_at)}
                                                                    </p>
                                                                </div>
                                                            </div>
                                                            <button type="button" onClick={() => downloadShopDocument(document)} className="inline-flex items-center gap-2 rounded-xl border border-slate-200 px-4 py-2.5 text-xs font-bold text-slate-700 transition hover:border-amber-300 hover:bg-amber-50">
                                                                <Download size={14} /> Download
                                                            </button>
                                                        </li>
                                                    ))}
                                                </ul>
                                            ) : <EmptyState>No documents have been uploaded for this shop.</EmptyState>}
                                        </div>
                                    )}
                                </ShopDataState>
                            ) : activeTab === "activity" ? (
                                <ShopDataState
                                    loading={shopLoading}
                                    error={shopError}
                                    shop={shop}
                                    onRetry={retryShopDetails}
                                >
                                    {shop && (
                                        <div className="space-y-5">
                                            <SectionHeading icon={History} title="Activity history" description="Recent changes and actions for this shop." />
                                            {shop.activity?.length ? (
                                                <ol className="relative space-y-3 before:absolute before:bottom-5 before:left-[19px] before:top-5 before:w-px before:bg-slate-200">
                                                    {shop.activity.map((event) => (
                                                        <li key={event.id} className="relative flex flex-wrap items-start justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4 pl-14">
                                                            <span className="absolute left-2.5 top-4 z-10 flex h-9 w-9 items-center justify-center rounded-full border-4 border-white bg-amber-100 text-amber-800"><Clock3 size={15} /></span>
                                                            <div className="min-w-0">
                                                                <p className="font-semibold capitalize text-slate-800">{event.action.replaceAll(".", " ")}</p>
                                                                <p className="mt-1 text-xs text-slate-500">{event.actor_name || "System"}</p>
                                                                <ActivityDetails details={event.details} />
                                                            </div>
                                                            <time className="text-xs font-medium text-slate-500">{formatDate(event.created_at)}</time>
                                                        </li>
                                                    ))}
                                                </ol>
                                            ) : <EmptyState>No activity has been recorded for this shop.</EmptyState>}
                                        </div>
                                    )}
                                </ShopDataState>
                            ) : (
                                <>
                                    <div className="flex items-start gap-3 border-b border-slate-100 pb-5">
                                        <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-sky-50 text-sky-700">
                                            <ClipboardList size={20} />
                                        </span>
                                        <div>
                                            <h2 className="text-lg font-bold text-slate-900">Business counts</h2>
                                            <p className="mt-1 text-sm text-slate-500">Records associated with this user account.</p>
                                        </div>
                                    </div>
                                    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                                        <CountCard label="Loans" count={user.usage_counts?.loans} icon={WalletCards} />
                                        <CountCard label="Billings" count={user.usage_counts?.billings} icon={ReceiptText} />
                                        <CountCard label="Tack orders" count={user.usage_counts?.tack_orders} icon={ClipboardList} />
                                        <CountCard label="Customers" count={user.usage_counts?.customers} icon={UsersRound} />
                                        <CountCard label="Products" count={user.usage_counts?.products} icon={Box} />
                                    </div>
                                </>
                            )}
                        </section>
                    </div>
                </>
            ) : null}
        </main>
    );
}