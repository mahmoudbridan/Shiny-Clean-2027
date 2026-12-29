/**
 * SHINY CLEAN — API Client
 * Keeps session Bearer token in JS memory ONLY (never localStorage/sessionStorage).
 */

let memoryToken = '';
let onUnauthorized = null;

export function setAuthToken(token) {
  memoryToken = token || '';
}

export function getAuthToken() {
  return memoryToken;
}

export function setUnauthorizedHandler(fn) {
  onUnauthorized = fn;
}

export async function apiFetch(path, options = {}) {
  const headers = { ...(options.headers || {}) };
  if (memoryToken) {
    headers.Authorization = `Bearer ${memoryToken}`;
  }
  let body = options.body;
  if (body && typeof body === 'object' && !(body instanceof FormData)) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(body);
  }
  const res = await fetch(path, {
    method: options.method || 'GET',
    headers,
    body,
  });

  if (res.status === 401 && path !== '/api/auth/login' && path !== '/api/auth/setup') {
    memoryToken = '';
    if (onUnauthorized) onUnauthorized();
    const err = await res.json().catch(() => ({ error: 'انتهت الجلسة، يرجى تسجيل الدخول.' }));
    throw new Error(err.error || 'انتهت الجلسة، يرجى تسجيل الدخول.');
  }

  const contentType = res.headers.get('content-type') || '';
  if (!res.ok) {
    if (contentType.includes('application/json')) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data.error || `خطأ في الخادم (${res.status})`);
    }
    throw new Error(`خطأ في الخادم (${res.status})`);
  }

  if (contentType.includes('application/json')) {
    return res.json();
  }
  return res.text();
}

export async function downloadProtectedFile(path, filename) {
  const headers = {};
  if (memoryToken) headers.Authorization = `Bearer ${memoryToken}`;
  const res = await fetch(path, { headers });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: 'تعذر تحميل الملف.' }));
    throw new Error(err.error || 'تعذر تحميل الملف.');
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
