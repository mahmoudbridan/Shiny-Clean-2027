/**
 * SHINY CLEAN — Operations Views: Dashboard, New Invoice, Tracking, Provisional Measure & Details
 */

import { apiFetch } from './api.js';
import { renderQrSvg } from './qrcode.js';
import { printInvoice, printItemLabels } from './print.js';
import {
  calcAreaPrice,
  confirmDialog,
  DELIVERY_MAP,
  esc,
  fmtArea,
  fmtCmAsM,
  fmtDate,
  fmtDateTime,
  fmtMoney,
  fmtMoneyInput,
  ITEM_TYPE_MAP,
  ITEM_TYPES,
  openModal,
  parseMetersToCm,
  parseMoney,
  PAYMENT_METHOD_MAP,
  safeWhatsAppUrl,
  STATUS_MAP,
  statusClass,
  TIER_MAP,
  toast,
} from './utils.js';

function getCatalogPrice(catalog, tier, itemType, category) {
  const list = catalog.price_items || [];
  return (
    list.find((p) => p.tier === tier && p.item_type === itemType && p.category === category && p.active) ||
    list.find((p) => p.tier === tier && p.item_type === itemType && p.active) ||
    list.find((p) => p.tier === 'individual' && p.item_type === itemType && p.active) ||
    { pricing_mode: itemType === 'carpet' || itemType === 'moquette' ? 'area' : 'piece', price_dirhams: 5000 }
  );
}

function getCategoriesForType(catalog, tier, itemType) {
  const cats = (catalog.price_items || [])
    .filter((p) => p.tier === tier && p.item_type === itemType && p.active)
    .map((p) => p.category);
  if (cats.length > 0) return [...new Set(cats)];
  return ['عادي'];
}

export async function renderDashboard(container, ctx) {
  const isManager = ctx.user.role === 'manager';
  const cur = ctx.catalog.settings.currency_label || 'د.ل';
  container.innerHTML = `<div class="panel">جاري تحميل لوحة المتابعة...</div>`;
  let data;
  try {
    data = await apiFetch('/api/dashboard');
  } catch (err) {
    container.innerHTML = `<div class="notice danger">${esc(err.message)}</div>`;
    return;
  }

  const backupBanner = isManager && data.needs_backup_reminder
    ? `<div class="notice warn">
        <span>تذكير يومي: لم يتم تنزيل نسخة احتياطية كاملة اليوم (${esc(data.last_backup_date ? `آخر نسخة: ${data.last_backup_date}` : 'لم تنشأ نسخة بعد')}).</span>
        <button type="button" class="btn btn-sm btn-orange" data-nav="import_export">فتح النسخ الاحتياطي</button>
      </div>`
    : '';

  const quickActionsHtml = !isManager
    ? `
      <div class="quick-grid">
        <button type="button" class="quick-tile primary" data-nav="new_invoice">
          <h3>فاتورة جديدة</h3>
          <p>استلام سريع (نهائية أو مبدئية) وحساب فوري</p>
        </button>
        <button type="button" class="quick-tile" id="rec-scan-btn">
          <h3>بحث / مسح رمز QR</h3>
          <p>افتح الفاتورة بالرقم أو الهاتف أو قارئ USB</p>
        </button>
        <button type="button" class="quick-tile" data-nav-filter="ready">
          <h3>تسليم الفواتير</h3>
          <p>عرض الفواتير الجاهزة للاستلام (${esc(data.counts.ready)})</p>
        </button>
        <button type="button" class="quick-tile" data-nav="expenses">
          <h3>إضافة مصروف</h3>
          <p>تسجيل مصروف سريع من خزينة اليومية</p>
        </button>
      </div>
    `
    : '';

  const kpiManagerRow = isManager && data.manager_kpis
    ? `
      <div class="kpi-grid">
        <div class="kpi-card">
          <span class="kpi-label">المقبوضات النقدية اليوم</span>
          <span class="kpi-value green">${esc(fmtMoney(data.manager_kpis.today_cash_dirhams, cur))}</span>
          <span class="kpi-note">من المدفوعات النقدية المسجلة اليوم</span>
        </div>
        <div class="kpi-card">
          <span class="kpi-label">المستحقات غير المحصلة</span>
          <span class="kpi-value orange">${esc(fmtMoney(data.manager_kpis.total_receivables_dirhams, cur))}</span>
          <span class="kpi-note">متبقي الفواتير الفعالة</span>
        </div>
        <div class="kpi-card">
          <span class="kpi-label">مديونية الحسابات الآجلة</span>
          <span class="kpi-value danger">${esc(fmtMoney(data.manager_kpis.credit_debt_dirhams, cur))}</span>
          <span class="kpi-note">منفصلة تماماً عن المحافظ</span>
        </div>
        <div class="kpi-card">
          <span class="kpi-label">أرصدة المحافظ (التزام)</span>
          <span class="kpi-value cyan">${esc(fmtMoney(data.manager_kpis.wallet_liability_dirhams, cur))}</span>
          <span class="kpi-note">لا تُحتسب إيراداً قبل استخدامها</span>
        </div>
      </div>
    `
    : '';

  const urgentRows = (data.urgent_invoices || [])
    .map(
      (i) => `
      <tr>
        <td class="mono"><strong>${esc(i.invoice_number)}</strong></td>
        <td>${esc(i.customer_name || '')}${i.is_provisional ? ' · <span class="status-warn">مبدئية (تنتظر القياس)</span>' : ''}${i.is_express ? ' · <span class="status-warn">مستعجل</span>' : ''}</td>
        <td><span class="status-text ${statusClass(i.status)}">${esc(STATUS_MAP[i.status] || i.status)}</span></td>
        <td>
          ${i.past_20_days ? `<span class="status-warn">تجاوز 20 يوماً (${i.liability_days} ي)</span>` : i.approaching_20_days ? `<span class="status-warn">قارب 20 يوماً (${i.liability_days} ي)</span>` : i.is_overdue ? `<span class="status-warn">متأخرة</span>` : esc(fmtDate(i.expected_delivery_at))}
        </td>
        <td class="num">${esc(fmtMoney(i.live_remaining_dirhams, cur))}</td>
        <td><button type="button" class="btn btn-sm" data-open-inv="${i.id}">فتح</button></td>
      </tr>
    `
    )
    .join('');

  container.innerHTML = `
    ${backupBanner}
    ${quickActionsHtml}

    <div class="kpi-grid kpi-grid-5">
      <button type="button" class="kpi-card clickable" data-nav-filter="waiting">
        <span class="kpi-label">في الانتظار</span>
        <span class="kpi-value yellow">${esc(data.counts.waiting)}</span>
        <span class="kpi-note">بانتظار بدء الغسيل</span>
      </button>
      <button type="button" class="kpi-card clickable" data-nav-filter="washing">
        <span class="kpi-label">قيد الغسيل</span>
        <span class="kpi-value cyan">${esc(data.counts.washing)}</span>
        <span class="kpi-note">تحت المعالجة الآن</span>
      </button>
      <button type="button" class="kpi-card clickable" data-nav-filter="ready">
        <span class="kpi-label">جاهزة للاستلام</span>
        <span class="kpi-value green">${esc(data.counts.ready)}</span>
        <span class="kpi-note">بانتظار تسليم العميل</span>
      </button>
      <button type="button" class="kpi-card clickable" data-nav-provisional="1">
        <span class="kpi-label">مبدئية تنتظر القياس</span>
        <span class="kpi-value orange">${esc(data.provisional_count)}</span>
        <span class="kpi-note">امسح رمز QR لإكمالها</span>
      </button>
      <button type="button" class="kpi-card clickable" data-nav-filter="ready">
        <span class="kpi-label">متأخرة / قرب 20 يوماً</span>
        <span class="kpi-value danger">${esc(data.overdue_count + data.approaching_20_count)}</span>
        <span class="kpi-note">${esc(data.overdue_count)} متأخرة · ${esc(data.approaching_20_count)} قرب 20 ي</span>
      </button>
    </div>

    ${kpiManagerRow}

    <div class="panel">
      <div class="panel-header">
        <div>
          <h3 class="panel-title">فواتير تحتاج متابعة سريعة</h3>
          <p class="panel-subtitle">المبدئية، المستعجلة، المتأخرة، وما قارب مهلة 20 يوماً</p>
        </div>
        <div class="btn-row">
          <button type="button" class="btn btn-sm" data-nav="invoices">كل الفواتير</button>
          <button type="button" class="btn btn-sm btn-primary" data-nav="new_invoice">فاتورة جديدة</button>
        </div>
      </div>
      ${
        urgentRows
          ? `<div class="table-wrap"><table class="data-table">
              <thead><tr><th>الرقم</th><th>العميل والملاحظة</th><th>الحالة</th><th>التنبيه / الموعد</th><th class="num">المتبقي</th><th></th></tr></thead>
              <tbody>${urgentRows}</tbody>
            </table></div>`
          : `<div class="empty-state">
              <h3>لا توجد فواتير عاجلة حالياً</h3>
              <p>ابدأ بإضافة أول فاتورة لتظهر هنا مراحل المتابعة والتنبيهات.</p>
              <button type="button" class="btn btn-primary" data-nav="new_invoice">إنشاء فاتورة جديدة</button>
            </div>`
      }
    </div>
  `;

  container.querySelectorAll('[data-nav]').forEach((btn) => {
    btn.addEventListener('click', () => ctx.navigate(btn.dataset.nav));
  });
  container.querySelectorAll('[data-nav-filter]').forEach((btn) => {
    btn.addEventListener('click', () => ctx.navigate('invoices', { status: btn.dataset.navFilter }));
  });
  container.querySelectorAll('[data-nav-provisional]').forEach((btn) => {
    btn.addEventListener('click', () => ctx.navigate('invoices', { provisional: '1' }));
  });
  container.querySelectorAll('[data-open-inv]').forEach((btn) => {
    btn.addEventListener('click', () => openInvoiceDetailModal(ctx, Number(btn.dataset.openInv), () => renderDashboard(container, ctx)));
  });
  const scanBtn = container.querySelector('#rec-scan-btn');
  if (scanBtn) {
    scanBtn.addEventListener('click', () => {
      const inp = document.querySelector('#global-barcode-input');
      if (inp) {
        inp.focus();
        toast('امسح رمز QR أو اكتب رقم الفاتورة واضغط Enter', 'info');
      } else {
        ctx.navigate('invoices');
      }
    });
  }
}

/* ================= NEW INVOICE BUILDER ================= */

export function openQuickCustomerModal(ctx, onCreated) {
  const isManager = ctx.user.role === 'manager';
  openModal({
    title: 'إضافة عميل جديد',
    bodyHtml: `
      <form id="qc-form" class="form-grid">
        <div class="field">
          <label>اسم العميل *</label>
          <input class="input" name="name" required placeholder="مثال: أحمد سالم" />
        </div>
        <div class="field">
          <label>رقم الهاتف (فريد) *</label>
          <input class="input mono" name="phone" required placeholder="0912345678" />
        </div>
        <div class="field">
          <label>نوع العميل</label>
          <select class="select" name="tier">
            <option value="individual">فرد (السعر العادي)</option>
            <option value="laundry">مغسلة صغرى (أسعار الجملة)</option>
            <option value="organization">جهة / شركة</option>
          </select>
        </div>
        <div class="field">
          <label>العنوان</label>
          <input class="input" name="address" placeholder="الحي / الشارع" />
        </div>
        ${isManager ? `
          <div class="field">
            <label class="check-row" style="margin-top:26px;">
              <input type="checkbox" name="credit_allowed" /> السماح بالحساب الآجل
            </label>
          </div>
          <div class="field">
            <label>سقف الدين (${esc(ctx.catalog.settings.currency_label)})</label>
            <input class="input num" name="credit_limit" value="${esc(fmtMoneyInput(ctx.catalog.settings.default_credit_limit_dirhams))}" />
          </div>
        ` : ''}
      </form>
    `,
    footerHtml: `
      <button type="submit" form="qc-form" class="btn btn-primary">حفظ العميل</button>
      <button type="button" class="btn" data-modal-close>إلغاء</button>
    `,
    onMount(el, close) {
      el.querySelector('#qc-form').addEventListener('submit', async (e) => {
        e.preventDefault();
        const fd = new FormData(e.target);
        try {
          const created = await apiFetch('/api/customers', {
            method: 'POST',
            body: {
              name: fd.get('name'),
              phone: fd.get('phone'),
              tier: fd.get('tier'),
              address: fd.get('address'),
              credit_allowed: Boolean(fd.get('credit_allowed')),
              credit_limit: fd.get('credit_limit') || '',
            },
          });
          toast(`تم تسجيل العميل (${created.account_code})`, 'success');
          close();
          if (onCreated) onCreated(created);
        } catch (err) {
          toast(err.message, 'error');
        }
      });
    },
  });
}

export async function renderNewInvoice(container, ctx) {
  const isManager = ctx.user.role === 'manager';
  const cur = ctx.catalog.settings.currency_label || 'د.ل';
  const zones = (ctx.catalog.delivery_zones || []).filter((z) => z.active);

  function createInitialState() {
    return {
      customer: null,
      is_provisional: false,
      is_express: false,
      express_fee_dirhams: 0,
      expected_delivery_at: '',
      customer_sub_code: '',
      discount_dirhams: 0,
      delivery_required: false,
      delivery_zone_id: zones[0]?.id || '',
      delivery_address: '',
      delivery_scheduled_at: '',
      delivery_driver: '',
      initial_payment_method: 'cash',
      initial_payment_dirhams: 0,
      use_credit: false,
      start_washing: false,
      notes: '',
      items: [createBlankItem('individual', ctx.catalog)],
    };
  }

  let state = createInitialState();

  function resetForm() {
    state = createInitialState();
    render();
  }

  function createBlankItem(tier, catalog, copyFrom = null) {
    const itemType = copyFrom?.item_type || 'carpet';
    const category = copyFrom?.category || getCategoriesForType(catalog, tier, itemType)[0];
    const p = getCatalogPrice(catalog, tier, itemType, category);
    return {
      item_type: itemType,
      category,
      pricing_mode: p.pricing_mode,
      length_m: copyFrom?.length_m || '',
      width_m: copyFrom?.width_m || '',
      quantity: copyFrom?.quantity || 1,
      unit_price_dirhams: copyFrom?.unit_price_dirhams ?? p.price_dirhams,
      defects_note: copyFrom?.defects_note || '',
    };
  }

  function computeTotals() {
    const lineResults = state.items.map((it) => {
      if (it.pricing_mode === 'area') {
        const lcm = state.is_provisional ? 0 : parseMetersToCm(it.length_m);
        const wcm = state.is_provisional ? 0 : parseMetersToCm(it.width_m);
        const qty = Math.max(1, Number(it.quantity) || 1);
        const area = lcm * wcm * qty;
        const price = lcm > 0 && wcm > 0 ? calcAreaPrice(lcm, wcm, it.unit_price_dirhams) * qty : 0;
        return { area, price };
      }
      const qty = Math.max(1, Number(it.quantity) || 1);
      return { area: 0, price: it.unit_price_dirhams * qty };
    });
    const subtotal = lineResults.reduce((s, r) => s + r.price, 0);
    const express = state.is_express ? state.express_fee_dirhams : 0;
    const zone = zones.find((z) => String(z.id) === String(state.delivery_zone_id));
    const delivery = state.delivery_required && zone ? zone.fee_dirhams : 0;
    const discount = isManager ? Math.min(state.discount_dirhams, subtotal + express + delivery) : 0;
    const total = Math.max(0, subtotal + express + delivery - discount);
    const paid = state.use_credit ? 0 : state.initial_payment_dirhams;
    const remaining = Math.max(0, total - paid);
    return { lineResults, subtotal, express, delivery, discount, total, paid, remaining };
  }

  function refreshSummary() {
    const t = computeTotals();
    container.querySelectorAll('[data-line-area]').forEach((el) => {
      const idx = Number(el.dataset.lineArea);
      el.textContent = state.items[idx]?.pricing_mode === 'area'
        ? (state.is_provisional ? 'مبدئية' : fmtArea(t.lineResults[idx]?.area || 0))
        : `${state.items[idx]?.quantity || 1} قطعة`;
    });
    container.querySelectorAll('[data-line-total]').forEach((el) => {
      const idx = Number(el.dataset.lineTotal);
      el.textContent = fmtMoney(t.lineResults[idx]?.price || 0, '');
    });
    const set = (id, val) => {
      const node = container.querySelector(id);
      if (node) node.textContent = val;
    };
    set('#sum-subtotal', fmtMoney(t.subtotal, cur));
    set('#sum-express', fmtMoney(t.express, cur));
    set('#sum-delivery', fmtMoney(t.delivery, cur));
    set('#sum-discount', `- ${fmtMoney(t.discount, cur)}`);
    set('#sum-total', fmtMoney(t.total, cur));
    set('#sum-remaining', fmtMoney(t.remaining, cur));
  }

  function render() {
    const tier = state.customer?.tier || 'individual';
    const itemsRows = state.items
      .map((it, idx) => {
        const cats = getCategoriesForType(ctx.catalog, tier, it.item_type);
        const typeOpts = ITEM_TYPES.map((t) => `<option value="${t.key}" ${it.item_type === t.key ? 'selected' : ''}>${esc(t.label)}</option>`).join('');
        const catOpts = cats.map((c) => `<option value="${esc(c)}" ${it.category === c ? 'selected' : ''}>${esc(c)}</option>`).join('');
        const isArea = it.pricing_mode === 'area';
        return `
          <tr data-row="${idx}">
            <td>${idx + 1}</td>
            <td><select class="select" data-field="item_type" data-idx="${idx}">${typeOpts}</select></td>
            <td><select class="select" data-field="category" data-idx="${idx}">${catOpts}</select></td>
            <td>
              ${
                isArea && !state.is_provisional
                  ? `<input class="input num" style="width:82px;" data-field="length_m" data-idx="${idx}" value="${esc(it.length_m)}" placeholder="طول" />`
                  : `<span style="color:var(--ink-muted);font-size:12px;">${state.is_provisional && isArea ? 'لاحقاً' : '—'}</span>`
              }
            </td>
            <td>
              ${
                isArea && !state.is_provisional
                  ? `<input class="input num" style="width:82px;" data-field="width_m" data-idx="${idx}" value="${esc(it.width_m)}" placeholder="عرض" />`
                  : `<span style="color:var(--ink-muted);font-size:12px;">${state.is_provisional && isArea ? 'لاحقاً' : '—'}</span>`
              }
            </td>
            <td><input class="input num" style="width:68px;" type="number" min="1" data-field="quantity" data-idx="${idx}" value="${esc(it.quantity)}" /></td>
            <td class="num" data-line-area="${idx}">—</td>
            <td>
              ${
                isManager
                  ? `<input class="input num" style="width:88px;" data-field="unit_price" data-idx="${idx}" value="${esc(fmtMoneyInput(it.unit_price_dirhams))}" />`
                  : `<span class="num">${esc(fmtMoney(it.unit_price_dirhams, ''))}</span>`
              }
            </td>
            <td class="num" style="font-weight:700;" data-line-total="${idx}">—</td>
            <td><input class="input" style="min-width:110px;" data-field="defects_note" data-idx="${idx}" value="${esc(it.defects_note)}" placeholder="عيوب / ملاحظة" /></td>
            <td>
              <button type="button" class="btn btn-sm btn-ghost" data-remove-item="${idx}" ${state.items.length === 1 ? 'disabled' : ''}>حذف</button>
            </td>
          </tr>
        `;
      })
      .join('');

    container.innerHTML = `
      <div class="page-lead">
        <div>
          <h2>فاتورة جديدة</h2>
          <p>ابحث عن العميل، أضف القطع (اضغط Enter من الطول ← العرض ← سطر جديد)، ويقبل الأرقام العربية والإنجليزية والفاصلة العشرية.</p>
        </div>
        <div class="btn-row">
          <label class="check-row" style="padding:8px 14px;background:${state.is_provisional ? 'var(--brand-orange-wash)' : 'var(--bg-surface)'};border:1px solid ${state.is_provisional ? '#f7c79a' : 'var(--border-hairline)'};border-radius:var(--radius-sm);">
            <input type="checkbox" id="chk-provisional" ${state.is_provisional ? 'checked' : ''} />
            فاتورة مبدئية (بدون قياس الآن)
          </label>
        </div>
      </div>

      <div class="split-layout">
        <div>
          <!-- Customer Selection -->
          <div class="panel">
            <div class="panel-header">
              <div>
                <h3 class="panel-title">1. بيانات العميل</h3>
                <p class="panel-subtitle">تُطبق قائمة الأسعار الخاصة (فرد / مغسلة صغرى / جهة) تلقائياً</p>
              </div>
              <button type="button" class="btn btn-sm btn-cyan" id="btn-new-customer">+ عميل جديد</button>
            </div>
            ${
              state.customer
                ? `<div class="selected-customer-strip">
                    <div>
                      <strong>${esc(state.customer.name)}</strong>
                      <div class="meta-line">
                        <span class="mono">${esc(state.customer.account_code)}</span>
                        <span>·</span><span class="mono">${esc(state.customer.phone)}</span>
                        <span>·</span><span>${esc(TIER_MAP[state.customer.tier] || state.customer.tier)}</span>
                        <span>·</span><span>المحفظة: ${esc(fmtMoney(state.customer.wallet_balance_dirhams, cur))}</span>
                        ${state.customer.credit_allowed ? `<span>·</span><span>الآجل: ${esc(fmtMoney(state.customer.credit_balance_dirhams, cur))} / ${esc(fmtMoney(state.customer.credit_limit_dirhams, cur))}</span>` : ''}
                      </div>
                    </div>
                    <button type="button" class="btn btn-sm" id="btn-change-customer">تغيير</button>
                  </div>`
                : `<div>
                    <input class="input" id="cust-search-input" placeholder="ابحث بالاسم أو رقم الهاتف أو رقم الحساب (SC-0001)..." autocomplete="off" />
                    <div id="cust-search-results"></div>
                  </div>`
            }
            <div class="form-grid" style="margin-top:14px;">
              <div class="field">
                <label>كود زبون المغسلة (اختياري للمغاسل الصغرى)</label>
                <input class="input mono" id="inp-sub-code" value="${esc(state.customer_sub_code)}" placeholder="مثال: L-204" />
              </div>
              <div class="field">
                <label>موعد التسليم المتوقع</label>
                <input class="input" type="datetime-local" id="inp-expected" value="${esc(state.expected_delivery_at)}" />
              </div>
            </div>
          </div>

          <!-- Items Editor -->
          <div class="panel items-editor">
            <div class="panel-header">
              <div>
                <h3 class="panel-title">2. تفاصيل القطع</h3>
                <p class="panel-subtitle">${state.is_provisional ? 'وضع الفاتورة المبدئية: سجّل النوع والعدد فقط وسيتم القياس لاحقاً بمسح رمز QR.' : 'السجاد بالمتر المربع، والمفروشات الأخرى بالقطعة.'}</p>
              </div>
              <div class="btn-row">
                <button type="button" class="btn btn-sm" id="btn-dup-item">تكرار السابقة</button>
                <button type="button" class="btn btn-sm btn-cyan" id="btn-add-item">+ قطعة</button>
              </div>
            </div>
            <div class="table-wrap">
              <table class="data-table">
                <thead>
                  <tr>
                    <th>#</th><th>النوع</th><th>التصنيف</th><th>الطول (م)</th><th>العرض (م)</th><th>العدد</th>
                    <th class="num">المساحة</th><th>سعر الوحدة</th><th class="num">الإجمالي</th><th>عيوب</th><th></th>
                  </tr>
                </thead>
                <tbody>${itemsRows}</tbody>
              </table>
            </div>
          </div>

          <!-- Express & Delivery -->
          <div class="panel">
            <h3 class="panel-title" style="margin-bottom:14px;">3. الاستعجال والتوصيل والملاحظات</h3>
            <div class="form-grid">
              <div class="field">
                <label class="check-row">
                  <input type="checkbox" id="chk-express" ${state.is_express ? 'checked' : ''} />
                  خدمة مستعجلة (تحديد القيمة يدوياً الآن)
                </label>
                ${state.is_express ? `<input class="input num" id="inp-express-fee" value="${esc(fmtMoneyInput(state.express_fee_dirhams))}" placeholder="إضافة الاستعجال (${esc(cur)})" />` : ''}
              </div>
              <div class="field">
                <label class="check-row">
                  <input type="checkbox" id="chk-delivery" ${state.delivery_required ? 'checked' : ''} />
                  طلب توصيل
                </label>
              </div>
            </div>
            ${
              state.delivery_required
                ? `<div class="form-grid form-grid-3" style="margin-top:12px;">
                    <div class="field">
                      <label>المنطقة (تُحتسب الرسوم تلقائياً)</label>
                      <select class="select" id="sel-zone">
                        ${zones.map((z) => `<option value="${z.id}" ${String(z.id) === String(state.delivery_zone_id) ? 'selected' : ''}>${esc(z.name)} (${esc(fmtMoney(z.fee_dirhams, cur))})</option>`).join('')}
                      </select>
                    </div>
                    <div class="field">
                      <label>عنوان التوصيل</label>
                      <input class="input" id="inp-deliv-addr" value="${esc(state.delivery_address)}" />
                    </div>
                    <div class="field">
                      <label>اسم المندوب (اختياري)</label>
                      <input class="input" id="inp-deliv-driver" value="${esc(state.delivery_driver)}" />
                    </div>
                  </div>`
                : ''
            }
            <div class="field" style="margin-top:12px;">
              <label>ملاحظات إضافية على الفاتورة</label>
              <input class="input" id="inp-notes" value="${esc(state.notes)}" placeholder="أي توجيهات خاصة بالاستلام أو الغسيل..." />
            </div>
          </div>
        </div>

        <!-- Summary & Payment Panel -->
        <div class="panel" style="position:sticky;top:84px;">
          <h3 class="panel-title" style="margin-bottom:16px;">ملخص الفاتورة والدفع</h3>
          <div class="summary-list">
            <div class="summary-row"><span>إجمالي القطع</span><span class="num" id="sum-subtotal">0.000</span></div>
            <div class="summary-row"><span>إضافة الاستعجال</span><span class="num" id="sum-express">0.000</span></div>
            <div class="summary-row"><span>رسوم التوصيل</span><span class="num" id="sum-delivery">0.000</span></div>
            <div class="summary-row"><span>الخصم</span><span class="num" id="sum-discount">- 0.000</span></div>
            ${
              isManager
                ? `<div class="field">
                    <label>خصم المدير (${esc(cur)})</label>
                    <input class="input num" id="inp-discount" value="${esc(fmtMoneyInput(state.discount_dirhams))}" />
                  </div>`
                : ''
            }
            <div class="summary-row total"><span>الإجمالي النهائي</span><span class="num" id="sum-total">0.000</span></div>
          </div>

          <hr style="border:0;border-top:1px solid var(--border-hairline);margin:16px 0;" />

          <div class="field" style="margin-bottom:12px;">
            <label>طريقة الدفع عند الاستلام</label>
            <select class="select" id="sel-pay-method">
              <option value="cash" ${state.initial_payment_method === 'cash' ? 'selected' : ''}>نقدي</option>
              <option value="wallet" ${state.initial_payment_method === 'wallet' ? 'selected' : ''}>من المحفظة</option>
              <option value="bank" ${state.initial_payment_method === 'bank' ? 'selected' : ''}>تحويل مصرفي</option>
            </select>
          </div>
          <div class="field" style="margin-bottom:10px;">
            <label>المبلغ المدفوع الآن / العربون (${esc(cur)})</label>
            <div style="display:flex;gap:6px;">
              <input class="input num" id="inp-init-pay" value="${esc(fmtMoneyInput(state.initial_payment_dirhams))}" ${state.use_credit ? 'disabled' : ''} />
              <button type="button" class="btn btn-sm" id="btn-pay-full">كامل</button>
            </div>
          </div>
          <label class="check-row" style="margin-bottom:10px;">
            <input type="checkbox" id="chk-credit" ${state.use_credit ? 'checked' : ''} ${state.customer && !state.customer.credit_allowed ? 'disabled' : ''} />
            تسجيل الفاتورة على الحساب الآجل
          </label>
          <label class="check-row" style="margin-bottom:16px;">
            <input type="checkbox" id="chk-start-wash" ${state.start_washing ? 'checked' : ''} />
            الانتقال إلى «قيد الغسيل» مباشرة
          </label>

          <div class="summary-row remaining" style="margin-bottom:16px;">
            <span>المتبقي</span><span class="num" id="sum-remaining">0.000</span>
          </div>

          <button type="button" class="btn btn-primary btn-lg" id="btn-save-invoice" style="width:100%;">
            ${state.is_provisional ? 'حفظ وطباعة فاتورة مبدئية' : 'حفظ الفاتورة وإصدار رمز QR'}
          </button>
          <p style="font-size:11.5px;color:var(--ink-muted);margin:10px 0 0;">يمكن بدء الغسيل مباشرة حتى دون دفع عربون، ويُحصَّل المتبقي عند التسليم أو يُرحّل للآجل.</p>
        </div>
      </div>
    `;

    bindEvents();
    refreshSummary();
  }

  function bindEvents() {
    container.querySelector('#chk-provisional')?.addEventListener('change', (e) => {
      state.is_provisional = e.target.checked;
      render();
    });
    container.querySelector('#btn-new-customer')?.addEventListener('click', () => {
      openQuickCustomerModal(ctx, (c) => {
        state.customer = c;
        state.delivery_address = c.address || '';
        state.items = state.items.map((it) => {
          const p = getCatalogPrice(ctx.catalog, c.tier, it.item_type, it.category);
          return { ...it, unit_price_dirhams: p.price_dirhams, pricing_mode: p.pricing_mode };
        });
        render();
      });
    });
    container.querySelector('#btn-change-customer')?.addEventListener('click', () => {
      state.customer = null;
      state.use_credit = false;
      render();
    });

    const searchInp = container.querySelector('#cust-search-input');
    const resultsBox = container.querySelector('#cust-search-results');
    if (searchInp && resultsBox) {
      let timer;
      const runSearch = async (q) => {
        try {
          const list = await apiFetch(`/api/customers?q=${encodeURIComponent(q)}&limit=8`);
          if (list.length === 0) {
            resultsBox.innerHTML = `<div style="padding:10px;color:var(--ink-muted);font-size:12.5px;">لا توجد نتائج — يمكنك إضافة عميل جديد من الزر أعلاه.</div>`;
            return;
          }
          resultsBox.className = 'customer-search-results';
          resultsBox.innerHTML = list
            .map(
              (c) => `
              <button type="button" class="search-result-item" data-pick-cust="${c.id}">
                <span><strong>${esc(c.name)}</strong> · <span class="mono">${esc(c.phone)}</span></span>
                <span style="color:var(--ink-muted);font-size:12px;">${esc(c.account_code)} · ${esc(TIER_MAP[c.tier] || '')}</span>
              </button>
            `
            )
            .join('');
          resultsBox.querySelectorAll('[data-pick-cust]').forEach((btn) => {
            btn.addEventListener('click', () => {
              const picked = list.find((x) => x.id === Number(btn.dataset.pickCust));
              if (!picked) return;
              state.customer = picked;
              state.delivery_address = picked.address || '';
              state.items = state.items.map((it) => {
                const p = getCatalogPrice(ctx.catalog, picked.tier, it.item_type, it.category);
                return { ...it, unit_price_dirhams: p.price_dirhams, pricing_mode: p.pricing_mode };
              });
              render();
            });
          });
        } catch {
          // ignore transient search error
        }
      };
      searchInp.addEventListener('input', () => {
        clearTimeout(timer);
        timer = setTimeout(() => runSearch(searchInp.value), 160);
      });
      searchInp.addEventListener('focus', () => runSearch(searchInp.value));
    }

    container.querySelector('#inp-sub-code')?.addEventListener('input', (e) => { state.customer_sub_code = e.target.value; });
    container.querySelector('#inp-expected')?.addEventListener('change', (e) => { state.expected_delivery_at = e.target.value; });
    container.querySelector('#chk-express')?.addEventListener('change', (e) => { state.is_express = e.target.checked; render(); });
    container.querySelector('#inp-express-fee')?.addEventListener('input', (e) => { state.express_fee_dirhams = parseMoney(e.target.value); refreshSummary(); });
    container.querySelector('#chk-delivery')?.addEventListener('change', (e) => { state.delivery_required = e.target.checked; render(); });
    container.querySelector('#sel-zone')?.addEventListener('change', (e) => { state.delivery_zone_id = e.target.value; refreshSummary(); });
    container.querySelector('#inp-deliv-addr')?.addEventListener('input', (e) => { state.delivery_address = e.target.value; });
    container.querySelector('#inp-deliv-driver')?.addEventListener('input', (e) => { state.delivery_driver = e.target.value; });
    container.querySelector('#inp-notes')?.addEventListener('input', (e) => { state.notes = e.target.value; });
    container.querySelector('#inp-discount')?.addEventListener('input', (e) => { state.discount_dirhams = parseMoney(e.target.value); refreshSummary(); });
    container.querySelector('#sel-pay-method')?.addEventListener('change', (e) => { state.initial_payment_method = e.target.value; });
    container.querySelector('#inp-init-pay')?.addEventListener('input', (e) => { state.initial_payment_dirhams = parseMoney(e.target.value); refreshSummary(); });
    container.querySelector('#btn-pay-full')?.addEventListener('click', () => {
      const t = computeTotals();
      state.use_credit = false;
      state.initial_payment_dirhams = t.total;
      const inp = container.querySelector('#inp-init-pay');
      if (inp) inp.value = fmtMoneyInput(t.total);
      refreshSummary();
    });
    container.querySelector('#chk-credit')?.addEventListener('change', (e) => {
      state.use_credit = e.target.checked;
      render();
    });
    container.querySelector('#chk-start-wash')?.addEventListener('change', (e) => { state.start_washing = e.target.checked; });

    container.querySelector('#btn-add-item')?.addEventListener('click', () => {
      state.items.push(createBlankItem(state.customer?.tier || 'individual', ctx.catalog));
      render();
      const lastLen = container.querySelector(`[data-field="length_m"][data-idx="${state.items.length - 1}"]`);
      if (lastLen) lastLen.focus();
    });
    container.querySelector('#btn-dup-item')?.addEventListener('click', () => {
      const last = state.items[state.items.length - 1];
      state.items.push(createBlankItem(state.customer?.tier || 'individual', ctx.catalog, last));
      render();
    });

    container.querySelectorAll('[data-remove-item]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (state.items.length <= 1) return;
        state.items.splice(Number(btn.dataset.removeItem), 1);
        render();
      });
    });

    container.querySelectorAll('[data-field]').forEach((el) => {
      const idx = Number(el.dataset.idx);
      const field = el.dataset.field;
      const tier = state.customer?.tier || 'individual';

      if (field === 'item_type') {
        el.addEventListener('change', () => {
          const itemType = el.value;
          const cat = getCategoriesForType(ctx.catalog, tier, itemType)[0];
          const p = getCatalogPrice(ctx.catalog, tier, itemType, cat);
          state.items[idx] = { ...state.items[idx], item_type: itemType, category: cat, pricing_mode: p.pricing_mode, unit_price_dirhams: p.price_dirhams };
          render();
        });
      } else if (field === 'category') {
        el.addEventListener('change', () => {
          const p = getCatalogPrice(ctx.catalog, tier, state.items[idx].item_type, el.value);
          state.items[idx] = { ...state.items[idx], category: el.value, pricing_mode: p.pricing_mode, unit_price_dirhams: p.price_dirhams };
          render();
        });
      } else if (field === 'length_m' || field === 'width_m') {
        el.addEventListener('input', () => {
          state.items[idx][field] = el.value;
          refreshSummary();
        });
        // Enter-key rapid navigation: Length -> Width -> New Row!
        el.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            if (field === 'length_m') {
              const wInput = container.querySelector(`[data-field="width_m"][data-idx="${idx}"]`);
              if (wInput) wInput.focus();
            } else if (field === 'width_m') {
              state.items.push(createBlankItem(tier, ctx.catalog, state.items[idx]));
              render();
              const nextLen = container.querySelector(`[data-field="length_m"][data-idx="${state.items.length - 1}"]`);
              if (nextLen) nextLen.focus();
            }
          }
        });
      } else if (field === 'quantity') {
        el.addEventListener('input', () => {
          state.items[idx].quantity = Math.max(1, Number(el.value) || 1);
          refreshSummary();
        });
      } else if (field === 'unit_price') {
        el.addEventListener('input', () => {
          state.items[idx].unit_price_dirhams = parseMoney(el.value);
          refreshSummary();
        });
      } else if (field === 'defects_note') {
        el.addEventListener('input', () => {
          state.items[idx].defects_note = el.value;
        });
      }
    });

    container.querySelector('#btn-save-invoice')?.addEventListener('click', async () => {
      if (!state.customer) {
        toast('يرجى اختيار عميل أو إضافة عميل جديد أولاً.', 'warn');
        return;
      }
      if (!state.is_provisional) {
        for (let i = 0; i < state.items.length; i++) {
          const it = state.items[i];
          if (it.pricing_mode === 'area' && (parseMetersToCm(it.length_m) <= 0 || parseMetersToCm(it.width_m) <= 0)) {
            toast(`يرجى إدخال الطول والعرض للقطعة رقم ${i + 1} (أو فعّل خيار الفاتورة المبدئية).`, 'warn');
            return;
          }
        }
      }
      const btn = container.querySelector('#btn-save-invoice');
      btn.disabled = true;
      try {
        const created = await apiFetch('/api/invoices', {
          method: 'POST',
          body: {
            customer_id: state.customer.id,
            customer_sub_code: state.customer_sub_code,
            is_provisional: state.is_provisional,
            is_express: state.is_express,
            express_fee_dirhams: state.express_fee_dirhams,
            expected_delivery_at: state.expected_delivery_at,
            discount_dirhams: isManager ? state.discount_dirhams : 0,
            delivery_required: state.delivery_required,
            delivery_zone_id: state.delivery_required ? state.delivery_zone_id : null,
            delivery_address: state.delivery_address,
            delivery_driver: state.delivery_driver,
            notes: state.notes,
            items: state.items.map((it) => ({
              item_type: it.item_type,
              category: it.category,
              pricing_mode: it.pricing_mode,
              length_cm: state.is_provisional && it.pricing_mode === 'area' ? 0 : parseMetersToCm(it.length_m),
              width_cm: state.is_provisional && it.pricing_mode === 'area' ? 0 : parseMetersToCm(it.width_m),
              quantity: it.quantity,
              unit_price_dirhams: isManager ? it.unit_price_dirhams : undefined,
              defects_note: it.defects_note,
            })),
            initial_payment_dirhams: state.use_credit ? 0 : state.initial_payment_dirhams,
            initial_payment_method: state.initial_payment_method,
            use_credit: state.use_credit,
            start_washing: state.start_washing,
          },
        });
        toast(`تم حفظ الفاتورة رقم ${created.invoice_number}`, 'success');
        resetForm();
        openInvoiceDetailModal(ctx, created.id, () => ctx.navigate('invoices'));
      } catch (err) {
        toast(err.message, 'error');
        btn.disabled = false;
      }
    });
  }

  render();
}

/* ================= INVOICE TRACKING LIST ================= */

export async function renderInvoices(container, ctx, initialFilter = {}) {
  const cur = ctx.catalog.settings.currency_label || 'د.ل';
  const filter = {
    q: initialFilter.q || '',
    status: initialFilter.status || '',
    provisional: initialFilter.provisional || '',
    delivery: initialFilter.delivery || '',
    date_from: initialFilter.date_from || '',
    date_to: initialFilter.date_to || '',
  };

  container.innerHTML = `
    <div class="page-lead">
      <div>
        <h2>تتبع الفواتير والتوصيل</h2>
        <p>ابحث برقم الفاتورة، رمز QR، الهاتف، كود زبون المغسلة، أو الحالة.</p>
      </div>
      <button type="button" class="btn btn-primary" id="btn-inv-new">+ فاتورة جديدة</button>
    </div>

    <div class="panel">
      <div class="filter-bar">
        <div class="segmented" id="inv-status-tabs">
          <button type="button" class="seg-btn ${!filter.status && !filter.provisional && !filter.delivery ? 'active' : ''}" data-tab="all">الكل</button>
          <button type="button" class="seg-btn ${filter.status === 'waiting' ? 'active' : ''}" data-tab="waiting">في الانتظار</button>
          <button type="button" class="seg-btn ${filter.status === 'washing' ? 'active' : ''}" data-tab="washing">قيد الغسيل</button>
          <button type="button" class="seg-btn ${filter.status === 'ready' ? 'active' : ''}" data-tab="ready">جاهزة</button>
          <button type="button" class="seg-btn ${filter.status === 'delivered' ? 'active' : ''}" data-tab="delivered">تم التسليم</button>
          <button type="button" class="seg-btn ${filter.provisional === '1' ? 'active' : ''}" data-tab="prov">مبدئية (بانتظار القياس)</button>
          <button type="button" class="seg-btn ${filter.delivery === 'requested' ? 'active' : ''}" data-tab="delivery">التوصيل</button>
          <button type="button" class="seg-btn ${filter.status === 'cancelled' ? 'active' : ''}" data-tab="cancelled">ملغاة</button>
        </div>
      </div>
      <div class="filter-bar">
        <input class="input" style="max-width:300px;" id="inv-q" value="${esc(filter.q)}" placeholder="بحث بالرقم / رمز QR / الهاتف / الكود..." />
        <input class="input" style="max-width:160px;" type="date" id="inv-from" value="${esc(filter.date_from)}" />
        <input class="input" style="max-width:160px;" type="date" id="inv-to" value="${esc(filter.date_to)}" />
        <button type="button" class="btn btn-cyan" id="inv-search-btn">تطبيق</button>
      </div>
      <div id="inv-table-area">جاري التحميل...</div>
    </div>
  `;

  async function loadList() {
    const area = container.querySelector('#inv-table-area');
    const params = new URLSearchParams();
    if (filter.q) params.set('q', filter.q);
    if (filter.status) params.set('status', filter.status);
    if (filter.provisional) params.set('provisional', filter.provisional);
    if (filter.delivery) params.set('delivery', filter.delivery);
    if (filter.date_from) params.set('date_from', filter.date_from);
    if (filter.date_to) params.set('date_to', filter.date_to);
    try {
      const list = await apiFetch(`/api/invoices?${params.toString()}`);
      if (list.length === 0) {
        area.innerHTML = `<div class="empty-state"><h3>لا توجد فواتير مطابقة</h3><p>عدّل معايير البحث أو أنشئ فاتورة جديدة.</p></div>`;
        return;
      }
      area.innerHTML = `
        <div class="table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>الرقم</th><th>العميل</th><th>كود المغسلة</th><th>الحالة</th><th>القطع / المساحة</th>
                <th>التوصيل</th><th class="num">الإجمالي</th><th class="num">المتبقي</th><th>الاستلام</th><th></th>
              </tr>
            </thead>
            <tbody>
              ${list
                .map(
                  (i) => `
                <tr>
                  <td class="mono"><strong>${esc(i.invoice_number)}</strong>${i.is_provisional ? `<div style="font-size:11px;" class="status-warn">مبدئية</div>` : ''}${i.is_express ? `<div style="font-size:11px;" class="status-warn">مستعجل</div>` : ''}</td>
                  <td>${esc(i.customer_name)}<div class="mono" style="font-size:11.5px;color:var(--ink-muted);">${esc(i.customer_phone)}</div></td>
                  <td class="mono">${esc(i.customer_sub_code || '—')}</td>
                  <td><span class="status-text ${statusClass(i.status)}">${esc(STATUS_MAP[i.status] || i.status)}</span>${i.approaching_20_days || i.past_20_days ? `<div class="status-warn" style="font-size:11px;">${i.liability_days} يوم جاهزة</div>` : ''}</td>
                  <td>${esc(i.pieces_count)} قطع · ${esc(fmtArea(i.total_area_cm2))}</td>
                  <td>${esc(DELIVERY_MAP[i.delivery_status] || '—')}</td>
                  <td class="num">${esc(fmtMoney(i.live_total_dirhams, cur))}</td>
                  <td class="num" style="font-weight:700;color:${i.live_remaining_dirhams > 0 ? 'var(--brand-orange-dark)' : 'var(--brand-green-dark)'};">${esc(fmtMoney(i.live_remaining_dirhams, cur))}</td>
                  <td>${esc(fmtDate(i.received_at))}</td>
                  <td><button type="button" class="btn btn-sm" data-open-inv="${i.id}">تفاصيل</button></td>
                </tr>
              `
                )
                .join('')}
            </tbody>
          </table>
        </div>
      `;
      area.querySelectorAll('[data-open-inv]').forEach((btn) => {
        btn.addEventListener('click', () => openInvoiceDetailModal(ctx, Number(btn.dataset.openInv), loadList));
      });
    } catch (err) {
      area.innerHTML = `<div class="notice danger">${esc(err.message)}</div>`;
    }
  }

  container.querySelector('#btn-inv-new').addEventListener('click', () => ctx.navigate('new_invoice'));
  container.querySelector('#inv-search-btn').addEventListener('click', () => {
    filter.q = container.querySelector('#inv-q').value.trim();
    filter.date_from = container.querySelector('#inv-from').value;
    filter.date_to = container.querySelector('#inv-to').value;
    loadList();
  });
  container.querySelector('#inv-q').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      filter.q = e.target.value.trim();
      loadList();
    }
  });
  container.querySelectorAll('#inv-status-tabs .seg-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      container.querySelectorAll('#inv-status-tabs .seg-btn').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      const tab = btn.dataset.tab;
      filter.status = '';
      filter.provisional = '';
      filter.delivery = '';
      if (tab === 'prov') filter.provisional = '1';
      else if (tab === 'delivery') filter.delivery = 'requested';
      else if (tab !== 'all') filter.status = tab;
      loadList();
    });
  });

  loadList();
}

/* ================= INVOICE DETAIL & PROVISIONAL MEASURE MODAL ================= */

export async function openInvoiceDetailModal(ctx, idOrBarcode, onChanged = null) {
  const isManager = ctx.user.role === 'manager';
  const cur = ctx.catalog.settings.currency_label || 'د.ل';
  let inv;
  try {
    inv = await apiFetch(`/api/invoices/${encodeURIComponent(idOrBarcode)}`);
  } catch (err) {
    toast(err.message, 'error');
    return;
  }

  const refresh = async () => {
    if (onChanged) onChanged();
    await openInvoiceDetailModal(ctx, inv.id, onChanged);
  };

  const zones = (ctx.catalog.delivery_zones || []).filter((z) => z.active);
  const waMessage = `مرحباً ${inv.customer_name}، فاتورتكم رقم ${inv.invoice_number} لدى ${ctx.catalog.settings.business_name} (${STATUS_MAP[inv.status] || inv.status}).\nالإجمالي: ${fmtMoney(inv.live_total_dirhams, cur)} | المدفوع: ${fmtMoney(inv.paid_dirhams, cur)} | المتبقي: ${fmtMoney(inv.live_remaining_dirhams, cur)}.`;
  const waUrl = safeWhatsAppUrl(inv.customer_phone, waMessage, ctx.catalog.settings.country_code || '218');

  const itemsRows = (inv.items || [])
    .map((it) => {
      const dims = it.pricing_mode === 'area'
        ? (it.length_cm > 0 ? `${fmtCmAsM(it.length_cm)} × ${fmtCmAsM(it.width_cm)} م (${fmtArea(it.area_cm2)})` : 'بانتظار القياس')
        : `${it.quantity} قطعة`;
      return `
        <tr>
          <td>${it.piece_number}</td>
          <td>${esc(ITEM_TYPE_MAP[it.item_type] || it.item_type)} — ${esc(it.category)}${it.defects_note ? `<div style="font-size:11px;color:var(--ink-muted);">${esc(it.defects_note)}</div>` : ''}</td>
          <td>${esc(dims)}</td>
          <td class="num">${esc(fmtMoney(it.line_total_dirhams, cur))}</td>
        </tr>
      `;
    })
    .join('');

  const historyRows = (inv.history || [])
    .map((h) => `<tr><td>${esc(fmtDateTime(h.created_at))}</td><td>${esc(STATUS_MAP[h.to_status] || h.to_status)}</td><td>${esc(h.note)}</td><td>${esc(h.user_name)}</td></tr>`)
    .join('');

  const bodyHtml = `
    <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:16px;flex-wrap:wrap;margin-bottom:16px;">
      <div>
        <div class="meta-line">
          <strong class="mono" style="font-size:18px;color:var(--ink-primary);">#${esc(inv.invoice_number)}</strong>
          <span>·</span>
          <span class="status-text ${statusClass(inv.status)}">${esc(STATUS_MAP[inv.status] || inv.status)}</span>
          ${inv.is_provisional ? '<span>·</span><span class="status-warn">فاتورة مبدئية (تنتظر القياس)</span>' : ''}
          ${inv.is_express ? '<span>·</span><span class="status-warn">مستعجل</span>' : ''}
        </div>
        <div style="margin-top:6px;"><strong>${esc(inv.customer_name)}</strong> · <span class="mono">${esc(inv.customer_phone)}</span> · ${esc(inv.customer_account_code)}</div>
        ${inv.customer_sub_code ? `<div style="font-size:12.5px;color:var(--ink-secondary);">كود زبون المغسلة: <span class="mono">${esc(inv.customer_sub_code)}</span></div>` : ''}
        <div class="meta-line" style="margin-top:4px;">
          <span>الاستلام: ${esc(fmtDateTime(inv.received_at))}</span>
          ${inv.expected_delivery_at ? `<span>·</span><span>المتوقع: ${esc(fmtDateTime(inv.expected_delivery_at))}</span>` : ''}
          ${inv.ready_notified_at ? `<span>·</span><span>إشعار الجاهزية: ${esc(fmtDateTime(inv.ready_notified_at))}</span>` : ''}
        </div>
      </div>
      <div class="barcode-box">${renderQrSvg(inv.barcode, { size: 108, showText: true })}</div>
    </div>

    ${inv.is_provisional ? `<div class="notice warn"><span>هذه فاتورة مبدئية. يمكنك بدء الغسيل مباشرة حتى دون عربون، ولكن لا يمكن جعلها «جاهزة» أو تسليمها قبل إدخال القياسات.</span><button type="button" class="btn btn-sm btn-orange" id="btn-measure-prov">إدخال القياسات وتحويلها لنهائية</button></div>` : ''}
    ${inv.live_storage_fee_dirhams > 0 ? `<div class="notice warn">رسوم التخزين المحتسبة تلقائياً (${esc(inv.storage_billable_days)} يوم بعد المهلة): <strong>${esc(fmtMoney(inv.live_storage_fee_dirhams, cur))}</strong></div>` : ''}
    ${inv.status === 'cancelled' && inv.cancel_reason ? `<div class="notice danger">سبب الإلغاء: ${esc(inv.cancel_reason)}</div>` : ''}

    <div class="btn-row" style="margin-bottom:16px;">
      <button type="button" class="btn btn-sm" id="btn-print-80">طباعة 80 مم</button>
      <button type="button" class="btn btn-sm" id="btn-print-a5">طباعة A5</button>
      <button type="button" class="btn btn-sm" id="btn-print-labels">ملصقات القطع</button>
      ${waUrl ? `<a class="btn btn-sm btn-primary" href="${esc(waUrl)}" target="_blank" rel="noopener noreferrer" id="btn-wa-direct">إرسال واتساب مباشر</a>` : ''}
      <button type="button" class="btn btn-sm btn-cyan" id="btn-queue-ready-msg">تسجيل إشعار جاهزية</button>
    </div>

    <div class="table-wrap" style="margin-bottom:14px;">
      <table class="data-table">
        <thead><tr><th>#</th><th>الصنف</th><th>القياس / العدد</th><th class="num">الإجمالي</th></tr></thead>
        <tbody>${itemsRows}</tbody>
      </table>
    </div>

    <div class="form-grid" style="margin-bottom:16px;">
      <div class="summary-list" style="background:var(--bg-canvas);padding:14px;border-radius:var(--radius-sm);">
        <div class="summary-row"><span>إجمالي القطع</span><span class="num">${esc(fmtMoney(inv.subtotal_dirhams, cur))}</span></div>
        <div class="summary-row"><span>الاستعجال</span><span class="num">${esc(fmtMoney(inv.express_fee_dirhams, cur))}</span></div>
        <div class="summary-row"><span>التوصيل</span><span class="num">${esc(fmtMoney(inv.delivery_fee_dirhams, cur))}</span></div>
        <div class="summary-row"><span>التخزين</span><span class="num">${esc(fmtMoney(inv.live_storage_fee_dirhams, cur))}</span></div>
        <div class="summary-row"><span>الخصم</span><span class="num">- ${esc(fmtMoney(inv.discount_dirhams, cur))}</span></div>
        <div class="summary-row total"><span>الإجمالي</span><span class="num">${esc(fmtMoney(inv.live_total_dirhams, cur))}</span></div>
        <div class="summary-row"><span>المدفوع</span><span class="num">${esc(fmtMoney(inv.paid_dirhams, cur))}</span></div>
        ${inv.credit_applied_dirhams > 0 ? `<div class="summary-row"><span>على الآجل</span><span class="num">${esc(fmtMoney(inv.credit_applied_dirhams, cur))}</span></div>` : ''}
        <div class="summary-row remaining"><span>المتبقي</span><span class="num">${esc(fmtMoney(inv.live_remaining_dirhams, cur))}</span></div>
      </div>

      <div style="display:flex;flex-direction:column;gap:12px;">
        ${inv.status !== 'cancelled' ? `
          <form id="pay-inv-form" class="panel" style="padding:14px;">
            <strong style="display:block;margin-bottom:8px;">تحصيل دفعة جديدة</strong>
            <div class="form-grid">
              <input class="input num" name="amount" placeholder="المبلغ (${esc(cur)})" value="${esc(inv.live_remaining_dirhams > 0 ? fmtMoneyInput(inv.live_remaining_dirhams) : '')}" />
              <select class="select" name="method">
                <option value="cash">نقدي</option>
                <option value="wallet">المحفظة (${esc(fmtMoney(inv.wallet_balance_dirhams, cur))})</option>
                <option value="bank">تحويل مصرفي</option>
                <option value="credit">ترحيل للآجل</option>
              </select>
            </div>
            <button type="submit" class="btn btn-sm btn-primary" style="margin-top:8px;width:100%;">تسجيل الدفعة</button>
          </form>

          <form id="deliv-inv-form" class="panel" style="padding:14px;">
            <strong style="display:block;margin-bottom:8px;">التوصيل</strong>
            <div class="form-grid">
              <select class="select" name="delivery_status">
                <option value="none" ${inv.delivery_status === 'none' ? 'selected' : ''}>بدون توصيل</option>
                <option value="requested" ${inv.delivery_status === 'requested' ? 'selected' : ''}>مطلوب</option>
                <option value="out" ${inv.delivery_status === 'out' ? 'selected' : ''}>خرج للتوصيل</option>
                <option value="delivered" ${inv.delivery_status === 'delivered' ? 'selected' : ''}>سلم</option>
              </select>
              <select class="select" name="delivery_zone_id">
                <option value="">بدون تغيير المنطقة</option>
                ${zones.map((z) => `<option value="${z.id}" ${String(z.id) === String(inv.delivery_zone_id) ? 'selected' : ''}>${esc(z.name)}</option>`).join('')}
              </select>
              <input class="input" name="delivery_driver" placeholder="اسم المندوب" value="${esc(inv.delivery_driver || '')}" />
              <input class="input" name="delivery_address" placeholder="العنوان" value="${esc(inv.delivery_address || '')}" />
            </div>
            <button type="submit" class="btn btn-sm" style="margin-top:8px;width:100%;">تحديث التوصيل</button>
          </form>
        ` : ''}
      </div>
    </div>

    ${inv.status !== 'cancelled' ? `
      <div class="btn-row" style="margin-bottom:16px;">
        <span style="font-weight:700;color:var(--ink-secondary);font-size:12.5px;">تغيير المرحلة:</span>
        ${inv.status === 'waiting' ? `<button type="button" class="btn btn-sm btn-cyan" data-set-status="washing">بدء الغسيل</button>` : ''}
        ${inv.status === 'washing' ? `<button type="button" class="btn btn-sm btn-primary" data-set-status="ready">تحويل إلى جاهزة</button>` : ''}
        ${inv.status === 'ready' ? `<button type="button" class="btn btn-sm btn-primary" data-set-status="delivered">تأكيد التسليم</button>` : ''}
        ${isManager ? `<button type="button" class="btn btn-sm btn-danger" id="btn-cancel-inv">إلغاء الفاتورة</button>` : ''}
      </div>
    ` : ''}

    <details>
      <summary style="cursor:pointer;font-weight:700;color:var(--ink-secondary);margin-bottom:8px;">سجل الحالات (${(inv.history || []).length}) والمدفوعات (${(inv.payments || []).length})</summary>
      <div class="table-wrap">
        <table class="data-table">
          <thead><tr><th>الوقت</th><th>الحالة</th><th>الملاحظة</th><th>المستخدم</th></tr></thead>
          <tbody>${historyRows}</tbody>
        </table>
      </div>
    </details>
  `;

  openModal({
    title: `تفاصيل الفاتورة ${inv.invoice_number}`,
    widthClass: 'wide',
    bodyHtml,
    onMount(el) {
      el.querySelector('#btn-print-80').addEventListener('click', () => printInvoice(inv, ctx.catalog.settings, '80mm'));
      el.querySelector('#btn-print-a5').addEventListener('click', () => printInvoice(inv, ctx.catalog.settings, 'A5'));
      el.querySelector('#btn-print-labels').addEventListener('click', () => printItemLabels(inv, ctx.catalog.settings));
      el.querySelector('#btn-queue-ready-msg').addEventListener('click', async () => {
        try {
          await apiFetch(`/api/invoices/${inv.id}/message`, { method: 'POST', body: { event_key: 'ready', channel: 'simulation' } });
          toast('تم تسجيل إشعار الجاهزية وبدء احتساب مهلة التخزين.', 'success');
          await refresh();
        } catch (err) { toast(err.message, 'error'); }
      });

      el.querySelector('#btn-measure-prov')?.addEventListener('click', () => openMeasureProvisionalModal(ctx, inv, refresh));

      el.querySelector('#pay-inv-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const fd = new FormData(e.target);
        try {
          await apiFetch(`/api/invoices/${inv.id}/payments`, {
            method: 'POST',
            body: { amount: fd.get('amount'), method: fd.get('method'), kind: 'payment' },
          });
          toast('تم تسجيل الدفعة بنجاح.', 'success');
          await refresh();
        } catch (err) { toast(err.message, 'error'); }
      });

      el.querySelector('#deliv-inv-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const fd = new FormData(e.target);
        try {
          await apiFetch(`/api/invoices/${inv.id}/delivery`, {
            method: 'PUT',
            body: {
              delivery_status: fd.get('delivery_status'),
              delivery_zone_id: fd.get('delivery_zone_id') || null,
              delivery_driver: fd.get('delivery_driver'),
              delivery_address: fd.get('delivery_address'),
            },
          });
          toast('تم تحديث بيانات التوصيل.', 'success');
          await refresh();
        } catch (err) { toast(err.message, 'error'); }
      });

      el.querySelectorAll('[data-set-status]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const target = btn.dataset.setStatus;
          try {
            await apiFetch(`/api/invoices/${inv.id}/status`, { method: 'POST', body: { status: target } });
            toast(`تم تغيير حالة الفاتورة إلى: ${STATUS_MAP[target]}`, 'success');
            await refresh();
          } catch (err) { toast(err.message, 'error'); }
        });
      });

      el.querySelector('#btn-cancel-inv')?.addEventListener('click', () => {
        openModal({
          title: `إلغاء الفاتورة ${inv.invoice_number}`,
          widthClass: 'narrow',
          bodyHtml: `
            <div class="field">
              <label>سبب الإلغاء (إلزامي) *</label>
              <textarea class="textarea" id="cancel-reason-inp" placeholder="اكتب سبب الإلغاء بوضوح..."></textarea>
            </div>
          `,
          footerHtml: `
            <button type="button" class="btn btn-danger" id="confirm-cancel-btn">تأكيد الإلغاء</button>
            <button type="button" class="btn" data-modal-close>تراجع</button>
          `,
          onMount(mEl) {
            mEl.querySelector('#confirm-cancel-btn').addEventListener('click', async () => {
              const reason = mEl.querySelector('#cancel-reason-inp').value.trim();
              if (!reason) { toast('يرجى كتابة سبب الإلغاء.', 'warn'); return; }
              try {
                await apiFetch(`/api/invoices/${inv.id}/status`, { method: 'POST', body: { status: 'cancelled', note: reason } });
                toast('تم إلغاء الفاتورة وتوثيق السبب.', 'success');
                await refresh();
              } catch (err) { toast(err.message, 'error'); }
            });
          },
        });
      });
    },
  });
}

function openMeasureProvisionalModal(ctx, inv, onDone) {
  const rows = (inv.items || []).map((it, idx) => `
    <tr>
      <td>${idx + 1}</td>
      <td>${esc(ITEM_TYPE_MAP[it.item_type] || it.item_type)} — ${esc(it.category)}</td>
      <td>${it.pricing_mode === 'area' ? `<input class="input num" name="length_${idx}" value="${it.length_cm > 0 ? esc(fmtCmAsM(it.length_cm)) : ''}" placeholder="الطول (م)" required />` : 'بالقطعة'}</td>
      <td>${it.pricing_mode === 'area' ? `<input class="input num" name="width_${idx}" value="${it.width_cm > 0 ? esc(fmtCmAsM(it.width_cm)) : ''}" placeholder="العرض (م)" required />` : esc(it.quantity)}</td>
      <td><input class="input" name="defect_${idx}" value="${esc(it.defects_note || '')}" placeholder="ملاحظة" /></td>
    </tr>
  `).join('');

  openModal({
    title: `قياس واعتماد الفاتورة المبدئية #${inv.invoice_number}`,
    widthClass: 'wide',
    bodyHtml: `
      <form id="measure-form">
        <p style="margin-top:0;color:var(--ink-secondary);">أدخل قياسات كل قطعة بالمتر (يدعم الأرقام العربية والفاصلة العشرية) لتحويل الفاتورة إلى <strong>نهائية</strong> بنفس الرقم ورمز QR.</p>
        <div class="table-wrap">
          <table class="data-table">
            <thead><tr><th>#</th><th>الصنف</th><th>الطول (م)</th><th>العرض (م)</th><th>عيوب</th></tr></thead>
            <tbody>${rows}</tbody>
          </table>
        </div>
      </form>
    `,
    footerHtml: `
      <button type="submit" form="measure-form" class="btn btn-primary">اعتماد القياسات وتحويل لنهائية</button>
      <button type="button" class="btn" data-modal-close>إلغاء</button>
    `,
    onMount(el) {
      el.querySelector('#measure-form').addEventListener('submit', async (e) => {
        e.preventDefault();
        const fd = new FormData(e.target);
        const items = inv.items.map((it, idx) => ({
          item_type: it.item_type,
          category: it.category,
          pricing_mode: it.pricing_mode,
          quantity: it.quantity,
          length_cm: it.pricing_mode === 'area' ? parseMetersToCm(fd.get(`length_${idx}`)) : 0,
          width_cm: it.pricing_mode === 'area' ? parseMetersToCm(fd.get(`width_${idx}`)) : 0,
          defects_note: fd.get(`defect_${idx}`) || '',
        }));
        try {
          await apiFetch(`/api/invoices/${inv.id}/finalize`, { method: 'POST', body: { items } });
          toast('تم اعتماد القياسات وتحويل الفاتورة إلى نهائية وتجهيز رسالة العميل.', 'success');
          await onDone();
        } catch (err) { toast(err.message, 'error'); }
      });
    },
  });
}
