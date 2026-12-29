/**
 * SHINY CLEAN — Main SPA Shell, Auth/Setup Gate, Auto-Lock & USB Barcode Wedge Listener
 */

import { apiFetch, setAuthToken, setUnauthorizedHandler } from './api.js';
import { closeAllModals, esc, toast } from './utils.js';
import { renderImportExport, renderMessages, renderSettings } from './views-admin.js';
import { renderCustomers, renderExpenses, renderReports, renderTreasury } from './views-finance.js';
import { openInvoiceDetailModal, renderDashboard, renderInvoices, renderNewInvoice } from './views-ops.js';

const appRoot = document.getElementById('app');

const NAV_ITEMS = [
  { key: 'dashboard', label: 'الرئيسية', section: 'ops', roles: ['manager', 'receptionist'] },
  { key: 'new_invoice', label: 'فاتورة جديدة', section: 'ops', roles: ['manager', 'receptionist'] },
  { key: 'invoices', label: 'تتبع الفواتير', section: 'ops', roles: ['manager', 'receptionist'] },
  { key: 'customers', label: 'العملاء والمحفظة', section: 'ops', roles: ['manager', 'receptionist'] },
  { key: 'messages', label: 'رسائل العملاء', section: 'ops', roles: ['manager', 'receptionist'] },
  { key: 'expenses', label: 'المصروفات والمرتبات', section: 'fin', roles: ['manager', 'receptionist'] },
  { key: 'treasury', label: 'الخزينة وإقفال اليوم', section: 'fin', roles: ['manager', 'receptionist'] },
  { key: 'reports', label: 'التقارير والمؤشرات', section: 'fin', roles: ['manager'] },
  { key: 'import_export', label: 'الاستيراد والنسخ', section: 'adm', roles: ['manager'] },
  { key: 'settings', label: 'الإعدادات والمستخدمون', section: 'adm', roles: ['manager'] },
];

const VIEW_TITLES = Object.fromEntries(NAV_ITEMS.map((i) => [i.key, i.label]));

const state = {
  authMeta: null,
  user: null,
  catalog: null,
  today: new Date().toISOString().slice(0, 10),
  view: 'dashboard',
  lastActivity: Date.now(),
  lockTimer: null,
};

setUnauthorizedHandler(() => {
  state.user = null;
  state.catalog = null;
  stopLockTimer();
  renderAuthScreen();
});

function startLockTimer() {
  stopLockTimer();
  state.lastActivity = Date.now();
  state.lockTimer = setInterval(() => {
    if (!state.user) return;
    const mins = Math.max(1, Number(state.catalog?.settings?.auto_lock_minutes) || 15);
    if (Date.now() - state.lastActivity > mins * 60000) {
      logout('تم قفل المنظومة تلقائياً بسبب عدم النشاط.');
    }
  }, 15000);
}

function stopLockTimer() {
  if (state.lockTimer) {
    clearInterval(state.lockTimer);
    state.lockTimer = null;
  }
}

['pointerdown', 'keydown', 'scroll'].forEach((ev) => {
  window.addEventListener(ev, () => { state.lastActivity = Date.now(); }, { passive: true });
});

// USB Barcode Scanner (keyboard-wedge) global detector
let scanBuffer = '';
let lastKeyTime = 0;
window.addEventListener('keydown', (e) => {
  if (!state.user) return;
  const tag = (e.target?.tagName || '').toLowerCase();
  if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
  const now = Date.now();
  if (now - lastKeyTime > 80) scanBuffer = '';
  lastKeyTime = now;
  if (e.key === 'Enter' && scanBuffer.length >= 4) {
    const code = scanBuffer.trim();
    scanBuffer = '';
    openInvoiceDetailModal(buildCtx(), code);
  } else if (e.key.length === 1 && /[A-Za-z0-9-]/.test(e.key)) {
    scanBuffer += e.key;
  }
});

async function logout(message = '') {
  try {
    await apiFetch('/api/auth/logout', { method: 'POST' });
  } catch {
    // ignore
  }
  setAuthToken('');
  state.user = null;
  state.catalog = null;
  stopLockTimer();
  closeAllModals();
  if (message) toast(message, 'warn');
  await boot();
}

function buildCtx() {
  return {
    get user() { return state.user; },
    get catalog() { return state.catalog; },
    get today() { return state.today; },
    navigate(view, params = {}) {
      state.view = view;
      renderShell(params);
    },
    async reloadCatalog() {
      const bootData = await apiFetch('/api/bootstrap');
      state.catalog = bootData.catalog;
      state.today = bootData.today;
      state.user = bootData.user;
      document.title = `${state.catalog.settings.business_name || 'SHINY CLEAN'} - إدارة المغسلة`;
    },
  };
}

function renderBrandMark(meta, cls) {
  if (meta?.logo_data_url) {
    return `<div class="${cls}"><img src="${esc(meta.logo_data_url)}" alt="${esc(meta.business_name || 'SHINY CLEAN')}" /></div>`;
  }
  return `<div class="${cls}">SC</div>`;
}

function renderAuthScreen() {
  const needsSetup = Boolean(state.authMeta?.needs_setup);
  const bName = state.authMeta?.business_name || 'SHINY CLEAN';

  appRoot.innerHTML = `
    <div class="auth-page">
      <div class="auth-card">
        <div class="auth-brand">
          ${renderBrandMark(state.authMeta, 'auth-logo-mark')}
          <h1>${esc(bName)}</h1>
          <p>${needsSetup ? 'التشغيل الأول: أنشئ حساب المدير لبدء العمل' : 'سجّل الدخول باسم المستخدم والرمز السري'}</p>
        </div>

        <form id="auth-form" style="display:flex;flex-direction:column;gap:14px;">
          <div class="field">
            <label>اسم المستخدم</label>
            <input class="input mono" name="username" required autocomplete="username" placeholder="${needsSetup ? 'admin' : 'اسم المستخدم'}" autofocus />
          </div>
          ${needsSetup ? `
            <div class="field">
              <label>الاسم المعروض</label>
              <input class="input" name="display_name" required placeholder="مدير المغسلة" />
            </div>
          ` : ''}
          <div class="field">
            <label>الرمز السري${needsSetup ? ' (4 خانات على الأقل)' : ''}</label>
            <input class="input mono" type="password" name="password" required minlength="4" autocomplete="${needsSetup ? 'new-password' : 'current-password'}" />
          </div>
          <div id="auth-err" style="display:none;" class="notice danger"></div>
          <button type="submit" class="btn btn-primary btn-lg" style="width:100%;margin-top:4px;">
            ${needsSetup ? 'إنشاء حساب المدير والدخول' : 'دخول إلى المنظومة'}
          </button>
        </form>
      </div>
    </div>
  `;

  appRoot.querySelector('#auth-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const errEl = appRoot.querySelector('#auth-err');
    errEl.style.display = 'none';
    const fd = new FormData(e.target);
    try {
      const endpoint = needsSetup ? '/api/auth/setup' : '/api/auth/login';
      const data = await apiFetch(endpoint, {
        method: 'POST',
        body: {
          username: fd.get('username'),
          display_name: fd.get('display_name') || '',
          password: fd.get('password'),
        },
      });
      setAuthToken(data.token);
      state.user = data.user;
      const bootData = await apiFetch('/api/bootstrap');
      state.catalog = bootData.catalog;
      state.today = bootData.today;
      state.authMeta = { needs_setup: false, business_name: state.catalog.settings.business_name, logo_data_url: state.catalog.settings.logo_data_url };
      document.title = `${state.catalog.settings.business_name || 'SHINY CLEAN'} - إدارة المغسلة`;
      state.view = 'dashboard';
      startLockTimer();
      renderShell();
    } catch (err) {
      errEl.textContent = err.message;
      errEl.style.display = 'block';
    }
  });
}

function renderShell(params = {}) {
  const ctx = buildCtx();
  const isManager = state.user.role === 'manager';
  const bName = state.catalog.settings.business_name || 'SHINY CLEAN';
  const visibleNav = NAV_ITEMS.filter((i) => i.roles.includes(state.user.role));

  if (!visibleNav.some((i) => i.key === state.view)) {
    state.view = 'dashboard';
  }

  const navGroup = (sec, title) => {
    const items = visibleNav.filter((i) => i.section === sec);
    if (!items.length) return '';
    return `
      <div class="nav-section-label">${esc(title)}</div>
      ${items
        .map(
          (i) => `<button type="button" class="nav-link ${state.view === i.key ? 'active' : ''}" data-nav="${i.key}">${esc(i.label === 'المصروفات والمرتبات' && !isManager ? 'المصروفات' : i.label)}</button>`
        )
        .join('')}
    `;
  };

  appRoot.innerHTML = `
    <div class="shell">
      <aside class="sidebar" id="sidebar">
        <div class="sidebar-brand">
          ${renderBrandMark(state.catalog.settings, 'sidebar-logo')}
          <span class="sidebar-brand-name">${esc(bName)}</span>
        </div>
        <nav class="sidebar-nav">
          ${navGroup('ops', 'العمليات اليومية')}
          ${navGroup('fin', 'المالية')}
          ${navGroup('adm', 'الإدارة')}
        </nav>
        <div class="sidebar-footer">
          <div class="user-meta">
            <strong>${esc(state.user.display_name)}</strong>
            <span>${isManager ? 'المدير' : 'موظف استقبال'} · ${esc(state.today)}</span>
          </div>
          <button type="button" class="btn btn-sm" id="btn-logout">قفل وخروج</button>
        </div>
      </aside>

      <div class="main-area">
        <header class="topbar">
          <div class="topbar-title-group">
            <button type="button" class="mobile-menu-btn" id="btn-menu" aria-label="القائمة">☰</button>
            <h1 class="topbar-title">${esc(VIEW_TITLES[state.view] || bName)}</h1>
          </div>
          <div class="topbar-actions">
            <input type="text" class="barcode-quick-input mono" id="global-barcode-input" placeholder="امسح رمز QR / رقم فاتورة..." />
            <button type="button" class="btn btn-sm btn-primary" data-quick-new>فاتورة جديدة</button>
          </div>
        </header>
        <main class="content" id="view-root"></main>
      </div>
    </div>
  `;

  const sidebar = appRoot.querySelector('#sidebar');
  appRoot.querySelector('#btn-menu').addEventListener('click', () => sidebar.classList.toggle('open'));
  appRoot.querySelector('#btn-logout').addEventListener('click', () => logout());
  appRoot.querySelector('[data-quick-new]').addEventListener('click', () => ctx.navigate('new_invoice'));

  appRoot.querySelectorAll('[data-nav]').forEach((btn) => {
    btn.addEventListener('click', () => {
      sidebar.classList.remove('open');
      ctx.navigate(btn.dataset.nav);
    });
  });

  const barcodeInp = appRoot.querySelector('#global-barcode-input');
  barcodeInp.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && barcodeInp.value.trim()) {
      const code = barcodeInp.value.trim();
      barcodeInp.value = '';
      openInvoiceDetailModal(ctx, code);
    }
  });

  const viewRoot = appRoot.querySelector('#view-root');
  switch (state.view) {
    case 'dashboard': renderDashboard(viewRoot, ctx); break;
    case 'new_invoice': renderNewInvoice(viewRoot, ctx); break;
    case 'invoices': renderInvoices(viewRoot, ctx, params); break;
    case 'customers': renderCustomers(viewRoot, ctx); break;
    case 'messages': renderMessages(viewRoot, ctx); break;
    case 'expenses': renderExpenses(viewRoot, ctx); break;
    case 'treasury': renderTreasury(viewRoot, ctx); break;
    case 'reports': renderReports(viewRoot, ctx); break;
    case 'import_export': renderImportExport(viewRoot, ctx); break;
    case 'settings': renderSettings(viewRoot, ctx); break;
    default: renderDashboard(viewRoot, ctx);
  }
}

async function boot() {
  try {
    state.authMeta = await apiFetch('/api/auth/status');
    renderAuthScreen();
  } catch (err) {
    appRoot.innerHTML = `<div class="auth-page"><div class="auth-card"><div class="notice danger">تعذر الاتصال بخادم المنظومة: ${esc(err.message)}</div><button type="button" id="retry-boot-btn" class="btn btn-primary" style="width:100%;">إعادة المحاولة</button></div></div>`;
    appRoot.querySelector('#retry-boot-btn')?.addEventListener('click', () => window.location.reload());
  }
}

boot();
