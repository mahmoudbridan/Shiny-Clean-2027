/**
 * SHINY CLEAN — Safe Client Utilities (Zero external dependencies)
 */

export const ITEM_TYPES = [
  { key: 'carpet', label: 'سجاد', defaultMode: 'area' },
  { key: 'moquette', label: 'موكيت', defaultMode: 'area' },
  { key: 'sofa', label: 'كنب / صالون', defaultMode: 'piece' },
  { key: 'curtains', label: 'ستائر', defaultMode: 'piece' },
  { key: 'blanket', label: 'بطانية', defaultMode: 'piece' },
  { key: 'other', label: 'أخرى', defaultMode: 'piece' },
];

export const ITEM_TYPE_MAP = Object.fromEntries(ITEM_TYPES.map((t) => [t.key, t.label]));

export const STATUS_MAP = {
  waiting: 'في الانتظار',
  washing: 'قيد الغسيل',
  ready: 'جاهزة',
  delivered: 'تم التسليم',
  cancelled: 'ملغاة',
};

export const DELIVERY_MAP = {
  none: 'بدون توصيل',
  requested: 'مطلوب',
  out: 'خرج للتوصيل',
  delivered: 'سلم',
};

export const TIER_MAP = {
  individual: 'فرد',
  laundry: 'مغسلة صغرى',
  organization: 'جهة / شركة',
};

export const PAYMENT_METHOD_MAP = {
  cash: 'نقدي',
  wallet: 'المحفظة',
  credit: 'آجل',
  bank: 'تحويل مصرفي',
};

/**
 * Strictly escape text before inserting into HTML template strings (prevents XSS).
 */
export function esc(val) {
  if (val === null || val === undefined) return '';
  return String(val)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Normalize Arabic-Indic digits and decimal separators.
 */
export function normalizeDigits(input) {
  if (input === null || input === undefined) return '';
  return String(input)
    .replace(/[\u0660-\u0669]/g, (ch) => String(ch.charCodeAt(0) - 0x0660))
    .replace(/[\u06F0-\u06F9]/g, (ch) => String(ch.charCodeAt(0) - 0x06F0))
    .replace(/[\u066B\u066C,،]/g, '.')
    .trim();
}

export function parseScaled(input, scaleDigits) {
  const s = normalizeDigits(input).replace(/\s+/g, '');
  if (!s) return null;
  const m = /^([+-])?(\d+)(?:\.(\d+))?$/.exec(s);
  if (!m) return null;
  const sign = m[1] === '-' ? -1 : 1;
  const padded = (m[3] || '') + '0'.repeat(scaleDigits + 1);
  const main = padded.slice(0, scaleDigits);
  const rd = Number(padded[scaleDigits] || '0');
  const base = BigInt(m[2]) * 10n ** BigInt(scaleDigits) + BigInt(main || '0');
  const rounded = rd >= 5 ? base + 1n : base;
  return Number(rounded) * sign;
}

export function parseMoney(input) {
  const v = parseScaled(input, 3);
  return v === null ? 0 : Math.max(0, v);
}

export function parseMetersToCm(input) {
  const v = parseScaled(input, 2);
  return v === null ? 0 : Math.max(0, v);
}

export function fmtMoney(dirhams, currency = 'د.ل') {
  const n = Math.trunc(Number(dirhams) || 0);
  const neg = n < 0;
  const abs = Math.abs(n);
  const whole = Math.floor(abs / 1000);
  const frac = String(abs % 1000).padStart(3, '0');
  return `${neg ? '-' : ''}${whole}.${frac}${currency ? ' ' + currency : ''}`;
}

export function fmtMoneyInput(dirhams) {
  const n = Math.trunc(Number(dirhams) || 0);
  const whole = Math.floor(Math.abs(n) / 1000);
  const frac = String(Math.abs(n) % 1000).padStart(3, '0').replace(/0+$/, '');
  return `${whole}${frac ? '.' + frac : ''}`;
}

export function fmtArea(areaCm2) {
  const n = Math.max(0, Math.trunc(Number(areaCm2) || 0));
  const whole = Math.floor(n / 10000);
  const frac = String(n % 10000).padStart(4, '0').slice(0, 2);
  return `${whole}.${frac} م²`;
}

export function fmtCmAsM(cm) {
  const n = Math.max(0, Math.trunc(Number(cm) || 0));
  const whole = Math.floor(n / 100);
  const frac = String(n % 100).padStart(2, '0').replace(/0+$/, '');
  return `${whole}${frac ? '.' + frac : ''}`;
}

export function calcAreaPrice(lengthCm, widthCm, pricePerM2Dirhams) {
  const num = BigInt(Math.max(0, lengthCm)) * BigInt(Math.max(0, widthCm)) * BigInt(Math.max(0, pricePerM2Dirhams));
  return Number((num + 5000n) / 10000n);
}

export function fmtDate(iso) {
  if (!iso) return '—';
  const s = String(iso);
  return s.slice(0, 10);
}

export function fmtDateTime(iso) {
  if (!iso) return '—';
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return String(iso).slice(0, 16);
    const date = d.toISOString().slice(0, 10);
    const h = String(d.getHours()).padStart(2, '0');
    const m = String(d.getMinutes()).padStart(2, '0');
    return `${date} ${h}:${m}`;
  } catch {
    return String(iso).slice(0, 16);
  }
}

export function safeWhatsAppUrl(phone, text, countryCode = '218') {
  let digits = normalizeDigits(phone).replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('00')) digits = digits.slice(2);
  else if (digits.startsWith('0')) digits = countryCode + digits.slice(1);
  else if (digits.length <= 9 && !digits.startsWith(countryCode)) digits = countryCode + digits;
  return `https://wa.me/${digits}?text=${encodeURIComponent(String(text || ''))}`;
}

export function statusClass(status) {
  switch (status) {
    case 'waiting': return 'status-waiting';
    case 'washing': return 'status-washing';
    case 'ready': return 'status-ready';
    case 'delivered': return 'status-delivered';
    case 'cancelled': return 'status-cancelled';
    default: return '';
  }
}

export function toast(message, kind = 'info') {
  const root = document.getElementById('toast-root');
  if (!root) return;
  const el = document.createElement('div');
  el.className = `toast ${kind}`;
  el.textContent = message;
  root.appendChild(el);
  setTimeout(() => {
    el.remove();
  }, 3800);
}

export function openModal({ title, bodyHtml, widthClass = '', footerHtml = '', onMount = null }) {
  const root = document.getElementById('modal-root');
  const backdrop = document.createElement('div');
  backdrop.className = 'modal-backdrop';
  backdrop.innerHTML = `
    <div class="modal-box ${esc(widthClass)}" role="dialog" aria-modal="true">
      <div class="modal-head">
        <h3>${esc(title)}</h3>
        <button type="button" class="btn btn-sm btn-ghost" data-modal-close>إغلاق</button>
      </div>
      <div class="modal-body">${bodyHtml}</div>
      ${footerHtml ? `<div class="modal-foot">${footerHtml}</div>` : ''}
    </div>
  `;
  const close = () => backdrop.remove();
  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop || e.target.closest('[data-modal-close]')) {
      close();
    }
  });
  root.innerHTML = '';
  root.appendChild(backdrop);
  if (typeof onMount === 'function') onMount(backdrop, close);
  return { el: backdrop, close };
}

export function closeAllModals() {
  const root = document.getElementById('modal-root');
  if (root) root.innerHTML = '';
}

export function confirmDialog({ title = 'تأكيد الإجراء', message, confirmLabel = 'تأكيد', danger = false, onConfirm }) {
  const m = openModal({
    title,
    widthClass: 'narrow',
    bodyHtml: `<p style="margin:0;color:var(--ink-secondary)">${esc(message)}</p>`,
    footerHtml: `
      <button type="button" class="btn ${danger ? 'btn-danger' : 'btn-primary'}" id="dlg-confirm-btn">${esc(confirmLabel)}</button>
      <button type="button" class="btn" data-modal-close>إلغاء</button>
    `,
    onMount(el, close) {
      el.querySelector('#dlg-confirm-btn').addEventListener('click', async () => {
        close();
        if (onConfirm) await onConfirm();
      });
    },
  });
  return m;
}
