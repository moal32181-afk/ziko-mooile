import React, { useMemo } from 'react';
import {
  getTable, getToday, formatCurrency, formatNumber, calculateTreasuryBalance, getAllBalancesMap
} from '../lib/localDb.js';

export default function DashboardTab({ branchId, currency, onNavigate, syncState, onSyncNow }) {
  const stats = useMemo(() => {
    const today = getToday();
    const invoices = getTable('invoices', branchId);
    const items = getTable('items', branchId);
    const contacts = getTable('contacts', branchId);
    const treasury = getTable('treasury_movements', branchId);
    const balMap = getAllBalancesMap(branchId);

    const todaySales = invoices
      .filter((i) => i.type === 'sale' && String(i.date || i.created_at || '').startsWith(today))
      .reduce((s, i) => s + (Number(i.total) || 0), 0);
    const todayPurchases = invoices
      .filter((i) => i.type === 'purchase' && String(i.date || i.created_at || '').startsWith(today))
      .reduce((s, i) => s + (Number(i.total) || 0), 0);
    const todayExpenses = treasury
      .filter((m) => m.type === 'expense' && String(m.date || m.created_at || '').startsWith(today))
      .reduce((s, m) => s + (Number(m.amount) || 0), 0);

    const totalPhonesInStock = items.filter((i) => i.item_type === 'phone' && (Number(i.quantity) || 0) > 0).length;
    const lowStockCount = items.filter((i) => (Number(i.quantity) || 0) <= (Number(i.min_quantity) || 0) && (Number(i.min_quantity) || 0) > 0).length;

    let customerDebts = 0;
    let supplierDebts = 0;
    contacts.forEach((c) => {
      const b = balMap[c.id] || 0;
      if (b > 0) customerDebts += b;
      else if (b < 0) supplierDebts += Math.abs(b);
    });

    return {
      todaySales,
      todayPurchases,
      todayExpenses,
      treasuryBalance: calculateTreasuryBalance(branchId),
      totalPhonesInStock,
      totalItemsCount: items.length,
      lowStockCount,
      customerDebts,
      supplierDebts
    };
  }, [branchId, syncState.revision]);

  const recentInvoices = useMemo(() => {
    return getTable('invoices', branchId)
      .slice()
      .sort((a, b) => new Date(b.created_at || b.date || 0) - new Date(a.created_at || a.date || 0))
      .slice(0, 5);
  }, [branchId, syncState.revision]);

  return (
    <div className="space-y-4">
      {/* Quick Primary Actions */}
      <div className="grid grid-cols-2 gap-3">
        <button
          onClick={() => onNavigate('purchase')}
          className="bg-blue-600 active:scale-[0.98] text-white rounded-2xl p-4 shadow-md shadow-blue-600/20 flex flex-col items-start gap-1.5 text-right transition-transform"
        >
          <span className="text-2xl">🧾</span>
          <span className="font-extrabold text-base">فاتورة شراء</span>
          <span className="text-[11px] text-blue-100 font-semibold">اسكان IMEI + تصوير</span>
        </button>

        <button
          onClick={() => onNavigate('inventory', { openAdd: true })}
          className="bg-emerald-600 active:scale-[0.98] text-white rounded-2xl p-4 shadow-md shadow-emerald-600/20 flex flex-col items-start gap-1.5 text-right transition-transform"
        >
          <span className="text-2xl">📱</span>
          <span className="font-extrabold text-base">إضافة جهاز</span>
          <span className="text-[11px] text-emerald-100 font-semibold">مباشرة للمخزون والمتجر</span>
        </button>

        <button
          onClick={() => onNavigate('contacts')}
          className="bg-white active:scale-[0.98] border border-slate-200 rounded-2xl p-3.5 shadow-sm flex items-center gap-3 text-right transition-transform"
        >
          <span className="text-2xl">👥</span>
          <div>
            <div className="font-extrabold text-sm text-slate-900">العملاء والموردين</div>
            <div className="text-[11px] text-slate-500">تعديل الديون والكشوف</div>
          </div>
        </button>

        <button
          onClick={() => onNavigate('reports')}
          className="bg-white active:scale-[0.98] border border-slate-200 rounded-2xl p-3.5 shadow-sm flex items-center gap-3 text-right transition-transform"
        >
          <span className="text-2xl">📊</span>
          <div>
            <div className="font-extrabold text-sm text-slate-900">كل التقارير (9)</div>
            <div className="text-[11px] text-slate-500">اليوم، الدخل، الأرباح</div>
          </div>
        </button>
      </div>

      {/* Sync Banner if pending offline ops */}
      {syncState.pending > 0 && (
        <button
          onClick={onSyncNow}
          className="w-full p-3 rounded-2xl bg-amber-50 border border-amber-200 flex items-center justify-between text-amber-900"
        >
          <span className="text-xs font-bold">⏳ يوجد {syncState.pending} عملية بانتظار المزامنة مع السيستم</span>
          <span className="text-xs font-black underline">مزامنة الآن</span>
        </button>
      )}

      {/* KPI Grid */}
      <div className="grid grid-cols-2 gap-3">
        <div className="bg-white rounded-2xl p-3.5 border border-slate-200/80 shadow-xs">
          <div className="text-[11px] font-bold text-slate-500">مبيعات اليوم</div>
          <div className="text-lg font-black text-emerald-700 mt-1">{formatCurrency(stats.todaySales, currency)}</div>
        </div>
        <div className="bg-white rounded-2xl p-3.5 border border-slate-200/80 shadow-xs">
          <div className="text-[11px] font-bold text-slate-500">مشتريات اليوم</div>
          <div className="text-lg font-black text-blue-700 mt-1">{formatCurrency(stats.todayPurchases, currency)}</div>
        </div>
        <div className="bg-white rounded-2xl p-3.5 border border-slate-200/80 shadow-xs">
          <div className="text-[11px] font-bold text-slate-500">رصيد الخزينة</div>
          <div className="text-lg font-black text-slate-900 mt-1">{formatCurrency(stats.treasuryBalance, currency)}</div>
        </div>
        <div className="bg-white rounded-2xl p-3.5 border border-slate-200/80 shadow-xs">
          <div className="text-[11px] font-bold text-slate-500">مصروفات اليوم</div>
          <div className="text-lg font-black text-rose-600 mt-1">{formatCurrency(stats.todayExpenses, currency)}</div>
        </div>
        <div className="bg-white rounded-2xl p-3.5 border border-slate-200/80 shadow-xs">
          <div className="text-[11px] font-bold text-slate-500">لنا عند العملاء</div>
          <div className="text-base font-black text-emerald-600 mt-1">{formatCurrency(stats.customerDebts, currency)}</div>
        </div>
        <div className="bg-white rounded-2xl p-3.5 border border-slate-200/80 shadow-xs">
          <div className="text-[11px] font-bold text-slate-500">علينا للموردين</div>
          <div className="text-base font-black text-amber-600 mt-1">{formatCurrency(stats.supplierDebts, currency)}</div>
        </div>
      </div>

      {/* Stock Overview */}
      <div className="bg-white rounded-2xl p-4 border border-slate-200/80 flex items-center justify-between">
        <div>
          <div className="text-xs font-bold text-slate-500">الأجهزة المتاحة بالمخزون</div>
          <div className="text-xl font-black text-slate-900 mt-0.5">{formatNumber(stats.totalPhonesInStock)} جهاز</div>
        </div>
        <div className="text-left">
          <div className="text-xs font-bold text-slate-500">إجمالي الأصناف</div>
          <div className="text-sm font-extrabold text-slate-700">{formatNumber(stats.totalItemsCount)} صنف</div>
          {stats.lowStockCount > 0 && (
            <div className="text-[11px] font-bold text-rose-600">⚠️ {stats.lowStockCount} نواقص</div>
          )}
        </div>
      </div>

      {/* Recent Invoices */}
      <div className="bg-white rounded-2xl p-4 border border-slate-200/80">
        <div className="flex items-center justify-between mb-3">
          <h3 className="font-extrabold text-sm text-slate-900">آخر الفواتير</h3>
          <button onClick={() => onNavigate('reports')} className="text-xs font-bold text-blue-600">عرض الكل</button>
        </div>
        {recentInvoices.length === 0 ? (
          <div className="text-center py-6 text-xs text-slate-400 font-semibold">لا توجد فواتير مسجلة بهذا الفرع بعد</div>
        ) : (
          <div className="divide-y divide-slate-100">
            {recentInvoices.map((inv) => (
              <div key={inv.id} className="py-2.5 flex items-center justify-between">
                <div>
                  <div className="font-bold text-sm text-slate-900">{inv.invoice_number || `#${inv.id}`}</div>
                  <div className="text-[11px] text-slate-500">
                    {inv.type === 'sale' ? '🟢 مبيعات' : '🔵 مشتريات'} • {String(inv.date || inv.created_at || '').slice(0, 10)}
                  </div>
                </div>
                <div className="font-black text-sm text-slate-900">{formatCurrency(inv.total, currency)}</div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
