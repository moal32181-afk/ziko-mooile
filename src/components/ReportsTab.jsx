import React, { useMemo, useState } from 'react';
import {
  getTable, getToday, formatCurrency, formatNumber, calculateTreasuryBalance, getAllBalancesMap
} from '../lib/localDb.js';

const REPORTS = [
  { id: 'eod', title: 'تقرير نهاية اليوم', icon: '📅' },
  { id: 'income', title: 'قائمة الدخل', icon: '💰' },
  { id: 'balance', title: 'الميزانية العمومية', icon: '⚖️' },
  { id: 'sales', title: 'تقرير المبيعات', icon: '🟢' },
  { id: 'purchases', title: 'تقرير المشتريات', icon: '🔵' },
  { id: 'inventory', title: 'تقرير المخزون', icon: '📦' },
  { id: 'expenses', title: 'المصروفات والإيرادات', icon: '💸' },
  { id: 'shifts', title: 'أرشيف الورديات', icon: '🕒' },
  { id: 'profit', title: 'الأرباح التفصيلية', icon: '📈' }
];

export default function ReportsTab({ branchId, currency, revision }) {
  const [active, setActive] = useState('eod');
  const [fromDate, setFromDate] = useState(getToday());
  const [toDate, setToDate] = useState(getToday());

  const setPreset = (days) => {
    const end = new Date();
    const start = new Date();
    if (days === 'month') start.setDate(1);
    else start.setDate(end.getDate() - days);
    const fmt = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    setFromDate(fmt(start));
    setToDate(fmt(end));
  };

  const inRange = (val) => {
    const d = String(val || '').slice(0, 10);
    if (!d) return false;
    return d >= fromDate && d <= toDate;
  };

  const data = useMemo(() => {
    const invoices = getTable('invoices', branchId);
    const invoiceItems = getTable('invoice_items', branchId);
    const items = getTable('items', branchId);
    const contacts = getTable('contacts', branchId);
    const treasury = getTable('treasury_movements', branchId);
    const shifts = getTable('work_shifts', branchId);
    const balMap = getAllBalancesMap(branchId);
    const itemsMap = new Map(items.map((i) => [Number(i.id), i]));

    const salesInRange = invoices.filter((i) => i.type === 'sale' && inRange(i.date || i.created_at));
    const purchasesInRange = invoices.filter((i) => i.type === 'purchase' && inRange(i.date || i.created_at));
    const treasuryInRange = treasury.filter((m) => inRange(m.date || m.created_at));

    const totalSales = salesInRange.reduce((s, i) => s + (Number(i.total) || 0), 0);
    const totalPurchases = purchasesInRange.reduce((s, i) => s + (Number(i.total) || 0), 0);
    const totalExpenses = treasuryInRange.filter((m) => m.type === 'expense').reduce((s, m) => s + (Number(m.amount) || 0), 0);
    const totalIncome = treasuryInRange.filter((m) => m.type === 'income' || m.type === 'capital').reduce((s, m) => s + (Number(m.amount) || 0), 0);

    // COGS & Detailed Profit
    const saleIds = new Set(salesInRange.map((i) => Number(i.id)));
    const profitRows = [];
    let totalCOGS = 0;
    invoiceItems.forEach((line) => {
      if (!saleIds.has(Number(line.invoice_id))) return;
      const item = itemsMap.get(Number(line.item_id));
      const qty = Number(line.quantity) || 1;
      const rev = Number(line.total) || ((Number(line.unit_price) || 0) * qty);
      const cost = (Number(item?.purchase_price) || 0) * qty;
      totalCOGS += cost;
      profitRows.push({
        name: line.item_name || item?.name || 'صنف',
        qty,
        rev,
        cost,
        profit: rev - cost
      });
    });

    const inventoryCostValue = items.reduce((s, i) => s + (Number(i.purchase_price) || 0) * Math.max(0, Number(i.quantity) || 0), 0);
    const inventorySaleValue = items.reduce((s, i) => s + (Number(i.sale_price) || 0) * Math.max(0, Number(i.quantity) || 0), 0);
    const treasuryBal = calculateTreasuryBalance(branchId);

    let receivables = 0;
    let payables = 0;
    contacts.forEach((c) => {
      const b = balMap[c.id] || 0;
      if (b > 0) receivables += b;
      else if (b < 0) payables += Math.abs(b);
    });

    return {
      salesInRange,
      purchasesInRange,
      treasuryInRange,
      items,
      shifts: shifts.slice().sort((a, b) => new Date(b.opened_at || b.created_at || 0) - new Date(a.opened_at || a.created_at || 0)),
      totalSales,
      totalPurchases,
      totalExpenses,
      totalIncome,
      totalCOGS,
      grossProfit: totalSales - totalCOGS,
      netProfit: (totalSales - totalCOGS) + totalIncome - totalExpenses,
      profitRows,
      inventoryCostValue,
      inventorySaleValue,
      treasuryBal,
      receivables,
      payables
    };
  }, [branchId, fromDate, toDate, revision]);

  const Card = ({ label, value, color = 'text-slate-900' }) => (
    <div className="bg-white rounded-2xl p-3.5 border border-slate-200/80 shadow-xs">
      <div className="text-[11px] font-bold text-slate-500">{label}</div>
      <div className={`text-base font-black mt-0.5 ${color}`}>{value}</div>
    </div>
  );

  return (
    <div className="space-y-3">
      {/* 9 Reports Horizontal Selector */}
      <div className="grid grid-cols-3 gap-1.5">
        {REPORTS.map((r) => (
          <button
            key={r.id}
            onClick={() => setActive(r.id)}
            className={`p-2 rounded-xl border text-center transition-all ${
              active === r.id
                ? 'bg-blue-600 text-white border-blue-600 shadow-xs'
                : 'bg-white text-slate-700 border-slate-200'
            }`}
          >
            <div className="text-base">{r.icon}</div>
            <div className="text-[10px] font-extrabold leading-tight mt-0.5">{r.title}</div>
          </button>
        ))}
      </div>

      {/* Date Range */}
      <div className="bg-white rounded-2xl p-3 border border-slate-200/80 space-y-2">
        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className="text-[10px] font-bold text-slate-500">من تاريخ</label>
            <input type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} className="w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs font-bold" />
          </div>
          <div>
            <label className="text-[10px] font-bold text-slate-500">إلى تاريخ</label>
            <input type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} className="w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs font-bold" />
          </div>
        </div>
        <div className="flex gap-1.5 text-[11px] font-bold">
          <button onClick={() => setPreset(0)} className="flex-1 py-1 rounded-lg bg-slate-100">اليوم</button>
          <button onClick={() => setPreset(7)} className="flex-1 py-1 rounded-lg bg-slate-100">آخر 7 أيام</button>
          <button onClick={() => setPreset('month')} className="flex-1 py-1 rounded-lg bg-slate-100">هذا الشهر</button>
        </div>
      </div>

      {/* Active Report Content */}
      {active === 'eod' && (
        <div className="grid grid-cols-2 gap-2.5">
          <Card label="إجمالي المبيعات" value={formatCurrency(data.totalSales, currency)} color="text-emerald-700" />
          <Card label="إجمالي المشتريات" value={formatCurrency(data.totalPurchases, currency)} color="text-blue-700" />
          <Card label="المصروفات" value={formatCurrency(data.totalExpenses, currency)} color="text-rose-600" />
          <Card label="إيرادات أخرى" value={formatCurrency(data.totalIncome, currency)} color="text-emerald-600" />
          <Card label="رصيد الخزينة الحالي" value={formatCurrency(data.treasuryBal, currency)} />
          <Card label="صافي الربح التقديري" value={formatCurrency(data.netProfit, currency)} color={data.netProfit >= 0 ? 'text-emerald-700' : 'text-rose-600'} />
        </div>
      )}

      {active === 'income' && (
        <div className="space-y-2.5">
          <Card label="إيرادات المبيعات" value={formatCurrency(data.totalSales, currency)} color="text-emerald-700" />
          <Card label="تكلفة البضاعة المباعة (COGS)" value={formatCurrency(data.totalCOGS, currency)} color="text-slate-700" />
          <Card label="مجمل الربح" value={formatCurrency(data.grossProfit, currency)} color="text-blue-700" />
          <Card label="المصروفات التشغيلية" value={formatCurrency(data.totalExpenses, currency)} color="text-rose-600" />
          <Card label="صافي الدخل" value={formatCurrency(data.netProfit, currency)} color={data.netProfit >= 0 ? 'text-emerald-700' : 'text-rose-600'} />
        </div>
      )}

      {active === 'balance' && (
        <div className="grid grid-cols-2 gap-2.5">
          <Card label="النقدية بالخزينة" value={formatCurrency(data.treasuryBal, currency)} color="text-emerald-700" />
          <Card label="قيمة المخزون (تكلفة)" value={formatCurrency(data.inventoryCostValue, currency)} color="text-blue-700" />
          <Card label="ذمم مدينة (لنا عند العملاء)" value={formatCurrency(data.receivables, currency)} color="text-emerald-600" />
          <Card label="ذمم دائنة (علينا للموردين)" value={formatCurrency(data.payables, currency)} color="text-rose-600" />
          <div className="col-span-2">
            <Card
              label="صافي حقوق الملكية (الأصول − الالتزامات)"
              value={formatCurrency(data.treasuryBal + data.inventoryCostValue + data.receivables - data.payables, currency)}
              color="text-slate-900"
            />
          </div>
        </div>
      )}

      {active === 'sales' && (
        <div className="bg-white rounded-2xl border border-slate-200 divide-y divide-slate-100">
          <div className="p-3 font-black text-sm flex justify-between bg-emerald-50/60">
            <span>فواتير المبيعات ({data.salesInRange.length})</span>
            <span className="text-emerald-700">{formatCurrency(data.totalSales, currency)}</span>
          </div>
          {data.salesInRange.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-400 font-bold">لا توجد مبيعات في هذه الفترة</div>
          ) : data.salesInRange.map((inv) => (
            <div key={inv.id} className="p-3 flex justify-between items-center text-xs">
              <div>
                <div className="font-bold text-slate-900">{inv.invoice_number}</div>
                <div className="text-[10px] text-slate-400">{String(inv.date || inv.created_at || '').slice(0, 10)}</div>
              </div>
              <div className="font-black text-emerald-700">{formatCurrency(inv.total, currency)}</div>
            </div>
          ))}
        </div>
      )}

      {active === 'purchases' && (
        <div className="bg-white rounded-2xl border border-slate-200 divide-y divide-slate-100">
          <div className="p-3 font-black text-sm flex justify-between bg-blue-50/60">
            <span>فواتير المشتريات ({data.purchasesInRange.length})</span>
            <span className="text-blue-700">{formatCurrency(data.totalPurchases, currency)}</span>
          </div>
          {data.purchasesInRange.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-400 font-bold">لا توجد مشتريات في هذه الفترة</div>
          ) : data.purchasesInRange.map((inv) => (
            <div key={inv.id} className="p-3 flex justify-between items-center text-xs">
              <div>
                <div className="font-bold text-slate-900">{inv.invoice_number}</div>
                <div className="text-[10px] text-slate-400">{String(inv.date || inv.created_at || '').slice(0, 10)}</div>
              </div>
              <div className="font-black text-blue-700">{formatCurrency(inv.total, currency)}</div>
            </div>
          ))}
        </div>
      )}

      {active === 'inventory' && (
        <div className="space-y-2.5">
          <div className="grid grid-cols-2 gap-2.5">
            <Card label="عدد الأصناف" value={formatNumber(data.items.length)} />
            <Card label="قيمة البيع المتوقعة" value={formatCurrency(data.inventorySaleValue, currency)} color="text-blue-700" />
            <div className="col-span-2">
              <Card label="قيمة المخزون بالتكلفة" value={formatCurrency(data.inventoryCostValue, currency)} />
            </div>
          </div>
        </div>
      )}

      {active === 'expenses' && (
        <div className="bg-white rounded-2xl border border-slate-200 divide-y divide-slate-100">
          <div className="p-3 font-black text-xs flex justify-between bg-slate-50">
            <span className="text-rose-600">مصروفات: {formatCurrency(data.totalExpenses, currency)}</span>
            <span className="text-emerald-600">إيرادات: {formatCurrency(data.totalIncome, currency)}</span>
          </div>
          {data.treasuryInRange.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-400 font-bold">لا توجد حركات خزينة في هذه الفترة</div>
          ) : data.treasuryInRange.map((m) => (
            <div key={m.id} className="p-3 flex justify-between items-center text-xs">
              <div>
                <div className="font-bold text-slate-900">{m.description || m.type}</div>
                <div className="text-[10px] text-slate-400">{String(m.date || m.created_at || '').slice(0, 10)}</div>
              </div>
              <div className={`font-black ${m.type === 'expense' ? 'text-rose-600' : 'text-emerald-600'}`}>
                {m.type === 'expense' ? '-' : '+'}{formatCurrency(m.amount, currency)}
              </div>
            </div>
          ))}
        </div>
      )}

      {active === 'shifts' && (
        <div className="bg-white rounded-2xl border border-slate-200 divide-y divide-slate-100">
          {data.shifts.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-400 font-bold">لا توجد ورديات مسجلة</div>
          ) : data.shifts.map((sh) => (
            <div key={sh.id} className="p-3 flex justify-between items-center text-xs">
              <div>
                <div className="font-bold text-slate-900">وردية #{sh.id} ({sh.status === 'open' ? '🟢 مفتوحة' : 'مغلقة'})</div>
                <div className="text-[10px] text-slate-400">{String(sh.opened_at || sh.created_at || '').slice(0, 16).replace('T', ' ')}</div>
              </div>
              <div className="font-black text-slate-800">{formatCurrency(sh.opening_balance || 0, currency)}</div>
            </div>
          ))}
        </div>
      )}

      {active === 'profit' && (
        <div className="bg-white rounded-2xl border border-slate-200 divide-y divide-slate-100">
          <div className="p-3 font-black text-sm flex justify-between bg-emerald-50/70">
            <span>صافي أرباح الأصناف المباعة</span>
            <span className="text-emerald-700">{formatCurrency(data.grossProfit, currency)}</span>
          </div>
          {data.profitRows.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-400 font-bold">لا توجد مبيعات في هذه الفترة</div>
          ) : data.profitRows.map((p, i) => (
            <div key={i} className="p-3 flex justify-between items-center text-xs">
              <div>
                <div className="font-bold text-slate-900">{p.name} × {p.qty}</div>
                <div className="text-[10px] text-slate-400">بيع: {formatCurrency(p.rev, currency)} • تكلفة: {formatCurrency(p.cost, currency)}</div>
              </div>
              <div className={`font-black ${p.profit >= 0 ? 'text-emerald-700' : 'text-rose-600'}`}>{formatCurrency(p.profit, currency)}</div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
