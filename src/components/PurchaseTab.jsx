import React, { useMemo, useRef, useState } from 'react';
import {
  getTable, upsertLocalRecord, nextMobileId, getNow, getToday,
  getNextInvoiceNumber, formatCurrency
} from '../lib/localDb.js';
import { PHONE_BRANDS, COLOR_OPTIONS, STORAGE_OPTIONS, RAM_OPTIONS } from '../lib/phoneBrands.js';
import { compressCameraPhotoToWebP } from '../lib/imageCompressor.js';
import { uploadMobileWebP } from '../lib/supabase.js';
import ImeiScanner from './ImeiScanner.jsx';

const emptyDeviceDraft = () => ({
  item_type: 'phone',
  brand: 'Apple',
  model: '',
  color: '',
  storage: '256GB',
  ram: '',
  condition: 'used',
  battery_health: '',
  imei: '',
  name: '',
  quantity: 1,
  purchase_price: '',
  sale_price: '',
  under_warranty: false,
  screen_original: true,
  back_original: true,
  has_box: false,
  has_charger: false,
  has_cable: false,
  has_case: false,
  has_protector: false,
  scratch_notes: '',
  seller_name: '',
  seller_phone: '',
  show_in_store: 1,
  images: [] // array of { dataUrl, originalKB, compressedKB, savedPercent }
});

export default function PurchaseTab({ branchId, user, currency, onSaved, onToast }) {
  const suppliers = useMemo(() => getTable('contacts', branchId).filter((c) => c.type === 'supplier' || c.type === 'both'), [branchId]);
  const warehouses = useMemo(() => getTable('warehouses', branchId), [branchId]);

  const [supplierId, setSupplierId] = useState('');
  const [quickSupplierName, setQuickSupplierName] = useState('');
  const [warehouseId, setWarehouseId] = useState(warehouses[0]?.id || 1);
  const [paymentMode, setPaymentMode] = useState('cash'); // cash | credit | partial
  const [paidAmount, setPaidAmount] = useState('');
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState([]);

  const [draft, setDraft] = useState(emptyDeviceDraft);
  const [showScanner, setShowScanner] = useState(false);
  const [compressing, setCompressing] = useState(false);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const cameraInputRef = useRef(null);
  const galleryInputRef = useRef(null);

  const { existingImeisMap, archivedImeisMap } = useMemo(() => {
    const activeMap = new Map();
    const archMap = new Map();
    const allItems = getTable('items', branchId);
    for (const it of allItems) {
      const code = String(it.imei || '').trim();
      if (!code) continue;
      if ((Number(it.quantity) || 0) > 0) activeMap.set(code, it.name || 'جهاز بالمخزون');
      else archMap.set(code, it);
    }
    return { existingImeisMap: activeMap, archivedImeisMap: archMap };
  }, [branchId]);

  const draftImeiTrimmed = String(draft.imei || '').trim();
  const duplicateInLines = draft.item_type === 'phone' && draftImeiTrimmed && lines.some((l) => String(l.imei || '').trim() === draftImeiTrimmed);
  const duplicateInStockName = draft.item_type === 'phone' && draftImeiTrimmed ? existingImeisMap.get(draftImeiTrimmed) : null;
  const archivedMatchItem = draft.item_type === 'phone' && draftImeiTrimmed && !duplicateInStockName ? archivedImeisMap.get(draftImeiTrimmed) : null;
  const expectedProfit = (Number(draft.sale_price) || 0) - (Number(draft.purchase_price) || 0);

  const modelsForBrand = PHONE_BRANDS[draft.brand] || [];

  const computedName = () => {
    if (draft.name.trim()) return draft.name.trim();
    if (draft.item_type === 'phone') {
      return [draft.brand, draft.model, draft.storage, draft.color, draft.condition === 'used' ? 'مستعمل' : '']
        .filter(Boolean)
        .join(' ');
    }
    return '';
  };

  const handlePhotoFiles = async (e) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (!files.length) return;
    const remaining = 6 - draft.images.length;
    if (remaining <= 0) {
      onToast('الحد الأقصى 6 صور لكل جهاز', 'warning');
      return;
    }
    setCompressing(true);
    try {
      const next = [...draft.images];
      for (const f of files.slice(0, remaining)) {
        const res = await compressCameraPhotoToWebP(f, { maxDim: 1000, targetMaxKB: 75 });
        let publicUrl = '';
        if (navigator.onLine && res.blob) {
          try {
            publicUrl = await uploadMobileWebP(res.blob, 'draft');
          } catch (_) {
            publicUrl = '';
          }
        }
        next.push({
          url: publicUrl || res.dataUrl,
          previewUrl: publicUrl || res.dataUrl,
          originalKB: res.originalKB,
          compressedKB: res.compressedKB,
          savedPercent: res.savedPercent
        });
      }
      setDraft((d) => ({ ...d, images: next }));
      const last = next[next.length - 1];
      onToast(`تم ضغط الصورة بنجاح: ${last.originalKB}KB ← ${last.compressedKB}KB (-${last.savedPercent}%)`, 'success');
    } catch (err) {
      onToast(err.message || 'تعذر ضغط الصورة', 'error');
    } finally {
      setCompressing(false);
    }
  };

  const addDraftLine = () => {
    const finalName = computedName();
    const buyPrice = Number(draft.purchase_price);
    const sellPrice = Number(draft.sale_price) || 0;
    const qty = draft.item_type === 'phone' ? 1 : Math.max(1, Number(draft.quantity) || 1);

    if (!finalName) {
      onToast('اختر الموديل أو اكتب اسم الجهاز', 'warning');
      return;
    }
    if (draft.item_type === 'phone' && !draft.imei.trim()) {
      onToast('امسح أو أدخل رقم الـ IMEI للجهاز', 'warning');
      return;
    }
    if (duplicateInLines) {
      onToast('⚠️ هذا الـ IMEI مضاف بالفعل داخل نفس الفاتورة!', 'error');
      return;
    }
    if (duplicateInStockName) {
      onToast(`⚠️ هذا الجهاز موجود بالفعل في المخزون: ${duplicateInStockName}`, 'error');
      return;
    }
    if (!buyPrice || buyPrice <= 0) {
      onToast('أدخل سعر الشراء', 'warning');
      return;
    }

    setLines((prev) => [
      ...prev,
      {
        ...draft,
        tempId: Date.now() + Math.random(),
        name: finalName,
        quantity: qty,
        purchase_price: buyPrice,
        sale_price: sellPrice
      }
    ]);
    setDraft(emptyDeviceDraft());
    onToast(`تمت إضافة "${finalName}" إلى الفاتورة`, 'success');
  };

  const total = lines.reduce((s, l) => s + l.purchase_price * l.quantity, 0);
  const cashPaid = paymentMode === 'cash' ? total : paymentMode === 'credit' ? 0 : Math.min(total, Number(paidAmount) || 0);
  const remainingCredit = Math.max(0, total - cashPaid);

  const handleSaveInvoice = () => {
    if (savingRef.current) return;
    if (lines.length === 0) {
      onToast('أضف جهازاً واحداً على الأقل قبل حفظ الفاتورة', 'warning');
      return;
    }
    // Final duplicate IMEI safety check before committing
    for (const l of lines) {
      const code = String(l.imei || '').trim();
      if (l.item_type === 'phone' && code && existingImeisMap.has(code)) {
        onToast(`⚠️ تم إلغاء الحفظ: الجهاز (${code}) موجود بالفعل بالمخزون!`, 'error');
        return;
      }
    }
    savingRef.current = true;
    setSaving(true);
    try {
      const now = getNow();
      const today = getToday();

      // Resolve or quick-create supplier if entered
      let finalSupplierId = supplierId ? Number(supplierId) : null;
      if (!finalSupplierId && quickSupplierName.trim()) {
        const sup = upsertLocalRecord('contacts', {
          id: nextMobileId(),
          name: quickSupplierName.trim(),
          type: 'supplier',
          code: `S-${Date.now().toString().slice(-4)}`,
          phone: ''
        }, branchId);
        finalSupplierId = sup.id;
      }

      if (remainingCredit > 0 && !finalSupplierId) {
        onToast('للشراء الآجل أو الجزئي يرجى اختيار المورد أو كتابة اسمه', 'warning');
        setSaving(false);
        return;
      }

      const invoiceId = nextMobileId();
      const invNumber = getNextInvoiceNumber('PUR', branchId);

      // 1. Save Invoice Header (append-only)
      upsertLocalRecord('invoices', {
        id: invoiceId,
        invoice_number: invNumber,
        type: 'purchase',
        contact_id: finalSupplierId,
        warehouse_id: Number(warehouseId) || 1,
        date: today,
        subtotal: total,
        discount: 0,
        tax: 0,
        total,
        paid_cash: cashPaid,
        paid_amount: cashPaid,
        remaining_amount: remainingCredit,
        payment_method: paymentMode,
        status: remainingCredit > 0 ? 'partial' : 'completed',
        notes: notes.trim() || 'فاتورة شراء من تطبيق الموبايل',
        user_id: user?.id || 1,
        created_at: now
      }, branchId);

      // 2. Save each device into items (re-using existing record ID if restored from Sold Archive!) + invoice_items + stock_movements
      for (const line of lines) {
        const archivedPrev = line.restoreItemId ? null : (line.item_type === 'phone' && line.imei ? archivedImeisMap.get(String(line.imei).trim()) : null);
        const itemId = line.restoreItemId || archivedPrev?.id || nextMobileId();
        const itemRecord = {
          id: itemId,
          code: line.imei ? line.imei.slice(-6) : `ITM-${String(itemId).slice(-5)}`,
          name: line.name,
          item_type: line.item_type,
          brand: line.brand || '',
          model: line.model || '',
          color: line.color || '',
          storage: line.storage || '',
          ram: line.ram || '',
          imei: line.imei || '',
          condition: line.condition || 'used',
          battery_health: line.battery_health ? Number(line.battery_health) : null,
          under_warranty: line.under_warranty ? 1 : 0,
          screen_original: line.screen_original ? 1 : 0,
          back_original: line.back_original ? 1 : 0,
          has_box: line.has_box ? 1 : 0,
          has_charger: line.has_charger ? 1 : 0,
          has_cable: line.has_cable ? 1 : 0,
          has_case: line.has_case ? 1 : 0,
          has_protector: line.has_protector ? 1 : 0,
          scratch_notes: line.scratch_notes || '',
          seller_name: line.seller_name || '',
          seller_phone: line.seller_phone || '',
          purchase_price: line.purchase_price,
          sale_price: line.sale_price || line.purchase_price,
          quantity: line.quantity,
          min_quantity: 0,
          warehouse_id: Number(warehouseId) || 1,
          supplier_id: finalSupplierId,
          is_active: 1,
          is_reserved: 0,
          show_in_store: line.show_in_store ? 1 : 0,
          // Public https:// URL (uploaded immediately on capture) or compact WebP dataUrl fallback if offline
          images: (line.images || []).map((im) => typeof im === 'string' ? im : (im.url || im.dataUrl)).filter(Boolean)
        };
        upsertLocalRecord('items', itemRecord, branchId);

        upsertLocalRecord('invoice_items', {
          id: nextMobileId(),
          invoice_id: invoiceId,
          item_id: itemId,
          item_name: line.name,
          quantity: line.quantity,
          unit_price: line.purchase_price,
          total: line.purchase_price * line.quantity
        }, branchId);

        upsertLocalRecord('stock_movements', {
          id: nextMobileId(),
          item_id: itemId,
          warehouse_id: Number(warehouseId) || 1,
          type: 'in',
          quantity: line.quantity,
          quantity_before: 0,
          quantity_after: line.quantity,
          notes: `فاتورة شراء موبايل ${invNumber}`,
          user_id: user?.id || 1,
          date: now
        }, branchId);
      }

      // 3. Deduct cash paid from branch treasury (exactly like Desktop POS)
      if (cashPaid > 0) {
        upsertLocalRecord('treasury_movements', {
          id: nextMobileId(),
          date: now,
          type: 'expense',
          category_id: 5,
          amount: cashPaid,
          payment_method: 'cash',
          reference_type: 'purchase_invoice',
          reference_id: invoiceId,
          description: `فاتورة شراء موبايل ${invNumber} (${lines.length} صنف)`,
          user_id: user?.id || 1
        }, branchId);
      }

      // 4. Record credit on supplier account (negative balance = we owe supplier)
      if (finalSupplierId) {
        upsertLocalRecord('account_movements', {
          id: nextMobileId(),
          contact_id: finalSupplierId,
          type: 'invoice',
          amount: total,
          direction: 'credit',
          reference_id: invoiceId,
          notes: `فاتورة شراء ${invNumber}`,
          date: now
        }, branchId);

        if (cashPaid > 0) {
          upsertLocalRecord('account_movements', {
            id: nextMobileId(),
            contact_id: finalSupplierId,
            type: 'payment',
            amount: cashPaid,
            direction: 'debit',
            reference_id: invoiceId,
            notes: `مدفوع كاش مع فاتورة شراء ${invNumber}`,
            date: now
          }, branchId);
        }
      }

      setLines([]);
      setDraft(emptyDeviceDraft());
      setNotes('');
      setSupplierId('');
      setQuickSupplierName('');
      setPaidAmount('');
      onToast(`✅ تم حفظ فاتورة الشراء ${invNumber} — وتم نقلك للرئيسية لمنع التكرار`, 'success');
      onSaved();
    } catch (err) {
      console.error('Save purchase error:', err);
      onToast(`خطأ في حفظ الفاتورة: ${err?.message || 'حاول مرة أخرى'}`, 'error');
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Device Entry Card */}
      <div className="bg-white rounded-2xl p-4 border border-slate-200/80 shadow-xs space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="font-extrabold text-base text-slate-900">إضافة جهاز لفاتورة الشراء</h2>
          <div className="flex bg-slate-100 rounded-xl p-0.5 text-xs font-bold">
            <button
              type="button"
              onClick={() => setDraft((d) => ({ ...d, item_type: 'phone', quantity: 1 }))}
              className={`px-3 py-1.5 rounded-lg ${draft.item_type === 'phone' ? 'bg-white shadow-xs text-blue-700' : 'text-slate-500'}`}
            >
              📱 هاتف
            </button>
            <button
              type="button"
              onClick={() => setDraft((d) => ({ ...d, item_type: 'accessory' }))}
              className={`px-3 py-1.5 rounded-lg ${draft.item_type === 'accessory' ? 'bg-white shadow-xs text-blue-700' : 'text-slate-500'}`}
            >
              🎧 اكسسوار
            </button>
          </div>
        </div>

        {/* High-Accuracy Camera IMEI Scanner */}
        {draft.item_type === 'phone' && (
          <div className="p-3 rounded-2xl bg-blue-50/70 border border-blue-200/80 space-y-2">
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setShowScanner(true)}
                className="flex-1 py-3 rounded-xl bg-blue-600 active:scale-[0.98] text-white font-extrabold text-sm flex items-center justify-center gap-2 shadow-sm"
              >
                📷 مسح الـ IMEI بالكاميرا
              </button>
            </div>
            <input
              type="text"
              inputMode="numeric"
              value={draft.imei}
              onChange={(e) => setDraft((d) => ({ ...d, imei: e.target.value }))}
              placeholder="رقم IMEI (15 رقم)..."
              className={`w-full rounded-xl border bg-white px-3.5 py-2.5 font-bold text-slate-900 ${
                duplicateInLines || duplicateInStockName ? 'border-rose-500 ring-2 ring-rose-200' : 'border-blue-200'
              }`}
              dir="ltr"
            />
            {(duplicateInLines || duplicateInStockName) && (
              <div className="text-[11px] font-extrabold text-rose-600">
                ⚠️ {duplicateInLines ? 'هذا الرقم مضاف بالفعل داخل الفاتورة الحالية!' : `هذا الجهاز موجود بالفعل بالمخزون (${duplicateInStockName})`}
              </div>
            )}
            {archivedMatchItem && (
              <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-300 text-[11px] font-bold text-amber-900 space-y-1.5">
                <div>♻️ هذا الجهاز سبق بيعه وموجود في أرشيف المباع: <strong>{archivedMatchItem.name}</strong></div>
                <button
                  type="button"
                  onClick={() => setDraft((d) => ({
                    ...d,
                    restoreItemId: archivedMatchItem.id,
                    brand: archivedMatchItem.brand || d.brand,
                    model: archivedMatchItem.model || d.model,
                    color: archivedMatchItem.color || d.color,
                    storage: archivedMatchItem.storage || d.storage,
                    name: archivedMatchItem.name || d.name,
                    battery_health: archivedMatchItem.battery_health || d.battery_health
                  }))}
                  className="w-full py-1.5 rounded-lg bg-amber-600 text-white font-extrabold"
                >
                  تعبئة بياناته لاستعادته وإعادة شرائه بالسعر الجديد (بدون تكرار)
                </button>
              </div>
            )}
          </div>
        )}

        {/* Phone Specs */}
        {draft.item_type === 'phone' ? (
          <>
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="text-[11px] font-bold text-slate-500">الماركة</label>
                <select
                  value={draft.brand}
                  onChange={(e) => setDraft((d) => ({ ...d, brand: e.target.value, model: '' }))}
                  className="w-full mt-0.5 rounded-xl border border-slate-300 bg-white px-2.5 py-2.5 text-sm font-bold"
                >
                  {Object.keys(PHONE_BRANDS).map((b) => <option key={b} value={b}>{b}</option>)}
                </select>
              </div>
              <div>
                <label className="text-[11px] font-bold text-slate-500">الموديل</label>
                <select
                  value={draft.model}
                  onChange={(e) => setDraft((d) => ({ ...d, model: e.target.value }))}
                  className="w-full mt-0.5 rounded-xl border border-slate-300 bg-white px-2.5 py-2.5 text-sm font-bold"
                >
                  <option value="">اختر الموديل...</option>
                  {modelsForBrand.map((m) => <option key={m} value={m}>{m}</option>)}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2">
              <div>
                <label className="text-[11px] font-bold text-slate-500">اللون</label>
                <select
                  value={draft.color}
                  onChange={(e) => setDraft((d) => ({ ...d, color: e.target.value }))}
                  className="w-full mt-0.5 rounded-xl border border-slate-300 bg-white px-2 py-2 text-xs font-bold"
                >
                  <option value="">اختر</option>
                  {COLOR_OPTIONS.map((c) => <option key={c} value={c}>{c}</option>)}
                </select>
              </div>
              <div>
                <label className="text-[11px] font-bold text-slate-500">المساحة</label>
                <select
                  value={draft.storage}
                  onChange={(e) => setDraft((d) => ({ ...d, storage: e.target.value }))}
                  className="w-full mt-0.5 rounded-xl border border-slate-300 bg-white px-2 py-2 text-xs font-bold"
                >
                  {STORAGE_OPTIONS.map((s) => <option key={s} value={s}>{s}</option>)}
                </select>
              </div>
              <div>
                <label className="text-[11px] font-bold text-slate-500">الحالة</label>
                <select
                  value={draft.condition}
                  onChange={(e) => setDraft((d) => ({ ...d, condition: e.target.value }))}
                  className="w-full mt-0.5 rounded-xl border border-slate-300 bg-white px-2 py-2 text-xs font-bold"
                >
                  <option value="used">مستعمل</option>
                  <option value="new">جديد</option>
                </select>
              </div>
            </div>

            {draft.condition === 'used' && (
              <div className="grid grid-cols-2 gap-2.5 p-2.5 rounded-xl bg-amber-50/70 border border-amber-200/70">
                <div>
                  <label className="text-[11px] font-bold text-amber-800">صحة البطارية (%)</label>
                  <input
                    type="number"
                    min="1"
                    max="100"
                    value={draft.battery_health}
                    onChange={(e) => setDraft((d) => ({ ...d, battery_health: e.target.value }))}
                    placeholder="92"
                    className="w-full mt-0.5 rounded-xl border border-amber-200 bg-white px-3 py-2 text-sm font-bold"
                  />
                </div>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pt-3 text-xs font-bold text-slate-700">
                  <label className="flex items-center gap-1"><input type="checkbox" checked={draft.has_box} onChange={(e) => setDraft((d) => ({ ...d, has_box: e.target.checked }))} />كرتونة</label>
                  <label className="flex items-center gap-1"><input type="checkbox" checked={draft.has_charger} onChange={(e) => setDraft((d) => ({ ...d, has_charger: e.target.checked }))} />شاحن</label>
                  <label className="flex items-center gap-1"><input type="checkbox" checked={draft.screen_original} onChange={(e) => setDraft((d) => ({ ...d, screen_original: e.target.checked }))} />شاشة أصلية</label>
                  <label className="flex items-center gap-1"><input type="checkbox" checked={draft.back_original} onChange={(e) => setDraft((d) => ({ ...d, back_original: e.target.checked }))} />ضهر أصلي</label>
                </div>
              </div>
            )}
          </>
        ) : (
          <div className="grid grid-cols-3 gap-2">
            <div className="col-span-2">
              <label className="text-[11px] font-bold text-slate-500">اسم الصنف</label>
              <input
                type="text"
                value={draft.name}
                onChange={(e) => setDraft((d) => ({ ...d, name: e.target.value }))}
                placeholder="مثال: شاحن أبل 20 وات"
                className="w-full mt-0.5 rounded-xl border border-slate-300 px-3 py-2.5 text-sm font-bold"
              />
            </div>
            <div>
              <label className="text-[11px] font-bold text-slate-500">الكمية</label>
              <input
                type="number"
                min="1"
                value={draft.quantity}
                onChange={(e) => setDraft((d) => ({ ...d, quantity: e.target.value }))}
                className="w-full mt-0.5 rounded-xl border border-slate-300 px-3 py-2.5 text-sm font-bold"
              />
            </div>
          </div>
        )}

        {/* Prices */}
        <div className="grid grid-cols-2 gap-2.5">
          <div>
            <label className="text-[11px] font-bold text-slate-500">سعر الشراء *</label>
            <input
              type="number"
              inputMode="decimal"
              value={draft.purchase_price}
              onChange={(e) => setDraft((d) => ({ ...d, purchase_price: e.target.value }))}
              placeholder="0"
              className="w-full mt-0.5 rounded-xl border border-slate-300 px-3 py-2.5 text-base font-black text-slate-900"
            />
          </div>
          <div>
            <label className="text-[11px] font-bold text-slate-500">سعر البيع (للمتجر والسيستم)</label>
            <input
              type="number"
              inputMode="decimal"
              value={draft.sale_price}
              onChange={(e) => setDraft((d) => ({ ...d, sale_price: e.target.value }))}
              placeholder="0"
              className="w-full mt-0.5 rounded-xl border border-slate-300 px-3 py-2.5 text-base font-black text-blue-700"
            />
          </div>
        </div>
        {Number(draft.purchase_price) > 0 && Number(draft.sale_price) > 0 && (
          <div className={`px-3 py-1.5 rounded-xl text-xs font-extrabold flex items-center justify-between ${
            expectedProfit >= 0 ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-700'
          }`}>
            <span>الربح المتوقع لهذا الجهاز</span>
            <span>{expectedProfit >= 0 ? '+' : ''}{formatCurrency(expectedProfit, currency)}</span>
          </div>
        )}

        {/* Camera Photo Capture + Auto Smart WebP Compression */}
        <div className="p-3 rounded-2xl bg-slate-50 border border-dashed border-slate-300 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-extrabold text-slate-700">📸 صور الجهاز (ضغط تلقائي WebP)</span>
            <div className="flex gap-1.5">
              <button
                type="button"
                onClick={() => cameraInputRef.current?.click()}
                disabled={compressing}
                className="px-3 py-1.5 rounded-xl bg-slate-900 text-white text-xs font-bold"
              >
                {compressing ? 'جاري الضغط...' : 'تصوير بالكاميرا'}
              </button>
              <button
                type="button"
                onClick={() => galleryInputRef.current?.click()}
                disabled={compressing}
                className="px-3 py-1.5 rounded-xl bg-white border border-slate-300 text-slate-700 text-xs font-bold"
              >
                المعرض
              </button>
            </div>
            <input ref={cameraInputRef} type="file" accept="image/*" capture="environment" className="hidden" onChange={handlePhotoFiles} />
            <input ref={galleryInputRef} type="file" accept="image/*" multiple className="hidden" onChange={handlePhotoFiles} />
          </div>

          {draft.images.length > 0 && (
            <div className="flex gap-2 overflow-x-auto no-scrollbar pb-1">
              {draft.images.map((im, idx) => (
                <div key={idx} className="relative w-20 flex-shrink-0">
                  <img src={im.previewUrl || im.url || im.dataUrl} alt="" className="w-20 h-20 rounded-xl object-cover border border-slate-200" />
                  <span className="block text-[10px] font-bold text-emerald-700 text-center mt-0.5">{im.compressedKB}KB</span>
                  <button
                    type="button"
                    onClick={() => setDraft((d) => ({ ...d, images: d.images.filter((_, i) => i !== idx) }))}
                    className="absolute -top-1 -right-1 w-5 h-5 rounded-full bg-rose-600 text-white text-[10px] font-bold"
                  >
                    ✕
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        <button
          type="button"
          onClick={addDraftLine}
          className="w-full py-3 rounded-xl bg-slate-900 text-white font-extrabold text-sm active:scale-[0.98]"
        >
          ➕ إضافة الجهاز إلى الفاتورة
        </button>
      </div>

      {/* Invoice Lines & Checkout */}
      {lines.length > 0 && (
        <div className="bg-white rounded-2xl p-4 border border-blue-200 shadow-sm space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="font-extrabold text-sm text-slate-900">أصناف الفاتورة ({lines.length})</h3>
            <span className="font-black text-base text-blue-700">{formatCurrency(total, currency)}</span>
          </div>

          <div className="divide-y divide-slate-100">
            {lines.map((l) => (
              <div key={l.tempId} className="py-2 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  {l.images[0] && (
                    <img src={typeof l.images[0] === 'string' ? l.images[0] : (l.images[0].previewUrl || l.images[0].url || l.images[0].dataUrl)} alt="" className="w-10 h-10 rounded-lg object-cover flex-shrink-0" />
                  )}
                  <div className="min-w-0">
                    <div className="font-bold text-xs text-slate-900 truncate">{l.name}</div>
                    <div className="text-[11px] text-slate-500">
                      {l.imei ? `IMEI: ${l.imei}` : `كمية: ${l.quantity}`} • شراء: {formatCurrency(l.purchase_price, currency)}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setLines((prev) => prev.filter((x) => x.tempId !== l.tempId))}
                  className="text-rose-500 text-sm font-bold px-2"
                >
                  🗑️
                </button>
              </div>
            ))}
          </div>

          {/* Supplier & Payment */}
          <div className="space-y-2.5 pt-2 border-t border-slate-100">
            <div>
              <label className="text-[11px] font-bold text-slate-500">المورد</label>
              <select
                value={supplierId}
                onChange={(e) => setSupplierId(e.target.value)}
                className="w-full mt-0.5 rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm font-bold"
              >
                <option value="">بدون مورد (نقدي مباشر)</option>
                {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
              {!supplierId && (
                <input
                  type="text"
                  value={quickSupplierName}
                  onChange={(e) => setQuickSupplierName(e.target.value)}
                  placeholder="أو اكتب اسم مورد جديد ليتم حفظه تلقائياً..."
                  className="w-full mt-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-bold"
                />
              )}
            </div>

            <div className="grid grid-cols-3 gap-1.5 text-xs font-bold">
              {[
                { id: 'cash', label: 'كاش (خزينة)' },
                { id: 'credit', label: 'آجل (على المورد)' },
                { id: 'partial', label: 'دفع جزئي' }
              ].map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setPaymentMode(m.id)}
                  className={`py-2 rounded-xl border ${
                    paymentMode === m.id ? 'bg-blue-600 text-white border-blue-600' : 'bg-white text-slate-700 border-slate-300'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>

            {paymentMode === 'partial' && (
              <div>
                <label className="text-[11px] font-bold text-slate-500">المبلغ المدفوع كاش من الخزينة</label>
                <input
                  type="number"
                  value={paidAmount}
                  onChange={(e) => setPaidAmount(e.target.value)}
                  className="w-full mt-0.5 rounded-xl border border-slate-300 px-3 py-2 text-sm font-black"
                />
              </div>
            )}

            <div className="p-2.5 rounded-xl bg-slate-50 text-xs font-bold flex justify-between">
              <span className="text-rose-600">يُخصم من الخزينة: {formatCurrency(cashPaid, currency)}</span>
              <span className="text-amber-700">آجل على المورد: {formatCurrency(remainingCredit, currency)}</span>
            </div>

            <button
              type="button"
              disabled={saving}
              onClick={handleSaveInvoice}
              className="w-full py-3.5 rounded-xl bg-emerald-600 active:scale-[0.98] text-white font-black text-base shadow-md shadow-emerald-600/25"
            >
              {saving ? 'جاري الحفظ...' : `💾 حفظ فاتورة الشراء (${formatCurrency(total, currency)})`}
            </button>
          </div>
        </div>
      )}

      {showScanner && (
        <ImeiScanner
          onDetected={(imei) => {
            setDraft((d) => ({ ...d, imei }));
            setShowScanner(false);
            onToast(`✅ تم مسح IMEI: ${imei}`, 'success');
          }}
          onClose={() => setShowScanner(false)}
        />
      )}
    </div>
  );
}
