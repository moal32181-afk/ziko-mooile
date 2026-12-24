const SUPABASE_URL = (import.meta.env.VITE_SUPABASE_URL || '').replace(/\/+$/, '');
const SUPABASE_ANON_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY || '';
const SUPABASE_BUCKET = import.meta.env.VITE_SUPABASE_BUCKET || 'product-images';

function buildHeaders(extra = {}) {
  const headers = {
    apikey: SUPABASE_ANON_KEY,
    ...extra
  };
  if (SUPABASE_ANON_KEY && !SUPABASE_ANON_KEY.startsWith('sb_')) {
    headers.Authorization = `Bearer ${SUPABASE_ANON_KEY}`;
  }
  return headers;
}

export function isSupabaseConfigured() {
  return Boolean(SUPABASE_URL && SUPABASE_ANON_KEY && !SUPABASE_URL.includes('YOUR_PROJECT'));
}

async function callRpc(fnName, body = {}) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${fnName}`, {
    method: 'POST',
    headers: buildHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(body)
  });
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch (_) {}
  if (!res.ok) {
    const err = new Error((json && (json.message || json.error)) || `HTTP ${res.status}`);
    err.status = res.status;
    err.code = json?.code;
    throw err;
  }
  return json;
}

export async function mobileLogin(username, password) {
  return await callRpc('mobile_login', {
    p_username: username,
    p_password: password
  });
}

export async function mobileLogout(token) {
  if (!token) return;
  return await callRpc('mobile_logout', { p_token: token }).catch(() => {});
}

export async function mobilePull(token, since = null) {
  return await callRpc('mobile_pull', {
    p_token: token,
    p_since: since || null
  });
}

export async function mobilePushBatch(token, ops) {
  return await callRpc('mobile_push_batch', {
    p_token: token,
    p_ops: ops
  });
}

export async function uploadMobileWebP(blob, itemId) {
  const rand = Math.random().toString(36).slice(2, 7);
  const fileName = `mob_${itemId || 'new'}_${Date.now()}_${rand}.webp`;
  const objectPath = `items/${fileName}`;

  const res = await fetch(`${SUPABASE_URL}/storage/v1/object/${SUPABASE_BUCKET}/${objectPath}`, {
    method: 'POST',
    headers: buildHeaders({
      'Content-Type': 'image/webp',
      'x-upsert': 'true'
    }),
    body: blob
  });

  if (!res.ok) {
    const errTxt = await res.text().catch(() => '');
    throw new Error(`فشل رفع الصورة (${res.status}): ${errTxt.slice(0, 80)}`);
  }

  return `${SUPABASE_URL}/storage/v1/object/public/${SUPABASE_BUCKET}/${objectPath}`;
}
