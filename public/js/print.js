/**
 * SHINY CLEAN — Thermal 80mm, A5 Invoice, and Item Sticker Print Engine
 */

import { renderQrSvg } from './qrcode.js';
import {
  DELIVERY_MAP,
  esc,
  fmtArea,
  fmtCmAsM,
  fmtDateTime,
  fmtMoney,
  ITEM_TYPE_MAP,
  STATUS_MAP,
} from './utils.js';

const SAFE_LOGO_RE = /^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/;

function renderPrintLogo(settings, className = 'print-logo') {
  const url = String(settings?.logo_data_url || '').trim();
  if (!url || !SAFE_LOGO_RE.test(url)) return '';
  return `<img class="${className}" src="${esc(url)}" alt="${esc(settings?.business_name || 'SHINY CLEAN')}" />`;
}

function triggerPrint(html) {
  const root = document.getElementById('print-root');
  if (!root) return;
  root.innerHTML = html;

  const imgs = [...root.querySelectorAll('img')];
  let printed = false;
  const doPrint = () => {
    if (printed) return;
    printed = true;
    window.print();
  };

  if (imgs.length === 0) {
    setTimeout(doPrint, 80);
    return;
  }

  const ready = imgs.map((img) => {
    if (img.complete && img.naturalWidth > 0) return Promise.resolve();
    return new Promise((resolve) => {
      img.addEventListener('load', resolve, { once: true });
      img.addEventListener('error', resolve, { once: true });
    });
  });

  const timer = setTimeout(doPrint, 800);
  Promise.all(ready).then(() => {
    clearTimeout(timer);
    setTimeout(doPrint, 50);
  });
}

export function printInvoice(invoice, settings, size = null) {
  const printSize = size || settings.default_print_size || '80mm';
  const cur = settings.currency_label || 'د.ل';
  const notes = Array.isArray(settings.invoice_notes) ? settings.invoice_notes : [];
  const cls = printSize === 'A5' ? 'print-receipt-a5' : 'print-receipt-80';
  const qrSvg = renderQrSvg(invoice.barcode, { size: printSize === 'A5' ? 128 : 112, showText: true });

  const itemsHtml = (invoice.items || [])
    .map((it) => {
      const dims = it.pricing_mode === 'area'
        ? (it.length_cm > 0 && it.width_cm > 0 ? `${fmtCmAsM(it.length_cm)}×${fmtCmAsM(it.width_cm)} (${fmtArea(it.area_cm2)})` : 'بانتظار القياس')
        : `${it.quantity} قطعة`;
      return `
        <tr>
          <td>${esc(it.piece_number)}</td>
          <td>${esc(ITEM_TYPE_MAP[it.item_type] || it.item_type)} — ${esc(it.category)}${it.defects_note ? `<div style="font-size:10px;color:#333;">ملاحظة: ${esc(it.defects_note)}</div>` : ''}</td>
          <td>${esc(dims)}</td>
          <td style="text-align:left;direction:ltr;">${it.pricing_mode === 'area' && it.line_total_dirhams === 0 ? '—' : esc(fmtMoney(it.line_total_dirhams, ''))}</td>
        </tr>
      `;
    })
    .join('');

  const html = `
    <div class="${cls}">
      <div class="print-header">
        ${renderPrintLogo(settings, 'print-logo')}
        <h1>${esc(settings.business_name || 'SHINY CLEAN')}</h1>
        <div>${esc(settings.address || '')}</div>
        <div style="direction:ltr;">${esc(settings.phones || '')}</div>
        ${invoice.is_provisional ? '<div class="print-badge">فاتورة مبدئية — بانتظار القياس</div>' : ''}
        ${invoice.is_express ? '<div class="print-badge">خدمة مستعجلة</div>' : ''}
      </div>

      <div style="display:flex;justify-content:space-between;flex-wrap:wrap;gap:4px;margin-bottom:6px;">
        <div><strong>رقم الفاتورة:</strong> <span class="mono">${esc(invoice.invoice_number)}</span></div>
        <div><strong>الحالة:</strong> ${esc(STATUS_MAP[invoice.status] || invoice.status)}</div>
      </div>
      <div><strong>العميل:</strong> ${esc(invoice.customer_name)} (${esc(invoice.customer_account_code || '')})</div>
      <div><strong>الهاتف:</strong> <span class="mono">${esc(invoice.customer_phone)}</span></div>
      ${invoice.customer_sub_code ? `<div><strong>كود زبون المغسلة:</strong> <span class="mono">${esc(invoice.customer_sub_code)}</span></div>` : ''}
      <div><strong>تاريخ الاستلام:</strong> ${esc(fmtDateTime(invoice.received_at))}</div>
      ${invoice.expected_delivery_at ? `<div><strong>موعد التسليم المتوقع:</strong> ${esc(fmtDateTime(invoice.expected_delivery_at))}</div>` : ''}
      ${invoice.delivery_required ? `<div><strong>التوصيل:</strong> ${esc(invoice.delivery_zone_name)} — ${esc(DELIVERY_MAP[invoice.delivery_status] || '')}</div>` : ''}

      <table class="print-table">
        <thead>
          <tr><th>#</th><th>الصنف</th><th>القياس / العدد</th><th style="text-align:left;">السعر</th></tr>
        </thead>
        <tbody>${itemsHtml}</tbody>
      </table>

      <div class="print-totals">
        <div><span>إجمالي القطع:</span><span>${esc(fmtMoney(invoice.subtotal_dirhams, cur))}</span></div>
        ${invoice.express_fee_dirhams > 0 ? `<div><span>إضافة الاستعجال:</span><span>${esc(fmtMoney(invoice.express_fee_dirhams, cur))}</span></div>` : ''}
        ${invoice.delivery_fee_dirhams > 0 ? `<div><span>رسوم التوصيل:</span><span>${esc(fmtMoney(invoice.delivery_fee_dirhams, cur))}</span></div>` : ''}
        ${invoice.live_storage_fee_dirhams > 0 ? `<div><span>رسوم التخزين:</span><span>${esc(fmtMoney(invoice.live_storage_fee_dirhams, cur))}</span></div>` : ''}
        ${invoice.discount_dirhams > 0 ? `<div><span>الخصم:</span><span>- ${esc(fmtMoney(invoice.discount_dirhams, cur))}</span></div>` : ''}
        <div class="grand"><span>الإجمالي النهائي:</span><span>${esc(fmtMoney(invoice.live_total_dirhams, cur))}</span></div>
        <div><span>المدفوع:</span><span>${esc(fmtMoney(invoice.paid_dirhams, cur))}</span></div>
        ${invoice.credit_applied_dirhams > 0 ? `<div><span>على الحساب الآجل:</span><span>${esc(fmtMoney(invoice.credit_applied_dirhams, cur))}</span></div>` : ''}
        <div><strong>المتبقي:</strong><strong>${esc(fmtMoney(invoice.live_remaining_dirhams, cur))}</strong></div>
      </div>

      <div class="print-barcode" style="display:flex;justify-content:center;">${qrSvg}</div>

      <div class="print-notes">
        <strong>ملاحظات هامة:</strong>
        <ol>${notes.map((n) => `<li>${esc(n)}</li>`).join('')}</ol>
      </div>
    </div>
  `;
  triggerPrint(html);
}

export function printItemLabels(invoice, settings) {
  const items = invoice.items || [];
  const html = items
    .map((it) => {
      const code = it.barcode_label || `${invoice.barcode}-${it.piece_number}`;
      return `
        <div class="print-label-card">
          ${renderPrintLogo(settings, 'print-label-logo')}
          <div style="font-weight:800;font-size:14px;">${esc(settings.business_name || 'SHINY CLEAN')}</div>
          ${invoice.is_provisional ? '<div class="print-badge" style="font-size:11px;margin:4px 0;">مبدئية</div>' : ''}
          ${invoice.is_express ? '<div class="print-badge" style="font-size:11px;margin:4px 0;">مستعجل</div>' : ''}
          <div style="font-size:13px;font-weight:700;margin-top:4px;">فاتورة: <span class="mono">${esc(invoice.invoice_number)}</span> | قطعة ${esc(it.piece_number)} من ${items.length}</div>
          <div style="font-size:12px;">${esc(invoice.customer_name)}</div>
          ${invoice.customer_sub_code ? `<div style="font-size:11px;">كود: <span class="mono">${esc(invoice.customer_sub_code)}</span></div>` : ''}
          <div style="font-size:12px;margin-bottom:6px;">${esc(ITEM_TYPE_MAP[it.item_type] || it.item_type)} — ${esc(it.category)} ${it.length_cm > 0 ? `(${fmtCmAsM(it.length_cm)}×${fmtCmAsM(it.width_cm)})` : ''}</div>
          <div style="display:flex;justify-content:center;">${renderQrSvg(invoice.barcode, { size: 96, showText: false })}</div>
          <div class="mono" style="font-size:11px;margin-top:2px;">${esc(code)}</div>
        </div>
      `;
    })
    .join('');
  triggerPrint(html);
}

export function printReportHtml(title, subtitle, bodyHtml, settings) {
  triggerPrint(`
    <div class="print-receipt-a5">
      <div class="print-header">
        ${renderPrintLogo(settings, 'print-logo')}
        <h1>${esc(settings.business_name || 'SHINY CLEAN')}</h1>
        <div style="font-size:14px;font-weight:700;">${esc(title)}</div>
        <div style="font-size:11.5px;">${esc(subtitle)}</div>
      </div>
      ${bodyHtml}
    </div>
  `);
}
