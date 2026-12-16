import { useState, useEffect, useLayoutEffect, useCallback } from "react";
import { Outlet, useLocation } from "react-router-dom";
import Sidebar from "./Sidebar";
import Header from "./Header";

const AdminLayout = () => {
    const { pathname } = useLocation();
    const isTackOrdersPage = pathname === "/admin/tack-orders";
    const isDashboardPage = pathname === "/admin";
    const isLoanDetailsPage = pathname.startsWith("/admin/loans/details/");
    const isLoanCustomerManagementPage = pathname === "/admin/loans/customermanagement";
    const isLoanFormPage = pathname === "/admin/loans/createloan" || pathname.startsWith("/admin/loans/edit/");
    const isViewportBoundedPage = isDashboardPage || isLoanDetailsPage || isLoanCustomerManagementPage || isLoanFormPage;
    const [sidebarOpen, setSidebarOpen] = useState(false);
    const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
    const [tackOrdersSearch, setTackOrdersSearch] = useState("");
    const [routeHeaderTitle, setRouteHeaderTitle] = useState(null);
    const [isLargeScreen, setIsLargeScreen] = useState(
        window.innerWidth >= 1024
    );
    const setHeaderTitle = useCallback((title) => {
        setRouteHeaderTitle({ pathname, title });
    }, [pathname]);
    const headerTitle = routeHeaderTitle?.pathname === pathname ? routeHeaderTitle.title : undefined;

    useLayoutEffect(() => {
        document.getElementById("admin-page-scroll")?.scrollTo({ top: 0, behavior: "instant" });
    }, [pathname]);

    useLayoutEffect(() => {
        if (!isDashboardPage) return undefined;

        const documentElementOverflow = document.documentElement.style.overflow;
        const bodyOverflow = document.body.style.overflow;
        document.documentElement.style.overflow = "hidden";
        document.body.style.overflow = "hidden";
        window.scrollTo(0, 0);

        return () => {
            document.documentElement.style.overflow = documentElementOverflow;
            document.body.style.overflow = bodyOverflow;
        };
    }, [isDashboardPage]);

    useEffect(() => {
        const handleResize = () => {
            const isLg = window.innerWidth >= 1024;
            setIsLargeScreen(isLg);
            if (isLg) setSidebarOpen(false);
        };

        window.addEventListener("resize", handleResize);
        return () => window.removeEventListener("resize", handleResize);
    }, []);

    return (
        <div className={`admin-root flex ${isViewportBoundedPage ? "h-screen min-h-0 overflow-hidden" : "min-h-screen"} bg-[#F4F7F6] text-slate-900`}>

            {/* Sidebar */}
            <Sidebar
                isOpen={sidebarOpen}
                onClose={() => setSidebarOpen(false)}
                collapsed={sidebarCollapsed}
                onToggleCollapse={() => setSidebarCollapsed(!sidebarCollapsed)}
            />

            {/* Main Content */}
            <div
                className={`
          flex flex-col flex-1 min-w-0 ${isViewportBoundedPage ? "h-full min-h-0" : "min-h-screen"}
          transition-all duration-300 ease-in-out
          ${isLargeScreen ? (sidebarCollapsed ? "lg:ml-20" : "lg:ml-72") : ""}
        `}
            >
                {/* Header */}
                <Header
                    onMenuClick={() => setSidebarOpen(true)}
                    productSearch={isTackOrdersPage ? tackOrdersSearch : undefined}
                    onProductSearchChange={setTackOrdersSearch}
                    pageTitle={headerTitle}
                />

                {/* Page Content */}
                <main id="admin-page-scroll" className={`flex-1 overflow-y-auto ${isViewportBoundedPage ? "admin-page-scroll-bounded min-h-0" : ""} ${isTackOrdersPage ? "flex min-h-0 flex-col p-0" : isLoanDetailsPage ? "px-4 pt-0 pb-1 sm:px-5 lg:px-6" : "p-4 sm:p-5 lg:p-6"} ${isLoanDetailsPage ? "flex min-h-0 flex-col" : ""}`}>
                    <div className={`glass-container ${isTackOrdersPage ? "flex min-h-0 flex-1 flex-col" : ""} ${isLoanDetailsPage ? "flex min-h-0 flex-1 flex-col" : ""}`}>
                        <Outlet context={{ tackOrdersSearch, setTackOrdersSearch, setHeaderTitle }} />
                    </div>
                </main>

                {/* Footer */}
                {!isTackOrdersPage && (
                    <footer className={`glass-footer border-t border-slate-200 bg-white/80 px-4 py-4 text-center text-xs font-medium text-slate-500 ${isViewportBoundedPage ? "shrink-0" : "mt-10"}`}>
                        © {new Date().getFullYear()} Q-Techx Solutions. All rights reserved.
                    </footer>
                )}

            </div>
        </div>
    );
};

export default AdminLayout;
