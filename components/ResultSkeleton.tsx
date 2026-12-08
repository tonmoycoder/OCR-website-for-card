'use client';

export function ResultSkeleton() {
  return (
    <div
      className="space-y-3 animate-pulse"
      aria-busy="true"
      aria-label="তথ্য স্ক্যান করা হচ্ছে"
    >
      <div className="flex items-center justify-between gap-2 px-1">
        <div className="h-7 w-40 rounded-full bg-slate-200 dark:bg-slate-800" />
        <div className="h-5 w-28 rounded-md bg-slate-200 dark:bg-slate-800" />
      </div>

      <div className="grid grid-cols-1 gap-3">
        {[1, 2, 3, 4, 5, 6].map((idx) => (
          <div
            key={idx}
            className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900"
          >
            <div className="flex-1 space-y-2">
              <div className="h-3.5 w-24 rounded bg-slate-200 dark:bg-slate-800" />
              <div className="h-6 w-3/4 rounded bg-slate-200 dark:bg-slate-800" />
            </div>
            <div className="h-11 w-20 shrink-0 rounded-lg bg-slate-200 dark:bg-slate-800" />
          </div>
        ))}
      </div>
    </div>
  );
}
