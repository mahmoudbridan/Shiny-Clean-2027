/**
 * SHINY CLEAN — Finance Views: Customers/Wallet/Credit, Expenses/Payroll, Treasury/Closing, Reports
 */

import { apiFetch, downloadProtectedFile } from './api.js';
import { printReportHtml } from './print.js';
import {
  esc,
  fmtArea,
  fmtDate,
  fmtDateTime,
  fmtMoney,
  fmtMoneyInput,
  openModal,
  PAYMENT_METHOD_MAP,
  STATUS_MAP,
  TIER_MAP,
  toast,
} from './utils.js';
import { openQuickCustomerModal } from './views-ops.js';

/* ================= CUSTOMERS, WALLET & CREDIT ================= */

export async function renderCustomers(container, ctx) {
  const isManager = ctx.user.role === 'manager';
  const cur = ctx.catalog.settings.currency_label || 'د.ل';
  let q = '';
  let tier = '';

  container.innerHTML = `
    <div class="page-lead">
      <div>
        <h2>العملاء والمحفظة والحساب الآجل</h2>
        <p>رقم حساب تلقائي لكل عميل، محفظة التزامات منفصلة عن الحساب الآجل وسقف الدين.</p>
      </div>
      <button type="button" class="btn btn-primary" id="btn-add-cust">+ عميل جديد</button>
    </div>
    <div class="panel">
      <div class="filter-bar">
        <input class="input" style="max-width:300px;" id="cust-q" placeholder="بحث بالاسم أو الهاتف أو رقم الحساب..." />
        <select class="select" style="max-width:180px;" id="cust-tier">
          <option value="">كل الأنواع</option>
          <option value="individual">أفراد</option>
          <option value="laundry">مغاسل صغرى</option>
          <option value="organization">جهات / شركات</option>
        </select>
        <button type="button" class="btn btn-cyan" id="cust-apply">بحث</button>
      </div>
      <div id="cust-table-area">جاري التحميل...</div>
    </div>
  `;

  async function load() {
    const area = container.querySelector('#cust-table-area');
    try {
      const list = await apiFetch(`/api/customers?q=${encodeURIComponent(q)}&tier=${encodeURIComponent(tier)}&limit=150`);
      if (list.length === 0) {
        area.innerHTML = `<div class="empty-state"><h3>لا يوجد عملاء مسجلون بعد</h3><p>أضف أول عميل لتبدأ إصدار الفواتير وشحن المحافظ.</p></div>`;
        return;
      }
      area.innerHTML = `
        <div class="table-wrap">
          <table class="data-table">
            <thead>
              <tr><th>الحساب</th><th>الاسم</th><th>الهاتف</th><th>النوع</th><th class="num">المحفظة</th><th class="num">المديونية الآجلة</th><th>سقف الآجل</th><th></th></tr>
            </thead>
            <tbody>
              ${list
                .map(
                  (c) => `
                <tr>
                  <td class="mono">${esc(c.account_code)}</td>
                  <td><strong>${esc(c.name)}</strong></td>
                  <td class="mono">${esc(c.phone)}</td>
                  <td>${esc(TIER_MAP[c.tier] || c.tier)}</td>
                  <td class="num" style="color:var(--brand-cyan-dark);font-weight:700;">${esc(fmtMoney(c.wallet_balance_dirhams, cur))}</td>
                  <td class="num" style="color:${c.credit_balance_dirhams > 0 ? 'var(--danger)' : 'var(--ink-secondary)'};font-weight:700;">${esc(fmtMoney(c.credit_balance_dirhams, cur))}</td>
                  <td>${c.credit_allowed ? `${esc(fmtMoney(c.credit_limit_dirhams, cur))}${c.credit_limit_dirhams > 0 && c.credit_balance_dirhams >= c.credit_limit_dirhams ? ' <span class="status-warn">(بلغ السقف)</span>' : ''}` : 'غير مسموح'}</td>
                  <td class="btn-row">
                    <button type="button" class="btn btn-sm btn-cyan" data-wallet="${c.id}">محفظة</button>
                    ${c.credit_balance_dirhams > 0 ? `<button type="button" class="btn btn-sm btn-orange" data-credit-pay="${c.id}">سداد آجل</button>` : ''}
                    <button type="button" class="btn btn-sm" data-stmt="${c.id}">كشف حساب</button>
                    <button type="button" class="btn btn-sm btn-ghost" data-edit-cust="${c.id}">تعديل</button>
                  </td>
                </tr>
              `
                )
                .join('')}
            </tbody>
          </table>
        </div>
      `;

      area.querySelectorAll('[data-wallet]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const c = list.find((x) => x.id === Number(btn.dataset.wallet));
          openWalletModal(ctx, c, load);
        });
      });
      area.querySelectorAll('[data-credit-pay]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const c = list.find((x) => x.id === Number(btn.dataset.creditPay));
          openCreditPayModal(ctx, c, load);
        });
      });
      area.querySelectorAll('[data-stmt]').forEach((btn) => {
        btn.addEventListener('click', () => openStatementModal(ctx, Number(btn.dataset.stmt)));
      });
      area.querySelectorAll('[data-edit-cust]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const c = list.find((x) => x.id === Number(btn.dataset.editCust));
          openEditCustomerModal(ctx, c, isManager, load);
        });
      });
    } catch (err) {
      area.innerHTML = `<div class="notice danger">${esc(err.message)}</div>`;
    }
  }

  container.querySelector('#btn-add-cust').addEventListener('click', () => openQuickCustomerModal(ctx, load));
  container.querySelector('#cust-apply').addEventListener('click', () => {
    q = container.querySelector('#cust-q').value.trim();
    tier = container.querySelector('#cust-tier').value;
    load();
  });
  container.querySelector('#cust-q').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { q = e.target.value.trim(); load(); }
  });
  load();
}

function openWalletModal(ctx, cust, onDone) {
  const isManager = ctx.user.role === 'manager';
  const cur = ctx.catalog.settings.currency_label || 'د.ل';
  openModal({
    title: `محفظة العميل: ${cust.name} (${cust.account_code})`,
    widthClass: 'narrow',
    bodyHtml: `
      <div class="notice info">الرصيد الحالي: <strong>${esc(fmtMoney(cust.wallet_balance_dirhams, cur))}</strong> (التزام على المغسلة)</div>
      <form id="wallet-form" style="display:flex;flex-direction:column;gap:12px;">
        <div class="field">
          <label>نوع العملية</label>
          <select class="select" name="type">
            <option value="topup">شحن رصيد</option>
            ${isManager ? '<option value="refund">استرجاع نقدي (مدير فقط)</option>' : ''}
          </select>
        </div>
        <div class="field">
          <label>المبلغ (${esc(cur)})</label>
          <input class="input num" name="amount" required placeholder="مثال: 50" />
        </div>
        <div class="field">
          <label>الطريقة</label>
          <select class="select" name="payment_method">
            <option value="cash">نقدي</option>
            <option value="bank">تحويل مصرفي</option>
          </select>
        </div>
        <div class="field">
          <label>ملاحظة</label>
          <input class="input" name="note" />
        </div>
      </form>
    `,
    footerHtml: `
      <button type="submit" form="wallet-form" class="btn btn-primary">تنفيذ العملية</button>
      <button type="button" class="btn" data-modal-close>إلغاء</button>
    `,
    onMount(el, close) {
      el.querySelector('#wallet-form').addEventListener('submit', async (e) => {
        e.preventDefault();
        const fd = new FormData(e.target);
        try {
          await apiFetch(`/api/customers/${cust.id}/wallet`, {
            method: 'POST',
            body: { type: fd.get('type'), amount: fd.get('amount'), payment_method: fd.get('payment_method'), note: fd.get('note') },
          });
          toast('تم تحديث رصيد المحفظة.', 'success');
          close();
          onDone();
        } catch (err) { toast(err.message, 'error'); }
      });
    },
  });
}

function openCreditPayModal(ctx, cust, onDone) {
  const cur = ctx.catalog.settings.currency_label || 'د.ل';
  openModal({
    title: `سداد حساب آجل: ${cust.name}`,
    widthClass: 'narrow',
    bodyHtml: `
      <div class="notice warn">المديونية الحالية: <strong>${esc(fmtMoney(cust.credit_balance_dirhams, cur))}</strong></div>
      <form id="cpay-form" style="display:flex;flex-direction:column;gap:12px;">
        <div class="field">
          <label>المبلغ المسدد (${esc(cur)})</label>
          <input class="input num" name="amount" required value="${esc(fmtMoneyInput(cust.credit_balance_dirhams))}" />
        </div>
        <div class="field">
          <label>طريقة السداد</label>
          <select class="select" name="payment_method">
            <option value="cash">نقدي</option>
            <option value="bank">تحويل مصرفي</option>
          </select>
        </div>
        <div class="field">
          <label>ملاحظة</label>
          <input class="input" name="note" />
        </div>
      </form>
    `,
    footerHtml: `
      <button type="submit" form="cpay-form" class="btn btn-primary">تسجيل السداد</button>
      <button type="button" class="btn" data-modal-close>إلغاء</button>
    `,
    onMount(el, close) {
      el.querySelector('#cpay-form').addEventListener('submit', async (e) => {
        e.preventDefault();
        const fd = new FormData(e.target);
        try {
          await apiFetch(`/api/customers/${cust.id}/credit-payment`, {
            method: 'POST',
            body: { amount: fd.get('amount'), payment_method: fd.get('payment_method'), note: fd.get('note') },
          });
          toast('تم سداد المبلغ من الحساب الآجل.', 'success');
          close();
          onDone();
        } catch (err) { toast(err.message, 'error'); }
      });
    },
  });
}

function openEditCustomerModal(ctx, cust, isManager, onDone) {
  openModal({
    title: `تعديل بيانات العميل: ${cust.account_code}`,
    bodyHtml: `
      <form id="ec-form" class="form-grid">
        <div class="field"><label>الاسم *</label><input class="input" name="name" value="${esc(cust.name)}" required /></div>
        <div class="field"><label>الهاتف *</label><input class="input mono" name="phone" value="${esc(cust.phone)}" required /></div>
        <div class="field">
          <label>النوع</label>
          <select class="select" name="tier">
            <option value="individual" ${cust.tier === 'individual' ? 'selected' : ''}>فرد</option>
            <option value="laundry" ${cust.tier === 'laundry' ? 'selected' : ''}>مغسلة صغرى</option>
            <option value="organization" ${cust.tier === 'organization' ? 'selected' : ''}>جهة / شركة</option>
          </select>
        </div>
        <div class="field"><label>العنوان</label><input class="input" name="address" value="${esc(cust.address)}" /></div>
        ${isManager ? `
          <div class="field">
            <label class="check-row" style="margin-top:26px;"><input type="checkbox" name="credit_allowed" ${cust.credit_allowed ? 'checked' : ''} /> السماح بالحساب الآجل</label>
          </div>
          <div class="field">
            <label>سقف الدين</label>
            <input class="input num" name="credit_limit" value="${esc(fmtMoneyInput(cust.credit_limit_dirhams))}" />
          </div>
        ` : ''}
      </form>
    `,
    footerHtml: `
      <button type="submit" form="ec-form" class="btn btn-primary">حفظ التعديلات</button>
      <button type="button" class="btn" data-modal-close>إلغاء</button>
    `,
    onMount(el, close) {
      el.querySelector('#ec-form').addEventListener('submit', async (e) => {
        e.preventDefault();
        const fd = new FormData(e.target);
        try {
          await apiFetch(`/api/customers/${cust.id}`, {
            method: 'PUT',
            body: {
              name: fd.get('name'),
              phone: fd.get('phone'),
              tier: fd.get('tier'),
              address: fd.get('address'),
              ...(isManager ? { credit_allowed: Boolean(fd.get('credit_allowed')), credit_limit: fd.get('credit_limit') } : {}),
            },
          });
          toast('تم تحديث بيانات العميل.', 'success');
          close();
          onDone();
        } catch (err) { toast(err.message, 'error'); }
      });
    },
  });
}

async function openStatementModal(ctx, customerId) {
  const cur = ctx.catalog.settings.currency_label || 'د.ل';
  try {
    const s = await apiFetch(`/api/customers/${customerId}/statement`);
    openModal({
      title: `كشف حساب: ${s.customer.name} (${s.customer.account_code})`,
      widthClass: 'wide',
      bodyHtml: `
        <div class="kpi-grid">
          <div class="kpi-card"><span class="kpi-label">رصيد المحفظة</span><span class="kpi-value cyan">${esc(fmtMoney(s.customer.wallet_balance_dirhams, cur))}</span></div>
          <div class="kpi-card"><span class="kpi-label">المديونية الآجلة</span><span class="kpi-value danger">${esc(fmtMoney(s.customer.credit_balance_dirhams, cur))}</span></div>
          <div class="kpi-card"><span class="kpi-label">عدد الفواتير</span><span class="kpi-value">${s.invoices.length}</span></div>
          <div class="kpi-card"><span class="kpi-label">سقف الآجل</span><span class="kpi-value">${esc(fmtMoney(s.customer.credit_limit_dirhams, cur))}</span></div>
        </div>
        <h4>الفواتير</h4>
        <div class="table-wrap" style="margin-bottom:16px;">
          <table class="data-table">
            <thead><tr><th>الرقم</th><th>الحالة</th><th class="num">الإجمالي</th><th class="num">المدفوع</th><th class="num">المتبقي</th><th>التاريخ</th></tr></thead>
            <tbody>${s.invoices.map((i) => `<tr><td class="mono">${esc(i.invoice_number)}</td><td>${esc(STATUS_MAP[i.status] || i.status)}</td><td class="num">${esc(fmtMoney(i.total_dirhams, cur))}</td><td class="num">${esc(fmtMoney(i.paid_dirhams, cur))}</td><td class="num">${esc(fmtMoney(i.remaining_dirhams, cur))}</td><td>${esc(fmtDate(i.received_at))}</td></tr>`).join('') || '<tr><td colspan="6">لا توجد فواتير</td></tr>'}</tbody>
          </table>
        </div>
        <h4>حركات المحفظة</h4>
        <div class="table-wrap" style="margin-bottom:16px;">
          <table class="data-table">
            <thead><tr><th>التاريخ</th><th>العملية</th><th class="num">المبلغ</th><th class="num">الرصيد بعد</th><th>البيان</th></tr></thead>
            <tbody>${s.wallet_transactions.map((w) => `<tr><td>${esc(fmtDateTime(w.created_at))}</td><td>${w.type === 'topup' ? 'شحن' : w.type === 'payment' ? 'سداد' : 'استرجاع'}</td><td class="num">${esc(fmtMoney(w.amount_dirhams, cur))}</td><td class="num">${esc(fmtMoney(w.balance_after_dirhams, cur))}</td><td>${esc(w.note)}</td></tr>`).join('') || '<tr><td colspan="5">لا توجد حركات</td></tr>'}</tbody>
          </table>
        </div>
        <h4>حركات الحساب الآجل</h4>
        <div class="table-wrap">
          <table class="data-table">
            <thead><tr><th>التاريخ</th><th>العملية</th><th class="num">المبلغ</th><th class="num">الدين بعد</th><th>البيان</th></tr></thead>
            <tbody>${s.credit_transactions.map((c) => `<tr><td>${esc(fmtDateTime(c.created_at))}</td><td>${c.type === 'charge' ? 'تحميل آجل' : 'سداد'}</td><td class="num">${esc(fmtMoney(c.amount_dirhams, cur))}</td><td class="num">${esc(fmtMoney(c.balance_after_dirhams, cur))}</td><td>${esc(c.note)}</td></tr>`).join('') || '<tr><td colspan="5">لا توجد حركات آجلة</td></tr>'}</tbody>
          </table>
        </div>
      `,
    });
  } catch (err) { toast(err.message, 'error'); }
}

/* ================= EXPENSES & PAYROLL ================= */

export async function renderExpenses(container, ctx) {
  const isManager = ctx.user.role === 'manager';
  const cur = ctx.catalog.settings.currency_label || 'د.ل';
  const cats = ctx.catalog.expense_categories || [];
  let activeTab = 'expenses';

  async function renderTab() {
    container.innerHTML = `
      <div class="page-lead">
        <div>
          <h2>المصروفات${isManager ? ' والمرتبات' : ''}</h2>
          <p>${isManager ? 'إدارة كافة المصروفات وسجل الموظفين والمرتبات والسلف.' : 'يمكنك تسجيل مصروف من خزينة اليومية وعرض المصروفات التي أضفتها فقط.'}</p>
        </div>
        ${isManager ? `
          <div class="segmented">
            <button type="button" class="seg-btn ${activeTab === 'expenses' ? 'active' : ''}" data-etab="expenses">المصروفات</button>
            <button type="button" class="seg-btn ${activeTab === 'payroll' ? 'active' : ''}" data-etab="payroll">الموظفون والمرتبات</button>
          </div>
        ` : ''}
      </div>
      <div id="exp-tab-body">جاري التحميل...</div>
    `;

    container.querySelectorAll('[data-etab]').forEach((b) => {
      b.addEventListener('click', () => { activeTab = b.dataset.etab; renderTab(); });
    });

    const body = container.querySelector('#exp-tab-body');

    if (activeTab === 'expenses') {
      const list = await apiFetch('/api/expenses');
      const total = list.reduce((s, e) => s + e.amount_dirhams, 0);
      body.innerHTML = `
        <div class="panel">
          <h3 class="panel-title" style="margin-bottom:14px;">إضافة مصروف جديد</h3>
          <form id="exp-form" class="form-grid form-grid-4">
            <div class="field">
              <label>التصنيف</label>
              <select class="select" name="category_id">${cats.map((c) => `<option value="${c.id}">${esc(c.name)}</option>`).join('')}</select>
            </div>
            <div class="field">
              <label>المبلغ (${esc(cur)}) *</label>
              <input class="input num" name="amount" required placeholder="0.000" />
            </div>
            <div class="field">
              <label>مصدر الدفع</label>
              <select class="select" name="source">
                <option value="daily">خزينة اليومية</option>
                ${isManager ? '<option value="main">الخزينة الرئيسية</option>' : ''}
              </select>
            </div>
            <div class="field">
              <label>التاريخ</label>
              <input class="input" type="date" name="expense_date" value="${esc(ctx.today)}" />
            </div>
            <div class="field span-full">
              <label>البيان</label>
              <input class="input" name="description" placeholder="تفاصيل المصروف..." />
            </div>
            <div><button type="submit" class="btn btn-primary">حفظ المصروف</button></div>
          </form>
        </div>

        <div class="panel">
          <div class="panel-header">
            <h3 class="panel-title">سجل المصروفات (${list.length})</h3>
            <strong class="num">الإجمالي: ${esc(fmtMoney(total, cur))}</strong>
          </div>
          ${list.length ? `
            <div class="table-wrap">
              <table class="data-table">
                <thead><tr><th>التاريخ</th><th>التصنيف</th><th>البيان</th><th>المصدر</th><th>المستخدم</th><th class="num">المبلغ</th></tr></thead>
                <tbody>${list.map((e) => `<tr><td>${esc(e.expense_date)}</td><td>${esc(e.category_name)}</td><td>${esc(e.description || '—')}</td><td>${e.source === 'main' ? 'الرئيسية' : 'اليومية'}</td><td>${esc(e.user_name)}</td><td class="num" style="font-weight:700;">${esc(fmtMoney(e.amount_dirhams, cur))}</td></tr>`).join('')}</tbody>
              </table>
            </div>` : `<div class="empty-state"><h3>لا توجد مصروفات مسجلة</h3><p>أضف أول مصروف من النموذج أعلاه.</p></div>`}
        </div>
      `;

      body.querySelector('#exp-form').addEventListener('submit', async (e) => {
        e.preventDefault();
        const fd = new FormData(e.target);
        try {
          await apiFetch('/api/expenses', {
            method: 'POST',
            body: {
              category_id: Number(fd.get('category_id')),
              amount: fd.get('amount'),
              source: fd.get('source'),
              expense_date: fd.get('expense_date'),
              description: fd.get('description'),
            },
          });
          toast('تم تسجيل المصروف.', 'success');
          renderTab();
        } catch (err) { toast(err.message, 'error'); }
      });
    } else if (isManager) {
      const [employees, payroll] = await Promise.all([apiFetch('/api/employees'), apiFetch('/api/payroll')]);
      const monthKey = ctx.today.slice(0, 7);
      body.innerHTML = `
        <div class="form-grid">
          <div class="panel">
            <h3 class="panel-title" style="margin-bottom:12px;">إضافة موظف</h3>
            <form id="emp-form" class="form-grid">
              <div class="field"><label>الاسم *</label><input class="input" name="name" required /></div>
              <div class="field"><label>الوظيفة</label><input class="input" name="role_title" /></div>
              <div class="field"><label>الهاتف</label><input class="input mono" name="phone" /></div>
              <div class="field"><label>الراتب الأساسي (${esc(cur)})</label><input class="input num" name="base_salary" required /></div>
              <div class="span-full"><button type="submit" class="btn btn-cyan">حفظ الموظف</button></div>
            </form>
          </div>
          <div class="panel">
            <h3 class="panel-title" style="margin-bottom:12px;">صرف راتب شهري</h3>
            <form id="pay-form" class="form-grid">
              <div class="field"><label>الموظف</label><select class="select" name="employee_id" required>${employees.map((em) => `<option value="${em.id}">${esc(em.name)} (${esc(fmtMoney(em.base_salary_dirhams, cur))})</option>`).join('')}</select></div>
              <div class="field"><label>الشهر</label><input class="input mono" type="month" name="month_key" value="${esc(monthKey)}" required /></div>
              <div class="field"><label>السلف</label><input class="input num" name="advances" value="0" /></div>
              <div class="field"><label>الخصومات</label><input class="input num" name="deductions" value="0" /></div>
              <div class="field"><label>مكافأة</label><input class="input num" name="bonus" value="0" /></div>
              <div class="field"><label>مصدر الصرف</label><select class="select" name="source"><option value="main">الرئيسية</option><option value="daily">اليومية</option></select></div>
              <div class="span-full"><button type="submit" class="btn btn-primary">اعتماد وصرف الراتب</button></div>
            </form>
          </div>
        </div>
        <div class="panel">
          <h3 class="panel-title" style="margin-bottom:12px;">سجل المرتبات المصروفة</h3>
          ${payroll.length ? `
            <div class="table-wrap"><table class="data-table">
              <thead><tr><th>الشهر</th><th>الموظف</th><th class="num">الأساسي</th><th class="num">السلف</th><th class="num">الخصومات</th><th class="num">المكافأة</th><th class="num">الصافي</th><th>المصدر</th></tr></thead>
              <tbody>${payroll.map((p) => `<tr><td class="mono">${esc(p.month_key)}</td><td>${esc(p.employee_name)}</td><td class="num">${esc(fmtMoney(p.base_salary_dirhams, ''))}</td><td class="num">${esc(fmtMoney(p.advances_dirhams, ''))}</td><td class="num">${esc(fmtMoney(p.deductions_dirhams, ''))}</td><td class="num">${esc(fmtMoney(p.bonus_dirhams, ''))}</td><td class="num" style="font-weight:700;">${esc(fmtMoney(p.net_paid_dirhams, cur))}</td><td>${p.source === 'main' ? 'الرئيسية' : 'اليومية'}</td></tr>`).join('')}</tbody>
            </table></div>` : `<div class="empty-state"><h3>لم تُصرف مرتبات بعد</h3></div>`}
        </div>
      `;

      body.querySelector('#emp-form').addEventListener('submit', async (e) => {
        e.preventDefault();
        const fd = new FormData(e.target);
        try {
          await apiFetch('/api/employees', { method: 'POST', body: Object.fromEntries(fd.entries()) });
          toast('تم حفظ الموظف.', 'success');
          renderTab();
        } catch (err) { toast(err.message, 'error'); }
      });
      body.querySelector('#pay-form').addEventListener('submit', async (e) => {
        e.preventDefault();
        const fd = new FormData(e.target);
        try {
          await apiFetch('/api/payroll', { method: 'POST', body: { ...Object.fromEntries(fd.entries()), employee_id: Number(fd.get('employee_id')) } });
          toast('تم صرف الراتب وقيده في المصروفات والخزينة.', 'success');
          renderTab();
        } catch (err) { toast(err.message, 'error'); }
      });
    }
  }

  renderTab();
}

/* ================= TREASURY & DAILY CLOSING ================= */

export async function renderTreasury(container, ctx) {
  const isManager = ctx.user.role === 'manager';
  const cur = ctx.catalog.settings.currency_label || 'د.ل';
  let activeTab = 'daily';
  let selectedDate = ctx.today;

  async function load() {
    container.innerHTML = `
      <div class="page-lead">
        <div>
          <h2>الخزينة وإقفال اليوم</h2>
          <p>افتتاحي + المقبوضات النقدية − المصروفات − السحوبات = الرصيد المتوقع (اليوم المقفل لا يُعدّل).</p>
        </div>
        <div class="btn-row">
          ${isManager ? `
            <div class="segmented">
              <button type="button" class="seg-btn ${activeTab === 'daily' ? 'active' : ''}" data-ttab="daily">خزينة اليومية</button>
              <button type="button" class="seg-btn ${activeTab === 'main' ? 'active' : ''}" data-ttab="main">الخزينة الرئيسية</button>
            </div>
          ` : ''}
        </div>
      </div>
      <div id="treas-body">جاري التحميل...</div>
    `;

    container.querySelectorAll('[data-ttab]').forEach((b) => {
      b.addEventListener('click', () => { activeTab = b.dataset.ttab; load(); });
    });

    const body = container.querySelector('#treas-body');
    if (activeTab === 'daily') {
      const d = await apiFetch(`/api/treasury/daily?date=${encodeURIComponent(selectedDate)}`);
      body.innerHTML = `
        <div class="filter-bar">
          <label style="font-weight:700;">اليوم:</label>
          <input type="date" class="input" style="max-width:180px;" id="tr-date" value="${esc(selectedDate)}" />
          ${d.is_closed ? `<span class="status-text status-ready">هذا اليوم مقفل نهائياً (بواسطة ${esc(d.closing.closed_by_name)})</span>` : `<span class="status-text status-waiting">مفتوح</span>`}
        </div>
        <div class="kpi-grid kpi-grid-5">
          <div class="kpi-card"><span class="kpi-label">رصيد افتتاحي</span><span class="kpi-value">${esc(fmtMoney(d.opening_dirhams, cur))}</span></div>
          <div class="kpi-card"><span class="kpi-label">المقبوضات النقدية (+)</span><span class="kpi-value green">${esc(fmtMoney(d.cash_receipts_dirhams, cur))}</span></div>
          <div class="kpi-card"><span class="kpi-label">المصروفات (−)</span><span class="kpi-value orange">${esc(fmtMoney(d.expenses_dirhams, cur))}</span></div>
          <div class="kpi-card"><span class="kpi-label">السحوبات للرئيسية (−)</span><span class="kpi-value">${esc(fmtMoney(d.withdrawals_dirhams, cur))}</span></div>
          <div class="kpi-card"><span class="kpi-label">الرصيد المتوقع</span><span class="kpi-value cyan">${esc(fmtMoney(d.expected_dirhams, cur))}</span></div>
        </div>

        ${d.is_closed ? `
          <div class="notice success">
            <span>ملخص الإقفال — الفعلي: <strong>${esc(fmtMoney(d.closing.actual_counted_dirhams, cur))}</strong> · الفرق (عجز/زيادة): <strong>${esc(fmtMoney(d.closing.variance_dirhams, cur))}</strong> · المحول للرئيسية: <strong>${esc(fmtMoney(d.closing.transferred_to_main_dirhams, cur))}</strong> · الفكة المتبقية لليوم التالي: <strong>${esc(fmtMoney(d.closing.retained_float_dirhams, cur))}</strong></span>
          </div>
        ` : `
          <div class="form-grid">
            <div class="panel">
              <h3 class="panel-title" style="margin-bottom:12px;">حركة سريعة (سحب للرئيسية / رصيد افتتاحي / تصحيح)</h3>
              <form id="tr-mov-form" class="form-grid">
                <div class="field">
                  <label>نوع الحركة</label>
                  <select class="select" name="kind">
                    <option value="withdrawal">سحب وتحويل إلى الخزينة الرئيسية</option>
                    <option value="opening">تسجيل رصيد افتتاحي</option>
                    <option value="adjustment">حركة تصحيح (داخل)</option>
                  </select>
                </div>
                <div class="field"><label>المبلغ (${esc(cur)})</label><input class="input num" name="amount" required /></div>
                <div class="field span-full"><label>البيان</label><input class="input" name="note" /></div>
                <div class="span-full"><button type="submit" class="btn btn-cyan">تسجيل الحركة</button></div>
              </form>
            </div>

            <div class="panel">
              <h3 class="panel-title" style="margin-bottom:12px;">إقفال يومية ${esc(selectedDate)}</h3>
              <form id="tr-close-form" class="form-grid">
                <div class="field"><label>النقد الفعلي المعدود (${esc(cur)})</label><input class="input num" name="actual" id="cl-actual" value="${esc(fmtMoneyInput(d.expected_dirhams))}" required /></div>
                <div class="field"><label>المحول للرئيسية (${esc(cur)})</label><input class="input num" name="transfer" id="cl-transfer" value="${esc(fmtMoneyInput(Math.max(0, d.expected_dirhams)))}" required /></div>
                <div class="field"><label>الفكة المتبقية لليوم التالي (${esc(cur)})</label><input class="input num" name="float_keep" id="cl-float" value="0" required /></div>
                <div class="field"><label>ملاحظة الإقفال</label><input class="input" name="note" /></div>
                <div class="span-full"><button type="submit" class="btn btn-primary" style="width:100%;">تأكيد إقفال اليوم نهائياً</button></div>
              </form>
            </div>
          </div>
        `}

        <div class="panel">
          <h3 class="panel-title" style="margin-bottom:12px;">حركات خزينة اليومية (${d.movements.length})</h3>
          ${d.movements.length ? `
            <div class="table-wrap"><table class="data-table">
              <thead><tr><th>الوقت</th><th>النوع</th><th>البيان</th><th>المستخدم</th><th class="num">وارد</th><th class="num">صادر</th></tr></thead>
              <tbody>${d.movements.map((m) => `<tr><td>${esc(fmtDateTime(m.created_at))}</td><td>${esc(m.kind)}</td><td>${esc(m.note)}</td><td>${esc(m.user_name)}</td><td class="num" style="color:var(--brand-green-dark);">${m.direction === 'in' ? esc(fmtMoney(m.amount_dirhams, cur)) : '—'}</td><td class="num" style="color:var(--danger);">${m.direction === 'out' ? esc(fmtMoney(m.amount_dirhams, cur)) : '—'}</td></tr>`).join('')}</tbody>
            </table></div>` : `<div class="empty-state"><h3>لا توجد حركات في هذا اليوم</h3></div>`}
        </div>
      `;

      body.querySelector('#tr-date').addEventListener('change', (e) => { selectedDate = e.target.value; load(); });
      body.querySelector('#tr-mov-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const fd = new FormData(e.target);
        const kind = fd.get('kind');
        try {
          await apiFetch('/api/treasury/movements', {
            method: 'POST',
            body: {
              treasury_type: 'daily',
              business_date: selectedDate,
              kind,
              direction: kind === 'withdrawal' ? 'out' : 'in',
              amount: fd.get('amount'),
              note: fd.get('note'),
            },
          });
          toast('تم تسجيل حركة الخزينة.', 'success');
          load();
        } catch (err) { toast(err.message, 'error'); }
      });
      body.querySelector('#tr-close-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const fd = new FormData(e.target);
        try {
          await apiFetch('/api/treasury/close-day', {
            method: 'POST',
            body: {
              business_date: selectedDate,
              actual_counted: fd.get('actual'),
              transferred_to_main: fd.get('transfer'),
              retained_float: fd.get('float_keep'),
              note: fd.get('note'),
            },
          });
          toast('تم إقفال اليوم بنجاح ولا يمكن تعديله بعد الآن.', 'success');
          load();
        } catch (err) { toast(err.message, 'error'); }
      });
    } else if (isManager) {
      const m = await apiFetch('/api/treasury/main');
      body.innerHTML = `
        <div class="kpi-grid">
          <div class="kpi-card"><span class="kpi-label">رصيد الخزينة الرئيسية</span><span class="kpi-value cyan">${esc(fmtMoney(m.balance_dirhams, cur))}</span></div>
          <div class="kpi-card"><span class="kpi-label">إجمالي الواردات</span><span class="kpi-value green">${esc(fmtMoney(m.total_in_dirhams, cur))}</span></div>
          <div class="kpi-card"><span class="kpi-label">إجمالي الصادرات</span><span class="kpi-value orange">${esc(fmtMoney(m.total_out_dirhams, cur))}</span></div>
          <div class="kpi-card"><span class="kpi-label">عدد الأيام المقفلة</span><span class="kpi-value">${m.closings.length}</span></div>
        </div>
        <div class="panel">
          <h3 class="panel-title" style="margin-bottom:12px;">حركات الخزينة الرئيسية</h3>
          ${m.movements.length ? `
            <div class="table-wrap"><table class="data-table">
              <thead><tr><th>التاريخ</th><th>النوع</th><th>البيان</th><th>المستخدم</th><th class="num">وارد</th><th class="num">صادر</th></tr></thead>
              <tbody>${m.movements.map((mv) => `<tr><td>${esc(mv.business_date)}</td><td>${esc(mv.kind)}</td><td>${esc(mv.note)}</td><td>${esc(mv.user_name)}</td><td class="num" style="color:var(--brand-green-dark);">${mv.direction === 'in' ? esc(fmtMoney(mv.amount_dirhams, cur)) : '—'}</td><td class="num" style="color:var(--danger);">${mv.direction === 'out' ? esc(fmtMoney(mv.amount_dirhams, cur)) : '—'}</td></tr>`).join('')}</tbody>
            </table></div>` : `<div class="empty-state"><h3>لا توجد حركات بعد</h3></div>`}
        </div>
        <div class="panel">
          <h3 class="panel-title" style="margin-bottom:12px;">سجل الإقفالات اليومية</h3>
          ${m.closings.length ? `
            <div class="table-wrap"><table class="data-table">
              <thead><tr><th>اليوم</th><th class="num">المتوقع</th><th class="num">الفعلي</th><th class="num">العجز/الزيادة</th><th class="num">المحوّل</th><th class="num">الفكة</th><th>المنفذ</th></tr></thead>
              <tbody>${m.closings.map((c) => `<tr><td>${esc(c.business_date)}</td><td class="num">${esc(fmtMoney(c.expected_dirhams, ''))}</td><td class="num">${esc(fmtMoney(c.actual_counted_dirhams, ''))}</td><td class="num" style="color:${c.variance_dirhams < 0 ? 'var(--danger)' : 'var(--brand-green-dark)'};">${esc(fmtMoney(c.variance_dirhams, ''))}</td><td class="num">${esc(fmtMoney(c.transferred_to_main_dirhams, ''))}</td><td class="num">${esc(fmtMoney(c.retained_float_dirhams, ''))}</td><td>${esc(c.closed_by_name)}</td></tr>`).join('')}</tbody>
            </table></div>` : `<div class="empty-state"><h3>لا توجد أيام مقفلة بعد</h3></div>`}
        </div>
      `;
    }
  }

  load();
}

/* ================= REPORTS & KPIS (MANAGER ONLY) ================= */

export async function renderReports(container, ctx) {
  const cur = ctx.catalog.settings.currency_label || 'د.ل';
  let dateFrom = ctx.today.slice(0, 8) + '01';
  let dateTo = ctx.today;

  async function load() {
    container.innerHTML = `<div class="panel">جاري إعداد التقرير...</div>`;
    try {
      const r = await apiFetch(`/api/reports?date_from=${encodeURIComponent(dateFrom)}&date_to=${encodeURIComponent(dateTo)}`);
      const c = r.current;
      const p = r.previous;
      const maxExp = Math.max(1, ...c.expenses_by_category.map((x) => x.total_dirhams));

      container.innerHTML = `
        <div class="page-lead">
          <div>
            <h2>التقارير والمؤشرات المالية</h2>
            <p>الإيرادات (قيمة الخدمات المنفذة) منفصلة تماماً عن المقبوضات النقدية، مع مقارنة بالفترة السابقة.</p>
          </div>
          <div class="btn-row">
            <button type="button" class="btn btn-sm" id="rep-print">طباعة التقرير</button>
            <button type="button" class="btn btn-sm btn-cyan" id="rep-csv">تصدير الفواتير CSV</button>
          </div>
        </div>

        <div class="panel">
          <div class="filter-bar" style="margin-bottom:0;">
            <button type="button" class="btn btn-sm" data-preset="today">اليوم</button>
            <button type="button" class="btn btn-sm" data-preset="week">آخر 7 أيام</button>
            <button type="button" class="btn btn-sm" data-preset="month">هذا الشهر</button>
            <input type="date" class="input" style="max-width:160px;" id="rep-from" value="${esc(dateFrom)}" />
            <input type="date" class="input" style="max-width:160px;" id="rep-to" value="${esc(dateTo)}" />
            <button type="button" class="btn btn-primary btn-sm" id="rep-apply">عرض</button>
          </div>
        </div>

        <div class="kpi-grid kpi-grid-5 section-gap">
          <div class="kpi-card"><span class="kpi-label">الإيرادات (الخدمات)</span><span class="kpi-value cyan">${esc(fmtMoney(c.revenue_dirhams, cur))}</span><span class="kpi-note">السابقة: ${esc(fmtMoney(p.revenue_dirhams, cur))}</span></div>
          <div class="kpi-card"><span class="kpi-label">المقبوضات النقدية</span><span class="kpi-value green">${esc(fmtMoney(c.cash_receipts_dirhams, cur))}</span><span class="kpi-note">منفصلة عن الإيرادات</span></div>
          <div class="kpi-card"><span class="kpi-label">المصروفات</span><span class="kpi-value orange">${esc(fmtMoney(c.expenses_dirhams, cur))}</span><span class="kpi-note">نسبتها للإيراد: ${esc(c.expense_ratio_percent)}</span></div>
          <div class="kpi-card"><span class="kpi-label">صافي الربح</span><span class="kpi-value ${c.net_profit_dirhams >= 0 ? 'green' : 'danger'}">${esc(fmtMoney(c.net_profit_dirhams, cur))}</span><span class="kpi-note">السابقة: ${esc(fmtMoney(p.net_profit_dirhams, cur))}</span></div>
          <div class="kpi-card"><span class="kpi-label">هامش الربح</span><span class="kpi-value">${esc(c.margin_percent)}</span><span class="kpi-note">صافي الربح ÷ الإيرادات</span></div>
        </div>

        <div class="kpi-grid">
          <div class="kpi-card"><span class="kpi-label">عدد الفواتير</span><span class="kpi-value">${c.invoice_count}</span><span class="kpi-note">السابقة: ${p.invoice_count}</span></div>
          <div class="kpi-card"><span class="kpi-label">الأمتار المغسولة</span><span class="kpi-value">${esc(fmtArea(c.area_cm2))}</span><span class="kpi-note">متوسط الفاتورة: ${esc(fmtMoney(c.avg_invoice_dirhams, cur))}</span></div>
          <div class="kpi-card"><span class="kpi-label">متوسط مدة الإنجاز</span><span class="kpi-value">${esc(c.avg_turnaround_hours)} س</span><span class="kpi-note">للفواتير المسلمة</span></div>
          <div class="kpi-card"><span class="kpi-label">التسليم في الموعد</span><span class="kpi-value green">${esc(c.on_time_rate)}%</span><span class="kpi-note">المستحقات: ${esc(fmtMoney(r.total_uncollected_dirhams, cur))}</span></div>
        </div>

        <div class="form-grid">
          <div class="panel">
            <h3 class="panel-title" style="margin-bottom:12px;">المصروفات حسب التصنيف</h3>
            ${c.expenses_by_category.length ? c.expenses_by_category.map((x) => `
              <div style="margin-bottom:10px;">
                <div style="display:flex;justify-content:space-between;font-size:13px;margin-bottom:4px;">
                  <span>${esc(x.category_name)}</span><strong class="num">${esc(fmtMoney(x.total_dirhams, cur))}</strong>
                </div>
                <div class="bar-track"><div class="bar-fill orange" style="width:${Math.round((x.total_dirhams / maxExp) * 100)}%;"></div></div>
              </div>
            `).join('') : '<p style="color:var(--ink-muted);">لا توجد مصروفات خلال هذه الفترة.</p>'}
          </div>
          <div class="panel">
            <h3 class="panel-title" style="margin-bottom:12px;">القطع الأكثر طلباً</h3>
            ${r.top_items.length ? `<div class="table-wrap"><table class="data-table"><thead><tr><th>النوع</th><th>العدد</th><th class="num">الإيراد</th></tr></thead><tbody>${r.top_items.map((x) => `<tr><td>${esc(x.item_type_label)} — ${esc(x.category)}</td><td>${x.pieces}</td><td class="num">${esc(fmtMoney(x.total_dirhams, cur))}</td></tr>`).join('')}</tbody></table></div>` : '<p style="color:var(--ink-muted);">لا توجد بيانات.</p>'}
          </div>
        </div>

        <div class="form-grid section-gap">
          <div class="panel">
            <h3 class="panel-title" style="margin-bottom:12px;">أفضل العملاء</h3>
            ${r.top_customers.length ? `<div class="table-wrap"><table class="data-table"><thead><tr><th>العميل</th><th>الفواتير</th><th class="num">القيمة</th></tr></thead><tbody>${r.top_customers.map((x) => `<tr><td>${esc(x.name)} (${esc(x.account_code)})</td><td>${x.invoice_count}</td><td class="num">${esc(fmtMoney(x.total_dirhams, cur))}</td></tr>`).join('')}</tbody></table></div>` : '<p style="color:var(--ink-muted);">لا توجد بيانات.</p>'}
          </div>
          <div class="panel">
            <h3 class="panel-title" style="margin-bottom:12px;">المستحقات غير المحصلة</h3>
            ${r.uncollected_invoices.length ? `<div class="table-wrap"><table class="data-table"><thead><tr><th>الفاتورة</th><th>العميل</th><th class="num">المتبقي</th></tr></thead><tbody>${r.uncollected_invoices.slice(0, 15).map((x) => `<tr><td class="mono">${esc(x.invoice_number)}</td><td>${esc(x.customer_name)}</td><td class="num" style="color:var(--brand-orange-dark);font-weight:700;">${esc(fmtMoney(x.remaining_dirhams, cur))}</td></tr>`).join('')}</tbody></table></div>` : '<p style="color:var(--ink-muted);">جميع الفواتير محصلة بالكامل.</p>'}
          </div>
        </div>
      `;

      container.querySelector('#rep-apply').addEventListener('click', () => {
        dateFrom = container.querySelector('#rep-from').value;
        dateTo = container.querySelector('#rep-to').value;
        load();
      });
      container.querySelectorAll('[data-preset]').forEach((b) => {
        b.addEventListener('click', () => {
          const p = b.dataset.preset;
          if (p === 'today') { dateFrom = ctx.today; dateTo = ctx.today; }
          else if (p === 'week') {
            const d = new Date(); d.setDate(d.getDate() - 6);
            dateFrom = d.toISOString().slice(0, 10); dateTo = ctx.today;
          } else { dateFrom = ctx.today.slice(0, 8) + '01'; dateTo = ctx.today; }
          load();
        });
      });
      container.querySelector('#rep-csv').addEventListener('click', () => downloadProtectedFile('/api/export/invoices', `shiny-clean-invoices-${ctx.today}.csv`).catch((e) => toast(e.message, 'error')));
      container.querySelector('#rep-print').addEventListener('click', () => {
        printReportHtml('تقرير الأداء المالي', `من ${dateFrom} إلى ${dateTo}`, `
          <div class="print-totals">
            <div><span>الإيرادات:</span><strong>${esc(fmtMoney(c.revenue_dirhams, cur))}</strong></div>
            <div><span>المقبوضات النقدية:</span><strong>${esc(fmtMoney(c.cash_receipts_dirhams, cur))}</strong></div>
            <div><span>المصروفات:</span><strong>${esc(fmtMoney(c.expenses_dirhams, cur))}</strong></div>
            <div class="grand"><span>صافي الربح (${esc(c.margin_percent)}):</span><span>${esc(fmtMoney(c.net_profit_dirhams, cur))}</span></div>
          </div>
        `, ctx.catalog.settings);
      });
    } catch (err) {
      container.innerHTML = `<div class="notice danger">${esc(err.message)}</div>`;
    }
  }

  load();
}
