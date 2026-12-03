import { useState, useRef, useEffect, useCallback } from "react";
import { useNavigate, Link, useLocation } from "react-router-dom";
import { io } from "socket.io-client";
import api from "../api";
import {
  Menu,
  Search,
  Bell,
  Settings,
  User,
  LogOut,
  ChevronDown,
  CreditCard,
  Package,
  Store,
  X,
  AlertTriangle,
  Maximize,
} from "lucide-react";

import { useAuth } from "../PrivateRouter/AuthContext";
import { formatCurrency } from "../utils/currency";
import { playLoanNotificationSound } from "../Admin/loanNotificationSound";

const backendUrl = (import.meta.env.VITE_BACKEND_URL || "http://localhost:5000").replace(/\/$/, "");

const getHeaderProductImage = (product) => {
  const getFirstImage = (value) => {
    if (!value) return "";
    if (Array.isArray(value)) return value[0] || "";
    if (typeof value !== "string") return "";

    try {
      const parsed = JSON.parse(value);
      return Array.isArray(parsed) ? parsed[0] || "" : parsed || "";
    } catch {
      return value;
    }
  };

  let variants = product.variants;
  if (typeof variants === "string") {
    try {
      variants = JSON.parse(variants);
    } catch {
      variants = [];
    }
  }
  const image = getFirstImage(variants?.[0]?.images) || getFirstImage(product.images);
  const fallback = `https://ui-avatars.com/api/?name=${encodeURIComponent(product.name || "Product")}&background=EDE9FE&color=7C3AED`;

  if (!image || /^(https?:|data:|blob:)/i.test(image)) return image || fallback;
  return `${backendUrl}${image.startsWith("/") ? image : `/${image}`}`;
};

const pageTitles = {
  "/superadmin/goldshop": "Gold Shops Management",
  "/superadmin/users": "User Management",
  "/superadmin/subscription-plans": "Subscription Plan Management",
  "/superadmin/payments": "Payment Management",
  "/superadmin/revenue-reports": "Revenue Analytics",
  "/superadmin/profile": "My Profile",
  "/admin": "Dashboard",
  "/admin/products/all": "All Products",
  "/admin/products/add": "Add Product",
  "/admin/products/edit": "Edit Product",
  "/admin/metals": "Add Metal",
  "/admin/products/stock": "Stock Details",
  "/admin/products/stock/add": "Add Stock",
  "/admin/products": "Inventory",
  "/admin/billings": "Billing",
  "/admin/loans/customermanagement": "Customer Management",
  "/admin/loans/customers": "Customer Management",
  "/admin/loans/allloans": "All Loans",
  "/admin/loans/stickerprint": "Sticker Print",
  "/admin/loans/createloan": "All Loans",
  "/admin/loans/edit": "All Loans",
  "/admin/loans/details": "All Loans",
  "/admin/loans/interestmanagement": "All Loans",
  "/admin/loans/overdueloans": "Overdue Loans",
  "/admin/loans/loanreniwel": "Loan Renewal",
  "/admin/loans/goldrelease": "Gold Release",
  "/admin/loans/completeloan": "Complete Loan",
  "/admin/products/category": "Categories",
  "/admin/orders/billing": "Billing",
  "/admin/orders/shop-create": "Create Billing",
 
  "/admin/users/all": "Customers",
  "/admin/users/new": "New Users",
  
  "/admin/banners": "Banners",
  "/admin/videos": "Showcase Videos",
  "/admin/reviews": "Reviews",
  "/admin/enquiries": "Enquiries",
  "/admin/enquiries/new": "Add Enquiry",
  "/admin/enquiries/edit": "Edit Enquiry",
  "/admin/dealers": "Dealer Management",
  "/admin/dealers/purchases": "Dealer Purchases & Payables",
  "/admin/dealers/jobs": "Goldsmith Job Work",
  "/admin/dealers/refining": "Old Gold & Refining",
  "/admin/reports": "Reports",
  "/admin/settings": "Settings",
  "/admin/settings/daily-gold-rate": "Daily Gold Rate",
  "/admin/settings/receipt": "Receipt Settings",
  "/admin/profile": "Profile",
  "/admin/settings/profile": "Profile",
};

const SuperHeader = ({ onMenuClick }) => {
  const [showDropdown, setShowDropdown] = useState(false);
  const [showNotifications, setShowNotifications] = useState(false);
  const [showSearch, setShowSearch] = useState(false);
  const [notifications, setNotifications] = useState({ today: [], earlier: [] });
  const [unreadCount, setUnreadCount] = useState(0);
  const [platformAlerts, setPlatformAlerts] = useState([]);
  const [desktopNotificationPermission, setDesktopNotificationPermission] = useState(() => (
    !window.isSecureContext
      ? "insecure"
      : "Notification" in window ? window.Notification.permission : "unsupported"
  ));
  const [showDesktopNotificationPrompt, setShowDesktopNotificationPrompt] = useState(() => (
    window.isSecureContext
    && "Notification" in window
    && window.Notification.permission === "default"
  ));
  const [desktopNotificationError, setDesktopNotificationError] = useState("");
  const seenPlatformEvents = useRef(new Set());
  const hasLoadedPlatformEvents = useRef(false);
  const handledLoanNotificationIds = useRef(new Set());

  // Search state
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState([]);
  const [searchLoading, setSearchLoading] = useState(false);
  const [showSearchResults, setShowSearchResults] = useState(false);
  const [allSearchItems, setAllSearchItems] = useState([]);
  const searchWrapperRef = useRef(null);

  // Low stock state
  const [lowStockItems, setLowStockItems] = useState([]);
  const [showLowStock, setShowLowStock] = useState(false);
  const lowStockRef = useRef(null);

  const searchInputRef = useRef(null);
  const notifRef = useRef(null);
  const profileRef = useRef(null);

  // ✅ CORRECT AUTH VALUES
  const { profileName, role, email, logout } = useAuth();

  const navigate = useNavigate();
  const location = useLocation();
  const normalizedRole = String(role || "").toLowerCase().replace(/[\s_-]/g, "");
  const isSuperAdmin = normalizedRole === "superadmin";

  useEffect(() => {
    if (showSearch && searchInputRef.current) {
      setTimeout(() => searchInputRef.current?.focus(), 350); // wait for animation
    }
  }, [showSearch]);

  const getPageTitle = () => {
    if (location.pathname === "/superadmin/profile") {
      const tab = new URLSearchParams(location.search).get("tab");
      if (tab === "notifications") return "Notifications";
      if (tab === "security") return "Settings";
    }
    if (pageTitles[location.pathname]) return pageTitles[location.pathname];
    if (location.pathname.startsWith("/admin/enquiries/edit/")) return pageTitles["/admin/enquiries/edit"];
    if (/^\/admin\/products\/[^/]+$/.test(location.pathname)
      && !["all", "add", "stock", "category"].includes(location.pathname.split("/").at(-1))) {
      return pageTitles["/admin/products/all"];
    }
    for (const [path, title] of Object.entries(pageTitles)) {
      if (location.pathname.startsWith(path + "/")) return title;
    }
    return "Dashboard";
  };

  const handleLogout = async () => {
    try {
      await logout();
      navigate("/login", { replace: true });
    } catch (error) {
      console.error("Logout error:", error);
    }
  };

  const requestBrowserNotificationPermission = async () => {
    setDesktopNotificationError("");
    if (!window.isSecureContext) {
      setDesktopNotificationPermission("insecure");
      return;
    }
    if (!("Notification" in window)) {
      setDesktopNotificationPermission("unsupported");
      return;
    }
    if (window.Notification.permission === "default") {
      try {
        const permission = await window.Notification.requestPermission();
        setDesktopNotificationPermission(permission);
      } catch (error) {
        console.error("Failed to request browser notification permission:", error);
        setDesktopNotificationError("The browser could not show its permission prompt. Check the browser's site notification settings.");
      }
    } else {
      setDesktopNotificationPermission(window.Notification.permission);
    }
  };

  const notifyNewLoan = useCallback((loan) => {
    const loanId = String(loan?.id || "");
    if (!isSuperAdmin || !loanId || handledLoanNotificationIds.current.has(loanId)) return;
    handledLoanNotificationIds.current.add(loanId);

    const loanNumber = loan.loan_number || `Loan #${loanId}`;
    const customerName = loan.customer_name || "Customer";
    const message = `${loanNumber} · ${customerName} · ${formatCurrency(loan.principal_amount || 0)}`;
    const path = `/admin/loans/details/${loanId}`;

    setPlatformAlerts((current) => [
      { id: `loan-${loanId}`, type: "loan", title: "New loan created", message, path },
      ...current
    ].slice(0, 4));
    playLoanNotificationSound();

    if ((document.visibilityState === "hidden" || !document.hasFocus())
      && "Notification" in window
      && window.Notification.permission === "granted") {
      const showDesktopNotification = async () => {
        const options = {
          body: message,
          tag: `loan-${loanId}`,
          data: { path },
          requireInteraction: true
        };

        if ("serviceWorker" in navigator) {
          try {
            const registration = await navigator.serviceWorker.ready;
            await registration.showNotification("New loan created", options);
            return;
          } catch (error) {
            console.error("Failed to show service-worker loan notification:", error);
          }
        }

        try {
          const browserNotification = new window.Notification("New loan created", options);
          browserNotification.onclick = () => {
            window.focus();
            navigate(path);
            browserNotification.close();
          };
        } catch (error) {
          console.error("Failed to show new loan notification:", error);
        }
      };

      void showDesktopNotification();
    }
  }, [isSuperAdmin, navigate]);

  const fetchNotifications = useCallback(async () => {
    try {
      if (isSuperAdmin) {
        const response = await api.get("/super-admin/dashboard/analytics");
        const analytics = response.data?.data;
        if (!Array.isArray(analytics?.recentShops) || !Array.isArray(analytics?.recentPayments)) {
          throw new Error("Dashboard analytics response is missing recent platform activity");
        }

        const events = [
          ...analytics.recentShops.map((shop) => ({
            id: `shop-${shop.id}-${shop.approval_status || "pending"}`,
            type: "shop",
            title: "Gold shop activity",
            path: `/superadmin/goldshop/${shop.id}`,
            loan_number: shop.shop_name,
            jewellery_type: shop.owner_name || shop.email || "New shop registration",
            loan_status: shop.approval_status || "pending",
            message: `${shop.shop_name || "A gold shop"} · ${shop.owner_name || shop.email || "New registration"}`,
            date: shop.created_at,
          })),
          ...analytics.recentPayments.map((payment) => ({
            id: `payment-${payment.id}-${payment.payment_status || "pending"}`,
            type: "payment",
            title: "Payment activity",
            path: "/superadmin/payments",
            loan_number: payment.paymentId,
            jewellery_type: `${payment.shop_name} · ${payment.plan_name}`,
            loan_status: payment.payment_status,
            principal_amount: payment.amount,
            message: `${payment.shop_name || "Gold shop"} · ${payment.paymentId} · ${payment.payment_status || "Pending"} · ${formatCurrency(payment.amount || 0)}`,
            date: payment.payment_date,
          }))
        ].sort((first, second) => new Date(second.date).getTime() - new Date(first.date).getTime());

        const eventIds = events.map((event) => event.id);
        if (hasLoadedPlatformEvents.current) {
          const newEvents = events.filter((event) => !seenPlatformEvents.current.has(event.id));
          if (newEvents.length) {
            setPlatformAlerts((current) => [...newEvents, ...current].slice(0, 4));
            newEvents.forEach((event) => {
              if (document.visibilityState === "hidden"
                && "Notification" in window
                && window.Notification.permission === "granted") {
                try {
                  const browserNotification = new window.Notification(event.title, {
                    body: event.message,
                    tag: event.id,
                  });
                  browserNotification.onclick = () => {
                    window.focus();
                    navigate(event.path);
                    browserNotification.close();
                  };
                } catch (error) {
                  console.error("Failed to show browser notification:", error);
                }
              }
            });
          }
        } else {
          hasLoadedPlatformEvents.current = true;
        }
        eventIds.forEach((id) => seenPlatformEvents.current.add(id));

        const now = new Date();
        const isToday = (value) => {
          const date = new Date(value);
          return !Number.isNaN(date.getTime())
            && date.getFullYear() === now.getFullYear()
            && date.getMonth() === now.getMonth()
            && date.getDate() === now.getDate();
        };
        setNotifications({
          today: events.filter((event) => isToday(event.date)),
          earlier: events.filter((event) => !isToday(event.date))
        });
        setUnreadCount(events.length);
        return;
      }

      const response = await api.get("/loans");
      const loans = Array.isArray(response.data) ? response.data : (response.data?.loans || []);

      const activeLoans = loans.filter(l => l.loan_status === "Active" || l.loan_status === "Processing" || l.loan_status === "Pending");

      const nowLocal = new Date();
      const todayY = nowLocal.getFullYear();
      const todayM = nowLocal.getMonth();
      const todayD = nowLocal.getDate();

      const isSameDay = (dateValue) => {
        if (!dateValue) return false;
        const d = new Date(dateValue);
        if (isNaN(d.getTime())) return false;
        return (
          d.getFullYear() === todayY &&
          d.getMonth() === todayM &&
          d.getDate() === todayD
        );
      };

      const categorized = activeLoans.reduce((acc, loan) => {
        const dateVal = loan.loan_date || loan.created_at || null;
        if (isSameDay(dateVal)) {
          acc.today.push(loan);
        } else {
          acc.earlier.push(loan);
        }
        return acc;
      }, { today: [], earlier: [] });

      setNotifications(categorized);
      setUnreadCount(activeLoans.length);
    } catch (error) {
      console.error("Failed to fetch notifications:", error);
    }
  }, [isSuperAdmin, navigate]);

  // Pre-fetch products & loans for search on mount
  useEffect(() => {
    const loadSearchItems = async () => {
      try {
        const [prodRes, loanRes] = await Promise.allSettled([
          api.get("/products"),
          api.get("/loans")
        ]);

        const items = [];
        if (prodRes.status === "fulfilled" && Array.isArray(prodRes.value.data)) {
          prodRes.value.data.forEach(p => items.push({
            type: "product",
            id: p.id,
            title: p.name,
            subtitle: p.category || "Jewellery",
            meta: formatCurrency(p.mrp || p.offer_price || 0),
            path: `/admin/products/${p.id}`
          }));
        }
        if (loanRes.status === "fulfilled") {
          const loans = Array.isArray(loanRes.value.data) ? loanRes.value.data : (loanRes.value.data?.loans || []);
          loans.forEach(l => items.push({
            type: "loan",
            id: l.id,
            title: l.loan_number || `Loan #${l.id}`,
            subtitle: l.jewellery_type || "Gold Loan",
            meta: formatCurrency(l.principal_amount || 0),
            path: `/admin/loans/details/${l.id}`
          }));
        }
        setAllSearchItems(items);
      } catch (e) {
        console.error("Failed to preload search items", e);
      }
    };
    loadSearchItems();
  }, []);

  // Live search filter
  const handleSearchInput = (e) => {
    const q = e.target.value;
    setSearchQuery(q);
    if (!q.trim()) {
      setSearchResults([]);
      setShowSearchResults(false);
      return;
    }
    setSearchLoading(true);
    const lower = q.toLowerCase().trim();
    const matched = allSearchItems.filter(item => {
      return (
        item.title?.toLowerCase().includes(lower) ||
        item.subtitle?.toLowerCase().includes(lower) ||
        String(item.id).includes(lower)
      );
    }).slice(0, 6);
    setSearchResults(matched);
    setShowSearchResults(true);
    setSearchLoading(false);
  };

  const handleSearchResultClick = (item) => {
    navigate(item.path);
    setSearchQuery("");
    setSearchResults([]);
    setShowSearchResults(false);
    setShowSearch(false);
  };

  const clearSearch = () => {
    setSearchQuery("");
    setSearchResults([]);
    setShowSearchResults(false);
  };

  // Close all dropdowns on outside click
  useEffect(() => {
    const handleClickOutside = (e) => {
      // Search
      if (searchWrapperRef.current && !searchWrapperRef.current.contains(e.target)) {
        setShowSearchResults(false);
        // If search is open but empty, close the search bar too
        if (showSearch && !searchQuery.trim()) {
          setShowSearch(false);
        }
      }
      
      // Low Stock
      if (lowStockRef.current && !lowStockRef.current.contains(e.target)) {
        setShowLowStock(false);
      }
      
      // Notifications
      if (notifRef.current && !notifRef.current.contains(e.target)) {
        setShowNotifications(false);
      }
      
      // Profile Dropdown
      if (profileRef.current && !profileRef.current.contains(e.target)) {
        setShowDropdown(false);
      }
    };
    
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, [showSearch, searchQuery]); // Dependencies to check search state

  // Fetch low stock products
  const fetchLowStockProducts = async () => {
    try {
      const res = await api.get("/products");
      const products = Array.isArray(res.data) ? res.data : [];
      const alerts = products.filter(p => {
        const stock = parseInt(p.total_stock ?? p.stock ?? 0);
        return stock <= 10; // low stock threshold
      }).sort((a, b) => {
        const sa = parseInt(a.total_stock ?? a.stock ?? 0);
        const sb = parseInt(b.total_stock ?? b.stock ?? 0);
        return sa - sb; // worst first
      });
      setLowStockItems(alerts);
    } catch (e) {
      console.error("Failed to fetch low stock", e);
    }
  };

  useEffect(() => {
    if (isSuperAdmin) return undefined;
    const initialFetch = window.setTimeout(() => void fetchLowStockProducts(), 0);
    const interval = setInterval(fetchLowStockProducts, 60000);
    return () => {
      window.clearTimeout(initialFetch);
      clearInterval(interval);
    };
  }, [isSuperAdmin]);

  useEffect(() => {
    const initialFetch = window.setTimeout(() => void fetchNotifications(), 0);
    const interval = setInterval(fetchNotifications, 30000);
    return () => {
      window.clearTimeout(initialFetch);
      clearInterval(interval);
    };
  }, [fetchNotifications]);

  useEffect(() => {
    if (!isSuperAdmin) return undefined;
    const token = localStorage.getItem("token");
    if (!token) return undefined;

    const socket = io(backendUrl, { auth: { token } });
    socket.on("loan:created", notifyNewLoan);
    socket.on("connect_error", (error) => {
      console.error("Loan notification connection failed:", error.message);
    });

    return () => socket.disconnect();
  }, [isSuperAdmin, notifyNewLoan]);

  useEffect(() => {
    if (!platformAlerts.length) return undefined;
    const timers = platformAlerts.map((alert) => window.setTimeout(() => {
      setPlatformAlerts((current) => current.filter((item) => item.id !== alert.id));
    }, 7000));
    return () => timers.forEach((timer) => window.clearTimeout(timer));
  }, [platformAlerts]);

  // ✅ Safe values
  const userName = profileName || "Admin";

  const profilePath = isSuperAdmin ? "/superadmin/profile" : "/admin/profile";
  const userRole = isSuperAdmin
    ? "Super Admin"
    : role
      ? role.charAt(0).toUpperCase() + role.slice(1)
      : "Administrator";

  return (
    <>
    <header className="sticky top-0 z-30 
      bg-white
      border-b border-slate-200/60
      shadow-[0_4px_30px_rgba(0,0,0,0.04)]">

      <div className="flex items-center justify-between px-4 py-3 sm:px-6">

        {/* LEFT */}
        <div className="flex items-center gap-4 min-w-0">
          <button
            onClick={onMenuClick}
            className="lg:hidden p-2 rounded-xl 
            bg-white hover:bg-slate-50 
            text-slate-600 border border-slate-200 shadow-sm transition-all active:scale-95"
          >
            <Menu className="w-6 h-6" />
          </button>

          <div className="hidden sm:flex flex-col">
            <h1 className="text-xl sm:text-2xl font-black 
              text-slate-800 tracking-tight truncate leading-none">
              {getPageTitle()}
            </h1>
            <p className="hidden sm:block text-[10px] text-blue-600 font-bold uppercase tracking-[0.2em] mt-1 opacity-70">
              Hi Welcome, {userName} ({userRole})
            </p>
          </div>
        </div>

        {/* RIGHT */}
        <div className="flex items-center gap-3">

          {/* SEARCH */}
          <div className="relative flex items-center" ref={searchWrapperRef}>
            <div className={`flex items-center transition-all duration-300 overflow-visible ${showSearch ? 'w-56 sm:w-72 opacity-100 mr-2' : 'w-0 opacity-0 pointer-events-none'}`}>
              <div className="relative w-full">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
                <input
                  ref={searchInputRef}
                  type="text"
                  value={searchQuery}
                  onChange={handleSearchInput}
                  onFocus={() => searchQuery && setShowSearchResults(true)}
                  placeholder="Search products, loans, customers..."
                  className="w-full bg-white border border-slate-200 rounded-xl pl-9 pr-8 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#008577]/20 focus:border-[#008577] text-slate-700 transition-all"
                />
                {searchQuery && (
                  <button onClick={clearSearch} className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700">
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}

                {/* Search Results Dropdown */}
                {showSearchResults && (
                  <div className="absolute top-full left-0 right-0 mt-2 bg-white border border-slate-100 rounded-2xl shadow-2xl z-[200] overflow-hidden">
                    {searchLoading ? (
                      <div className="px-4 py-3 text-xs text-slate-400 font-bold">Searching...</div>
                    ) : searchResults.length > 0 ? (
                      <div className="divide-y divide-slate-50 max-h-[320px] overflow-y-auto">
                        <div className="px-4 py-2 bg-slate-50">
                          <p className="text-[9px] font-black text-slate-400 uppercase tracking-widest">{searchResults.length} Result{searchResults.length > 1 ? 's' : ''} found</p>
                        </div>
                        {searchResults.map(item => (
                          <button
                            key={`${item.type}-${item.id}`}
                            onClick={() => handleSearchResultClick(item)}
                            className="w-full px-4 py-3 flex items-center gap-3 hover:bg-emerald-50/50 transition-all text-left group"
                          >
                            <div className={`w-9 h-9 rounded-xl ${item.type === 'product' ? 'bg-amber-100 text-amber-700' : 'bg-emerald-100 text-emerald-700'} flex items-center justify-center text-xs font-black shrink-0 shadow-sm`}>
                              {item.type === 'product' ? 'PR' : 'LN'}
                            </div>
                            <div className="flex-1 min-w-0">
                              <div className="flex items-center justify-between gap-2">
                                <p className="text-xs font-black text-slate-800 truncate">{item.title}</p>
                                <span className="text-[9px] font-black text-[#008577] bg-emerald-50 px-1.5 py-0.5 rounded shrink-0 uppercase">{item.type}</span>
                              </div>
                              <div className="flex items-center gap-2 mt-0.5">
                                <span className="text-[10px] text-slate-400 font-bold truncate">{item.subtitle}</span>
                                <span className="text-[9px] text-slate-300">•</span>
                                <span className="text-[10px] font-black text-emerald-600">{item.meta}</span>
                              </div>
                            </div>
                          </button>
                        ))}
                      </div>
                    ) : (
                      <div className="px-4 py-6 text-center">
                        <Search className="w-6 h-6 text-slate-200 mx-auto mb-2" />
                        <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest">No results found</p>
                        <p className="text-[9px] text-slate-300 mt-1">Try product name or loan number</p>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
            <button
              onClick={() => { setShowSearch(p => !p); if (showSearch) clearSearch(); }}
              className={`p-2.5 rounded-xl transition-all active:scale-95
              ${showSearch
                ? 'bg-gradient-to-br from-[#004D40] to-[#008577] text-white shadow-lg shadow-emerald-900/20'
                : 'bg-gradient-to-br from-[#004D40] to-[#008577] text-white shadow-md shadow-emerald-900/20 hover:shadow-lg hover:scale-105'}`}
            >
              <Search className="w-[18px] h-[18px]" />
            </button>
          </div>

          {!isSuperAdmin && (
            <div className="relative" ref={lowStockRef}>
            <button
              onClick={() => { setShowLowStock(p => !p); setShowNotifications(false); }}
              className={`relative p-2.5 rounded-xl transition-all active:scale-95
              ${showLowStock
                ? 'bg-gradient-to-br from-amber-400 to-orange-500 text-white shadow-lg shadow-orange-500/30'
                : 'bg-gradient-to-br from-amber-400 to-orange-500 text-white shadow-md shadow-orange-500/20 hover:shadow-lg hover:scale-105'}`}
              title="Low Stock Alerts"
            >
              <AlertTriangle className="w-[18px] h-[18px]" />
              {lowStockItems.length > 0 && (
                <span className="absolute -top-1 -right-1 flex h-4 w-4 items-center justify-center rounded-full bg-white text-[9px] font-black text-orange-500 ring-2 ring-orange-400">
                  {lowStockItems.length > 9 ? '9+' : lowStockItems.length}
                </span>
              )}
            </button>

            {showLowStock && (
              <div className="absolute right-0 mt-4 w-80 bg-white border border-slate-100 rounded-2xl shadow-2xl z-50 overflow-hidden">

                  {/* Header */}
                  <div className="px-5 py-4 border-b border-slate-50 flex items-center justify-between bg-amber-50">
                    <div className="flex items-center gap-2">
                      <AlertTriangle className="w-4 h-4 text-amber-500" />
                      <h3 className="text-sm font-black text-slate-800 uppercase tracking-tight">Low Stock</h3>
                    </div>
                    <span className="text-[10px] font-black bg-amber-100 text-amber-700 px-2.5 py-1 rounded-lg uppercase">
                      {lowStockItems.length} Alert{lowStockItems.length !== 1 ? 's' : ''}
                    </span>
                  </div>

                  <div className="max-h-[400px] overflow-y-auto divide-y divide-slate-50">
                    {lowStockItems.length > 0 ? lowStockItems.map(product => {
                      const stock = parseInt(product.total_stock ?? product.stock ?? 0);
                      const isOut = stock <= 0;
                      const img = getHeaderProductImage(product);
                      return (
                        <button
                          key={product.id}
                          onClick={() => { navigate('/admin/products/stock'); setShowLowStock(false); }}
                          className="w-full px-4 py-3 flex items-center gap-3 hover:bg-amber-50/40 transition-all text-left group"
                        >
                          {/* Product image */}
                          <div className="w-10 h-10 rounded-xl overflow-hidden bg-gray-100 border border-gray-100 shrink-0">
                            <img
                              src={img}
                              alt={product.name}
                              className="w-full h-full object-cover"
                              onError={(event) => {
                                event.currentTarget.onerror = null;
                                event.currentTarget.src = `https://ui-avatars.com/api/?name=${encodeURIComponent(product.name || "Product")}&background=EDE9FE&color=7C3AED`;
                              }}
                            />
                          </div>
                          <div className="flex-1 min-w-0">
                            <p className="text-xs font-black text-slate-800 truncate">{product.name}</p>
                            <p className="text-[10px] text-slate-400 font-bold uppercase tracking-wider truncate mt-0.5">{product.category || product.product_code || '—'}</p>
                          </div>
                          <div className="text-right shrink-0">
                            <p className={`text-sm font-black ${isOut ? 'text-red-600' : 'text-amber-600'}`}>
                              {stock}
                            </p>
                            <span className={`text-[8px] font-black uppercase tracking-widest px-1.5 py-0.5 rounded ${isOut ? 'bg-red-100 text-red-600' : 'bg-amber-100 text-amber-600'
                              }`}>
                              {isOut ? 'Out' : 'Low'}
                            </span>
                          </div>
                        </button>
                      );
                    }) : (
                      <div className="px-6 py-10 text-center">
                        <Package className="mx-auto w-10 h-10 opacity-10 mb-3" />
                        <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest">All stock healthy</p>
                      </div>
                    )}
                  </div>

                  <Link
                    to="/admin/products/stock"
                    onClick={() => setShowLowStock(false)}
                    className="block w-full py-3.5 text-center text-[10px] font-black text-amber-600 uppercase tracking-[0.2em] bg-amber-50/60 hover:bg-amber-50 transition-colors border-t border-slate-50"
                  >
                    View Full Stock Report →
                  </Link>
                </div>
            )}
          </div>
          )}

          {/* NOTIFICATION */}
          <div className="relative" ref={notifRef}>
            <button
              onClick={() => {
                void requestBrowserNotificationPermission();
                setShowNotifications((previous) => !previous);
              }}
              className={`relative p-2.5 rounded-xl transition-all active:scale-95
              ${showNotifications
                ? 'bg-gradient-to-br from-[#004D40] to-[#008577] text-white shadow-lg shadow-emerald-900/20'
                : 'bg-gradient-to-br from-[#004D40] to-[#008577] text-white shadow-md shadow-emerald-900/20 hover:shadow-lg hover:scale-105'}`}
            >
              <Bell className="w-[18px] h-[18px]" />
              {unreadCount > 0 && (
                <span className="absolute -top-1 -right-1 flex h-4 w-4 items-center justify-center rounded-full bg-white text-[9px] font-black text-[#004D40] ring-2 ring-[#008577]">
                  {unreadCount}
                </span>
              )}
            </button>

            {showNotifications && (
              <div className="absolute right-0 mt-4 w-80 
              bg-white 
              border border-slate-100
              rounded-2xl shadow-2xl z-50 overflow-hidden">

                  <div className="px-5 py-4 border-b border-slate-50 flex items-center justify-between bg-white sticky top-0">
                    <h3 className="text-sm font-black text-slate-800 uppercase tracking-tight">
                      {isSuperAdmin ? "Recent Platform Activity" : "Recent Activity"}
                    </h3>
                    <span className="text-[10px] font-black bg-emerald-50 text-[#008577] px-2.5 py-1 rounded-lg uppercase">
                      {(notifications.today?.length || 0) + (notifications.earlier?.length || 0)} {isSuperAdmin ? "Items" : "Active"}
                    </span>
                  </div>

                  {desktopNotificationPermission !== "granted" && (
                    <div className="border-b border-slate-100 bg-emerald-50/60 px-5 py-3">
                      {desktopNotificationPermission === "default"
                        ? <button type="button" onClick={() => void requestBrowserNotificationPermission()} className="text-xs font-bold text-[#00695C] hover:underline">Enable desktop alerts</button>
                        : <p className="text-xs leading-5 text-slate-600">
                          {desktopNotificationPermission === "denied"
                            ? "Notifications are blocked for this site. Allow them in your browser's site settings, then reload."
                            : desktopNotificationPermission === "insecure"
                              ? "Browser alerts require HTTPS (or localhost). Open this site using a secure address."
                              : "This browser does not support desktop notifications."}
                        </p>}
                      {desktopNotificationError && <p role="alert" className="mt-1 text-xs text-rose-700">{desktopNotificationError}</p>}
                    </div>
                  )}

                  <div className="max-h-[450px] overflow-y-auto custom-scrollbar">
                    {notifications.today?.length > 0 || notifications.earlier?.length > 0 ? (
                      <div className="divide-y divide-slate-50">
                        {/* Today Section */}
                        {notifications.today?.length > 0 && (
                          <>
                            <div className="px-5 py-2 bg-slate-50/50 sticky top-0 z-10 backdrop-blur-sm">
                              <p className="text-[9px] font-black text-[#008577] uppercase tracking-[0.2em]">
                                {isSuperAdmin ? "Today's activity" : "Today's Loans"}
                              </p>
                            </div>
                            {notifications.today.map((loan) => (
                              <button
                                key={loan.id}
                                onClick={() => {
                                  navigate(isSuperAdmin ? loan.path : `/admin/loans/details/${loan.id}`);
                                  setShowNotifications(false);
                                }}
                                className="w-full px-5 py-4 flex items-start gap-4 hover:bg-emerald-50/30 transition-all text-left group"
                              >
                                <div className="w-10 h-10 rounded-xl bg-amber-100/60 flex items-center justify-center text-amber-700 shrink-0 group-hover:scale-110 transition-transform shadow-sm">
                                  {isSuperAdmin
                                    ? loan.type === "shop" ? <Store className="w-5 h-5" /> : <CreditCard className="w-5 h-5" />
                                    : <Package className="w-5 h-5" />}
                                </div>
                                <div className="flex-1 min-w-0">
                                  <div className="flex items-center justify-between mb-0.5">
                                    <p className="text-sm font-black text-slate-800 tracking-tight">{loan.loan_number || `#GL-${loan.id}`}</p>
                                    {loan.principal_amount != null && (
                                      <p className="text-[12px] text-[#008577] font-black">{formatCurrency(loan.principal_amount)}</p>
                                    )}
                                  </div>
                                  <div className="flex items-center justify-between">
                                    <p className="text-[10px] text-slate-500 font-bold truncate">
                                      {loan.jewellery_type || "Gold Loan"}
                                    </p>
                                    <span className="text-[9px] bg-emerald-50 text-emerald-700 font-black px-1.5 py-0.5 rounded uppercase">
                                      {loan.loan_status || "Active"}
                                    </span>
                                  </div>
                                </div>
                              </button>
                            ))}
                          </>
                        )}

                        {/* Earlier Section */}
                        {notifications.earlier?.length > 0 && (
                          <>
                            <div className="px-5 py-2 bg-slate-50/50 sticky top-0 z-10 backdrop-blur-sm">
                              <p className="text-[9px] font-black text-slate-400 uppercase tracking-[0.2em]">
                                {isSuperAdmin ? "Earlier activity" : "Active Records"}
                              </p>
                            </div>
                            {notifications.earlier.map((loan) => (
                              <button
                                key={loan.id}
                                onClick={() => {
                                  navigate(isSuperAdmin ? loan.path : `/admin/loans/details/${loan.id}`);
                                  setShowNotifications(false);
                                }}
                                className="w-full px-5 py-4 flex items-start gap-4 hover:bg-slate-50 transition-all text-left group opacity-80 hover:opacity-100"
                              >
                                <div className="w-10 h-10 rounded-xl bg-slate-100 flex items-center justify-center text-slate-400 shrink-0 group-hover:scale-110 transition-transform">
                                  {isSuperAdmin
                                    ? loan.type === "shop" ? <Store className="w-5 h-5" /> : <CreditCard className="w-5 h-5" />
                                    : <Package className="w-5 h-5" />}
                                </div>
                                <div className="flex-1 min-w-0">
                                  <div className="flex items-center justify-between mb-0.5">
                                    <p className="text-sm font-black text-slate-800 tracking-tight">{loan.loan_number || `#GL-${loan.id}`}</p>
                                    {loan.principal_amount != null && (
                                      <p className="text-[12px] text-slate-600 font-black">{formatCurrency(loan.principal_amount)}</p>
                                    )}
                                  </div>
                                  <div className="flex items-center justify-between">
                                    <p className="text-[10px] text-slate-400 font-bold truncate">
                                      {loan.jewellery_type || "Gold Loan"}
                                    </p>
                                    <span className="text-[9px] bg-slate-100 text-slate-500 font-black px-1.5 py-0.5 rounded uppercase">
                                      {loan.loan_status || "Active"}
                                    </span>
                                  </div>
                                </div>
                              </button>
                            ))}
                          </>
                        )}
                      </div>
                    ) : (
                      <div className="px-6 py-12 text-center text-slate-400">
                        <Package className="mx-auto w-12 h-12 opacity-10 mb-3" />
                        <p className="text-[10px] font-black uppercase tracking-[0.2em] opacity-50">
                          {isSuperAdmin ? "No recent platform activity" : "No pending notifications"}
                        </p>
                      </div>
                    )}
                  </div>

                  <Link
                    to={isSuperAdmin ? "/superadmin/goldshop" : "/admin/loans/allloans"}
                    onClick={() => setShowNotifications(false)}
                    className="block w-full py-3.5 text-center text-[10px] font-black text-[#004D40] uppercase tracking-[0.2em] bg-emerald-50/60 hover:bg-emerald-50 transition-colors border-t border-slate-50"
                  >
                    {isSuperAdmin ? "Manage Gold Shops" : "View All Loans"} →
                  </Link>
                </div>
            )}
          </div>

          {/* FULLSCREEN TOGGLE */}
          <button
            onClick={() => {
              if (!document.fullscreenElement) {
                document.documentElement.requestFullscreen().catch(() => {});
              } else {
                document.exitFullscreen().catch(() => {});
              }
            }}
            className="hidden sm:flex p-2.5 rounded-xl border border-slate-200 text-slate-500 hover:bg-slate-50 hover:text-slate-800 transition-all active:scale-95 items-center justify-center shadow-sm"
            title="Toggle Fullscreen"
          >
            <Maximize className="w-[18px] h-[18px]" />
          </button>

          {/* PROFILE */}
          <div className="relative" ref={profileRef}>
            <button
              onClick={() => setShowDropdown(p => !p)}
              className={`flex items-center gap-2.5 px-2.5 py-2 rounded-2xl transition-all active:scale-95
              ${showDropdown
                ? 'bg-emerald-50 border border-emerald-200 shadow-md'
                : 'bg-slate-50 border border-slate-200 hover:bg-emerald-50 hover:border-emerald-200'}`}
            >
              <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-[#004D40] to-[#008577] flex items-center justify-center text-white text-xs font-black shadow-md shadow-emerald-900/20">
                {userName.charAt(0).toUpperCase()}
              </div>

              <div className="hidden md:block text-left leading-tight">
                <p className="text-xs font-black text-slate-800">
                  {userName}
                </p>
                <p className="text-[9px] text-[#008577] font-bold uppercase tracking-widest opacity-90">
                  {userRole}
                </p>
              </div>

              <ChevronDown
                className={`hidden sm:block w-3.5 h-3.5 text-slate-400 transition-transform duration-300
                ${showDropdown ? "rotate-180" : ""}`}
              />
            </button>

            {showDropdown && (
              <div className="absolute right-0 mt-4 w-52
                  bg-white 
                  border border-slate-100
                  rounded-2xl shadow-2xl z-50 p-2 overflow-hidden">

                  <div className="px-3 py-2 border-b border-slate-50 mb-1">
                    <p className="text-sm font-semibold text-black">
                      {userName}
                    </p>
                    <p className="text-xs text-black/60">
                      {email}
                    </p>
                  </div>

                  <Link
                    to={profilePath}
                    onClick={() => setShowDropdown(false)}
                    className="flex items-center gap-3 px-3 py-2.5 
                    rounded-xl hover:bg-emerald-50 hover:text-[#004D40]
                    text-sm text-slate-600 transition font-bold"
                  >
                    <User className="w-4 h-4 opacity-50" /> Profile
                  </Link>

                  <Link
                    to={isSuperAdmin ? "/superadmin/profile?tab=security" : "/admin/settings"}
                    onClick={() => setShowDropdown(false)}
                    className="flex items-center gap-3 px-3 py-2.5 
                    rounded-xl hover:bg-emerald-50 hover:text-[#004D40]
                    text-sm text-slate-600 transition font-bold"
                  >
                    <Settings className="w-4 h-4 opacity-50" /> All Settings
                  </Link>

                  <button
                    onClick={handleLogout}
                    className="flex items-center gap-3 px-3 py-2 
                    rounded-xl hover:bg-red-500/20 
                    text-sm text-red-400 w-full transition"
                  >
                    <LogOut className="w-4 h-4" /> Logout
                  </button>
                </div>
            )}
          </div>
        </div>
      </div>
      {isSuperAdmin && platformAlerts.length > 0 && (
        <div className="fixed bottom-5 right-5 z-[100] flex w-[min(24rem,calc(100vw-2.5rem))] flex-col gap-3">
          {platformAlerts.map((alert) => (
            <div
              key={alert.id}
              role="status"
              aria-live="polite"
              className="flex items-start gap-3 rounded-2xl border border-emerald-100 bg-white p-4 shadow-[0_16px_50px_rgba(15,23,42,0.2)]"
            >
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-[#008577]">
                {alert.type === "shop"
                  ? <Store className="h-5 w-5" />
                  : alert.type === "loan"
                    ? <Package className="h-5 w-5" />
                    : <CreditCard className="h-5 w-5" />}
              </div>
              <button
                type="button"
                onClick={() => {
                  navigate(alert.path);
                  setPlatformAlerts((current) => current.filter((item) => item.id !== alert.id));
                }}
                className="min-w-0 flex-1 text-left"
              >
                <p className="text-sm font-extrabold text-slate-900">{alert.title}</p>
                <p className="mt-1 truncate text-xs font-medium text-slate-600">{alert.message}</p>
                <p className="mt-2 text-[10px] font-black uppercase tracking-wider text-[#008577]">Open activity</p>
              </button>
              <button
                type="button"
                aria-label="Dismiss notification"
                onClick={() => setPlatformAlerts((current) => current.filter((item) => item.id !== alert.id))}
                className="rounded-lg p-1 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          ))}
        </div>
      )}
      {showDesktopNotificationPrompt && isSuperAdmin && (
        <div className="fixed inset-0 z-[1000] flex items-center justify-center bg-slate-950/50 p-4">
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="superadmin-desktop-notification-title"
            className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl"
          >
            <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-xl bg-emerald-50 text-[#008577]">
              <Bell className="h-6 w-6" />
            </div>
            <h2 id="superadmin-desktop-notification-title" className="text-lg font-black text-slate-800">
              Enable superadmin desktop alerts?
            </h2>
            <p className="mt-2 text-sm leading-6 text-slate-600">
              Get notified when an admin creates a new loan, even while you are working in another app.
            </p>
            {desktopNotificationError && (
              <p role="alert" className="mt-3 text-sm text-rose-700">{desktopNotificationError}</p>
            )}
            <div className="mt-6 flex justify-end gap-3">
              <button
                type="button"
                onClick={() => setShowDesktopNotificationPrompt(false)}
                className="rounded-xl px-4 py-2.5 text-sm font-bold text-slate-600 hover:bg-slate-100"
              >
                Not now
              </button>
              <button
                type="button"
                onClick={() => {
                  void requestBrowserNotificationPermission();
                  setShowDesktopNotificationPrompt(false);
                }}
                className="rounded-xl bg-[#008577] px-4 py-2.5 text-sm font-bold text-white hover:bg-[#00695C]"
              >
                Enable notifications
              </button>
            </div>
          </section>
        </div>
      )}
    </header>
    </>
  );
};

export default SuperHeader;
