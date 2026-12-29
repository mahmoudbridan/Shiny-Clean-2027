/**
 * SHINY CLEAN — Admin Views: Messages/WhatsApp, CSV Import/Export & Backup, Settings/Users/Audit
 */

import { apiFetch, downloadProtectedFile } from './api.js';
import {
  confirmDialog,
  esc,
  fmtDateTime,
  fmtMoney,
  fmtMoneyInput,
  ITEM_TYPE_MAP,
  ITEM_TYPES,
  TIER_MAP,
  toast,
} from './utils.js';

/* ================= MESSAGES & WHATSAPP ================= */

export async function renderMessages(container, ctx) {
  let statusFilter = '';
  async function load() {
    container.innerHTML = `
      <div class="page-lead">
        <div>
          <h2>رسائل العملاء (محاكاة محلية + واتساب مباشر)</h2>
          <p>تُسجّل الإشعارات تلقائياً عند اعتماد القياس والجاهزية والتسليم، مع زر فتح واتساب مباشر لإرسال الرسالة الجاهزة بضغطة واحدة.</p>
        </div>
      </div>
      <div class="panel">
        <div class="filter-bar">
          <div class="segmented" id="msg-tabs">
            <button type="button" class="seg-btn ${!statusFilter ? 'active' : ''}" data-st="">الكل</button>
            <button type="button" class="seg-btn ${statusFilter === 'simulated' ? 'active' : ''}" data-st="simulated">محاكاة</button>
            <button type="button" class="seg-btn ${statusFilter === 'sent' ? 'active' : ''}" data-st="sent">مُرسلة</button>
            <button type="button" class="seg-btn ${statusFilter === 'failed' ? 'active' : ''}" data-st="failed">فشلت</button>
          </div>
        </div>
        <div id="msg-table">جاري التحميل...</div>
      </div>
    `;
    container.querySelectorAll('#msg-tabs .seg-btn').forEach((b) => {
      b.addEventListener('click', () => { statusFilter = b.dataset.st; load(); });
    });

    const box = container.querySelector('#msg-table');
    const list = await apiFetch(`/api/messages${statusFilter ? `?status=${statusFilter}` : ''}`);
    if (list.length === 0) {
      box.innerHTML = `<div class="empty-state"><h3>لا توجد رسائل في السجل</h3><p>عند تحويل أي فاتورة إلى «جاهزة» أو «تم التسليم» ستظهر الرسالة هنا تلقائياً.</p></div>`;
      return;
    }
    box.innerHTML = `
      <div class="table-wrap"><table class="data-table">
        <thead><tr><th>الوقت</th><th>الفاتورة</th><th>العميل</th><th>الحالة</th><th>نص الرسالة</th><th>إجراءات</th></tr></thead>
        <tbody>
          ${list
            .map(
              (m) => `
            <tr>
              <td>${esc(fmtDateTime(m.created_at))}</td>
              <td class="mono">${esc(m.invoice_number || '—')}</td>
              <td>${esc(m.customer_name || '')}<div class="mono" style="font-size:11.5px;color:var(--ink-muted);">${esc(m.phone)}</div></td>
              <td><span class="status-text ${m.status === 'sent' ? 'status-ready' : m.status === 'failed' ? 'status-cancelled' : 'status-washing'}">${m.status === 'sent' ? 'مُرسلة' : m.status === 'failed' ? 'فشلت' : 'محاكاة'}</span></td>
              <td style="max-width:340px;font-size:12.5px;white-space:pre-line;">${esc(m.body)}</td>
              <td class="btn-row">
                ${m.whatsapp_url ? `<a class="btn btn-sm btn-primary" href="${esc(m.whatsapp_url)}" target="_blank" rel="noopener noreferrer" data-wa-mark="${m.id}">واتساب</a>` : ''}
                ${m.status !== 'sent' ? `<button type="button" class="btn btn-sm" data-mark-sent="${m.id}">تأكيد الإرسال</button>` : ''}
              </td>
            </tr>
          `
            )
            .join('')}
        </tbody>
      </table></div>
    `;
    box.querySelectorAll('[data-mark-sent]').forEach((b) => {
      b.addEventListener('click', async () => {
        await apiFetch(`/api/messages/${b.dataset.markSent}`, { method: 'PUT', body: { status: 'sent', channel: 'whatsapp_link' } });
        toast('تم تحديث حالة الرسالة إلى مُرسلة.', 'success');
        load();
      });
    });
    box.querySelectorAll('[data-wa-mark]').forEach((a) => {
      a.addEventListener('click', () => {
        apiFetch(`/api/messages/${a.dataset.waMark}`, { method: 'PUT', body: { status: 'sent', channel: 'whatsapp_link' } }).catch(() => {});
      });
    });
  }
  load();
}

/* ================= CSV IMPORT/EXPORT & JSON BACKUP ================= */

export async function renderImportExport(container, ctx) {
  let previewData = null;
  let selectedRefs = new Set();
  let duplicateActions = new Map();

  function normalizePreviewData(raw) {
    if (!raw || !Array.isArray(raw.invoices)) return raw;
    const isStaleServer = typeof raw.ready_count !== 'number' || typeof raw.duplicate_count !== 'number';
    const invoices = raw.invoices.map((inv) => {
      const isDuplicate = Boolean(inv.is_duplicate);
      const missingCustomer = typeof inv.missing_customer === 'boolean'
        ? inv.missing_customer
        : (!isDuplicate && !inv.customer_exists && (!inv.customer_name || !inv.customer_phone));
      const canImport = typeof inv.can_import === 'boolean'
        ? inv.can_import
        : (!isDuplicate && !missingCustomer);
      const canSelect = typeof inv.can_select === 'boolean'
        ? inv.can_select
        : (isDuplicate || canImport);
      return {
        ...inv,
        is_duplicate: isDuplicate,
        missing_customer: missingCustomer,
        can_import: canImport,
        can_select: canSelect,
      };
    });
    return {
      ...raw,
      is_stale_server: isStaleServer,
      invoices,
      errors: Array.isArray(raw.errors) ? raw.errors : [],
    };
  }

  function getSelectedInvoices() {
    if (!previewData) return [];
    return previewData.invoices
      .filter((inv) => (inv.can_select ?? inv.can_import) && selectedRefs.has(inv.invoice_ref))
      .map((inv) => ({
        ...inv,
        duplicate_action: inv.is_duplicate ? (duplicateActions.get(inv.invoice_ref) || 'copy') : 'skip',
      }));
  }

  function syncSelectionUi() {
    const chosen = getSelectedInvoices();
    const saveBtn = container.querySelector('#btn-commit-csv');
    if (saveBtn) {
      saveBtn.textContent = `حفظ الفواتير المختارة (${chosen.length})`;
      saveBtn.disabled = chosen.length === 0 || (previewData?.errors?.length || 0) > 0;
    }
    const countLabel = container.querySelector('#csv-selected-count');
    if (countLabel) countLabel.textContent = String(chosen.length);
  }

  async function render() {
    const backups = await apiFetch('/api/backup/list').catch(() => []);
    container.innerHTML = `
      <div class="page-lead">
        <div>
          <h2>الاستيراد والتصدير والنسخ الاحتياطي</h2>
          <p>تبادل ملفات CSV بترميز UTF-8 متوافق مع Excel، ونسخة احتياطية كاملة بصيغة JSON واستعادتها.</p>
        </div>
      </div>

      <div class="form-grid">
        <div class="panel">
          <h3 class="panel-title" style="margin-bottom:10px;">تصدير البيانات (CSV UTF-8)</h3>
          <p class="panel-subtitle" style="margin-bottom:14px;">تُصدّر بترميز BOM لتفتح مباشرة بالعربية في Excel دون تشويه الأحرف.</p>
          <div class="btn-row">
            <button type="button" class="btn btn-cyan" data-exp="invoices">الفواتير</button>
            <button type="button" class="btn btn-cyan" data-exp="customers">العملاء</button>
            <button type="button" class="btn btn-cyan" data-exp="expenses">المصروفات</button>
            <button type="button" class="btn btn-cyan" data-exp="treasury">الخزينة الرئيسية</button>
          </div>
        </div>

        <div class="panel">
          <h3 class="panel-title" style="margin-bottom:10px;">النسخ الاحتياطي والاستعادة (JSON)</h3>
          <div class="btn-row" style="margin-bottom:12px;">
            <button type="button" class="btn btn-primary" id="btn-dl-backup">تحميل نسخة احتياطية كاملة</button>
            <label class="btn" style="cursor:pointer;">
              استعادة نسخة JSON
              <input type="file" id="inp-restore-file" accept=".json" style="display:none;" />
            </label>
          </div>
          <div style="font-size:12.5px;color:var(--ink-secondary);">
            <strong>النسخ التلقائية المحفوظة على الخادم:</strong>
            ${backups.length ? `<ul style="margin:6px 0 0;padding-right:18px;">${backups.slice(0, 5).map((b) => `<li class="mono">${esc(b.name)} (${Math.round(b.size / 1024)} KB)</li>`).join('')}</ul>` : '<div>لا توجد نسخ محفوظة بعد.</div>'}
          </div>
        </div>
      </div>

      <div class="panel section-gap">
        <div class="panel-header">
          <div>
            <h3 class="panel-title">استيراد الفواتير جملة (سطر لكل سجادة)</h3>
            <p class="panel-subtitle">الأعمدة: رقم فاتورة السجاد، ترقيم السجاد، الطول (م)، العرض (م)، الاسم، الهاتف، كود زبون المغسلة، التصنيف</p>
          </div>
          <button type="button" class="btn btn-sm" id="btn-sample-csv">تحميل قالب CSV</button>
        </div>
        <div class="field" style="margin-bottom:12px;">
          <label>اختر ملف CSV أو الصق محتواه مباشرة</label>
          <input type="file" id="inp-csv-file" accept=".csv,.txt" style="margin-bottom:8px;" />
          <textarea class="textarea mono" id="txt-csv-bulk" style="min-height:110px;direction:ltr;text-align:left;" placeholder="رقم الفاتورة,ترقيم السجاد,الطول,العرض,الاسم,الهاتف,كود المغسلة,التصنيف"></textarea>
        </div>
        <div class="btn-row">
          <button type="button" class="btn btn-cyan" id="btn-preview-csv">معاينة وتحقق قبل الحفظ</button>
          ${previewData && previewData.invoices.some((i) => i.can_select ?? i.can_import) ? `<button type="button" class="btn btn-primary" id="btn-commit-csv" ${getSelectedInvoices().length === 0 || previewData.errors.length > 0 ? 'disabled' : ''}>حفظ الفواتير المختارة (${getSelectedInvoices().length})</button>` : ''}
        </div>
        <div id="csv-preview-area" style="margin-top:16px;">
          ${renderPreview(previewData)}
        </div>
      </div>
    `;

    container.querySelectorAll('[data-exp]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const type = btn.dataset.exp;
        downloadProtectedFile(`/api/export/${type}`, `shiny-clean-${type}-${ctx.today}.csv`).catch((e) => toast(e.message, 'error'));
      });
    });

    container.querySelector('#btn-dl-backup').addEventListener('click', async () => {
      try {
        await downloadProtectedFile('/api/backup/json', `shiny-clean-backup-${ctx.today}.json`);
        toast('تم تحميل النسخة الاحتياطية الكاملة.', 'success');
        render();
      } catch (err) { toast(err.message, 'error'); }
    });

    container.querySelector('#inp-restore-file').addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      const text = await file.text();
      confirmDialog({
        title: 'تأكيد استعادة النسخة الاحتياطية',
        message: 'سيتم استبدال جميع البيانات الحالية بمحتوى ملف النسخة الاحتياطية. هل أنت متأكد؟',
        confirmLabel: 'نعم، استعادة الآن',
        danger: true,
        async onConfirm() {
          try {
            const parsed = JSON.parse(text);
            await apiFetch('/api/backup/restore', { method: 'POST', body: parsed });
            toast('تمت استعادة النسخة الاحتياطية بنجاح.', 'success');
            await ctx.reloadCatalog();
            render();
          } catch (err) { toast(err.message, 'error'); }
        },
      });
    });

    container.querySelector('#btn-sample-csv').addEventListener('click', () => {
      const sample = '\uFEFFرقم الفاتورة,ترقيم السجاد,الطول,العرض,الاسم,الهاتف,كود المغسلة,التصنيف\r\n1001,1,2.5,3.5,سالم محمد,0912345678,,عادي\r\n1001,2,2,3,سالم محمد,0912345678,,حرير\r\n';
      const blob = new Blob([sample], { type: 'text/csv;charset=utf-8' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'shiny-clean-bulk-template.csv';
      a.click();
    });

    container.querySelector('#inp-csv-file').addEventListener('change', async (e) => {
      const f = e.target.files?.[0];
      if (!f) return;
      container.querySelector('#txt-csv-bulk').value = await f.text();
    });

    container.querySelector('#btn-preview-csv').addEventListener('click', async () => {
      const csvText = container.querySelector('#txt-csv-bulk').value.trim();
      if (!csvText) { toast('يرجى لصق بيانات CSV أو اختيار ملف أولاً.', 'warn'); return; }
      try {
        previewData = normalizePreviewData(
          await apiFetch('/api/import/invoices/preview', { method: 'POST', body: { csv_text: csvText } })
        );
        // Default: select new valid invoices only; duplicates stay unchecked unless user chooses them
        selectedRefs = new Set(previewData.invoices.filter((inv) => inv.can_import).map((inv) => inv.invoice_ref));
        duplicateActions = new Map(
          previewData.invoices.filter((inv) => inv.is_duplicate).map((inv) => [inv.invoice_ref, 'copy'])
        );
        const keepText = csvText;
        await render();
        container.querySelector('#txt-csv-bulk').value = keepText;
      } catch (err) { toast(err.message, 'error'); }
    });

    function rerenderPreviewOnly() {
      const area = container.querySelector('#csv-preview-area');
      if (area) area.innerHTML = renderPreview(previewData);
      bindPreviewEvents();
      syncSelectionUi();
    }

    function bindPreviewEvents() {
      container.querySelector('#btn-sel-new-csv')?.addEventListener('click', () => {
        if (!previewData) return;
        selectedRefs = new Set(previewData.invoices.filter((inv) => inv.can_import).map((inv) => inv.invoice_ref));
        rerenderPreviewOnly();
      });

      container.querySelector('#btn-sel-all-csv')?.addEventListener('click', () => {
        if (!previewData) return;
        selectedRefs = new Set(
          previewData.invoices.filter((inv) => inv.can_select ?? inv.can_import).map((inv) => inv.invoice_ref)
        );
        rerenderPreviewOnly();
      });

      container.querySelector('#btn-sel-none-csv')?.addEventListener('click', () => {
        selectedRefs.clear();
        rerenderPreviewOnly();
      });

      container.querySelectorAll('[data-csv-pick]').forEach((cb) => {
        cb.addEventListener('change', () => {
          const ref = cb.dataset.csvPick;
          if (cb.checked) selectedRefs.add(ref);
          else selectedRefs.delete(ref);
          rerenderPreviewOnly();
        });
      });

      container.querySelectorAll('[data-dup-action]').forEach((sel) => {
        sel.addEventListener('change', () => {
          duplicateActions.set(sel.dataset.dupAction, sel.value);
        });
      });
    }

    bindPreviewEvents();

    container.querySelector('#btn-commit-csv')?.addEventListener('click', async (e) => {
      const btn = e.currentTarget;
      const toCommit = getSelectedInvoices();
      if (!previewData || previewData.errors.length > 0 || toCommit.length === 0) return;
      btn.disabled = true;
      btn.textContent = 'جاري الحفظ...';
      try {
        const res = await apiFetch('/api/import/invoices/commit', { method: 'POST', body: { invoices: toCommit } });
        const parts = [];
        if (res.created_count > 0) parts.push(`تم حفظ ${res.created_count} فاتورة`);
        if (res.merged_count > 0) parts.push(`ودمج ${res.merged_count} مع فواتير سابقة`);
        if (res.skipped_count > 0) parts.push(`وتجاهل ${res.skipped_count} مكررة`);
        toast(parts.length ? `${parts.join(' ')}.` : 'لم يتم إجراء أي تغييرات.', 'success');
        previewData = null;
        selectedRefs.clear();
        duplicateActions.clear();
        const txt = container.querySelector('#txt-csv-bulk');
        if (txt) txt.value = '';
        const fileInp = container.querySelector('#inp-csv-file');
        if (fileInp) fileInp.value = '';
        render();
      } catch (err) {
        toast(err.message, 'error');
        syncSelectionUi();
      }
    });
  }

  function renderPreview(data) {
    if (!data) return '';
    const dupCount = data.invoices.filter((i) => i.is_duplicate).length;
    const readyCount = data.invoices.filter((i) => i.can_import).length;
    const selectableCount = data.invoices.filter((i) => i.can_select ?? i.can_import).length;
    const selectedCount = getSelectedInvoices().length;
    return `
      ${data.is_stale_server ? `<div class="notice warn"><div><strong>تنبيه مهم:</strong> الخادم الذي يعمل في الخلفية من نسخة قديمة (قبل التحديث). لتفعيل كشف التكرار والدمج وحفظ أرقام الفواتير بدقة، استبدل مجلد <code>src</code> وملف <code>server.mjs</code> ثم أغلق <code>node.exe</code> من مدير المهام وأعد فتح المنظومة.</div></div>` : ''}
      ${data.errors.length ? `<div class="notice danger"><div><strong>أخطاء تمنع الحفظ (أصلحها أولاً):</strong><ul style="margin:6px 0 0;padding-right:18px;">${data.errors.map((er) => `<li>${esc(er.message)}</li>`).join('')}</ul></div></div>` : ''}
      <div class="notice ${selectableCount > 0 ? 'info' : 'warn'}" style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;">
        <span>جديدة: <strong>${readyCount}</strong> · مكررة: <strong>${dupCount}</strong> · المختار للحفظ: <strong id="csv-selected-count">${selectedCount}</strong></span>
        ${selectableCount > 0 ? `
          <div class="btn-row">
            ${readyCount > 0 ? `<button type="button" class="btn btn-sm" id="btn-sel-new-csv">تحديد الجديدة فقط</button>` : ''}
            <button type="button" class="btn btn-sm" id="btn-sel-all-csv">تحديد الكل (شامل المكررة)</button>
            <button type="button" class="btn btn-sm" id="btn-sel-none-csv">إلغاء التحديد</button>
          </div>
        ` : ''}
      </div>
      <div class="table-wrap"><table class="data-table">
        <thead><tr><th style="width:44px;">اختيار</th><th>رقم الفاتورة</th><th>الحالة / الإجراء</th><th>العميل</th><th>الهاتف</th><th>كود المغسلة</th><th>عدد القطع</th><th>التصنيف التلقائي</th></tr></thead>
        <tbody>${data.invoices.map((inv) => {
          const canSelect = inv.can_select ?? inv.can_import;
          const isChecked = canSelect && selectedRefs.has(inv.invoice_ref);
          const dupAction = duplicateActions.get(inv.invoice_ref) || 'copy';
          let statusHtml = `<span class="status-text status-ready">جديدة</span>`;
          if (inv.is_duplicate) {
            statusHtml = isChecked
              ? `<div style="display:flex;flex-direction:column;gap:4px;">
                  <span class="status-warn">مكررة (${esc(inv.existing_invoice_number || inv.invoice_ref)})</span>
                  <select class="select" style="min-height:30px;padding:2px 8px;font-size:12px;min-width:170px;" data-dup-action="${esc(inv.invoice_ref)}">
                    <option value="copy" ${dupAction === 'copy' ? 'selected' : ''}>إضافة بترميز مكرر</option>
                    <option value="merge" ${dupAction === 'merge' ? 'selected' : ''}>دمج مع الفاتورة الموجودة</option>
                  </select>
                </div>`
              : `<span class="status-warn">مكررة (${esc(inv.existing_invoice_number || inv.invoice_ref)}) — لن تُضاف</span>`;
          } else if (inv.missing_customer) {
            statusHtml = `<span style="color:var(--danger);font-weight:700;">بيانات العميل ناقصة</span>`;
          }
          return `<tr style="${inv.is_duplicate && !isChecked ? 'opacity:0.72;' : ''}">
            <td>${canSelect
              ? `<input type="checkbox" data-csv-pick="${esc(inv.invoice_ref)}" ${isChecked ? 'checked' : ''} />`
              : `<input type="checkbox" disabled />`}</td>
            <td class="mono"><strong>${esc(inv.invoice_ref)}</strong></td>
            <td>${statusHtml}</td>
            <td>${esc(inv.customer_name || '—')} ${!inv.is_duplicate && !inv.missing_customer && !inv.customer_exists ? '(جديد)' : ''}</td>
            <td class="mono">${esc(inv.customer_phone || '—')}</td>
            <td class="mono">${esc(inv.customer_sub_code || '—')}</td>
            <td>${inv.items.length}</td>
            <td>${inv.items.map((x) => `${esc(x.category)} (${Math.round(x.length_cm) / 100}×${Math.round(x.width_cm) / 100})`).join(' · ')}</td>
          </tr>`;
        }).join('')}</tbody>
      </table></div>
    `;
  }

  render();
}

/* ================= SETTINGS, PRICES, ZONES, USERS, AUDIT ================= */

export async function renderSettings(container, ctx) {
  let tab = 'general';
  const cur = ctx.catalog.settings.currency_label || 'د.ل';

  async function render() {
    container.innerHTML = `
      <div class="page-lead">
        <div>
          <h2>الإعدادات وإدارة المنظومة</h2>
          <p>تحكم في هوية المغسلة، قوائم الأسعار، مناطق التوصيل، قوالب الرسائل، المستخدمين، وسجل التدقيق.</p>
        </div>
      </div>
      <div class="filter-bar">
        <div class="segmented" id="set-tabs">
          <button type="button" class="seg-btn ${tab === 'general' ? 'active' : ''}" data-t="general">عام والملاحظات</button>
          <button type="button" class="seg-btn ${tab === 'prices' ? 'active' : ''}" data-t="prices">قوائم الأسعار</button>
          <button type="button" class="seg-btn ${tab === 'zones' ? 'active' : ''}" data-t="zones">مناطق التوصيل</button>
          <button type="button" class="seg-btn ${tab === 'templates' ? 'active' : ''}" data-t="templates">الرسائل والتصنيفات</button>
          <button type="button" class="seg-btn ${tab === 'users' ? 'active' : ''}" data-t="users">المستخدمون</button>
          <button type="button" class="seg-btn ${tab === 'audit' ? 'active' : ''}" data-t="audit">سجل التدقيق</button>
        </div>
      </div>
      <div id="set-body"></div>
    `;
    container.querySelectorAll('#set-tabs .seg-btn').forEach((b) => {
      b.addEventListener('click', () => { tab = b.dataset.t; render(); });
    });

    const body = container.querySelector('#set-body');
    const s = ctx.catalog.settings;

    if (tab === 'general') {
      body.innerHTML = `
        <form id="gen-form" class="panel">
          <div class="form-grid form-grid-3">
            <div class="field"><label>اسم المغسلة</label><input class="input" name="business_name" value="${esc(s.business_name)}" /></div>
            <div class="field"><label>أرقام الهواتف</label><input class="input mono" name="phones" value="${esc(s.phones)}" /></div>
            <div class="field"><label>العملة</label><input class="input" name="currency_label" value="${esc(s.currency_label)}" /></div>
            <div class="field span-2"><label>العنوان</label><input class="input" name="address" value="${esc(s.address)}" /></div>
            <div class="field"><label>رمز الدولة لواتساب</label><input class="input mono" name="country_code" value="${esc(s.country_code || '218')}" /></div>
            <div class="field"><label>أيام المهلة قبل رسوم التخزين</label><input class="input num" type="number" name="storage_grace_days" value="${esc(s.storage_grace_days)}" /></div>
            <div class="field"><label>رسوم التخزين اليومية (${esc(cur)})</label><input class="input num" name="storage_fee_per_day" value="${esc(fmtMoneyInput(s.storage_fee_per_day_dirhams))}" /></div>
            <div class="field"><label>سقف الآجل الافتراضي (${esc(cur)})</label><input class="input num" name="default_credit_limit" value="${esc(fmtMoneyInput(s.default_credit_limit_dirhams))}" /></div>
            <div class="field"><label>مقاس الطباعة الافتراضي</label><select class="select" name="default_print_size"><option value="80mm" ${s.default_print_size === '80mm' ? 'selected' : ''}>حراري 80 مم</option><option value="A5" ${s.default_print_size === 'A5' ? 'selected' : ''}>A5</option></select></div>
            <div class="field"><label>القفل التلقائي (دقائق الخمول)</label><input class="input num" type="number" name="auto_lock_minutes" value="${esc(s.auto_lock_minutes)}" /></div>
            <div class="field"><label>شعار المغسلة (PNG / JPG)</label><input class="input" type="file" id="logo-file" accept="image/png,image/jpeg,image/webp" /></div>
            <div class="field span-full"><label>الملاحظات المطبوعة على الفاتورة (سطر لكل ملاحظة)</label><textarea class="textarea" name="invoice_notes" style="min-height:120px;">${esc((s.invoice_notes || []).join('\n'))}</textarea></div>
          </div>
          <div style="margin-top:16px;"><button type="submit" class="btn btn-primary">حفظ الإعدادات</button></div>
        </form>
      `;
      let logoDataUrl = s.logo_data_url || '';
      body.querySelector('#logo-file').addEventListener('change', (e) => {
        const f = e.target.files?.[0];
        if (!f) return;
        const r = new FileReader();
        r.onload = () => { logoDataUrl = r.result; toast('تم تجهيز الشعار — اضغط حفظ الإعدادات.', 'info'); };
        r.readAsDataURL(f);
      });
      body.querySelector('#gen-form').addEventListener('submit', async (e) => {
        e.preventDefault();
        const fd = new FormData(e.target);
        try {
          await apiFetch('/api/settings', {
            method: 'PUT',
            body: {
              business_name: fd.get('business_name'),
              phones: fd.get('phones'),
              currency_label: fd.get('currency_label'),
              address: fd.get('address'),
              country_code: fd.get('country_code'),
              storage_grace_days: Number(fd.get('storage_grace_days')),
              storage_fee_per_day: fd.get('storage_fee_per_day'),
              default_credit_limit: fd.get('default_credit_limit'),
              default_print_size: fd.get('default_print_size'),
              auto_lock_minutes: Number(fd.get('auto_lock_minutes')),
              logo_data_url: logoDataUrl,
              invoice_notes: String(fd.get('invoice_notes') || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean),
            },
          });
          await ctx.reloadCatalog();
          toast('تم حفظ الإعدادات العامة.', 'success');
        } catch (err) { toast(err.message, 'error'); }
      });
    } else if (tab === 'prices') {
      const prices = ctx.catalog.price_items || [];
      body.innerHTML = `
        <div class="panel">
          <h3 class="panel-title" style="margin-bottom:12px;">إضافة / تعديل سعر</h3>
          <form id="price-form" class="form-grid form-grid-4">
            <div class="field"><label>الفئة</label><select class="select" name="tier"><option value="individual">فرد</option><option value="laundry">مغسلة صغرى</option><option value="organization">جهة / شركة</option></select></div>
            <div class="field"><label>النوع</label><select class="select" name="item_type">${ITEM_TYPES.map((t) => `<option value="${t.key}">${esc(t.label)}</option>`).join('')}</select></div>
            <div class="field"><label>التصنيف</label><input class="input" name="category" placeholder="مثال: عادي" required /></div>
            <div class="field"><label>طريقة التسعير</label><select class="select" name="pricing_mode"><option value="area">بالمتر المربع</option><option value="piece">بالقطعة</option></select></div>
            <div class="field"><label>السعر (${esc(cur)})</label><input class="input num" name="price" required /></div>
            <div style="align-self:end;"><button type="submit" class="btn btn-primary">حفظ السعر</button></div>
          </form>
        </div>
        <div class="panel">
          <div class="table-wrap"><table class="data-table">
            <thead><tr><th>الفئة</th><th>النوع</th><th>التصنيف</th><th>الطريقة</th><th class="num">السعر</th><th></th></tr></thead>
            <tbody>${prices.map((p) => `<tr><td>${esc(TIER_MAP[p.tier] || p.tier)}</td><td>${esc(ITEM_TYPE_MAP[p.item_type] || p.item_type)}</td><td>${esc(p.category)}</td><td>${p.pricing_mode === 'area' ? 'م²' : 'قطعة'}</td><td class="num">${esc(fmtMoney(p.price_dirhams, cur))}</td><td><button type="button" class="btn btn-sm btn-ghost" data-del-price="${p.id}">حذف</button></td></tr>`).join('')}</tbody>
          </table></div>
        </div>
      `;
      body.querySelector('#price-form').addEventListener('submit', async (e) => {
        e.preventDefault();
        const fd = new FormData(e.target);
        try {
          await apiFetch('/api/prices', { method: 'POST', body: Object.fromEntries(fd.entries()) });
          await ctx.reloadCatalog();
          toast('تم حفظ السعر.', 'success');
          render();
        } catch (err) { toast(err.message, 'error'); }
      });
      body.querySelectorAll('[data-del-price]').forEach((b) => {
        b.addEventListener('click', () => confirmDialog({
          message: 'هل تريد حذف هذا البند من قائمة الأسعار؟', danger: true,
          async onConfirm() {
            await apiFetch(`/api/prices/${b.dataset.delPrice}`, { method: 'DELETE' });
            await ctx.reloadCatalog();
            render();
          },
        }));
      });
    } else if (tab === 'zones') {
      const zones = ctx.catalog.delivery_zones || [];
      body.innerHTML = `
        <div class="panel">
          <form id="zone-form" class="form-grid form-grid-3">
            <div class="field"><label>اسم المنطقة</label><input class="input" name="name" required /></div>
            <div class="field"><label>رسوم التوصيل (${esc(cur)})</label><input class="input num" name="fee" required /></div>
            <div style="align-self:end;"><button type="submit" class="btn btn-primary">إضافة منطقة</button></div>
          </form>
        </div>
        <div class="panel">
          <div class="table-wrap"><table class="data-table">
            <thead><tr><th>المنطقة</th><th class="num">الرسوم</th><th></th></tr></thead>
            <tbody>${zones.map((z) => `<tr><td>${esc(z.name)}</td><td class="num">${esc(fmtMoney(z.fee_dirhams, cur))}</td><td><button type="button" class="btn btn-sm btn-ghost" data-del-zone="${z.id}">حذف</button></td></tr>`).join('')}</tbody>
          </table></div>
        </div>
      `;
      body.querySelector('#zone-form').addEventListener('submit', async (e) => {
        e.preventDefault();
        const fd = new FormData(e.target);
        try {
          await apiFetch('/api/zones', { method: 'POST', body: Object.fromEntries(fd.entries()) });
          await ctx.reloadCatalog();
          toast('تمت إضافة منطقة التوصيل.', 'success');
          render();
        } catch (err) { toast(err.message, 'error'); }
      });
      body.querySelectorAll('[data-del-zone]').forEach((b) => {
        b.addEventListener('click', () => confirmDialog({
          message: 'هل تريد حذف هذه المنطقة؟', danger: true,
          async onConfirm() {
            await apiFetch(`/api/zones/${b.dataset.delZone}`, { method: 'DELETE' });
            await ctx.reloadCatalog();
            render();
          },
        }));
      });
    } else if (tab === 'templates') {
      const templates = ctx.catalog.message_templates || [];
      const cats = ctx.catalog.expense_categories || [];
      body.innerHTML = `
        <div class="panel">
          <h3 class="panel-title" style="margin-bottom:12px;">قوالب رسائل العملاء</h3>
          <p class="panel-subtitle" style="margin-bottom:14px;">المتغيرات المتاحة: {name} · {invoice_number} · {business_name} · {total} · {paid} · {remaining} · {currency} · {pieces}</p>
          ${templates.map((t) => `
            <form class="tpl-form" data-key="${esc(t.event_key)}" style="margin-bottom:14px;">
              <label style="font-weight:700;display:block;margin-bottom:6px;">${esc(t.label)}</label>
              <textarea class="textarea" name="body">${esc(t.body)}</textarea>
              <button type="submit" class="btn btn-sm btn-cyan" style="margin-top:6px;">حفظ القالب</button>
            </form>
          `).join('')}
        </div>
        <div class="panel">
          <h3 class="panel-title" style="margin-bottom:12px;">تصنيفات المصروفات</h3>
          <form id="cat-form" style="display:flex;gap:8px;margin-bottom:12px;max-width:420px;">
            <input class="input" name="name" placeholder="تصنيف جديد..." required />
            <button type="submit" class="btn btn-primary">إضافة</button>
          </form>
          <div class="meta-line">${cats.map((c) => `<span>${esc(c.name)}</span>`).join('<span>·</span>')}</div>
        </div>
      `;
      body.querySelectorAll('.tpl-form').forEach((f) => {
        f.addEventListener('submit', async (e) => {
          e.preventDefault();
          try {
            await apiFetch(`/api/templates/${f.dataset.key}`, { method: 'PUT', body: { body: new FormData(f).get('body') } });
            await ctx.reloadCatalog();
            toast('تم حفظ قالب الرسالة.', 'success');
          } catch (err) { toast(err.message, 'error'); }
        });
      });
      body.querySelector('#cat-form').addEventListener('submit', async (e) => {
        e.preventDefault();
        try {
          await apiFetch('/api/expense-categories', { method: 'POST', body: { name: new FormData(e.target).get('name') } });
          await ctx.reloadCatalog();
          toast('تمت إضافة التصنيف.', 'success');
          render();
        } catch (err) { toast(err.message, 'error'); }
      });
    } else if (tab === 'users') {
      const users = await apiFetch('/api/users');
      body.innerHTML = `
        <div class="panel">
          <h3 class="panel-title" style="margin-bottom:12px;">إضافة مستخدم جديد</h3>
          <form id="usr-form" class="form-grid form-grid-4">
            <div class="field"><label>اسم المستخدم *</label><input class="input mono" name="username" required /></div>
            <div class="field"><label>الاسم المعروض</label><input class="input" name="display_name" required /></div>
            <div class="field"><label>الدور</label><select class="select" name="role"><option value="receptionist">موظف استقبال</option><option value="manager">مدير</option></select></div>
            <div class="field"><label>الرمز السري (4+ خانات)</label><input class="input mono" type="password" name="password" minlength="4" required /></div>
            <div class="span-full"><button type="submit" class="btn btn-primary">إنشاء المستخدم</button></div>
          </form>
        </div>
        <div class="panel">
          <div class="table-wrap"><table class="data-table">
            <thead><tr><th>المستخدم</th><th>الاسم</th><th>الدور</th><th>الحالة</th><th></th></tr></thead>
            <tbody>${users.map((u) => `<tr><td class="mono">${esc(u.username)}</td><td>${esc(u.display_name)}</td><td>${u.role === 'manager' ? 'مدير' : 'موظف استقبال'}</td><td>${u.active ? '<span class="status-text status-ready">نشط</span>' : '<span class="status-text status-cancelled">معطل</span>'}</td><td>${u.id !== ctx.user.id ? `<button type="button" class="btn btn-sm" data-toggle-u="${u.id}" data-active="${u.active ? 0 : 1}">${u.active ? 'تعطيل' : 'تفعيل'}</button>` : ''}</td></tr>`).join('')}</tbody>
          </table></div>
        </div>
      `;
      body.querySelector('#usr-form').addEventListener('submit', async (e) => {
        e.preventDefault();
        try {
          await apiFetch('/api/users', { method: 'POST', body: Object.fromEntries(new FormData(e.target).entries()) });
          toast('تم إنشاء المستخدم.', 'success');
          render();
        } catch (err) { toast(err.message, 'error'); }
      });
      body.querySelectorAll('[data-toggle-u]').forEach((b) => {
        b.addEventListener('click', async () => {
          await apiFetch(`/api/users/${b.dataset.toggleU}`, { method: 'PUT', body: { active: Number(b.dataset.active) === 1 } });
          render();
        });
      });
    } else if (tab === 'audit') {
      const logs = await apiFetch('/api/audit-logs?limit=150');
      body.innerHTML = `
        <div class="panel">
          <h3 class="panel-title" style="margin-bottom:12px;">سجل التدقيق (من أضاف أو عدّل أو ألغى)</h3>
          <div class="table-wrap"><table class="data-table">
            <thead><tr><th>الوقت</th><th>المستخدم</th><th>الإجراء</th><th>الكيان</th><th>التفاصيل</th></tr></thead>
            <tbody>${logs.map((l) => `<tr><td>${esc(fmtDateTime(l.created_at))}</td><td>${esc(l.user_name)}</td><td class="mono">${esc(l.action)}</td><td class="mono">${esc(l.entity_type)} #${esc(l.entity_id)}</td><td class="mono" style="font-size:11.5px;max-width:340px;overflow:hidden;text-overflow:ellipsis;">${esc(l.details_json)}</td></tr>`).join('')}</tbody>
          </table></div>
        </div>
      `;
    }
  }

  render();
}
