function PageLoadingSkeleton({ fullScreen = false, label = "Loading page" }) {
  return (
    <section
      role="status"
      aria-label={label}
      aria-busy="true"
      className={`w-full animate-pulse space-y-5 p-5 ${fullScreen ? "min-h-screen bg-[#F4F7F6] sm:p-8" : "min-h-64"}`}
    >
      <span className="sr-only">{label}</span>
      <div className="h-7 w-48 rounded-lg bg-slate-200" />
      <div className="h-4 w-72 max-w-full rounded bg-slate-100" />
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {[0, 1, 2, 3].map((item) => (
          <div key={item} className="h-24 rounded-2xl border border-slate-100 bg-white" />
        ))}
      </div>
      <div className="space-y-3 rounded-2xl border border-slate-100 bg-white p-5">
        <div className="h-5 w-40 rounded bg-slate-100" />
        {[0, 1, 2, 3].map((item) => (
          <div key={item} className="h-10 rounded-lg bg-slate-50" />
        ))}
      </div>
    </section>
  );
}

export default PageLoadingSkeleton;
