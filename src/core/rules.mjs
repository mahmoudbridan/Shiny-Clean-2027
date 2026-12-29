/**
 * SHINY CLEAN — Core Financial & Business Rules Engine
 * Strict integer arithmetic: 1 Dinar = 1000 Dirhams (millimes).
 * No floating-point money operations.
 */

export const DIRHAMS_PER_DINAR = 1000;
export const CM2_PER_M2 = 10000;
export const MS_PER_DAY = 86400000;

export const VALID_INVOICE_STATUSES = ['waiting', 'washing', 'ready', 'delivered', 'cancelled'];
export const VALID_DELIVERY_STATUSES = ['none', 'requested', 'out', 'delivered'];
export const VALID_CUSTOMER_TIERS = ['individual', 'laundry', 'organization'];
export const VALID_ITEM_TYPES = ['carpet', 'moquette', 'sofa', 'curtains', 'blanket', 'other'];

export const ITEM_TYPE_LABELS = {
  carpet: 'سجاد',
  moquette: 'موكيت',
  sofa: 'كنب / صالون',
  curtains: 'ستائر',
  blanket: 'بطانية',
  other: 'أخرى',
};

export const STATUS_LABELS = {
  waiting: 'في الانتظار',
  washing: 'قيد الغسيل',
  ready: 'جاهزة',
  delivered: 'تم التسليم',
  cancelled: 'ملغاة',
};

export const DELIVERY_LABELS = {
  none: 'بدون توصيل',
  requested: 'مطلوب',
  out: 'خرج للتوصيل',
  delivered: 'سلم',
};

export const TIER_LABELS = {
  individual: 'فرد',
  laundry: 'مغسلة صغرى',
  organization: 'جهة / شركة',
};

/**
 * Convert Arabic-Indic / Persian digits to ASCII digits and normalize decimal separators.
 */
export function normalizeDigits(input) {
  if (input === null || input === undefined) return '';
  return String(input)
    .replace(/[\u0660-\u0669]/g, (ch) => String(ch.charCodeAt(0) - 0x0660))
    .replace(/[\u06F0-\u06F9]/g, (ch) => String(ch.charCodeAt(0) - 0x06F0))
    .replace(/[\u066B\u066C,،]/g, '.')
    .trim();
}

/**
 * Strictly parse a decimal string into { sign, intPart, fracPart } without floating point.
 */
function splitDecimalString(input) {
  const normalized = normalizeDigits(input);
  if (!normalized) return null;
  const cleaned = normalized.replace(/\s+/g, '');
  const match = /^([+-])?(\d+)(?:\.(\d+))?$/.exec(cleaned);
  if (!match) return null;
  return {
    sign: match[1] === '-' ? -1 : 1,
    intPart: match[2],
    fracPart: match[3] || '',
  };
}

/**
 * Scale a decimal input by 10^scale using pure integer math (round half up).
 */
export function parseScaledInt(input, scaleDigits) {
  if (typeof input === 'number') {
    if (!Number.isFinite(input)) return null;
    // Use fixed string with extra precision to avoid float noise like 1.005
    input = input.toFixed(scaleDigits + 2);
  }
  const parts = splitDecimalString(input);
  if (!parts) return null;
  const padded = (parts.fracPart + '0'.repeat(scaleDigits + 1));
  const mainFrac = padded.slice(0, scaleDigits);
  const roundDigit = Number(padded[scaleDigits] || '0');
  const base = BigInt(parts.intPart) * (10n ** BigInt(scaleDigits)) + BigInt(mainFrac || '0');
  const rounded = roundDigit >= 5 ? base + 1n : base;
  const result = Number(rounded) * parts.sign;
  if (!Number.isSafeInteger(result)) return null;
  return result;
}

/**
 * Parse a monetary amount in Dinars into integer Dirhams (1 Dinar = 1000 Dirhams).
 */
export function parseMoneyToDirhams(input) {
  const val = parseScaledInt(input, 3);
  return val === null ? null : val;
}

/**
 * Parse a length/width in meters into integer centimeters (1 m = 100 cm).
 */
export function parseMetersToCm(input) {
  const val = parseScaledInt(input, 2);
  return val === null ? null : val;
}

/**
 * Format integer dirhams into a Dinar decimal string, e.g. 5250 -> "5.250" or trimZeros "5.25".
 */
export function formatDirhams(dirhams, { trimZeros = false } = {}) {
  const n = Math.trunc(Number(dirhams) || 0);
  const neg = n < 0;
  const abs = Math.abs(n);
  const whole = Math.floor(abs / DIRHAMS_PER_DINAR);
  let frac = String(abs % DIRHAMS_PER_DINAR).padStart(3, '0');
  if (trimZeros) {
    frac = frac.replace(/0+$/, '');
    return `${neg ? '-' : ''}${whole}${frac ? '.' + frac : ''}`;
  }
  return `${neg ? '-' : ''}${whole}.${frac}`;
}

/**
 * Format integer area (cm^2) to square meters string, e.g. 60000 -> "6.00".
 */
export function formatAreaCm2(areaCm2) {
  const n = Math.max(0, Math.trunc(Number(areaCm2) || 0));
  const whole = Math.floor(n / CM2_PER_M2);
  const frac = String(n % CM2_PER_M2).padStart(4, '0').slice(0, 2);
  return `${whole}.${frac}`;
}

/**
 * Compute area in cm^2 using integer multiplication.
 */
export function calcAreaCm2(lengthCm, widthCm) {
  const l = Math.max(0, Math.trunc(Number(lengthCm) || 0));
  const w = Math.max(0, Math.trunc(Number(widthCm) || 0));
  return l * w;
}

/**
 * Compute line total in dirhams for area-based items using BigInt rounding.
 * price = round((lengthCm * widthCm * pricePerM2Dirhams) / 10000)
 */
export function calcAreaPriceDirhams(lengthCm, widthCm, pricePerM2Dirhams) {
  const l = BigInt(Math.max(0, Math.trunc(Number(lengthCm) || 0)));
  const w = BigInt(Math.max(0, Math.trunc(Number(widthCm) || 0)));
  const rate = BigInt(Math.max(0, Math.trunc(Number(pricePerM2Dirhams) || 0)));
  const numerator = l * w * rate;
  const divisor = BigInt(CM2_PER_M2);
  return Number((numerator + divisor / 2n) / divisor);
}

/**
 * Compute line total and area for any invoice item.
 */
export function calcItemValues(item, { isProvisional = false } = {}) {
  const mode = item.pricing_mode === 'piece' ? 'piece' : 'area';
  const unitPrice = Math.max(0, Math.trunc(Number(item.unit_price_dirhams) || 0));
  const qty = Math.max(1, Math.trunc(Number(item.quantity) || 1));

  if (mode === 'area') {
    const lengthCm = Math.max(0, Math.trunc(Number(item.length_cm) || 0));
    const widthCm = Math.max(0, Math.trunc(Number(item.width_cm) || 0));
    if (lengthCm === 0 || widthCm === 0) {
      return {
        pricing_mode: 'area',
        length_cm: lengthCm,
        width_cm: widthCm,
        area_cm2: 0,
        quantity: qty,
        unit_price_dirhams: unitPrice,
        line_total_dirhams: 0,
        is_measured: false,
      };
    }
    const areaCm2 = calcAreaCm2(lengthCm, widthCm);
    const singleTotal = calcAreaPriceDirhams(lengthCm, widthCm, unitPrice);
    return {
      pricing_mode: 'area',
      length_cm: lengthCm,
      width_cm: widthCm,
      area_cm2: areaCm2 * qty,
      quantity: qty,
      unit_price_dirhams: unitPrice,
      line_total_dirhams: singleTotal * qty,
      is_measured: true,
    };
  }

  // Piece-based item (sofa, curtains, blanket, other)
  return {
    pricing_mode: 'piece',
    length_cm: 0,
    width_cm: 0,
    area_cm2: 0,
    quantity: qty,
    unit_price_dirhams: unitPrice,
    line_total_dirhams: isProvisional && unitPrice === 0 ? 0 : unitPrice * qty,
    is_measured: true,
  };
}

/**
 * Compute invoice totals strictly in integer dirhams.
 */
export function calcInvoiceTotals({
  items = [],
  discountDirhams = 0,
  expressFeeDirhams = 0,
  deliveryFeeDirhams = 0,
  storageFeeDirhams = 0,
  paidDirhams = 0,
}) {
  const subtotal = items.reduce((sum, it) => sum + Math.max(0, Math.trunc(Number(it.line_total_dirhams) || 0)), 0);
  const discount = Math.max(0, Math.trunc(Number(discountDirhams) || 0));
  const express = Math.max(0, Math.trunc(Number(expressFeeDirhams) || 0));
  const delivery = Math.max(0, Math.trunc(Number(deliveryFeeDirhams) || 0));
  const storage = Math.max(0, Math.trunc(Number(storageFeeDirhams) || 0));
  const paid = Math.max(0, Math.trunc(Number(paidDirhams) || 0));

  const appliedDiscount = Math.min(discount, subtotal + express + delivery + storage);
  const total = Math.max(0, subtotal + express + delivery + storage - appliedDiscount);
  const remaining = Math.max(0, total - paid);
  const overpaid = Math.max(0, paid - total);

  return {
    subtotal_dirhams: subtotal,
    discount_dirhams: appliedDiscount,
    express_fee_dirhams: express,
    delivery_fee_dirhams: delivery,
    storage_fee_dirhams: storage,
    total_dirhams: total,
    paid_dirhams: paid,
    remaining_dirhams: remaining,
    overpaid_dirhams: overpaid,
  };
}

/**
 * Calculate automatic storage fees starting AFTER successful Ready notification.
 */
export function calcStorageFeeDirhams({
  readyNotifiedAt,
  deliveredAt = null,
  nowIso = new Date().toISOString(),
  graceDays = 3,
  feePerDayDirhams = 1000,
}) {
  if (!readyNotifiedAt) {
    return { days_elapsed: 0, billable_days: 0, fee_dirhams: 0 };
  }
  const start = Date.parse(readyNotifiedAt);
  const end = deliveredAt ? Date.parse(deliveredAt) : Date.parse(nowIso);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) {
    return { days_elapsed: 0, billable_days: 0, fee_dirhams: 0 };
  }
  const daysElapsed = Math.floor((end - start) / MS_PER_DAY);
  const billableDays = Math.max(0, daysElapsed - Math.max(0, Math.trunc(Number(graceDays) || 0)));
  const dailyFee = Math.max(0, Math.trunc(Number(feePerDayDirhams) || 0));
  return {
    days_elapsed: daysElapsed,
    billable_days: billableDays,
    fee_dirhams: billableDays * dailyFee,
  };
}

/**
 * Check if a ready invoice is approaching or past the 20-day liability notice window.
 */
export function checkLiabilityWindow({
  readyNotifiedAt,
  status,
  nowIso = new Date().toISOString(),
  warningDays = 15,
  limitDays = 20,
}) {
  if (status !== 'ready' || !readyNotifiedAt) {
    return { days_since_ready: 0, approaching: false, past_limit: false };
  }
  const start = Date.parse(readyNotifiedAt);
  const now = Date.parse(nowIso);
  if (!Number.isFinite(start) || !Number.isFinite(now) || now <= start) {
    return { days_since_ready: 0, approaching: false, past_limit: false };
  }
  const days = Math.floor((now - start) / MS_PER_DAY);
  return {
    days_since_ready: days,
    approaching: days >= warningDays && days < limitDays,
    past_limit: days >= limitDays,
  };
}

/**
 * Washing can start immediately even without an upfront deposit or approved credit.
 * Remaining balances are tracked on the invoice and settled at delivery or via credit.
 */
export function canStartWashing() {
  return { ok: true, reason: '' };
}

/**
 * Check whether an invoice can move to ready or delivered.
 * Provisional invoices MUST be measured and finalized first.
 */
export function canCompleteInvoice({ isProvisional, items = [] }) {
  if (isProvisional) {
    return {
      ok: false,
      reason: 'لا يمكن جعل الفاتورة جاهزة أو تسليمها قبل استكمال القياسات واعتمادها كفاتورة نهائية.',
    };
  }
  const unmeasured = items.filter((it) => it.pricing_mode === 'area' && (Number(it.length_cm) <= 0 || Number(it.width_cm) <= 0));
  if (unmeasured.length > 0) {
    return {
      ok: false,
      reason: 'توجد قطع بدون قياس مكتمل؛ يرجى استكمال الطول والعرض أولاً.',
    };
  }
  return { ok: true, reason: '' };
}

/**
 * Treasury daily drawer formula:
 * expected = opening + cashReceipts - drawerExpenses - withdrawals
 */
export function calcExpectedDrawerBalance({
  openingDirhams = 0,
  cashReceiptsDirhams = 0,
  drawerExpensesDirhams = 0,
  withdrawalsDirhams = 0,
}) {
  return (
    Math.trunc(Number(openingDirhams) || 0) +
    Math.trunc(Number(cashReceiptsDirhams) || 0) -
    Math.trunc(Number(drawerExpensesDirhams) || 0) -
    Math.trunc(Number(withdrawalsDirhams) || 0)
  );
}

/**
 * Closing variance: positive = overage, negative = shortage.
 */
export function calcClosingVariance(actualCountedDirhams, expectedDirhams) {
  return Math.trunc(Number(actualCountedDirhams) || 0) - Math.trunc(Number(expectedDirhams) || 0);
}

/**
 * Profit & margin metrics (basis points: 10000 = 100.00%).
 */
export function calcProfitMetrics(revenueDirhams, expensesDirhams) {
  const revenue = Math.trunc(Number(revenueDirhams) || 0);
  const expenses = Math.trunc(Number(expensesDirhams) || 0);
  const netProfit = revenue - expenses;
  const marginBps = revenue > 0 ? Math.round((netProfit * 10000) / revenue) : 0;
  const expenseRatioBps = revenue > 0 ? Math.round((expenses * 10000) / revenue) : 0;
  return {
    revenue_dirhams: revenue,
    expenses_dirhams: expenses,
    net_profit_dirhams: netProfit,
    margin_percent: formatBps(marginBps),
    margin_bps: marginBps,
    expense_ratio_percent: formatBps(expenseRatioBps),
    expense_ratio_bps: expenseRatioBps,
  };
}

export function formatBps(bps) {
  const n = Math.trunc(Number(bps) || 0);
  const neg = n < 0;
  const abs = Math.abs(n);
  const whole = Math.floor(abs / 100);
  const frac = String(abs % 100).padStart(2, '0');
  return `${neg ? '-' : ''}${whole}.${frac}%`;
}

/**
 * Auto-classify a bulk imported carpet/item line based on rules sorted by priority desc.
 */
export function autoClassifyItem(text = '', lengthCm = 0, widthCm = 0, rules = []) {
  const haystack = String(text || '').toLowerCase();
  const sorted = [...rules].filter((r) => r.active !== 0).sort((a, b) => (b.priority || 0) - (a.priority || 0));
  for (const rule of sorted) {
    const kw = String(rule.keyword || '').trim().toLowerCase();
    if (kw && haystack.includes(kw)) {
      return {
        item_type: rule.item_type || 'carpet',
        category: rule.category || 'عادي',
      };
    }
  }
  // Heuristic by area if large
  const area = calcAreaCm2(lengthCm, widthCm);
  if (area >= 120000) return { item_type: 'carpet', category: 'كبير (12م²+)' };
  return { item_type: 'carpet', category: 'عادي' };
}

/**
 * Replace placeholders in message templates like {invoice_number}, {total}, etc.
 */
export function renderMessageTemplate(template, vars = {}) {
  return String(template || '').replace(/\{([a-zA-Z0-9_]+)\}/g, (_, key) => {
    return vars[key] !== undefined && vars[key] !== null ? String(vars[key]) : '';
  });
}

/**
 * Build a safe https://wa.me/... link for direct WhatsApp messaging.
 */
export function buildWhatsAppLink(phone, message, defaultCountryCode = '218') {
  let digits = normalizeDigits(phone).replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('00')) {
    digits = digits.slice(2);
  } else if (digits.startsWith('0')) {
    digits = defaultCountryCode + digits.slice(1);
  } else if (digits.length <= 9 && !digits.startsWith(defaultCountryCode)) {
    digits = defaultCountryCode + digits;
  }
  return `https://wa.me/${digits}?text=${encodeURIComponent(String(message || ''))}`;
}

/**
 * RFC-4180 CSV parser (handles quoted fields, escaped quotes, BOM, CRLF/LF).
 */
export function parseCsv(rawText) {
  const text = String(rawText || '').replace(/^\uFEFF/, '');
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field.trim());
      field = '';
    } else if (ch === '\r') {
      if (text[i + 1] === '\n') i++;
      row.push(field.trim());
      if (row.some((c) => c !== '')) rows.push(row);
      row = [];
      field = '';
    } else if (ch === '\n') {
      row.push(field.trim());
      if (row.some((c) => c !== '')) rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  row.push(field.trim());
  if (row.some((c) => c !== '')) rows.push(row);
  return rows;
}

/**
 * Escape CSV cell and neutralize formula-injection prefixes (=, +, -, @).
 */
export function escapeCsvCell(value) {
  let str = value === null || value === undefined ? '' : String(value);
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function toCsv(headers, rows) {
  const lines = [headers.map(escapeCsvCell).join(',')];
  for (const row of rows) {
    lines.push(row.map(escapeCsvCell).join(','));
  }
  // Prepend UTF-8 BOM so Microsoft Excel reads Arabic correctly.
  return '\uFEFF' + lines.join('\r\n');
}

export function todayDateKey(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function currentMonthKey(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}
