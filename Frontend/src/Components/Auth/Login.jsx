import { useEffect, useRef, useState, useContext } from "react";
import api from "../../api";
import { useLocation, useNavigate } from "react-router-dom";
import { AuthContext } from "../../PrivateRouter/AuthContext";
import { toast } from "react-hot-toast";
import { Eye, EyeOff } from "lucide-react";
import { GoogleLogin, GoogleOAuthProvider } from "@react-oauth/google";
import SubscriptionCheckoutModal from "../Subscription/SubscriptionCheckoutModal";
import AuthLayout from "./AuthLayout";

const getPostLoginPath = (role) => {
  const normalizedRole = String(role || "").trim().toLowerCase();
  if (normalizedRole === "superadmin") return "/superadmin";
  if (normalizedRole === "admin") return "/admin";
  return "/";
};

function GoogleIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" className="h-5 w-5 shrink-0">
      <path fill="#4285F4" d="M23.49 12.27c0-.79-.07-1.54-.2-2.27H12v4.51h6.44a5.5 5.5 0 0 1-2.39 3.61v3h3.87c2.27-2.09 3.57-5.17 3.57-8.85Z" />
      <path fill="#34A853" d="M12 24c3.24 0 5.96-1.08 7.95-2.92l-3.87-3c-1.08.72-2.46 1.15-4.08 1.15-3.13 0-5.78-2.11-6.73-4.95H1.27v3.09A12 12 0 0 0 12 24Z" />
      <path fill="#FBBC05" d="M5.27 14.28a7.2 7.2 0 0 1 0-4.56V6.63H1.27a12 12 0 0 0 0 10.74l4-3.09Z" />
      <path fill="#EA4335" d="M12 4.77c1.77 0 3.35.61 4.6 1.81l3.44-3.44C17.95 1.19 15.24 0 12 0A12 12 0 0 0 1.27 6.63l4 3.09C6.22 6.88 8.87 4.77 12 4.77Z" />
    </svg>
  );
}

function Login() {
  const navigate = useNavigate();
  const location = useLocation();
  const { login } = useContext(AuthContext);
  const [showPassword, setShowPassword] = useState(false);
  const [expiredTrialAccount, setExpiredTrialAccount] = useState(null);
  const [subscriptionToken, setSubscriptionToken] = useState("");
  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const [subscriptionActionBusy, setSubscriptionActionBusy] = useState(false);
  const [assistanceRequested, setAssistanceRequested] = useState(false);
  const [subscriptionAuthorized, setSubscriptionAuthorized] = useState(false);
  const [subscriptionOneTimePaid, setSubscriptionOneTimePaid] = useState(false);
  const [subscriptionFirstChargeDate, setSubscriptionFirstChargeDate] = useState("");
  const [loginBusy, setLoginBusy] = useState(false);
  const [googleButtonWidth, setGoogleButtonWidth] = useState(400);
  const googleButtonRef = useRef(null);
  const googleClientId = import.meta.env.VITE_GOOGLE_CLIENT_ID?.trim();

  useEffect(() => {
    const element = googleButtonRef.current;
    if (!googleClientId || !element || typeof ResizeObserver === "undefined") return undefined;
    const observer = new ResizeObserver(([entry]) => {
      const width = Math.floor(entry.contentRect.width);
      if (width > 0) setGoogleButtonWidth(Math.min(400, Math.max(200, width)));
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [googleClientId]);

  const [form, setForm] = useState({
    identifier: location.state?.identifier || "",
    password: "",
  });

  const handleChange = (e) => {
    setForm({ ...form, [e.target.name]: e.target.value });
  };

  const handleLoginError = (error) => {
    console.error("Login Error:", error);
    if (error.response?.status === 502) {
      toast.error("Backend unavailable. Check npm run dev:backend for startup errors; MySQL access denied means fix DB settings in Backend/.env.");
      return;
    }
    if (["TRIAL_EXPIRED", "SUBSCRIPTION_REQUIRED"].includes(error.response?.data?.code)) {
      setExpiredTrialAccount(error.response.data.accountPlan || {});
      setSubscriptionToken(error.response.data.checkoutToken || "");
      setAssistanceRequested(false);
      return;
    }
    toast.error(error.response?.data?.message || "Login failed");
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (loginBusy) return;
    setLoginBusy(true);
    setSubscriptionToken("");
    try {
      const res = await api.post("/auth/login", form);
      login(res.data.user, res.data.token);
      toast.success("Login successful!");
      navigate(getPostLoginPath(res.data.user.role));
    } catch (error) {
      handleLoginError(error);
    } finally {
      setLoginBusy(false);
    }
  };

  const handleGoogleSuccess = async ({ credential }) => {
    if (loginBusy) return;
    if (!credential) {
      toast.error("Google did not return a sign-in credential. Please try again.");
      return;
    }
    setLoginBusy(true);
    setSubscriptionToken("");
    try {
      const res = await api.post("/auth/google", { credential });
      login(res.data.user, res.data.token);
      toast.success("Signed in with Google.");
      navigate(getPostLoginPath(res.data.user.role));
    } catch (error) {
      handleLoginError(error);
    } finally {
      setLoginBusy(false);
    }
  };

  const getSubscriptionToken = async () => {
    if (subscriptionToken) return subscriptionToken;
    const { data } = await api.post("/auth/subscription-access", form);
    if (!data?.checkoutToken) throw new TypeError("Subscription checkout access was not returned");
    setSubscriptionToken(data.checkoutToken);
    return data.checkoutToken;
  };

  const startSubscriptionCheckout = async () => {
    if (subscriptionActionBusy) return;
    setSubscriptionActionBusy(true);
    try {
      await getSubscriptionToken();
      setCheckoutOpen(true);
    } catch (error) {
      console.error("Could not start expired-trial subscription:", error);
      toast.error(error.response?.data?.message || "Could not open subscription checkout.");
    } finally {
      setSubscriptionActionBusy(false);
    }
  };

  const askSuperAdminForSubscription = async () => {
    if (subscriptionActionBusy || assistanceRequested) return;
    setSubscriptionActionBusy(true);
    try {
      const checkoutToken = await getSubscriptionToken();
      const { data } = await api.post("/subscriptions/requests", {}, {
        headers: { Authorization: `Bearer ${checkoutToken}` }
      });
      setAssistanceRequested(true);
      toast.success(data.message || "Your request was sent to the Super Admin.");
    } catch (error) {
      console.error("Could not request subscription assistance:", error);
      toast.error(error.response?.data?.message || "Could not send your request.");
    } finally {
      setSubscriptionActionBusy(false);
    }
  };

  return (
    <AuthLayout
      alternatePrompt="New gold shop?"
      alternateLabel="Register here"
      alternateTo="/register"
      contentClassName="flex flex-col items-center justify-center"
      splitLayout
      fixedHeight
      hideHeader
    >
      <div className="mx-auto mb-4 w-full max-w-md text-center">
        <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-emerald-800">Secure admin access</p>
        <h1 className="mt-2 text-3xl font-bold tracking-tight text-[#172a23]">Login</h1>
        <p className="mt-1 text-sm text-stone-600">Sign in to your Sri Golds account to continue.</p>
      </div>
      <form onSubmit={handleSubmit} className="mx-auto w-full max-w-md space-y-5">
            {/* Email/Mobile */}
            <div>
              <label className="block text-sm font-semibold text-gray-700 mb-1.5 ml-1 tracking-wide">
                Email / Mobile Number
              </label>
              <div className="relative group">
                <div className="absolute inset-y-0 left-0 pl-4 flex items-center pointer-events-none">
                  <svg className="h-5 w-5 text-gray-400 group-focus-within:text-primary transition-colors" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z" />
                  </svg>
                </div>
                <input
                  name="identifier"
                  type="text"
                  placeholder="Enter your email or mobile number"
                  value={form.identifier}
                  onChange={handleChange}
                  className="w-full rounded-xl border border-stone-200 bg-white p-3.5 pl-12 text-sm font-medium text-stone-800 outline-none transition-all focus:border-[#008577] focus:ring-2 focus:ring-emerald-600/15"
                  required
                />
              </div>
            </div>

            {/* Password */}
            <div>
              <label className="block text-sm font-semibold text-gray-700 mb-1.5 ml-1 tracking-wide">
                Password
              </label>
              <div className="relative group">
                <div className="absolute inset-y-0 left-0 pl-4 flex items-center pointer-events-none">
                  <svg className="h-5 w-5 text-gray-400 group-focus-within:text-primary transition-colors" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z" />
                  </svg>
                </div>
                <input
                  type={showPassword ? "text" : "password"}
                  name="password"
                  placeholder="Enter your password"
                  onChange={handleChange}
                  className="w-full rounded-xl border border-stone-200 bg-white p-3.5 pl-12 pr-12 text-sm font-medium text-stone-800 outline-none transition-all focus:border-[#008577] focus:ring-2 focus:ring-emerald-600/15"
                  required
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute right-4 top-1/2 -translate-y-1/2 text-gray-400 hover:text-primary transition-colors cursor-pointer"
                >
                  {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                </button>
              </div>
            </div>

            {/* Remember & Forgot */}
            <div className="flex items-center justify-between">
              <label className="flex items-center gap-2 cursor-pointer group">
                <input type="checkbox" className="w-4 h-4 rounded border-gray-300 accent-primary" />
                <span className="text-sm text-gray-600 group-hover:text-primary transition-colors">Remember Me</span>
              </label>
              <a href="#" className="text-sm font-semibold text-primary-light hover:text-primary hover:underline transition-colors">
                Forgot Password?
              </a>
            </div>

            {/* Login Button */}
            <button
              type="submit"
              disabled={loginBusy}
              className="w-full rounded-xl bg-gradient-to-r from-[#064A41] to-[#008577] py-3.5 font-semibold text-white shadow-lg shadow-emerald-900/20 transition-all hover:-translate-y-0.5 hover:from-[#043D37] hover:to-[#00695C] flex items-center justify-center gap-2 relative overflow-hidden group cursor-pointer disabled:cursor-not-allowed disabled:opacity-60"
            >
              <span className="relative z-10 flex items-center gap-2 tracking-wide">
                <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z" />
                </svg>
                {loginBusy ? "Signing in..." : "Secure Login"}
              </span>
              <div className="absolute inset-0 bg-white/20 translate-y-full group-hover:translate-y-0 transition-transform duration-300" />
            </button>

          </form>
          <div className="mx-auto mt-5 w-full max-w-md">
            <div className="mb-4 flex items-center gap-3 text-[11px] font-semibold uppercase tracking-[0.14em] text-stone-400">
              <span className="h-px flex-1 bg-stone-200" />
              <span>Or continue with</span>
              <span className="h-px flex-1 bg-stone-200" />
            </div>
            {googleClientId ? (
              <div ref={googleButtonRef} className={loginBusy ? "pointer-events-none flex justify-center opacity-60" : "flex justify-center"}>
                <GoogleOAuthProvider clientId={googleClientId}>
                  <GoogleLogin
                    onSuccess={handleGoogleSuccess}
                    onError={() => toast.error("Google sign-in was cancelled or could not complete.")}
                    theme="outline"
                    shape="rect"
                    size="large"
                    text="signin_with"
                    width={googleButtonWidth}
                  />
                </GoogleOAuthProvider>
              </div>
            ) : (
              <>
                <button
                  type="button"
                  disabled
                  aria-describedby="google-signin-config"
                  className="inline-flex min-h-14 w-full items-center justify-center gap-3 rounded-md border-2 border-[#0b74b5] bg-[#eaf2ff] px-4 py-3 text-base font-medium text-[#3c4043] opacity-75"
                >
                  <GoogleIcon />
                  Sign in with Google
                </button>
                <p id="google-signin-config" role="status" className="mt-2 text-center text-xs text-stone-500">
                  Google sign-in is not configured yet. Use your email and password.
                </p>
              </>
            )}
          </div>

      {expiredTrialAccount && !checkoutOpen && (
        <div className="fixed inset-0 z-[150] flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-sm">
          <section role="alertdialog" aria-modal="true" aria-labelledby="expired-trial-title" className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl">
            <p className="text-xs font-bold uppercase tracking-[0.16em] text-amber-700">
              {expiredTrialAccount.account_plan_type === "expired" ? "Free trial ended" : "Subscription required"}
            </p>
            <h2 id="expired-trial-title" className="mt-2 text-xl font-black text-slate-900">Subscribe to sign in</h2>
            <p className="mt-2 text-sm leading-relaxed text-slate-600">
              {subscriptionAuthorized
                ? subscriptionOneTimePaid
                  ? "Payment completed. Your subscription is active; you can sign in now."
                  : `Recurring billing is authorized.${subscriptionFirstChargeDate
                    ? ` Your first charge is scheduled for ${new Date(`${subscriptionFirstChargeDate}T00:00:00`).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" })}.`
                    : " Your first charge will be processed shortly."} Sign in again once the charge is confirmed.`
                : `${expiredTrialAccount.account_plan_type === "expired" && expiredTrialAccount.account_end_date
                  ? `Your trial ended on ${new Date(`${expiredTrialAccount.account_end_date}T00:00:00`).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" })}.`
                  : expiredTrialAccount.account_plan_type === "expired"
                    ? "Your free trial has ended."
                    : "This shop does not have an active paid subscription."} Choose a plan to restore shop access, or ask the Super Admin for help.`}
            </p>
            <div className="mt-5 grid gap-2 sm:grid-cols-2">
              <button type="button" disabled={subscriptionActionBusy || assistanceRequested} onClick={askSuperAdminForSubscription} className="rounded-xl border border-slate-200 px-4 py-3 text-sm font-bold text-slate-700 disabled:opacity-50">
                {assistanceRequested ? "Request sent" : "Ask Super Admin"}
              </button>
              <button type="button" disabled={subscriptionActionBusy || subscriptionAuthorized} onClick={startSubscriptionCheckout} className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#00796B] px-4 py-3 text-sm font-bold text-white disabled:opacity-50">
                {subscriptionActionBusy && <span className="h-4 w-4 animate-spin rounded-full border-2 border-white/40 border-t-white" />}
                {subscriptionAuthorized ? (subscriptionOneTimePaid ? "Payment complete" : "Billing authorized") : "Choose a plan"}
              </button>
            </div>
            <button type="button" onClick={() => setExpiredTrialAccount(null)} className="mt-3 w-full rounded-xl px-4 py-2 text-xs font-semibold text-slate-500 hover:bg-slate-50">
              Close
            </button>
          </section>
        </div>
      )}
      {checkoutOpen && subscriptionToken && (
        <SubscriptionCheckoutModal
          token={subscriptionToken}
          onClose={() => setCheckoutOpen(false)}
          onPaymentComplete={(subscription) => {
            setSubscriptionToken("");
            setCheckoutOpen(false);
            setSubscriptionAuthorized(true);
            setSubscriptionOneTimePaid(Boolean(subscription?.oneTimePayment));
            setSubscriptionFirstChargeDate(subscription?.firstChargeDate || "");
            toast.success(subscription?.oneTimePayment
              ? "Subscription payment completed. You can sign in now."
              : "Recurring billing is authorized. Sign in after the first charge is confirmed.");
          }}
        />
      )}

    </AuthLayout>

  );
}

export default Login;
