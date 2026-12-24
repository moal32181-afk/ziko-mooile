import React, { useMemo, useState } from 'react';
import {
  getTable, getAllBalancesMap, upsertLocalRecord, nextMobileId, getNow, formatCurrency
} from '../lib/localDb.js';

export default function ContactsTab({ branchId, user, currency, revision, onChanged, onToast }) {
  const [search, setSearch] = useState('');
  const [tab, setTab] = useState('all'); // all | customer | supplier | debtor | creditor
  const [selected, setSelected] = useState(null); // Contact for statement / adjustment
  const [showAdd, setShowAdd] = useState(false);
  const [newContact, setNewContact] = useState({ name: '', type: 'customer', phone: '' });

  // Adjustment form state (always recorded as an account_movement ledger entry with reason & date!)
  const [adjMode, setAdjMode] = useState('decrease'); // increase | decrease
  const [adjAmount, setAdjAmount] = useState('');
  const [adjReason, setAdjReason] = useState('');
  const [adjAffectTreasury, setAdjAffectTreasury] = useState(false);

  const balMap = useMemo(() => getAllBalancesMap(branchId), [branchId, revision]);

  const contacts = useMemo(() => {
    let list = getTable('contacts', branchId);
    const q = search.trim().toLowerCase();
    if (q) {
      list = list.filter((c) =>
        String(c.name || '').toLowerCase().includes(q) ||
        String(c.phone || '').toLowerCase().includes(q) ||
        String(c.code || '').toLowerCase().includes(q)
      );
    }
    if (tab === 'customer') list = list.filter((c) => c.type === 'customer' || c.type === 'both');
    else if (tab === 'supplier') list = list.filter((c) => c.type === 'supplier' || c.type === 'both');
    else if (tab === 'debtor') list = list.filter((c) => (balMap[c.id] || 0) > 0);
    else if (tab === 'creditor') list = list.filter((c) => (balMap[c.id] || 0) < 0);
    return list;
  }, [branchId, search, tab, balMap, revision]);

  const statement = useMemo(() => {
    if (!selected) return [];
    return getTable('account_movements', branchId)
      .filter((m) => Number(m.contact_id) === Number(selected.id))
      .sort((a, b) => new Date(b.date || b.created_at || 0) - new Date(a.date || a.created_at || 0));
  }, [selected, branchId, revision]);

  const handleSaveNewContact = () => {
    const cleanName = newContact.name.trim();
    const cleanPhone = newContact.phone.trim();
    if (!cleanName) {
      onToast('أدخل الاسم', 'warning');
      return;
    }
    const existing = getTable('contacts', branchId).find(
      (c) => String(c.name || '').trim().toLowerCase() === cleanName.toLowerCase() || (cleanPhone && String(c.phone || '').trim() === cleanPhone)
    );
    if (existing) {
      setShowAdd(false);
      setSelected(existing);
      onToast(`⚠️ مسجل بالفعل — تم فتح حساب "${existing.name}"`, 'warning');
      return;
    }
    upsertLocalRecord('contacts', {
      id: nextMobileId(),
      name: cleanName,
      type: newContact.type,
      phone: cleanPhone,
      code: `${newContact.type === 'supplier' ? 'S' : 'C'}-${Date.now().toString().slice(-4)}`
    }, branchId);
    setNewContact({ name: '', type: 'customer', phone: '' });
    setShowAdd(false);
    onChanged();
    onToast('✅ تم إضافة الجهة بنجاح', 'success');
  };

  const handleApplyAdjustment = () => {
    if (!selected) return;
    const amt = Number(adjAmount);
    if (!amt || amt <= 0) {
      onToast('أدخل مبلغاً صحيحاً أكبر من الصفر', 'warning');
      return;
    }
    if (!adjReason.trim()) {
      onToast('يجب كتابة سبب تعديل الدين للتوثيق في كشف الحساب', 'warning');
      return;
    }
    const now = getNow();
    // Positive balance = customer owes us (debit increases balance, credit decreases balance)
    const direction = adjMode === 'increase' ? 'debit' : 'credit';
    const movId = nextMobileId();
    upsertLocalRecord('account_movements', {
      id: movId,
      contact_id: selected.id,
      type: adjAffectTreasury ? 'payment' : 'adjustment',
      amount: amt,
      direction,
      notes: `${adjMode === 'increase' ? 'زيادة دين' : 'خصم / سداد دين'}: ${adjReason.trim()}`,
      date: now,
      user_id: user?.id || 1
    }, branchId);

    if (adjAffectTreasury) {
      upsertLocalRecord('treasury_movements', {
        id: nextMobileId(),
        date: now,
        type: adjMode === 'decrease' ? 'income' : 'expense',
        amount: amt,
        payment_method: 'cash',
        reference_type: 'account_adjustment',
        reference_id: movId,
        description: `${adjMode === 'decrease' ? 'تحصيل من' : 'صرف لـ'} ${selected.name} — ${adjReason.trim()}`,
        user_id: user?.id || 1
      }, branchId);
    }

    setAdjAmount('');
    setAdjReason('');
    setAdjAffectTreasury(false);
    onChanged();
    onToast('✅ تم تسجيل التسوية في كشف الحساب وتحديث الرصيد', 'success');
  };

  return (
    <div className="space-y-3">
      <div className="flex gap-2">
        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="ابحث بالاسم أو رقم الهاتف..."
          className="flex-1 rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm font-bold"
        />
        <button
          onClick={() => setShowAdd(true)}
          className="px-3.5 rounded-xl bg-blue-600 text-white font-extrabold text-sm"
        >
          + جديد
        </button>
      </div>

      <div className="flex gap-1.5 overflow-x-auto no-scrollbar pb-0.5 text-xs font-bold">
        {[
          { id: 'all', label: 'الكل' },
          { id: 'customer', label: 'عملاء' },
          { id: 'supplier', label: 'موردين' },
          { id: 'debtor', label: 'لنا عندهم' },
          { id: 'creditor', label: 'علينا لهم' }
        ].map((t) => (
          <button
            key={t.id}
            onClick={() => setTab(t.id)}
            className={`px-3 py-1.5 rounded-full whitespace-nowrap ${
              tab === t.id ? 'bg-blue-600 text-white' : 'bg-white text-slate-600 border border-slate-200'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      <div className="space-y-2">
        {contacts.length === 0 ? (
          <div className="bg-white rounded-2xl p-8 text-center text-sm text-slate-400 font-bold border border-slate-200/80">
            لا يوجد عملاء أو موردين مطابقين
          </div>
        ) : (
          contacts.map((c) => {
            const bal = balMap[c.id] || 0;
            return (
              <button
                key={c.id}
                onClick={() => setSelected(c)}
                className="w-full text-right bg-white rounded-2xl p-3.5 border border-slate-200/80 shadow-xs flex items-center justify-between gap-3 active:scale-[0.99]"
              >
                <div>
                  <div className="font-extrabold text-sm text-slate-900">{c.name}</div>
                  <div className="text-[11px] text-slate-500 font-semibold">
                    {c.type === 'supplier' ? '🚚 مورد' : '👤 عميل'} {c.phone ? `• ${c.phone}` : ''}
                  </div>
                </div>
                <div className="text-left">
                  <div className={`font-black text-sm ${bal > 0 ? 'text-emerald-600' : bal < 0 ? 'text-rose-600' : 'text-slate-400'}`}>
                    {formatCurrency(Math.abs(bal), currency)}
                  </div>
                  <div className="text-[10px] font-bold text-slate-400">
                    {bal > 0 ? 'لنا عليه' : bal < 0 ? 'علينا له' : 'خالص'}
                  </div>
                </div>
              </button>
            );
          })
        )}
      </div>

      {/* Add Contact Modal */}
      {showAdd && (
        <div className="fixed inset-0 z-50 bg-slate-900/65 flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="bg-white w-full sm:max-w-sm rounded-t-3xl sm:rounded-3xl p-4 space-y-3 pb-safe">
            <div className="flex items-center justify-between">
              <h3 className="font-extrabold text-base">إضافة عميل / مورد</h3>
              <button onClick={() => setShowAdd(false)} className="w-8 h-8 rounded-full bg-slate-100 font-bold">✕</button>
            </div>
            <input type="text" value={newContact.name} onChange={(e) => setNewContact((n) => ({ ...n, name: e.target.value }))} placeholder="الاسم الكامل" className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm font-bold" />
            <input type="tel" value={newContact.phone} onChange={(e) => setNewContact((n) => ({ ...n, phone: e.target.value }))} placeholder="رقم الهاتف" className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm font-bold" dir="ltr" />
            <div className="grid grid-cols-2 gap-2 text-xs font-bold">
              <button onClick={() => setNewContact((n) => ({ ...n, type: 'customer' }))} className={`py-2.5 rounded-xl border ${newContact.type === 'customer' ? 'bg-blue-600 text-white border-blue-600' : 'border-slate-300'}`}>👤 عميل</button>
              <button onClick={() => setNewContact((n) => ({ ...n, type: 'supplier' }))} className={`py-2.5 rounded-xl border ${newContact.type === 'supplier' ? 'bg-blue-600 text-white border-blue-600' : 'border-slate-300'}`}>🚚 مورد</button>
            </div>
            <button onClick={handleSaveNewContact} className="w-full py-3 rounded-xl bg-emerald-600 text-white font-black">حفظ</button>
          </div>
        </div>
      )}

      {/* Statement & Debt Adjustment Modal */}
      {selected && (
        <div className="fixed inset-0 z-50 bg-slate-900/70 flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="bg-white w-full sm:max-w-md max-h-[92vh] rounded-t-3xl sm:rounded-3xl flex flex-col overflow-hidden">
            <div className="flex items-center justify-between px-4 py-3 border-b border-slate-100">
              <div>
                <h3 className="font-extrabold text-base text-slate-900">{selected.name}</h3>
                <div className="text-xs font-bold text-slate-500">
                  الرصيد الحالي:{' '}
                  <span className={(balMap[selected.id] || 0) >= 0 ? 'text-emerald-600' : 'text-rose-600'}>
                    {formatCurrency(Math.abs(balMap[selected.id] || 0), currency)}{' '}
                    {(balMap[selected.id] || 0) > 0 ? '(لنا عليه)' : (balMap[selected.id] || 0) < 0 ? '(علينا له)' : '(خالص)'}
                  </span>
                </div>
              </div>
              <button onClick={() => setSelected(null)} className="w-9 h-9 rounded-full bg-slate-100 font-bold">✕</button>
            </div>

            <div className="overflow-y-auto flex-1 p-4 space-y-4">
              {/* Adjust Debt Form */}
              <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 space-y-2.5">
                <div className="text-xs font-extrabold text-slate-800">⚖️ تعديل الدين (يُسجّل كحركة رسمية في كشف الحساب)</div>
                <div className="grid grid-cols-2 gap-2 text-xs font-bold">
                  <button
                    onClick={() => setAdjMode('decrease')}
                    className={`py-2 rounded-xl border ${adjMode === 'decrease' ? 'bg-emerald-600 text-white border-emerald-600' : 'bg-white border-slate-300 text-slate-700'}`}
                  >
                    ➖ خصم / تحصيل من الدين
                  </button>
                  <button
                    onClick={() => setAdjMode('increase')}
                    className={`py-2 rounded-xl border ${adjMode === 'increase' ? 'bg-rose-600 text-white border-rose-600' : 'bg-white border-slate-300 text-slate-700'}`}
                  >
                    ➕ زيادة الدين
                  </button>
                </div>
                <input
                  type="number"
                  inputMode="decimal"
                  value={adjAmount}
                  onChange={(e) => setAdjAmount(e.target.value)}
                  placeholder="المبلغ..."
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-base font-black"
                />
                <input
                  type="text"
                  value={adjReason}
                  onChange={(e) => setAdjReason(e.target.value)}
                  placeholder="السبب (إلزامي): مثال خصم نقدي / دفعة كاش / فرق حساب..."
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-bold"
                />
                <label className="flex items-center gap-2 text-xs font-bold text-slate-700">
                  <input type="checkbox" checked={adjAffectTreasury} onChange={(e) => setAdjAffectTreasury(e.target.checked)} />
                  تسجيل المبلغ في خزينة الفرع أيضاً (تحصيل / صرف نقدي)
                </label>
                <button
                  onClick={handleApplyAdjustment}
                  className="w-full py-2.5 rounded-xl bg-slate-900 text-white font-extrabold text-sm"
                >
                  حفظ التسوية وتحديث الرصيد
                </button>
              </div>

              {/* Account Statement */}
              <div>
                <h4 className="font-extrabold text-sm text-slate-900 mb-2">كشف الحساب ({statement.length} حركة)</h4>
                {statement.length === 0 ? (
                  <div className="text-center py-6 text-xs text-slate-400 font-bold">لا توجد حركات مسجلة</div>
                ) : (
                  <div className="divide-y divide-slate-100 border border-slate-200 rounded-2xl overflow-hidden">
                    {statement.map((m) => (
                      <div key={m.id} className="p-3 bg-white flex items-center justify-between gap-2">
                        <div>
                          <div className="text-xs font-bold text-slate-800">{m.notes || m.type}</div>
                          <div className="text-[10px] text-slate-400 font-semibold">{String(m.date || m.created_at || '').slice(0, 16).replace('T', ' ')}</div>
                        </div>
                        <div className={`font-black text-xs whitespace-nowrap ${m.direction === 'debit' ? 'text-rose-600' : 'text-emerald-600'}`}>
                          {m.direction === 'debit' ? '+' : '-'}{formatCurrency(m.amount, currency)}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
