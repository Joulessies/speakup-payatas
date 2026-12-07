"use client";
import { useEffect, useState } from "react";
import { Loader2, BarChart3, TrendingUp, MapPin, Download, Calendar, ArrowLeft, ArrowRight } from "lucide-react";
import { useTheme } from "@/components/theme-provider";
import { Badge } from "@/components/ui/badge";
import { BARANGAY_AREA_LABELS, CATEGORY_LABELS, type BarangayArea } from "@/types";
import { getAreaFromCoordinates } from "@/lib/payatas-boundary";

function reportArea(r: { latitude?: number; longitude?: number; location_known?: boolean; intake_area?: BarangayArea | null }): string {
    
    if (r.location_known === false) {
        return r.intake_area ? BARANGAY_AREA_LABELS[r.intake_area] : "Location not given";
    }
    return (r.latitude && r.longitude) ? getAreaFromCoordinates(r.latitude, r.longitude) : "Unknown Area";
}

interface MonthlyData {
    month: string;
    total: number;
    byCategory: Record<string, number>;
    byArea: Record<string, number>;
    byStatus: Record<string, number>;
    topIssues: { category: string; count: number }[];
    mostAffectedAreas: { area: string; count: number }[];
    rawReports: any[];
}

export default function StaffMonthlySummary() {
    const { theme } = useTheme();
    const isDark = theme === "dark";
    const [loading, setLoading] = useState(true);
    const [data, setData] = useState<MonthlyData | null>(null);
    const [currentMonth, setCurrentMonth] = useState(new Date());

    useEffect(() => {
        let cancelled = false;
        const loadMonthlyData = async () => {
            try {
                const year = currentMonth.getFullYear();
                const month = currentMonth.getMonth();
                const startDate = new Date(year, month, 1).toISOString();
                const endDate = new Date(year, month + 1, 0).toISOString();

                const res = await fetch(`/api/reports?start_date=${startDate}&end_date=${endDate}&limit=1000`);
                const result = await res.json();
                const reports = result.reports || [];

                const monthData: MonthlyData = {
                    month: currentMonth.toLocaleDateString("en-PH", { year: "numeric", month: "long" }),
                    total: reports.length,
                    byCategory: {},
                    byArea: {},
                    byStatus: {},
                    topIssues: [],
                    mostAffectedAreas: [],
                    rawReports: reports,
                };

                reports.forEach((r: any) => {
                    const cat = r.category || "other";
                    monthData.byCategory[cat] = (monthData.byCategory[cat] || 0) + 1;

                    const status = r.status || "pending";
                    monthData.byStatus[status] = (monthData.byStatus[status] || 0) + 1;

                    const area = reportArea(r);
                    monthData.byArea[area] = (monthData.byArea[area] || 0) + 1;
                });

                monthData.topIssues = Object.entries(monthData.byCategory)
                    .map(([category, count]) => ({ category, count }))
                    .sort((a, b) => b.count - a.count)
                    .slice(0, 5);

                monthData.mostAffectedAreas = Object.entries(monthData.byArea)
                    .map(([area, count]) => ({ area, count }))
                    .sort((a, b) => b.count - a.count)
                    .slice(0, 5);

                if (!cancelled) setData(monthData);
            } catch (error) {
                console.error("Failed to load monthly data:", error);
            } finally {
                if (!cancelled) setLoading(false);
            }
        };
        void loadMonthlyData();
        return () => {
            cancelled = true;
        };
    }, [currentMonth]);

    const exportToCSV = () => {
        if (!data || !data.rawReports) return;

        const headers = ["ID", "Category", "Status", "Verification", "Created At", "Area", "Description", "Receipt ID"];
        const rows = data.rawReports.map((r: any) => [
            r.id,
            r.category,
            r.status,
            r.verification_status,
            new Date(r.created_at).toISOString(),
            reportArea(r),
            r.description?.replace(/,/g, ";") || "",
            r.receipt_id || "",
        ]);

        const csv = [headers.join(","), ...rows.map((r) => r.join(","))].join("\n");
        const blob = new Blob([csv], { type: "text/csv" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = `monthly-summary-${data.month.toLowerCase().replace(/\s+/g, "-")}.csv`;
        a.click();
        URL.revokeObjectURL(url);
    };

    const changeMonth = (offset: number) => {
        const newMonth = new Date(currentMonth);
        newMonth.setMonth(newMonth.getMonth() + offset);
        setLoading(true);
        setCurrentMonth(newMonth);
    };

    return (
        <div className={`flex flex-col h-full overflow-y-auto ${isDark ? "bg-[#04271e]" : "bg-[#f4fbf7]"}`}>
            <div className="max-w-4xl mx-auto w-full px-4 py-6 md:px-8 md:py-10 space-y-6">
                {/* Header */}
                <div className="flex items-center justify-between">
                    <div className="flex items-center gap-3">
                        <div className={`w-12 h-12 rounded-2xl flex items-center justify-center ${isDark ? "bg-emerald-500/15" : "bg-emerald-50"}`}>
                            <BarChart3 className={`h-6 w-6 ${isDark ? "text-emerald-400" : "text-emerald-600"}`} />
                        </div>
                        <div>
                            <h1 className={`text-xl md:text-2xl font-bold tracking-tight ${isDark ? "text-white" : "text-[#064e3b]"}`}>
                                Monthly Summary
                            </h1>
                            <p className={`text-sm mt-1 ${isDark ? "text-white/60" : "text-[#047857]"}`}>
                                Analytics for barangay meeting use.
                            </p>
                        </div>
                    </div>
                    <button
                        onClick={exportToCSV}
                        disabled={loading || !data}
                        className={`flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-medium transition-colors ${isDark
                                ? "bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/20"
                                : "bg-[#e6f4ea] text-[#047857] hover:bg-emerald-100"
                            }`}
                    >
                        <Download className="h-4 w-4" />
                        Export
                    </button>
                </div>

                {/* Month Selector */}
                <div className={`p-4 rounded-2xl border ${isDark ? "bg-[#06382b] border-emerald-500/20" : "bg-[#f4fbf7] border-emerald-200"}`}>
                    <div className="flex items-center justify-between">
                        <button
                            onClick={() => changeMonth(-1)}
                            className={`p-2 rounded-lg transition-colors ${isDark ? "hover:bg-emerald-500/10" : "hover:bg-[#e6f4ea]"}`}
                        >
                            <ArrowLeft className={`h-5 w-5 ${isDark ? "text-emerald-300" : "text-[#059669]"}`} />
                        </button>
                        <div className="flex items-center gap-2">
                            <Calendar className={`h-5 w-5 ${isDark ? "text-emerald-300" : "text-[#059669]"}`} />
                            <span className={`font-semibold ${isDark ? "text-white" : "text-[#064e3b]"}`}>
                                {data?.month || currentMonth.toLocaleDateString("en-PH", { year: "numeric", month: "long" })}
                            </span>
                        </div>
                        <button
                            onClick={() => changeMonth(1)}
                            className={`p-2 rounded-lg transition-colors ${isDark ? "hover:bg-emerald-500/10" : "hover:bg-[#e6f4ea]"}`}
                        >
                            <ArrowRight className={`h-5 w-5 ${isDark ? "text-emerald-300" : "text-[#059669]"}`} />
                        </button>
                    </div>
                </div>

                {loading ? (
                    <div className="flex items-center justify-center p-12">
                        <Loader2 className="h-8 w-8 animate-spin opacity-50" />
                    </div>
                ) : data ? (
                    <>
                        {/* Total Reports */}
                        <div className={`p-6 rounded-2xl border ${isDark ? "bg-emerald-500/10 border-emerald-500/20" : "bg-[#e6f4ea] border-emerald-100"}`}>
                            <div className="flex items-center gap-4">
                                <div className={`w-14 h-14 rounded-2xl flex items-center justify-center ${isDark ? "bg-emerald-500/20" : "bg-emerald-100"}`}>
                                    <TrendingUp className={`h-7 w-7 ${isDark ? "text-emerald-400" : "text-[#059669]"}`} />
                                </div>
                                <div>
                                    <p className={`text-sm ${isDark ? "text-emerald-300" : "text-[#047857]"}`}>Total Reports</p>
                                    <p className={`text-3xl font-bold ${isDark ? "text-white" : "text-gray-900"}`}>{data.total}</p>
                                </div>
                            </div>
                        </div>

                        {/* Top Issues */}
                        <div className={`p-4 md:p-6 rounded-2xl border ${isDark ? "bg-[#06382b] border-emerald-500/20" : "bg-[#f4fbf7] border-emerald-200"}`}>
                            <h2 className={`text-sm font-semibold uppercase tracking-wider mb-4 ${isDark ? "text-emerald-300/70" : "text-[#047857]"}`}>
                                Top Issues
                            </h2>
                            {data.topIssues.length > 0 ? (
                                <div className="space-y-3">
                                    {data.topIssues.map((issue, idx) => (
                                        <div key={issue.category} className="flex items-center gap-3">
                                            <span className={`w-6 h-6 rounded-full flex items-center justify-center text-xs font-semibold ${idx === 0 ? (isDark ? "bg-amber-500/20 text-amber-400" : "bg-amber-100 text-amber-700")
                                                    : idx === 1 ? (isDark ? "bg-gray-500/20 text-gray-400" : "bg-gray-200 text-gray-700")
                                                        : idx === 2 ? (isDark ? "bg-orange-500/20 text-orange-400" : "bg-orange-100 text-orange-700")
                                                            : (isDark ? "bg-emerald-500/10 text-emerald-300" : "bg-emerald-100 text-emerald-600")
                                                }`}>
                                                {idx + 1}
                                            </span>
                                            <div className="flex-1">
                                                <p className={`text-sm font-medium ${isDark ? "text-white" : "text-[#064e3b]"}`}>
                                                    {CATEGORY_LABELS[issue.category as keyof typeof CATEGORY_LABELS] || issue.category}
                                                </p>
                                            </div>
                                            <span className={`text-xs font-medium px-2.5 py-1 rounded-full ${isDark ? "bg-emerald-500/10 text-emerald-300" : "bg-[#e6f4ea] text-[#047857]"}`}>
                                                {issue.count} reports
                                            </span>
                                        </div>
                                    ))}
                                </div>
                            ) : (
                                <p className={`text-sm ${isDark ? "text-white/40" : "text-[#047857]/60"}`}>No reports for this month.</p>
                            )}
                        </div>

                        {/* Most Affected Areas */}
                        <div className={`p-4 md:p-6 rounded-2xl border ${isDark ? "bg-[#06382b] border-emerald-500/20" : "bg-[#f4fbf7] border-emerald-200"}`}>
                            <h2 className={`text-sm font-semibold uppercase tracking-wider mb-4 ${isDark ? "text-emerald-300/70" : "text-[#047857]"}`}>
                                Most Affected Areas
                            </h2>
                            {data.mostAffectedAreas.length > 0 ? (
                                <div className="space-y-3">
                                    {data.mostAffectedAreas.map((area, idx) => (
                                        <div key={area.area} className="flex items-center gap-3">
                                            <MapPin className={`h-4 w-4 ${isDark ? "text-emerald-400" : "text-[#059669]"}`} />
                                            <div className="flex-1">
                                                <p className={`text-sm font-medium ${isDark ? "text-white" : "text-[#064e3b]"}`}>{area.area}</p>
                                            </div>
                                            <span className={`text-xs font-medium px-2 py-0.5 rounded-full ${isDark ? "bg-emerald-500/10 text-emerald-300" : "bg-[#e6f4ea] text-[#047857]"}`}>
                                                {area.count} reports
                                            </span>
                                        </div>
                                    ))}
                                </div>
                            ) : (
                                <p className={`text-sm ${isDark ? "text-white/40" : "text-gray-500"}`}>No area data available.</p>
                            )}
                        </div>

                        
                        <div className={`p-4 md:p-6 rounded-2xl border ${isDark ? "bg-[#06382b] border-emerald-500/20" : "bg-[#f4fbf7] border-emerald-200"}`}>
                            <h2 className={`text-sm font-semibold uppercase tracking-wider mb-4 ${isDark ? "text-emerald-300/70" : "text-[#047857]"}`}>
                                Status Breakdown
                            </h2>
                            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                                {Object.entries(data.byStatus).map(([status, count]) => (
                                    <div key={status} className={`p-3 rounded-xl border ${isDark ? "bg-emerald-500/5 border-emerald-500/10" : "bg-[#e6f4ea] border-emerald-200"}`}>
                                        <p className={`text-xs capitalize font-medium ${isDark ? "text-emerald-300/70" : "text-[#047857]"}`}>{status.replace("_", " ")}</p>
                                        <p className={`text-lg font-semibold ${isDark ? "text-white" : "text-[#064e3b]"}`}>{count}</p>
                                    </div>
                                ))}
                            </div>
                        </div>
                    </>
                ) : (
                    <div className={`p-8 text-center rounded-2xl border ${isDark ? "bg-[#06382b] border-emerald-500/20" : "bg-[#f4fbf7] border-emerald-200"}`}>
                        <p className={`text-sm ${isDark ? "text-white/40" : "text-[#047857]/60"}`}>No data available for this month.</p>
                    </div>
                )}
            </div>
        </div>
    );
}
