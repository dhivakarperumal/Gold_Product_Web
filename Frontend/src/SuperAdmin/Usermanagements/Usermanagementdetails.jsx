import { useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import {
    ArrowLeft,
    Box,
    ClipboardList,
    ReceiptText,
    ShieldCheck,
    UserRound,
    UsersRound,
    WalletCards,
} from "lucide-react";
import api from "../../api";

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
    const isActive = String(status).toLowerCase() === "active";
    return (
        <span className={`inline-flex items-center gap-2 rounded-full px-3 py-1.5 text-xs font-bold ${isActive ? "bg-emerald-100 text-emerald-800" : "bg-rose-100 text-rose-800"}`}>
            <span className={`h-2 w-2 rounded-full ${isActive ? "bg-emerald-500" : "bg-rose-500"}`} />
            {status || "Unknown"}
        </span>
    );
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
    const [retryCount, setRetryCount] = useState(0);
    const [activeTab, setActiveTab] = useState("account");

    useEffect(() => {
        const controller = new AbortController();
        api.get(`/auth/users/${id}`, { signal: controller.signal })
            .then(({ data }) => {
                if (!data?.user) throw new TypeError("User details response is invalid");
                setDetails({ id, user: data.user, loading: false, error: "" });
            })
            .catch((error) => {
                if (controller.signal.aborted) return;
                console.error("Failed to load user details:", error);
                setDetails({
                    id,
                    user: null,
                    loading: false,
                    error: error.response?.data?.message || "Could not load this user's details.",
                });
            });
        return () => controller.abort();
    }, [id, retryCount]);

    const loading = details.id !== id || details.loading;
    const user = details.id === id ? details.user : null;
    const error = details.id === id ? details.error : "";
    const initials = String(user?.name || user?.username || "U")
        .trim()
        .split(/\s+/)
        .slice(0, 2)
        .map((part) => part[0]?.toUpperCase())
        .join("");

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
                                    { id: "notifications", label: "Notification preferences", icon: ShieldCheck },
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
                            ) : activeTab === "notifications" ? (
                                <>
                                    <div className="flex items-start gap-3 border-b border-slate-100 pb-5">
                                        <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-amber-50 text-amber-700">
                                            <ShieldCheck size={20} />
                                        </span>
                                        <div>
                                            <h2 className="text-lg font-bold text-slate-900">Notification preferences</h2>
                                            <p className="mt-1 text-sm text-slate-500">Saved preferences for this account.</p>
                                        </div>
                                    </div>
                                    <dl className="grid gap-3 sm:grid-cols-2">
                                        {Object.entries(user.notification_preferences || {}).map(([key, enabled]) => (
                                            <DetailCard key={key} label={key.replaceAll("_", " ")} value={enabled ? "Enabled" : "Disabled"} />
                                        ))}
                                        {!Object.keys(user.notification_preferences || {}).length && (
                                            <p className="text-sm text-slate-500">No notification preferences are available.</p>
                                        )}
                                    </dl>
                                </>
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