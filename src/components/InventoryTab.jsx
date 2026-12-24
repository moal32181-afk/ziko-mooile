import React, { useMemo, useRef, useState } from 'react';
import { getTable, upsertLocalRecord, nextMobileId, getNow, formatCurrency } from '../lib/localDb.js';
import { PHONE_BRANDS, COLOR_OPTIONS, STORAGE_OPTIONS } from '../lib/phoneBrands.js';
import { compressCameraPhotoToWebP } from '../lib/imageCompressor.js';
import { uploadMobileWebP } from '../lib/supabase.js';
import ImeiScanner from './ImeiScanner.jsx';

export default function InventoryTab({ branchId, currency, revision, onChanged, onToast, autoOpenAdd = false, onConsumedAutoOpen }) {
  const [search, setSearch] = useState('');
  const [viewMode, setViewMode] = useState('active'); // active | archive
  const [filter, setFilter] = useState('all'); // all | phone | accessory | reserved | low
  const [restoring, setRestoring] = useState(null); // { item, buyPrice, salePrice, qty, battery, deductTreasury }
  const [showScanner, setShowScanner] = useState(false);
  const [scanTarget, setScanTarget] = useState('search'); // search | modal
  const [editing, setEditing] = useState(autoOpenAdd ? {
    isNew: true, item_type: 'phone', brand: 'Apple', model: '', color: '', storage: '256GB',
    condition: 'used', battery_health: '', imei: '', name: '', purchase_price: '', sale_price: '',
    quantity: 1, show_in_store: 1, images: []
  } : null);
  const [compressing, setCompressing] = useState(false);
  const camRef = useRef(null);

  React.useEffect(() => {
    if (autoOpenAdd && onConsumedAutoOpen) onConsumedAutoOpen();
  }, [autoOpenAdd, onConsumedAutoOpen]);

  const { activeCount, archiveCount } = useMemo(() => {
    const all = getTable('items', branchId);
    const active = all.filter((i) => (Number(i.quantity) || 0) > 0).length;
    return { activeCount: active, archiveCount: all.length - active };
  }, [branchId, revision]);

  const items = useMemo(() => {
    let list = getTable('items', branchId);
    // Keep active inventory clean: only available items in main tab, sold/out in archive drafts tab
    if (viewMode === 'archive') {
      list = list.filter((i) => (Number(i.quantity) || 0) <= 0);
    } else {
      list = list.filter((i) => (Number(i.quantity) || 0) > 0);
    }
    const q = search.trim().toLowerCase();
    if (q) {
      list = list.filter((i) =>
        String(i.name || '').toLowerCase().includes(q) ||
        String(i.imei || '').toLowerCase().includes(q) ||
        String(i.code || '').toLowerCase().includes(q)
      );
    }
    if (filter === 'phone') list = list.filter((i) => i.item_type === 'phone');
    else if (filter === 'accessory') list = list.filter((i) => i.item_type !== 'phone');
    else if (filter === 'reserved') list = list.filter((i) => Boolean(i.is_reserved) && Number(i.quantity) > 0);
    else if (filter === 'low') list = list.filter((i) => Number(i.quantity) <= (Number(i.min_quantity) || 0));
    return list.slice().sort((a, b) => new Date(b.updated_at || b.created_at || 0) - new Date(a.updated_at || a.created_at || 0));
  }, [branchId, viewMode, search, filter, revision]);

  const confirmRestore = () => {
    if (!restoring) return;
    const { item, buyPrice, salePrice, qty, battery, deductTreasury } = restoring;
    const buy = Number(buyPrice) || 0;
    const sell = Number(salePrice) || 0;
    const q = Math.max(1, Number(qty) || 1);
    const updated = {
      ...item,
      purchase_price: buy,
      sale_price: sell,
      quantity: q,
      is_active: 1,
      is_reserved: 0,
      show_in_store: 1
    };
    if (battery) updated.battery_health = Number(battery);
    upsertLocalRecord('items', updated, branchId);
    upsertLocalRecord('stock_movements', {
      id: nextMobileId(),
      item_id: item.id,
      warehouse_id: item.warehouse_id || 1,
      type: 'in',
      quantity: q,
      quantity_before: 0,
      quantity_after: q,
      notes: `استعادة وإعادة شراء من أرشيف المباع بسعر ${buy} ج.م`,
      date: getNow()
    }, branchId);
    if (deductTreasury && buy > 0) {
      upsertLocalRecord('treasury_movements', {
        id: nextMobileId(),
        date: getNow(),
        type: 'expense',
        category_id: 5,
        amount: buy * q,
        payment_method: 'cash',
        description: `إعادة شراء جهاز مستعاد: ${item.name} (${q} × ${buy} ج.م)`
      }, branchId);
    }
    setRestoring(null);
    setViewMode('active');
    onChanged();
    onToast('♻️ تمت استعادة الجهاز للمخزون والمتجر بدون تكرار', 'success');
  };

  const toggleReserve = (item) => {
    const next = item.is_reserved ? 0 : 1;
    upsertLocalRecord('items', { ...item, is_reserved: next }, branchId);
    onChanged();
    onToast(next ? '🔖 تم حجز الجهاز وتحديث المتجر' : '🟢 تم إلغاء الحجز وإتاحته للبيع', 'success');
  };

  const handleModalPhoto = async (e) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (!files.length || !editing) return;
    setCompressing(true);
    try {
      const next = [...(editing.images || [])];
      for (const f of files.slice(0, 6 - next.length)) {
        const res = await compressCameraPhotoToWebP(f, { maxDim: 1000, targetMaxKB: 75 });
        let finalUrl = res.dataUrl;
        if (navigator.onLine && res.blob) {
          try {
            finalUrl = await uploadMobileWebP(res.blob, editing.id || 'item');
          } catch (_) {}
        }
        next.push(finalUrl);
        onToast(`تم ضغط الصورة: ${res.originalKB}KB ← ${res.compressedKB}KB`, 'success');
      }
      setEditing((ed) => ({ ...ed, images: next }));
    } catch (err) {
      onToast(err.message || 'فشل ضغط الصورة', 'error');
    } finally {
      setCompressing(false);
    }
  };

  const saveEditing = () => {
    if (!editing) return;
    const imeiTrim = String(editing.imei || '').trim();
    if (editing.item_type === 'phone' && imeiTrim) {
      const dup = getTable('items', branchId).find(
        (i) => String(i.imei || '').trim() === imeiTrim && Number(i.id) !== Number(editing.id) && (Number(i.quantity) || 0) > 0
      );
      if (dup) {
        onToast(`⚠️ هذا الـ IMEI مسجل بالفعل للجهاز: ${dup.name}`, 'error');
        return;
      }
    }
    const finalName = editing.name?.trim() || (editing.item_type === 'phone'
      ? [editing.brand, editing.model, editing.storage, editing.color, editing.condition === 'used' ? 'مستعمل' : ''].filter(Boolean).join(' ')
      : '');
    if (!finalName) {
      onToast('أدخل اسم الصنف أو اختر الموديل', 'warning');
      return;
    }
    const id = editing.isNew ? nextMobileId() : editing.id;
    const record = {
      ...editing,
      id,
      name: finalName,
      code: editing.code || (editing.imei ? editing.imei.slice(-6) : `ITM-${String(id).slice(-5)}`),
      purchase_price: Number(editing.purchase_price) || 0,
      sale_price: Number(editing.sale_price) || 0,
      quantity: Number(editing.quantity) || 0,
      is_active: 1,
      show_in_store: editing.show_in_store === 0 ? 0 : 1
    };
    delete record.isNew;
    upsertLocalRecord('items', record, branchId);
    setEditing(null);
    onChanged();
    onToast('✅ تم حفظ الجهاز ومزامنته مع السيستم والمتجر', 'success');
  };

  return (
    <div className="space-y-3">
      {/* Search + Camera IMEI Lookup + Add */}
      <div className="flex gap-2">
        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="ابحث بالاسم أو الـ IMEI أو الكود..."
          className="flex-1 rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm font-bold"
        />
        <button
          type="button"
          onClick={() => { setScanTarget('search'); setShowScanner(true); }}
          className="px-3 rounded-xl bg-slate-900 text-white font-bold text-sm"
          title="بحث بالكاميرا"
        >
          📷
        </button>
        <button
          type="button"
          onClick={() => setEditing({
            isNew: true, item_type: 'phone', brand: 'Apple', model: '', color: '', storage: '256GB',
            condition: 'used', battery_health: '', imei: '', name: '', purchase_price: '', sale_price: '',
            quantity: 1, show_in_store: 1, images: []
          })}
          className="px-3.5 rounded-xl bg-blue-600 text-white font-extrabold text-sm"
        >
          + جهاز
        </button>
      </div>

      {/* Active Inventory vs Sold Archive (Drafts) Switch */}
      <div className="grid grid-cols-2 gap-1.5 bg-slate-200/70 p-1 rounded-2xl text-xs font-extrabold">
        <button
          onClick={() => setViewMode('active')}
          className={`py-2 rounded-xl transition-all ${viewMode === 'active' ? 'bg-white text-blue-700 shadow-xs' : 'text-slate-600'}`}
        >
          🟢 المتاح بالمخزون ({activeCount})
        </button>
        <button
          onClick={() => setViewMode('archive')}
          className={`py-2 rounded-xl transition-all ${viewMode === 'archive' ? 'bg-white text-amber-700 shadow-xs' : 'text-slate-600'}`}
        >
          🗂️ أرشيف المباع / درفتات ({archiveCount})
        </button>
      </div>

      {/* Filter Chips */}
      <div className="flex gap-1.5 overflow-x-auto no-scrollbar pb-0.5 text-xs font-bold">
        {[
          { id: 'all', label: 'الكل' },
          { id: 'phone', label: '📱 هواتف' },
          { id: 'accessory', label: '🎧 اكسسوارات' },
          { id: 'reserved', label: '🔖 محجوز' },
          { id: 'low', label: '⚠️ نواقص' }
        ].map((f) => (
          <button
            key={f.id}
            onClick={() => setFilter(f.id)}
            className={`px-3 py-1.5 rounded-full whitespace-nowrap ${
              filter === f.id ? 'bg-blue-600 text-white' : 'bg-white text-slate-600 border border-slate-200'
            }`}
          >
            {f.label}
          </button>
        ))}
      </div>

      {/* Items List */}
      <div className="space-y-2.5">
        {items.length === 0 ? (
          <div className="bg-white rounded-2xl p-8 text-center text-sm text-slate-400 font-bold border border-slate-200/80">
            لا توجد أصناف مطابقة
          </div>
        ) : (
          items.slice(0, 80).map((item) => {
            const firstImg = Array.isArray(item.images) ? item.images[0] : null;
            const isValidImg = firstImg && (firstImg.startsWith('https://') || firstImg.startsWith('data:'));
            const qty = Number(item.quantity) || 0;
            const isRes = Boolean(item.is_reserved) && qty > 0;
            return (
              <div key={item.id} className="bg-white rounded-2xl p-3 border border-slate-200/80 shadow-xs flex gap-3 items-center">
                {isValidImg ? (
                  <img src={firstImg} alt="" className="w-14 h-16 rounded-xl object-cover bg-slate-100 flex-shrink-0" />
                ) : (
                  <div className="w-14 h-16 rounded-xl bg-slate-100 flex items-center justify-center text-2xl flex-shrink-0">
                    {item.item_type === 'phone' ? '📱' : '📦'}
                  </div>
                )}

                <div className="flex-1 min-w-0">
                  <div className="font-extrabold text-sm text-slate-900 truncate">{item.name}</div>
                  {item.imei && <div className="text-[11px] text-slate-400 font-semibold truncate" dir="ltr">{item.imei}</div>}
                  <div className="flex items-center gap-1.5 mt-1 flex-wrap text-[11px] font-bold">
                    <span className="text-blue-700">{formatCurrency(item.sale_price, currency)}</span>
                    <span className={`px-1.5 py-0.5 rounded-md ${qty <= 0 ? 'bg-rose-100 text-rose-700' : 'bg-emerald-50 text-emerald-700'}`}>
                      {qty <= 0 ? 'نفد' : `كمية: ${qty}`}
                    </span>
                    {isRes && <span className="px-1.5 py-0.5 rounded-md bg-amber-100 text-amber-800">محجوز</span>}
                  </div>
                </div>

                <div className="flex flex-col gap-1.5 flex-shrink-0">
                  {qty <= 0 ? (
                    <button
                      onClick={() => setRestoring({
                        item,
                        buyPrice: item.purchase_price || '',
                        salePrice: item.sale_price || '',
                        qty: 1,
                        battery: item.battery_health || '',
                        deductTreasury: true
                      })}
                      className="px-2.5 py-1.5 rounded-lg bg-emerald-600 text-white text-[11px] font-extrabold"
                    >
                      ♻️ استعادة
                    </button>
                  ) : (
                    <button
                      onClick={() => toggleReserve(item)}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-bold ${isRes ? 'bg-amber-100 text-amber-900' : 'bg-slate-100 text-slate-700'}`}
                    >
                      {isRes ? '🔓 فك' : '🔖 حجز'}
                    </button>
                  )}
                  <button
                    onClick={() => setEditing({ ...item, isNew: false, images: Array.isArray(item.images) ? [...item.images] : [] })}
                    className="px-2.5 py-1 rounded-lg bg-blue-50 text-blue-700 text-[11px] font-bold"
                  >
                    ✏️ تعديل
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Add / Edit Item Modal */}
      {editing && (
        <div className="fixed inset-0 z-50 bg-slate-900/65 flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="bg-white w-full sm:max-w-md max-h-[90vh] rounded-t-3xl sm:rounded-3xl flex flex-col overflow-hidden">
            <div className="flex items-center justify-between px-4 py-3 border-b border-slate-100">
              <h3 className="font-extrabold text-base">{editing.isNew ? 'إضافة جهاز جديد للمخزون' : 'تعديل الصنف'}</h3>
              <button onClick={() => setEditing(null)} className="w-8 h-8 rounded-full bg-slate-100 font-bold">✕</button>
            </div>
            <div className="p-4 space-y-3 overflow-y-auto flex-1">
              {editing.item_type === 'phone' && (
                <>
                  <button
                    type="button"
                    onClick={() => { setScanTarget('modal'); setShowScanner(true); }}
                    className="w-full py-2.5 rounded-xl bg-blue-600 text-white font-bold text-sm"
                  >
                    📷 مسح الـ IMEI بالكاميرا
                  </button>
                  <input
                    type="text"
                    value={editing.imei || ''}
                    onChange={(e) => setEditing((ed) => ({ ...ed, imei: e.target.value }))}
                    placeholder="IMEI"
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm font-bold"
                    dir="ltr"
                  />
                  <div className="grid grid-cols-2 gap-2">
                    <select value={editing.brand || 'Apple'} onChange={(e) => setEditing((ed) => ({ ...ed, brand: e.target.value, model: '' }))} className="rounded-xl border border-slate-300 px-2.5 py-2 text-sm font-bold">
                      {Object.keys(PHONE_BRANDS).map((b) => <option key={b} value={b}>{b}</option>)}
                    </select>
                    <select value={editing.model || ''} onChange={(e) => setEditing((ed) => ({ ...ed, model: e.target.value }))} className="rounded-xl border border-slate-300 px-2.5 py-2 text-sm font-bold">
                      <option value="">الموديل...</option>
                      {(PHONE_BRANDS[editing.brand] || []).map((m) => <option key={m} value={m}>{m}</option>)}
                    </select>
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    <select value={editing.color || ''} onChange={(e) => setEditing((ed) => ({ ...ed, color: e.target.value }))} className="rounded-xl border border-slate-300 px-2 py-2 text-xs font-bold">
                      <option value="">اللون</option>
                      {COLOR_OPTIONS.map((c) => <option key={c} value={c}>{c}</option>)}
                    </select>
                    <select value={editing.storage || '256GB'} onChange={(e) => setEditing((ed) => ({ ...ed, storage: e.target.value }))} className="rounded-xl border border-slate-300 px-2 py-2 text-xs font-bold">
                      {STORAGE_OPTIONS.map((s) => <option key={s} value={s}>{s}</option>)}
                    </select>
                    <select value={editing.condition || 'used'} onChange={(e) => setEditing((ed) => ({ ...ed, condition: e.target.value }))} className="rounded-xl border border-slate-300 px-2 py-2 text-xs font-bold">
                      <option value="used">مستعمل</option>
                      <option value="new">جديد</option>
                    </select>
                  </div>
                </>
              )}

              <input
                type="text"
                value={editing.name || ''}
                onChange={(e) => setEditing((ed) => ({ ...ed, name: e.target.value }))}
                placeholder="الاسم (يُملأ تلقائياً للهواتف)"
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm font-bold"
              />

              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="text-[11px] font-bold text-slate-500">الشراء</label>
                  <input type="number" value={editing.purchase_price} onChange={(e) => setEditing((ed) => ({ ...ed, purchase_price: e.target.value }))} className="w-full rounded-xl border border-slate-300 px-2.5 py-2 text-sm font-bold" />
                </div>
                <div>
                  <label className="text-[11px] font-bold text-slate-500">البيع</label>
                  <input type="number" value={editing.sale_price} onChange={(e) => setEditing((ed) => ({ ...ed, sale_price: e.target.value }))} className="w-full rounded-xl border border-slate-300 px-2.5 py-2 text-sm font-black text-blue-700" />
                </div>
                <div>
                  <label className="text-[11px] font-bold text-slate-500">الكمية</label>
                  <input type="number" value={editing.quantity} onChange={(e) => setEditing((ed) => ({ ...ed, quantity: e.target.value }))} className="w-full rounded-xl border border-slate-300 px-2.5 py-2 text-sm font-bold" />
                </div>
              </div>

              <div className="flex items-center justify-between p-2.5 rounded-xl bg-slate-50 border border-slate-200">
                <span className="text-xs font-bold">📸 صور ({editing.images?.length || 0}/6)</span>
                <button type="button" onClick={() => camRef.current?.click()} disabled={compressing} className="px-3 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-bold">
                  {compressing ? 'جاري الضغط...' : 'تصوير بالكاميرا'}
                </button>
                <input ref={camRef} type="file" accept="image/*" capture="environment" className="hidden" onChange={handleModalPhoto} />
              </div>

              <label className="flex items-center gap-2 text-xs font-bold text-slate-700">
                <input type="checkbox" checked={editing.show_in_store !== 0} onChange={(e) => setEditing((ed) => ({ ...ed, show_in_store: e.target.checked ? 1 : 0 }))} />
                عرض هذا الجهاز في المتجر الإلكتروني للعملاء
              </label>
            </div>
            <div className="p-4 border-t border-slate-100 pb-safe">
              <button onClick={saveEditing} className="w-full py-3 rounded-xl bg-emerald-600 text-white font-black text-base">
                💾 حفظ ومزامنة
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Restore Sold Item Modal */}
      {restoring && (
        <div className="fixed inset-0 z-50 bg-slate-900/70 flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="bg-white w-full sm:max-w-sm rounded-t-3xl sm:rounded-3xl p-4 space-y-3 pb-safe">
            <div className="flex items-center justify-between">
              <h3 className="font-extrabold text-base">♻️ استعادة وإعادة شراء الجهاز</h3>
              <button onClick={() => setRestoring(null)} className="w-8 h-8 rounded-full bg-slate-100 font-bold">✕</button>
            </div>
            <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-200 text-xs font-bold text-amber-900">
              <div>{restoring.item.name}</div>
              {restoring.item.imei && <div className="text-[11px] text-amber-700 mt-0.5" dir="ltr">IMEI: {restoring.item.imei}</div>}
              <div className="text-[10px] text-slate-600 mt-1">سيتم استعادة نفس السجل بدون تكرار مع تحديث السعر الفعلي الجديد.</div>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="text-[11px] font-bold text-slate-500">سعر الشراء الفعلي</label>
                <input type="number" value={restoring.buyPrice} onChange={(e) => setRestoring((r) => ({ ...r, buyPrice: e.target.value }))} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm font-black" />
              </div>
              <div>
                <label className="text-[11px] font-bold text-slate-500">سعر البيع الجديد</label>
                <input type="number" value={restoring.salePrice} onChange={(e) => setRestoring((r) => ({ ...r, salePrice: e.target.value }))} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm font-black text-blue-700" />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="text-[11px] font-bold text-slate-500">الكمية</label>
                <input type="number" min="1" value={restoring.qty} onChange={(e) => setRestoring((r) => ({ ...r, qty: e.target.value }))} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm font-bold" />
              </div>
              <div>
                <label className="text-[11px] font-bold text-slate-500">البطارية %</label>
                <input type="number" min="1" max="100" value={restoring.battery} onChange={(e) => setRestoring((r) => ({ ...r, battery: e.target.value }))} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm font-bold" />
              </div>
            </div>
            <label className="flex items-center gap-2 text-xs font-bold text-slate-700">
              <input type="checkbox" checked={restoring.deductTreasury} onChange={(e) => setRestoring((r) => ({ ...r, deductTreasury: e.target.checked }))} />
              خصم التكلفة من خزينة الفرع كمصروف مشتريات
            </label>
            <button onClick={confirmRestore} className="w-full py-3 rounded-xl bg-emerald-600 text-white font-black text-sm">
              ♻️ استعادة للمخزون والمتجر الآن
            </button>
          </div>
        </div>
      )}

      {showScanner && (
        <ImeiScanner
          allowAnyCode={scanTarget === 'search'}
          onDetected={(code) => {
            setShowScanner(false);
            if (scanTarget === 'search') {
              setSearch(code);
            } else {
              setEditing((ed) => ({ ...ed, imei: code }));
            }
          }}
          onClose={() => setShowScanner(false)}
        />
      )}
    </div>
  );
}
