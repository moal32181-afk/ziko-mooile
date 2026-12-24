import React, { useCallback, useEffect, useState } from 'react';
import {
  getSession, saveSession, getStoredBranchId, setStoredBranchId,
  getTable, getSettings, getQueue, syncWithServer, clearAllLocalData
} from './lib/localDb.js';
import { mobileLogout } from './lib/supabase.js';
import LoginScreen from './components/LoginScreen.jsx';
import DashboardTab from './components/DashboardTab.jsx';
import PurchaseTab from './components/PurchaseTab.jsx';
import InventoryTab from './components/InventoryTab.jsx';
import ContactsTab from './components/ContactsTab.jsx';
import ReportsTab from './components/ReportsTab.jsx';

const TABS = [
  { id: 'dashboard', label: 'الرئيسية', icon: '🏠' },
  { id: 'purchase', label: 'شراء', icon: '🧾' },
  { id: 'inventory', label: 'المخزون', icon: '📱' },
  { id: 'contacts', label: 'العملاء', icon: '👥' },
  { id: 'reports', label: 'التقارير', icon: '📊' }
];

export default function App() {
  const [session, setSession] = useState(() => getSession());
  const [tab, setTab] = useState('dashboard');
  const [openAddOnInventory, setOpenAddOnInventory] = useState(false);
  const [branchId, setBranchId] = useState(() => getStoredBranchId());
  const [toast, setToast] = useState(null);
  const [syncState, setSyncState] = useState({
    online: navigator.onLine,
    syncing: false,
    pending: getQueue().length,
    revision: 0
  });

  const showToast = useCallback((message, type = 'info') => {
    setToast({ message, type, id: Date.now() });
    setTimeout(() => {
      setToast((prev) => (prev && Date.now() - prev.id >= 2900 ? null : prev));
    }, 3000);
  }, []);

  const triggerSync = useCallback(async (manual = false) => {
    const sess = getSession();
    if (!sess?.token) return;
    setSyncState((s) => ({ ...s, syncing: true, online: navigator.onLine }));
    const res = await syncWithServer(sess.token);
    if (res?.status === 401) {
      saveSession(null);
      setSession(null);
      return;
    }
    setSyncState((s) => ({
      online: navigator.onLine,
      syncing: false,
      pending: getQueue().length,
      revision: s.revision + 1
    }));
    if (manual) {
      if (res.ok) showToast('✅ تمت المزامنة مع السيستم والمتجر بنجاح', 'success');
      else showToast(res.error || 'لا يوجد اتصال حالياً — تم حفظ العمليات محلياً', 'warning');
    }
  }, [showToast]);

  useEffect(() => {
    if (!session?.token) return;
    triggerSync(false);
    const interval = setInterval(() => triggerSync(false), 20000);
    const onOnline = () => triggerSync(false);
    const onOffline = () => setSyncState((s) => ({ ...s, online: false }));
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      clearInterval(interval);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, [session?.token, triggerSync]);

  if (!session?.token) {
    return (
      <LoginScreen
        onLoggedIn={(sess) => {
          saveSession(sess);
          setSession(sess);
        }}
      />
    );
  }

  const branches = getTable('branches');
  const settings = getSettings();
  const currency = settings.currency || 'EGP';

  const handleNavigate = (targetTab, opts = {}) => {
    if (targetTab === 'inventory' && opts.openAdd) {
      setOpenAddOnInventory(true);
    }
    setTab(targetTab);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleLocalChange = () => {
    setSyncState((s) => ({ ...s, pending: getQueue().length, revision: s.revision + 1 }));
    triggerSync(false);
  };

  const handleLogout = async () => {
    if (!window.confirm('هل تريد تسجيل الخروج؟')) return;
    await mobileLogout(session.token);
    clearAllLocalData();
    setSession(null);
  };

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      {/* Sticky Top Header */}
      <header className="sticky top-0 z-30 bg-blue-700 text-white px-4 py-3 shadow-md pt-safe">
        <div className="max-w-lg mx-auto flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-white/15 flex items-center justify-center font-black text-base">Z</div>
            <div className="min-w-0">
              <div className="font-black text-sm truncate">{settings.company_name || 'Ziko System'}</div>
              <select
                value={branchId}
                onChange={(e) => {
                  const id = Number(e.target.value);
                  setBranchId(id);
                  setStoredBranchId(id);
                }}
                className="bg-transparent text-[11px] font-bold text-blue-100 focus:outline-none"
              >
                {branches.length > 0 ? (
                  branches.map((b) => <option key={b.id} value={b.id} className="text-slate-900">🏪 فرع {b.name}</option>)
                ) : (
                  <option value={1} className="text-slate-900">🏪 الفرع الرئيسي</option>
                )}
              </select>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              onClick={() => triggerSync(true)}
              className="px-2.5 py-1.5 rounded-xl bg-white/15 active:bg-white/25 text-[11px] font-bold flex items-center gap-1.5"
              title="مزامنة الآن"
            >
              <span className={`w-2 h-2 rounded-full ${syncState.syncing ? 'bg-blue-200 animate-pulse' : syncState.pending > 0 ? 'bg-amber-400' : syncState.online ? 'bg-emerald-400' : 'bg-rose-400'}`} />
              {syncState.syncing ? 'جاري...' : syncState.pending > 0 ? `${syncState.pending} معلق` : 'متزامن'}
            </button>
            <button
              onClick={handleLogout}
              className="w-8 h-8 rounded-xl bg-white/10 active:bg-white/20 flex items-center justify-center text-sm"
              title="تسجيل الخروج"
            >
              ⏻
            </button>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 w-full max-w-lg mx-auto px-3.5 py-4 pb-24">
        {tab === 'dashboard' && (
          <DashboardTab
            branchId={branchId}
            currency={currency}
            syncState={syncState}
            onNavigate={handleNavigate}
            onSyncNow={() => triggerSync(true)}
          />
        )}
        {tab === 'purchase' && (
          <PurchaseTab
            branchId={branchId}
            user={session.user}
            currency={currency}
            onSaved={() => {
              handleLocalChange();
              setTab('dashboard');
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
            onToast={showToast}
          />
        )}
        {tab === 'inventory' && (
          <InventoryTab
            branchId={branchId}
            currency={currency}
            revision={syncState.revision}
            onChanged={handleLocalChange}
            onToast={showToast}
            autoOpenAdd={openAddOnInventory}
            onConsumedAutoOpen={() => setOpenAddOnInventory(false)}
          />
        )}
        {tab === 'contacts' && (
          <ContactsTab
            branchId={branchId}
            user={session.user}
            currency={currency}
            revision={syncState.revision}
            onChanged={handleLocalChange}
            onToast={showToast}
          />
        )}
        {tab === 'reports' && (
          <ReportsTab
            branchId={branchId}
            currency={currency}
            revision={syncState.revision}
          />
        )}
      </main>

      {/* Bottom Tab Bar */}
      <nav className="fixed bottom-0 left-0 right-0 z-30 bg-white border-t border-slate-200 pb-safe shadow-[0_-2px_12px_rgba(15,23,42,0.06)]">
        <div className="max-w-lg mx-auto grid grid-cols-5">
          {TABS.map((t) => {
            const active = tab === t.id;
            return (
              <button
                key={t.id}
                onClick={() => setTab(t.id)}
                className={`py-2.5 flex flex-col items-center justify-center gap-0.5 transition-colors ${
                  active ? 'text-blue-700' : 'text-slate-400'
                }`}
              >
                <span className="text-xl leading-none">{t.icon}</span>
                <span className={`text-[10px] ${active ? 'font-black' : 'font-semibold'}`}>{t.label}</span>
              </button>
            );
          })}
        </div>
      </nav>

      {/* Toast Notification */}
      {toast && (
        <div className="fixed top-16 left-1/2 -translate-x-1/2 z-[120] w-[92%] max-w-sm">
          <div className={`px-4 py-2.5 rounded-2xl shadow-xl text-xs font-extrabold text-center text-white ${
            toast.type === 'success' ? 'bg-emerald-600' : toast.type === 'warning' ? 'bg-amber-600' : toast.type === 'error' ? 'bg-rose-600' : 'bg-slate-900'
          }`}>
            {toast.message}
          </div>
        </div>
      )}
    </div>
  );
}
