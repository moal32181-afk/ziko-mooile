import React, { useState } from 'react';
import { mobileLogin, isSupabaseConfigured } from '../lib/supabase.js';

export default function LoginScreen({ onLoggedIn }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    if (!isSupabaseConfigured()) {
      setError('إعدادات Supabase غير مكتملة في ملف .env');
      return;
    }
    if (!username.trim() || !password) {
      setError('أدخل اسم المستخدم وكلمة المرور');
      return;
    }
    setLoading(true);
    try {
      const res = await mobileLogin(username.trim(), password);
      if (!res || !res.ok) {
        setError(res?.error || 'اسم المستخدم أو كلمة المرور غير صحيحة');
        return;
      }
      onLoggedIn({ token: res.token, user: res.user });
    } catch (err) {
      setError(
        err.status === 404
          ? 'لم يتم تنفيذ ملف supabase_mobile_schema.sql في Supabase بعد'
          : 'تعذر الاتصال بالسيرفر — تأكد من الإنترنت'
      );
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-gradient-to-br from-blue-700 via-blue-800 to-slate-900 flex items-center justify-center p-5">
      <div className="w-full max-w-sm bg-white rounded-3xl shadow-2xl p-6 space-y-5">
        <div className="text-center space-y-2">
          <div className="w-16 h-16 mx-auto rounded-2xl bg-blue-600 text-white flex items-center justify-center text-3xl font-black shadow-lg shadow-blue-600/30">
            Z
          </div>
          <h1 className="text-2xl font-black text-slate-900">Ziko System Mobile</h1>
          <p className="text-sm text-slate-500 font-medium">
            سجّل الدخول بنفس اسم المستخدم وكلمة المرور الخاصة بالسيستم
          </p>
        </div>

        {error && (
          <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-bold leading-relaxed">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1.5">اسم المستخدم</label>
            <input
              type="text"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="admin"
              autoComplete="username"
              className="w-full rounded-xl border border-slate-300 px-4 py-3 font-bold focus:outline-none focus:ring-2 focus:ring-blue-500"
              dir="ltr"
            />
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1.5">كلمة المرور</label>
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••"
              autoComplete="current-password"
              className="w-full rounded-xl border border-slate-300 px-4 py-3 font-bold focus:outline-none focus:ring-2 focus:ring-blue-500"
              dir="ltr"
            />
          </div>

          <button
            type="submit"
            disabled={loading}
            className="w-full py-3.5 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:bg-blue-400 text-white font-extrabold text-base shadow-lg shadow-blue-600/25 transition-all"
          >
            {loading ? 'جاري تسجيل الدخول...' : 'دخول إلى السيستم'}
          </button>
        </form>

        <div className="text-center text-[11px] text-slate-400 font-semibold pt-2 border-t border-slate-100">
          🔒 اتصال مشفر — بيانات المحل محمية بالكامل عن المتجر العام
        </div>
      </div>
    </div>
  );
}
