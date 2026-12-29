/**
 * SHINY CLEAN — Isolated SQLite Data Layer (node:sqlite)
 * All queries are parameterized. Multi-step mutations use atomic transactions.
 */

import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import {
  autoClassifyItem,
  buildWhatsAppLink,
  calcClosingVariance,
  calcExpectedDrawerBalance,
  calcInvoiceTotals,
  calcItemValues,
  calcProfitMetrics,
  calcStorageFeeDirhams,
  canCompleteInvoice,
  canStartWashing,
  checkLiabilityWindow,
  formatDirhams,
  ITEM_TYPE_LABELS,
  renderMessageTemplate,
  STATUS_LABELS,
  todayDateKey,
} from '../core/rules.mjs';

const SCHEMA_PATH = path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'schema.sql');

function normalizeInvoiceRef(input) {
  return String(input ?? '')
    .replace(/[\u0660-\u0669]/g, (ch) => String(ch.charCodeAt(0) - 0x0660))
    .replace(/[\u06F0-\u06F9]/g, (ch) => String(ch.charCodeAt(0) - 0x06F0))
    .trim();
}

function canonicalInvoiceKey(input) {
  const norm = normalizeInvoiceRef(input);
  if (!norm) return '';
  if (/^\d+$/.test(norm)) return `n:${norm.replace(/^0+/, '') || '0'}`;
  return `s:${norm.toLowerCase()}`;
}

export const DEFAULT_SETTINGS = {
  business_name: 'SHINY CLEAN',
  phones: '091-000-0000 / 092-000-0000',
  address: 'العنوان الرئيسي للمغسلة',
  currency_label: 'د.ل',
  logo_data_url: '',
  storage_grace_days: 3,
  storage_fee_per_day_dirhams: 1000,
  liability_warning_days: 15,
  liability_limit_days: 20,
  default_credit_limit_dirhams: 300000,
  default_print_size: '80mm',
  auto_lock_minutes: 15,
  country_code: '218',
  invoice_notes: [
    'رسوم التخزين دينار يومياً بعد 3 أيام من إشعار الجاهزية.',
    'المغسلة غير مسؤولة عن السجاد بعد 20 يوماً من إشعار الجاهزية.',
    'المغسلة غير مسؤولة عن تلف السجاد القديم.',
    'يرجى فحص السجاد عند الاستلام.',
    'يرجى إخراج السجاد من الكيس فور استلامه.',
  ],
  messaging_mode: 'simulation',
};

const DEFAULT_PRICE_ITEMS = [
  // Individual (normal) tier
  { tier: 'individual', item_type: 'carpet', category: 'عادي', pricing_mode: 'area', price_dirhams: 5000 },
  { tier: 'individual', item_type: 'carpet', category: 'حرير / فاخر', pricing_mode: 'area', price_dirhams: 8000 },
  { tier: 'individual', item_type: 'moquette', category: 'عادي', pricing_mode: 'area', price_dirhams: 4000 },
  { tier: 'individual', item_type: 'sofa', category: 'مقعد واحد', pricing_mode: 'piece', price_dirhams: 15000 },
  { tier: 'individual', item_type: 'sofa', category: 'صالون كامل (7 مقاعد)', pricing_mode: 'piece', price_dirhams: 85000 },
  { tier: 'individual', item_type: 'curtains', category: 'ستارة عادية', pricing_mode: 'piece', price_dirhams: 12000 },
  { tier: 'individual', item_type: 'blanket', category: 'بطانية / لحاف', pricing_mode: 'piece', price_dirhams: 10000 },
  { tier: 'individual', item_type: 'other', category: 'قطعة متنوعة', pricing_mode: 'piece', price_dirhams: 10000 },
  // Sub-laundry tier (discounted wholesale rates)
  { tier: 'laundry', item_type: 'carpet', category: 'عادي', pricing_mode: 'area', price_dirhams: 3500 },
  { tier: 'laundry', item_type: 'carpet', category: 'حرير / فاخر', pricing_mode: 'area', price_dirhams: 6000 },
  { tier: 'laundry', item_type: 'moquette', category: 'عادي', pricing_mode: 'area', price_dirhams: 3000 },
  { tier: 'laundry', item_type: 'sofa', category: 'مقعد واحد', pricing_mode: 'piece', price_dirhams: 11000 },
  { tier: 'laundry', item_type: 'sofa', category: 'صالون كامل (7 مقاعد)', pricing_mode: 'piece', price_dirhams: 65000 },
  { tier: 'laundry', item_type: 'curtains', category: 'ستارة عادية', pricing_mode: 'piece', price_dirhams: 9000 },
  { tier: 'laundry', item_type: 'blanket', category: 'بطانية / لحاف', pricing_mode: 'piece', price_dirhams: 7500 },
  { tier: 'laundry', item_type: 'other', category: 'قطعة متنوعة', pricing_mode: 'piece', price_dirhams: 8000 },
  // Organization tier
  { tier: 'organization', item_type: 'carpet', category: 'عادي', pricing_mode: 'area', price_dirhams: 4000 },
  { tier: 'organization', item_type: 'carpet', category: 'حرير / فاخر', pricing_mode: 'area', price_dirhams: 6500 },
  { tier: 'organization', item_type: 'moquette', category: 'عادي', pricing_mode: 'area', price_dirhams: 3500 },
  { tier: 'organization', item_type: 'sofa', category: 'مقعد واحد', pricing_mode: 'piece', price_dirhams: 12000 },
  { tier: 'organization', item_type: 'sofa', category: 'صالون كامل (7 مقاعد)', pricing_mode: 'piece', price_dirhams: 75000 },
  { tier: 'organization', item_type: 'curtains', category: 'ستارة عادية', pricing_mode: 'piece', price_dirhams: 10000 },
  { tier: 'organization', item_type: 'blanket', category: 'بطانية / لحاف', pricing_mode: 'piece', price_dirhams: 8500 },
  { tier: 'organization', item_type: 'other', category: 'قطعة متنوعة', pricing_mode: 'piece', price_dirhams: 9000 },
];

const DEFAULT_DELIVERY_ZONES = [
  { name: 'وسط المدينة', fee_dirhams: 10000 },
  { name: 'الأحياء القريبة', fee_dirhams: 15000 },
  { name: 'الضواحي والأطراف', fee_dirhams: 25000 },
];

const DEFAULT_EXPENSE_CATEGORIES = [
  'صابون ومواد تنظيف',
  'كهرباء',
  'ماء',
  'إيجار',
  'صيانة',
  'وقود وتوصيل',
  'مرتبات',
  'أخرى',
];

const DEFAULT_TEMPLATES = [
  {
    event_key: 'ready',
    label: 'إشعار الجاهزية للاستلام',
    body: 'مرحباً {name}، فاتورتكم رقم {invoice_number} لدى {business_name} جاهزة للاستلام.\nالإجمالي: {total} {currency} | المدفوع: {paid} {currency} | المتبقي: {remaining} {currency}.\nملاحظة: تحتسب رسوم تخزين 1 {currency}/يوم بعد 3 أيام من هذا الإشعار.',
  },
  {
    event_key: 'delivered',
    label: 'إشعار التسليم والشكر',
    body: 'شكراً لتعاملكم مع {business_name}.\nتم تسليم الفاتورة رقم {invoice_number} بقيمة {total} {currency}.\nيسعدنا دائماً خدمتكم، ويرجى إخراج السجاد من الكيس فور استلامه.',
  },
  {
    event_key: 'finalized',
    label: 'اعتماد قياسات الفاتورة المبدئية',
    body: 'مرحباً {name}، تم استكمال قياسات فاتورتكم رقم {invoice_number} لدى {business_name} ({pieces} قطع).\nالقيمة النهائية: {total} {currency} | المدفوع: {paid} {currency} | المتبقي: {remaining} {currency}.',
  },
];

const DEFAULT_CLASSIFICATION_RULES = [
  { keyword: 'حرير', item_type: 'carpet', category: 'حرير / فاخر', priority: 30 },
  { keyword: 'فاخر', item_type: 'carpet', category: 'حرير / فاخر', priority: 25 },
  { keyword: 'موكيت', item_type: 'moquette', category: 'عادي', priority: 20 },
  { keyword: 'بطان', item_type: 'blanket', category: 'بطانية / لحاف', priority: 20 },
  { keyword: 'ستار', item_type: 'curtains', category: 'ستارة عادية', priority: 20 },
];

export class ShinyCleanDB {
  constructor(dbPath) {
    if (dbPath !== ':memory:') {
      fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    }
    this.dbPath = dbPath;
    this.db = new DatabaseSync(dbPath);
    const schemaSql = fs.readFileSync(SCHEMA_PATH, 'utf8');
    this.db.exec(schemaSql);
    this.seedDefaults();
  }

  close() {
    this.db.close();
  }

  /**
   * Run a synchronous callback inside an atomic SQLite transaction.
   */
  tx(fn) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      this.db.exec('COMMIT');
      return result;
    } catch (err) {
      try {
        this.db.exec('ROLLBACK');
      } catch {
        // Ignore rollback failure if transaction already aborted
      }
      throw err;
    }
  }

  nowIso() {
    return new Date().toISOString();
  }

  nextCounter(name) {
    this.db.prepare('INSERT INTO counters (name, value) VALUES (?, 0) ON CONFLICT(name) DO NOTHING').run(name);
    this.db.prepare('UPDATE counters SET value = value + 1 WHERE name = ?').run(name);
    return this.db.prepare('SELECT value FROM counters WHERE name = ?').get(name).value;
  }

  seedDefaults() {
    const now = this.nowIso();
    this.tx(() => {
      const insSetting = this.db.prepare('INSERT OR IGNORE INTO settings (key, value, updated_at) VALUES (?, ?, ?)');
      for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) {
        insSetting.run(k, JSON.stringify(v), now);
      }

      const priceCount = this.db.prepare('SELECT COUNT(*) AS c FROM price_items').get().c;
      if (priceCount === 0) {
        const insPrice = this.db.prepare(
          'INSERT OR IGNORE INTO price_items (tier, item_type, category, pricing_mode, price_dirhams, active, updated_at) VALUES (?, ?, ?, ?, ?, 1, ?)'
        );
        for (const p of DEFAULT_PRICE_ITEMS) {
          insPrice.run(p.tier, p.item_type, p.category, p.pricing_mode, p.price_dirhams, now);
        }
      }

      const zoneCount = this.db.prepare('SELECT COUNT(*) AS c FROM delivery_zones').get().c;
      if (zoneCount === 0) {
        const insZone = this.db.prepare('INSERT OR IGNORE INTO delivery_zones (name, fee_dirhams, active) VALUES (?, ?, 1)');
        for (const z of DEFAULT_DELIVERY_ZONES) {
          insZone.run(z.name, z.fee_dirhams);
        }
      }

      const catCount = this.db.prepare('SELECT COUNT(*) AS c FROM expense_categories').get().c;
      if (catCount === 0) {
        const insCat = this.db.prepare('INSERT OR IGNORE INTO expense_categories (name, is_system, active) VALUES (?, 1, 1)');
        for (const name of DEFAULT_EXPENSE_CATEGORIES) {
          insCat.run(name);
        }
      }

      const tplCount = this.db.prepare('SELECT COUNT(*) AS c FROM message_templates').get().c;
      if (tplCount === 0) {
        const insTpl = this.db.prepare('INSERT OR IGNORE INTO message_templates (event_key, label, body, updated_at) VALUES (?, ?, ?, ?)');
        for (const t of DEFAULT_TEMPLATES) {
          insTpl.run(t.event_key, t.label, t.body, now);
        }
      }

      const ruleCount = this.db.prepare('SELECT COUNT(*) AS c FROM classification_rules').get().c;
      if (ruleCount === 0) {
        const insRule = this.db.prepare(
          'INSERT INTO classification_rules (keyword, item_type, category, priority, active) VALUES (?, ?, ?, ?, 1)'
        );
        for (const r of DEFAULT_CLASSIFICATION_RULES) {
          insRule.run(r.keyword, r.item_type, r.category, r.priority);
        }
      }
    });
  }

  /* ================= AUDIT & SETTINGS ================= */

  audit(user, action, entityType, entityId = '', details = {}) {
    this.db.prepare(
      'INSERT INTO audit_logs (user_id, user_name, action, entity_type, entity_id, details_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
    ).run(
      user?.id ?? null,
      user?.display_name ?? user?.username ?? 'نظام',
      action,
      entityType,
      String(entityId ?? ''),
      JSON.stringify(details || {}),
      this.nowIso()
    );
  }

  getSettings() {
    const rows = this.db.prepare('SELECT key, value FROM settings').all();
    const out = { ...DEFAULT_SETTINGS };
    for (const r of rows) {
      try {
        out[r.key] = JSON.parse(r.value);
      } catch {
        out[r.key] = r.value;
      }
    }
    return out;
  }

  updateSettings(patch, user) {
    const now = this.nowIso();
    const allowedKeys = new Set(Object.keys(DEFAULT_SETTINGS));
    this.tx(() => {
      const stmt = this.db.prepare(
        'INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at'
      );
      for (const [k, v] of Object.entries(patch || {})) {
        if (!allowedKeys.has(k)) continue;
        // Validate logo_data_url strictly: only allow safe raster image data URLs
        if (k === 'logo_data_url' && v) {
          const s = String(v);
          if (!/^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/.test(s)) {
            throw new Error('صيغة الشعار غير مدعومة (يرجى اختيار PNG أو JPG أو WebP).');
          }
          if (s.length > 700000) {
            throw new Error('حجم صورة الشعار كبير جداً (الحد الأقصى ~500 كيلوبايت).');
          }
        }
        stmt.run(k, JSON.stringify(v), now);
      }
      this.audit(user, 'update_settings', 'settings', 'global', { keys: Object.keys(patch || {}) });
    });
    return this.getSettings();
  }

  /* ================= USERS & SESSIONS ================= */

  countUsers() {
    return this.db.prepare('SELECT COUNT(*) AS c FROM users').get().c;
  }

  getUserByUsername(username) {
    return this.db.prepare('SELECT * FROM users WHERE username = ?').get(String(username || '').trim());
  }

  getUserById(id) {
    return this.db.prepare('SELECT id, username, display_name, role, active, created_at FROM users WHERE id = ?').get(id);
  }

  listUsers() {
    return this.db.prepare('SELECT id, username, display_name, role, active, created_at FROM users ORDER BY id ASC').all();
  }

  createUser({ username, display_name, role, password_hash, password_salt }, actor = null) {
    const cleanUser = String(username || '').trim();
    const cleanName = String(display_name || cleanUser).trim();
    if (!cleanUser) throw new Error('اسم المستخدم مطلوب.');
    if (!['manager', 'receptionist'].includes(role)) throw new Error('الدور غير صالح.');
    const now = this.nowIso();
    const res = this.db.prepare(
      'INSERT INTO users (username, display_name, role, password_hash, password_salt, active, created_at) VALUES (?, ?, ?, ?, ?, 1, ?)'
    ).run(cleanUser, cleanName, role, password_hash, password_salt, now);
    this.audit(actor, 'create_user', 'user', res.lastInsertRowid, { username: cleanUser, role });
    return this.getUserById(Number(res.lastInsertRowid));
  }

  updateUser(id, patch, actor) {
    const existing = this.db.prepare('SELECT * FROM users WHERE id = ?').get(id);
    if (!existing) throw new Error('المستخدم غير موجود.');
    const displayName = patch.display_name !== undefined ? String(patch.display_name).trim() : existing.display_name;
    const role = patch.role !== undefined ? patch.role : existing.role;
    const active = patch.active !== undefined ? (patch.active ? 1 : 0) : existing.active;
    if (!['manager', 'receptionist'].includes(role)) throw new Error('الدور غير صالح.');
    if (actor && existing.id === actor.id && active === 0) {
      throw new Error('لا يمكن تعطيل حسابك الحالي أثناء تسجيل الدخول.');
    }
    this.db.prepare(
      'UPDATE users SET display_name = ?, role = ?, active = ?, password_hash = ?, password_salt = ? WHERE id = ?'
    ).run(
      displayName,
      role,
      active,
      patch.password_hash ?? existing.password_hash,
      patch.password_salt ?? existing.password_salt,
      id
    );
    if (active === 0 || patch.password_hash) {
      this.db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id);
    }
    this.audit(actor, 'update_user', 'user', id, { display_name: displayName, role, active, pin_changed: Boolean(patch.password_hash) });
    return this.getUserById(id);
  }

  createSession(tokenHash, userId, ttlHours = 12) {
    const now = new Date();
    const expires = new Date(now.getTime() + ttlHours * 3600000);
    this.db.prepare(
      'INSERT INTO sessions (token_hash, user_id, created_at, last_seen_at, expires_at) VALUES (?, ?, ?, ?, ?)'
    ).run(tokenHash, userId, now.toISOString(), now.toISOString(), expires.toISOString());
  }

  getSessionUser(tokenHash) {
    if (!tokenHash) return null;
    const row = this.db.prepare(
      `SELECT s.token_hash, s.expires_at, u.id, u.username, u.display_name, u.role, u.active
       FROM sessions s JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ?`
    ).get(tokenHash);
    if (!row || !row.active) return null;
    if (Date.parse(row.expires_at) < Date.now()) {
      this.db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
      return null;
    }
    this.db.prepare('UPDATE sessions SET last_seen_at = ? WHERE token_hash = ?').run(this.nowIso(), tokenHash);
    return { id: row.id, username: row.username, display_name: row.display_name, role: row.role };
  }

  deleteSession(tokenHash) {
    if (tokenHash) {
      this.db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
    }
  }

  /* ================= CATALOG / LOOKUPS ================= */

  listPriceItems() {
    return this.db.prepare('SELECT * FROM price_items ORDER BY tier, item_type, category').all();
  }

  upsertPriceItem(item, actor) {
    const now = this.nowIso();
    const tier = item.tier;
    const itemType = item.item_type;
    const category = String(item.category || 'عادي').trim();
    const pricingMode = item.pricing_mode === 'piece' ? 'piece' : 'area';
    const priceDirhams = Math.max(0, Math.trunc(Number(item.price_dirhams) || 0));
    const active = item.active === 0 || item.active === false ? 0 : 1;

    if (item.id) {
      this.db.prepare(
        'UPDATE price_items SET tier = ?, item_type = ?, category = ?, pricing_mode = ?, price_dirhams = ?, active = ?, updated_at = ? WHERE id = ?'
      ).run(tier, itemType, category, pricingMode, priceDirhams, active, now, item.id);
      this.audit(actor, 'update_price', 'price_item', item.id, { tier, itemType, category, priceDirhams });
      return this.db.prepare('SELECT * FROM price_items WHERE id = ?').get(item.id);
    }
    const res = this.db.prepare(
      `INSERT INTO price_items (tier, item_type, category, pricing_mode, price_dirhams, active, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(tier, item_type, category)
       DO UPDATE SET pricing_mode = excluded.pricing_mode, price_dirhams = excluded.price_dirhams, active = excluded.active, updated_at = excluded.updated_at`
    ).run(tier, itemType, category, pricingMode, priceDirhams, active, now);
    this.audit(actor, 'upsert_price', 'price_item', res.lastInsertRowid || '', { tier, itemType, category, priceDirhams });
    return this.db.prepare('SELECT * FROM price_items WHERE tier = ? AND item_type = ? AND category = ?').get(tier, itemType, category);
  }

  deletePriceItem(id, actor) {
    this.db.prepare('DELETE FROM price_items WHERE id = ?').run(id);
    this.audit(actor, 'delete_price', 'price_item', id, {});
  }

  listDeliveryZones() {
    return this.db.prepare('SELECT * FROM delivery_zones ORDER BY id ASC').all();
  }

  upsertDeliveryZone(zone, actor) {
    const name = String(zone.name || '').trim();
    const fee = Math.max(0, Math.trunc(Number(zone.fee_dirhams) || 0));
    const active = zone.active === 0 || zone.active === false ? 0 : 1;
    if (!name) throw new Error('اسم المنطقة مطلوب.');
    if (zone.id) {
      this.db.prepare('UPDATE delivery_zones SET name = ?, fee_dirhams = ?, active = ? WHERE id = ?').run(name, fee, active, zone.id);
      this.audit(actor, 'update_zone', 'delivery_zone', zone.id, { name, fee });
      return this.db.prepare('SELECT * FROM delivery_zones WHERE id = ?').get(zone.id);
    }
    const res = this.db.prepare('INSERT INTO delivery_zones (name, fee_dirhams, active) VALUES (?, ?, ?)').run(name, fee, active);
    this.audit(actor, 'create_zone', 'delivery_zone', res.lastInsertRowid, { name, fee });
    return this.db.prepare('SELECT * FROM delivery_zones WHERE id = ?').get(res.lastInsertRowid);
  }

  deleteDeliveryZone(id, actor) {
    this.db.prepare('DELETE FROM delivery_zones WHERE id = ?').run(id);
    this.audit(actor, 'delete_zone', 'delivery_zone', id, {});
  }

  listExpenseCategories() {
    return this.db.prepare('SELECT * FROM expense_categories ORDER BY id ASC').all();
  }

  createExpenseCategory(name, actor) {
    const clean = String(name || '').trim();
    if (!clean) throw new Error('اسم التصنيف مطلوب.');
    const res = this.db.prepare('INSERT INTO expense_categories (name, is_system, active) VALUES (?, 0, 1)').run(clean);
    this.audit(actor, 'create_expense_category', 'expense_category', res.lastInsertRowid, { name: clean });
    return this.db.prepare('SELECT * FROM expense_categories WHERE id = ?').get(res.lastInsertRowid);
  }

  listClassificationRules() {
    return this.db.prepare('SELECT * FROM classification_rules ORDER BY priority DESC, id ASC').all();
  }

  upsertClassificationRule(rule, actor) {
    const keyword = String(rule.keyword || '').trim();
    const itemType = rule.item_type || 'carpet';
    const category = String(rule.category || 'عادي').trim();
    const priority = Math.trunc(Number(rule.priority) || 10);
    const active = rule.active === 0 || rule.active === false ? 0 : 1;
    if (!keyword) throw new Error('الكلمة المفتاحية مطلوبة.');
    if (rule.id) {
      this.db.prepare(
        'UPDATE classification_rules SET keyword = ?, item_type = ?, category = ?, priority = ?, active = ? WHERE id = ?'
      ).run(keyword, itemType, category, priority, active, rule.id);
      this.audit(actor, 'update_rule', 'classification_rule', rule.id, { keyword, category });
      return this.db.prepare('SELECT * FROM classification_rules WHERE id = ?').get(rule.id);
    }
    const res = this.db.prepare(
      'INSERT INTO classification_rules (keyword, item_type, category, priority, active) VALUES (?, ?, ?, ?, ?)'
    ).run(keyword, itemType, category, priority, active);
    this.audit(actor, 'create_rule', 'classification_rule', res.lastInsertRowid, { keyword, category });
    return this.db.prepare('SELECT * FROM classification_rules WHERE id = ?').get(res.lastInsertRowid);
  }

  deleteClassificationRule(id, actor) {
    this.db.prepare('DELETE FROM classification_rules WHERE id = ?').run(id);
    this.audit(actor, 'delete_rule', 'classification_rule', id, {});
  }

  listMessageTemplates() {
    return this.db.prepare('SELECT * FROM message_templates ORDER BY event_key ASC').all();
  }

  updateMessageTemplate(eventKey, body, actor) {
    const clean = String(body || '').trim();
    if (!clean) throw new Error('نص القالب لا يمكن أن يكون فارغاً.');
    this.db.prepare('UPDATE message_templates SET body = ?, updated_at = ? WHERE event_key = ?').run(clean, this.nowIso(), eventKey);
    this.audit(actor, 'update_template', 'message_template', eventKey, {});
    return this.db.prepare('SELECT * FROM message_templates WHERE event_key = ?').get(eventKey);
  }

  getBootstrapCatalog() {
    return {
      settings: this.getSettings(),
      price_items: this.listPriceItems(),
      delivery_zones: this.listDeliveryZones(),
      expense_categories: this.listExpenseCategories(),
      classification_rules: this.listClassificationRules(),
      message_templates: this.listMessageTemplates(),
    };
  }

  /* ================= TREASURY GUARD ================= */

  isDayClosed(businessDate) {
    return Boolean(this.db.prepare('SELECT id FROM daily_closings WHERE business_date = ?').get(businessDate));
  }

  assertDayOpen(businessDate) {
    if (this.isDayClosed(businessDate)) {
      throw new Error(`اليوم (${businessDate}) مقفل مسبقاً ولا يمكن التعديل عليه. يكون التصحيح بحركة جديدة في يوم مفتوح.`);
    }
  }

  getLastOpeningFloat(businessDate) {
    const prev = this.db
      .prepare('SELECT retained_float_dirhams FROM daily_closings WHERE business_date < ? ORDER BY business_date DESC LIMIT 1')
      .get(businessDate);
    return prev ? prev.retained_float_dirhams : 0;
  }

  recordTreasuryMovement({ treasury_type, business_date, kind, direction, amount_dirhams, ref_type = '', ref_id = null, note = '', user }) {
    const amt = Math.max(0, Math.trunc(Number(amount_dirhams) || 0));
    if (amt === 0) return;
    this.db.prepare(
      `INSERT INTO treasury_movements
       (treasury_type, business_date, kind, direction, amount_dirhams, ref_type, ref_id, note, user_id, user_name, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      treasury_type,
      business_date,
      kind,
      direction,
      amt,
      ref_type,
      ref_id,
      String(note || ''),
      user?.id ?? null,
      user?.display_name ?? user?.username ?? 'نظام',
      this.nowIso()
    );
  }

  /* ================= CUSTOMERS, WALLET & CREDIT ================= */

  listCustomers({ q = '', tier = '', limit = 100 } = {}) {
    const params = [];
    const where = [];
    if (q && String(q).trim()) {
      const like = `%${String(q).trim()}%`;
      where.push('(name LIKE ? OR phone LIKE ? OR account_code LIKE ?)');
      params.push(like, like, like);
    }
    if (tier && ['individual', 'laundry', 'organization'].includes(tier)) {
      where.push('tier = ?');
      params.push(tier);
    }
    const sql = `SELECT * FROM customers ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY id DESC LIMIT ?`;
    params.push(Math.min(500, Math.max(1, Number(limit) || 100)));
    return this.db.prepare(sql).all(...params);
  }

  getCustomerById(id) {
    return this.db.prepare('SELECT * FROM customers WHERE id = ?').get(id);
  }

  createCustomer(data, actor) {
    const name = String(data.name || '').trim();
    const phone = String(data.phone || '').trim();
    const tier = ['individual', 'laundry', 'organization'].includes(data.tier) ? data.tier : 'individual';
    const address = String(data.address || '').trim();
    const notes = String(data.notes || '').trim();
    if (!name) throw new Error('اسم العميل مطلوب.');
    if (!phone) throw new Error('رقم هاتف العميل مطلوب.');

    const existing = this.db.prepare('SELECT id FROM customers WHERE phone = ?').get(phone);
    if (existing) throw new Error('رقم الهاتف مسجل مسبقاً لعميل آخر.');

    const isManager = actor?.role === 'manager';
    const settings = this.getSettings();
    const creditAllowed = isManager && data.credit_allowed ? 1 : 0;
    const creditLimit = isManager
      ? Math.max(0, Math.trunc(Number(data.credit_limit_dirhams) || (creditAllowed ? settings.default_credit_limit_dirhams : 0)))
      : 0;

    return this.tx(() => {
      const seq = this.nextCounter('customer_account');
      const accountCode = `SC-${String(seq).padStart(4, '0')}`;
      const now = this.nowIso();
      const res = this.db.prepare(
        `INSERT INTO customers
         (account_code, name, phone, tier, address, credit_allowed, credit_limit_dirhams, credit_balance_dirhams, wallet_balance_dirhams, notes, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?, ?)`
      ).run(accountCode, name, phone, tier, address, creditAllowed, creditLimit, notes, now, now);
      this.audit(actor, 'create_customer', 'customer', res.lastInsertRowid, { accountCode, name, phone, tier });
      return this.getCustomerById(Number(res.lastInsertRowid));
    });
  }

  updateCustomer(id, data, actor) {
    const existing = this.getCustomerById(id);
    if (!existing) throw new Error('العميل غير موجود.');
    const isManager = actor?.role === 'manager';
    const name = data.name !== undefined ? String(data.name).trim() : existing.name;
    const phone = data.phone !== undefined ? String(data.phone).trim() : existing.phone;
    const tier = data.tier && ['individual', 'laundry', 'organization'].includes(data.tier) ? data.tier : existing.tier;
    const address = data.address !== undefined ? String(data.address).trim() : existing.address;
    const notes = data.notes !== undefined ? String(data.notes).trim() : existing.notes;
    if (!name || !phone) throw new Error('الاسم ورقم الهاتف مطلوبان.');

    const dup = this.db.prepare('SELECT id FROM customers WHERE phone = ? AND id != ?').get(phone, id);
    if (dup) throw new Error('رقم الهاتف مستخدم لعميل آخر.');

    const creditAllowed = isManager && data.credit_allowed !== undefined ? (data.credit_allowed ? 1 : 0) : existing.credit_allowed;
    const creditLimit = isManager && data.credit_limit_dirhams !== undefined
      ? Math.max(0, Math.trunc(Number(data.credit_limit_dirhams) || 0))
      : existing.credit_limit_dirhams;

    this.db.prepare(
      `UPDATE customers SET name = ?, phone = ?, tier = ?, address = ?, credit_allowed = ?, credit_limit_dirhams = ?, notes = ?, updated_at = ? WHERE id = ?`
    ).run(name, phone, tier, address, creditAllowed, creditLimit, notes, this.nowIso(), id);
    this.audit(actor, 'update_customer', 'customer', id, { name, phone, tier, creditAllowed, creditLimit });
    return this.getCustomerById(id);
  }

  walletOperation({ customer_id, type, amount_dirhams, payment_method = 'cash', note = '', business_date }, actor) {
    const amt = Math.trunc(Number(amount_dirhams) || 0);
    if (amt <= 0) throw new Error('يجب أن يكون المبلغ أكبر من صفر.');
    if (!['topup', 'refund'].includes(type)) throw new Error('نوع حركة المحفظة غير صالح.');
    if (type === 'refund' && actor?.role !== 'manager') {
      throw new Error('استرجاع رصيد المحفظة من صلاحيات المدير فقط.');
    }
    const bDate = business_date || todayDateKey();
    this.assertDayOpen(bDate);

    return this.tx(() => {
      const cust = this.getCustomerById(customer_id);
      if (!cust) throw new Error('العميل غير موجود.');
      let newBalance;
      if (type === 'topup') {
        newBalance = cust.wallet_balance_dirhams + amt;
      } else {
        if (cust.wallet_balance_dirhams < amt) {
          throw new Error('رصيد المحفظة غير كافٍ للاسترجاع.');
        }
        newBalance = cust.wallet_balance_dirhams - amt;
      }
      const now = this.nowIso();
      this.db.prepare('UPDATE customers SET wallet_balance_dirhams = ?, updated_at = ? WHERE id = ?').run(newBalance, now, cust.id);
      this.db.prepare(
        `INSERT INTO wallet_transactions
         (customer_id, type, amount_dirhams, balance_after_dirhams, invoice_id, payment_method, note, user_id, user_name, created_at)
         VALUES (?, ?, ?, ?, NULL, ?, ?, ?, ?, ?)`
      ).run(cust.id, type, amt, newBalance, payment_method, String(note || ''), actor?.id ?? null, actor?.display_name ?? '', now);

      if (payment_method === 'cash') {
        this.recordTreasuryMovement({
          treasury_type: 'daily',
          business_date: bDate,
          kind: type === 'topup' ? 'wallet_topup' : 'refund',
          direction: type === 'topup' ? 'in' : 'out',
          amount_dirhams: amt,
          ref_type: 'wallet',
          ref_id: cust.id,
          note: `${type === 'topup' ? 'شحن محفظة' : 'استرجاع محفظة'}: ${cust.name} (${cust.account_code})`,
          user: actor,
        });
      }

      this.audit(actor, `wallet_${type}`, 'customer', cust.id, { amount_dirhams: amt, newBalance, payment_method });
      return this.getCustomerById(cust.id);
    });
  }

  payCustomerCredit({ customer_id, amount_dirhams, payment_method = 'cash', note = '', business_date }, actor) {
    const amt = Math.trunc(Number(amount_dirhams) || 0);
    if (amt <= 0) throw new Error('يجب أن يكون مبلغ السداد أكبر من صفر.');
    const bDate = business_date || todayDateKey();
    this.assertDayOpen(bDate);

    return this.tx(() => {
      const cust = this.getCustomerById(customer_id);
      if (!cust) throw new Error('العميل غير موجود.');
      if (cust.credit_balance_dirhams <= 0) throw new Error('لا توجد مديونية مسجلة على هذا العميل.');
      const payAmt = Math.min(amt, cust.credit_balance_dirhams);
      const newDebt = cust.credit_balance_dirhams - payAmt;
      const now = this.nowIso();

      this.db.prepare('UPDATE customers SET credit_balance_dirhams = ?, updated_at = ? WHERE id = ?').run(newDebt, now, cust.id);
      this.db.prepare(
        `INSERT INTO credit_transactions
         (customer_id, type, amount_dirhams, balance_after_dirhams, invoice_id, payment_method, note, user_id, user_name, created_at)
         VALUES (?, 'payment', ?, ?, NULL, ?, ?, ?, ?, ?)`
      ).run(cust.id, payAmt, newDebt, payment_method, String(note || ''), actor?.id ?? null, actor?.display_name ?? '', now);

      this.db.prepare(
        `INSERT INTO payments (invoice_id, customer_id, method, kind, amount_dirhams, business_date, note, user_id, user_name, created_at)
         VALUES (NULL, ?, ?, 'credit_settle', ?, ?, ?, ?, ?, ?)`
      ).run(cust.id, payment_method, payAmt, bDate, String(note || 'سداد حساب آجل'), actor?.id ?? null, actor?.display_name ?? '', now);

      if (payment_method === 'cash') {
        this.recordTreasuryMovement({
          treasury_type: 'daily',
          business_date: bDate,
          kind: 'credit_payment',
          direction: 'in',
          amount_dirhams: payAmt,
          ref_type: 'customer_credit',
          ref_id: cust.id,
          note: `سداد حساب آجل: ${cust.name} (${cust.account_code})`,
          user: actor,
        });
      }

      this.audit(actor, 'credit_payment', 'customer', cust.id, { amount_dirhams: payAmt, newDebt, payment_method });
      return { customer: this.getCustomerById(cust.id), paid_dirhams: payAmt };
    });
  }

  getCustomerStatement(customerId) {
    const customer = this.getCustomerById(customerId);
    if (!customer) throw new Error('العميل غير موجود.');
    const invoices = this.db
      .prepare('SELECT id, invoice_number, barcode, customer_sub_code, is_provisional, status, total_dirhams, paid_dirhams, remaining_dirhams, credit_applied_dirhams, received_at, delivered_at FROM invoices WHERE customer_id = ? ORDER BY id DESC LIMIT 200')
      .all(customerId);
    const payments = this.db
      .prepare('SELECT * FROM payments WHERE customer_id = ? ORDER BY id DESC LIMIT 200')
      .all(customerId);
    const wallet_transactions = this.db
      .prepare('SELECT * FROM wallet_transactions WHERE customer_id = ? ORDER BY id DESC LIMIT 200')
      .all(customerId);
    const credit_transactions = this.db
      .prepare('SELECT * FROM credit_transactions WHERE customer_id = ? ORDER BY id DESC LIMIT 200')
      .all(customerId);
    return { customer, invoices, payments, wallet_transactions, credit_transactions };
  }

  /* ================= INVOICES ================= */

  findPriceForItem(tier, itemType, category) {
    const exact = this.db
      .prepare('SELECT * FROM price_items WHERE tier = ? AND item_type = ? AND category = ? AND active = 1')
      .get(tier, itemType, category);
    if (exact) return exact;
    const fallbackTier = this.db
      .prepare('SELECT * FROM price_items WHERE tier = ? AND item_type = ? AND active = 1 ORDER BY id ASC LIMIT 1')
      .get(tier, itemType);
    if (fallbackTier) return fallbackTier;
    const fallbackInd = this.db
      .prepare("SELECT * FROM price_items WHERE tier = 'individual' AND item_type = ? AND active = 1 ORDER BY id ASC LIMIT 1")
      .get(itemType);
    return fallbackInd || null;
  }

  enrichInvoice(inv) {
    if (!inv) return null;
    const settings = this.getSettings();
    const storageInfo = inv.status === 'cancelled'
      ? { days_elapsed: 0, billable_days: 0, fee_dirhams: inv.storage_fee_dirhams }
      : calcStorageFeeDirhams({
          readyNotifiedAt: inv.ready_notified_at,
          deliveredAt: inv.delivered_at,
          graceDays: settings.storage_grace_days,
          feePerDayDirhams: settings.storage_fee_per_day_dirhams,
        });
    const effectiveStorage = Math.max(inv.storage_fee_dirhams, storageInfo.fee_dirhams);
    const liability = checkLiabilityWindow({
      readyNotifiedAt: inv.ready_notified_at,
      status: inv.status,
      warningDays: settings.liability_warning_days,
      limitDays: settings.liability_limit_days,
    });
    const computedTotal = Math.max(
      0,
      inv.subtotal_dirhams + inv.express_fee_dirhams + inv.delivery_fee_dirhams + effectiveStorage - inv.discount_dirhams
    );
    const computedRemaining = Math.max(0, computedTotal - inv.paid_dirhams - inv.credit_applied_dirhams);
    return {
      ...inv,
      live_storage_fee_dirhams: effectiveStorage,
      storage_billable_days: storageInfo.billable_days,
      live_total_dirhams: computedTotal,
      live_remaining_dirhams: computedRemaining,
      liability_days: liability.days_since_ready,
      approaching_20_days: liability.approaching,
      past_20_days: liability.past_limit,
      is_overdue:
        inv.status !== 'delivered' &&
        inv.status !== 'cancelled' &&
        inv.expected_delivery_at &&
        Date.parse(inv.expected_delivery_at) < Date.now(),
    };
  }

  getInvoiceDetails(idOrBarcode) {
    let inv;
    if (typeof idOrBarcode === 'number' || /^\d+$/.test(String(idOrBarcode))) {
      inv = this.db
        .prepare(
          `SELECT i.*, c.account_code AS customer_account_code, c.name AS customer_name, c.phone AS customer_phone,
                  c.tier AS customer_tier, c.address AS customer_address, c.wallet_balance_dirhams,
                  c.credit_allowed, c.credit_limit_dirhams, c.credit_balance_dirhams
           FROM invoices i JOIN customers c ON c.id = i.customer_id
           WHERE i.id = ? OR i.invoice_number = ? OR i.barcode = ?`
        )
        .get(Number(idOrBarcode), String(idOrBarcode), String(idOrBarcode));
    } else {
      inv = this.db
        .prepare(
          `SELECT i.*, c.account_code AS customer_account_code, c.name AS customer_name, c.phone AS customer_phone,
                  c.tier AS customer_tier, c.address AS customer_address, c.wallet_balance_dirhams,
                  c.credit_allowed, c.credit_limit_dirhams, c.credit_balance_dirhams
           FROM invoices i JOIN customers c ON c.id = i.customer_id
           WHERE i.barcode = ? OR i.invoice_number = ?`
        )
        .get(String(idOrBarcode).trim(), String(idOrBarcode).trim());
    }
    if (!inv) return null;
    const items = this.db.prepare('SELECT * FROM invoice_items WHERE invoice_id = ? ORDER BY piece_number ASC').all(inv.id);
    const history = this.db.prepare('SELECT * FROM invoice_status_history WHERE invoice_id = ? ORDER BY id DESC').all(inv.id);
    const payments = this.db.prepare('SELECT * FROM payments WHERE invoice_id = ? ORDER BY id DESC').all(inv.id);
    const messages = this.db.prepare('SELECT * FROM message_logs WHERE invoice_id = ? ORDER BY id DESC').all(inv.id);
    return {
      ...this.enrichInvoice(inv),
      items,
      history,
      payments,
      messages,
    };
  }

  listInvoices({ q = '', status = '', provisional = '', delivery = '', date_from = '', date_to = '', limit = 150 } = {}) {
    const params = [];
    const where = [];
    if (q && String(q).trim()) {
      const like = `%${String(q).trim()}%`;
      where.push('(i.invoice_number LIKE ? OR i.barcode LIKE ? OR i.customer_sub_code LIKE ? OR c.phone LIKE ? OR c.name LIKE ? OR c.account_code LIKE ?)');
      params.push(like, like, like, like, like, like);
    }
    if (status && ['waiting', 'washing', 'ready', 'delivered', 'cancelled'].includes(status)) {
      where.push('i.status = ?');
      params.push(status);
    }
    if (provisional === '1' || provisional === 'true') {
      where.push('i.is_provisional = 1');
    } else if (provisional === '0' || provisional === 'false') {
      where.push('i.is_provisional = 0');
    }
    if (delivery && ['requested', 'out', 'delivered'].includes(delivery)) {
      where.push('i.delivery_status = ?');
      params.push(delivery);
    }
    if (date_from) {
      where.push('substr(i.received_at, 1, 10) >= ?');
      params.push(date_from);
    }
    if (date_to) {
      where.push('substr(i.received_at, 1, 10) <= ?');
      params.push(date_to);
    }
    const sql = `
      SELECT i.*, c.account_code AS customer_account_code, c.name AS customer_name, c.phone AS customer_phone,
             c.tier AS customer_tier,
             (SELECT COUNT(*) FROM invoice_items ii WHERE ii.invoice_id = i.id) AS pieces_count,
             (SELECT COALESCE(SUM(ii.area_cm2), 0) FROM invoice_items ii WHERE ii.invoice_id = i.id) AS total_area_cm2
      FROM invoices i
      JOIN customers c ON c.id = i.customer_id
      ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
      ORDER BY i.id DESC
      LIMIT ?
    `;
    params.push(Math.min(500, Math.max(1, Number(limit) || 150)));
    return this.db.prepare(sql).all(...params).map((row) => this.enrichInvoice(row));
  }

  createInvoice(payload, actor) {
    const isManager = actor?.role === 'manager';
    const bDate = payload.business_date || todayDateKey();
    this.assertDayOpen(bDate);

    return this.tx(() => {
      const cust = this.getCustomerById(payload.customer_id);
      if (!cust) throw new Error('يرجى اختيار عميل مسجل أولاً.');

      const isProvisional = payload.is_provisional ? 1 : 0;
      const rawItems = Array.isArray(payload.items) ? payload.items : [];
      if (rawItems.length === 0) throw new Error('يجب إضافة قطعة واحدة على الأقل.');

      const preparedItems = rawItems.map((raw, idx) => {
        const itemType = raw.item_type || 'carpet';
        const category = String(raw.category || 'عادي').trim();
        const catalogPrice = this.findPriceForItem(cust.tier, itemType, category);
        const pricingMode = raw.pricing_mode || catalogPrice?.pricing_mode || (itemType === 'carpet' || itemType === 'moquette' ? 'area' : 'piece');
        let unitPrice = catalogPrice ? catalogPrice.price_dirhams : 0;
        // Only manager may override unit price
        if (isManager && raw.unit_price_dirhams !== undefined && raw.unit_price_dirhams !== null) {
          unitPrice = Math.max(0, Math.trunc(Number(raw.unit_price_dirhams) || 0));
        }
        const computed = calcItemValues(
          {
            pricing_mode: pricingMode,
            length_cm: isProvisional && pricingMode === 'area' ? 0 : raw.length_cm,
            width_cm: isProvisional && pricingMode === 'area' ? 0 : raw.width_cm,
            quantity: raw.quantity || 1,
            unit_price_dirhams: unitPrice,
          },
          { isProvisional: Boolean(isProvisional) }
        );
        return {
          piece_number: idx + 1,
          item_type: itemType,
          category,
          defects_note: String(raw.defects_note || '').trim(),
          ...computed,
        };
      });

      const discountDirhams = isManager ? Math.max(0, Math.trunc(Number(payload.discount_dirhams) || 0)) : 0;
      const isExpress = payload.is_express ? 1 : 0;
      const expressFeeDirhams = isExpress ? Math.max(0, Math.trunc(Number(payload.express_fee_dirhams) || 0)) : 0;

      let deliveryRequired = payload.delivery_required ? 1 : 0;
      let deliveryZoneId = null;
      let deliveryZoneName = '';
      let deliveryFeeDirhams = 0;
      if (deliveryRequired && payload.delivery_zone_id) {
        const zone = this.db.prepare('SELECT * FROM delivery_zones WHERE id = ?').get(payload.delivery_zone_id);
        if (zone) {
          deliveryZoneId = zone.id;
          deliveryZoneName = zone.name;
          deliveryFeeDirhams = zone.fee_dirhams;
        }
      } else if (deliveryRequired && isManager && payload.delivery_fee_dirhams !== undefined) {
        deliveryFeeDirhams = Math.max(0, Math.trunc(Number(payload.delivery_fee_dirhams) || 0));
      }

      const totals = calcInvoiceTotals({
        items: preparedItems,
        discountDirhams,
        expressFeeDirhams,
        deliveryFeeDirhams,
        storageFeeDirhams: 0,
        paidDirhams: 0,
      });

      let seq = this.nextCounter('invoice_seq');
      let invoiceNumber = String(seq).padStart(6, '0');
      let barcode = `SC${invoiceNumber}`;
      while (
        this.findInvoiceSeqTaken(seq) ||
        this.findInvoiceConflict(invoiceNumber) ||
        this.findInvoiceConflict(barcode)
      ) {
        seq = this.nextCounter('invoice_seq');
        invoiceNumber = String(seq).padStart(6, '0');
        barcode = `SC${invoiceNumber}`;
      }
      const now = this.nowIso();

      const res = this.db.prepare(
        `INSERT INTO invoices (
          invoice_seq, invoice_number, barcode, customer_id, customer_sub_code,
          is_provisional, status, is_express, express_fee_dirhams,
          received_at, expected_delivery_at,
          subtotal_dirhams, discount_dirhams, delivery_fee_dirhams, storage_fee_dirhams,
          total_dirhams, paid_dirhams, remaining_dirhams, credit_applied_dirhams, payment_method_summary,
          delivery_required, delivery_zone_id, delivery_zone_name, delivery_address, delivery_scheduled_at, delivery_driver, delivery_status,
          notes, created_by, created_by_name, updated_by, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, 'waiting', ?, ?, ?, ?, ?, ?, ?, 0, ?, 0, ?, 0, 'unpaid', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        seq,
        invoiceNumber,
        barcode,
        cust.id,
        String(payload.customer_sub_code || '').trim(),
        isProvisional,
        isExpress,
        expressFeeDirhams,
        now,
        String(payload.expected_delivery_at || '').trim(),
        totals.subtotal_dirhams,
        totals.discount_dirhams,
        totals.delivery_fee_dirhams,
        totals.total_dirhams,
        totals.remaining_dirhams,
        deliveryRequired,
        deliveryZoneId,
        deliveryZoneName,
        String(payload.delivery_address || cust.address || '').trim(),
        String(payload.delivery_scheduled_at || '').trim(),
        String(payload.delivery_driver || '').trim(),
        deliveryRequired ? 'requested' : 'none',
        String(payload.notes || '').trim(),
        actor?.id ?? null,
        actor?.display_name ?? actor?.username ?? '',
        actor?.id ?? null,
        now,
        now
      );

      const invoiceId = Number(res.lastInsertRowid);
      const insItem = this.db.prepare(
        `INSERT INTO invoice_items
         (invoice_id, piece_number, item_type, category, pricing_mode, length_cm, width_cm, area_cm2, quantity, unit_price_dirhams, line_total_dirhams, defects_note, barcode_label)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );
      for (const it of preparedItems) {
        insItem.run(
          invoiceId,
          it.piece_number,
          it.item_type,
          it.category,
          it.pricing_mode,
          it.length_cm,
          it.width_cm,
          it.area_cm2,
          it.quantity,
          it.unit_price_dirhams,
          it.line_total_dirhams,
          it.defects_note,
          `${barcode}-${it.piece_number}`
        );
      }

      this.db.prepare(
        'INSERT INTO invoice_status_history (invoice_id, from_status, to_status, note, user_id, user_name, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
      ).run(invoiceId, 'new', 'waiting', isProvisional ? 'إنشاء فاتورة مبدئية بانتظار القياس' : 'إنشاء فاتورة جديدة', actor?.id ?? null, actor?.display_name ?? '', now);

      // Process initial payment (cash, wallet, bank, or credit) atomically in the same transaction!
      const initPayAmount = Math.max(0, Math.trunc(Number(payload.initial_payment_dirhams) || 0));
      const initPayMethod = payload.initial_payment_method || 'cash';
      const applyCredit = Boolean(payload.use_credit);

      if (initPayAmount > 0) {
        this._applyPaymentTx({
          invoiceId,
          amountDirhams: initPayAmount,
          method: initPayMethod,
          kind: totals.total_dirhams > 0 && initPayAmount >= totals.total_dirhams ? 'payment' : 'deposit',
          note: isProvisional ? 'عربون فاتورة مبدئية' : 'دفعة عند الاستلام',
          businessDate: bDate,
          actor,
        });
      } else if (applyCredit) {
        this._applyCreditTx({
          invoiceId,
          amountDirhams: totals.total_dirhams > 0 ? totals.total_dirhams : 0,
          note: 'تسجيل الفاتورة على الحساب الآجل',
          actor,
        });
      }

      // Optionally start washing immediately if requested & payment gate passes
      if (payload.start_washing) {
        this.transitionInvoiceStatus(invoiceId, 'washing', 'بدء الغسيل فور الاستلام', actor, { insideTx: true, businessDate: bDate });
      }

      this.audit(actor, 'create_invoice', 'invoice', invoiceId, {
        invoiceNumber,
        isProvisional,
        total_dirhams: totals.total_dirhams,
        initPayAmount,
        initPayMethod,
      });

      return this.getInvoiceDetails(invoiceId);
    });
  }

  _applyPaymentTx({ invoiceId, amountDirhams, method, kind = 'payment', note = '', businessDate, actor }) {
    const inv = this.db.prepare('SELECT * FROM invoices WHERE id = ?').get(invoiceId);
    if (!inv) throw new Error('الفاتورة غير موجودة.');
    if (inv.status === 'cancelled') throw new Error('لا يمكن تحصيل دفعة لفاتورة ملغاة.');
    const cust = this.getCustomerById(inv.customer_id);
    const amt = Math.trunc(Number(amountDirhams) || 0);
    if (amt <= 0) throw new Error('المبلغ يجب أن يكون أكبر من صفر.');
    const now = this.nowIso();

    if (method === 'wallet') {
      if (cust.wallet_balance_dirhams < amt) {
        throw new Error(`رصيد المحفظة غير كافٍ (المتاح: ${formatDirhams(cust.wallet_balance_dirhams)}).`);
      }
      const newBal = cust.wallet_balance_dirhams - amt;
      this.db.prepare('UPDATE customers SET wallet_balance_dirhams = ?, updated_at = ? WHERE id = ?').run(newBal, now, cust.id);
      this.db.prepare(
        `INSERT INTO wallet_transactions
         (customer_id, type, amount_dirhams, balance_after_dirhams, invoice_id, payment_method, note, user_id, user_name, created_at)
         VALUES (?, 'payment', ?, ?, ?, 'wallet', ?, ?, ?, ?)`
      ).run(cust.id, amt, newBal, inv.id, `سداد فاتورة رقم ${inv.invoice_number}`, actor?.id ?? null, actor?.display_name ?? '', now);
    } else if (method === 'credit') {
      return this._applyCreditTx({ invoiceId, amountDirhams: amt, note, actor });
    }

    this.db.prepare(
      `INSERT INTO payments (invoice_id, customer_id, method, kind, amount_dirhams, business_date, note, user_id, user_name, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(inv.id, cust.id, method, kind, amt, businessDate, String(note || ''), actor?.id ?? null, actor?.display_name ?? '', now);

    if (method === 'cash') {
      this.recordTreasuryMovement({
        treasury_type: 'daily',
        business_date: businessDate,
        kind: 'cash_receipt',
        direction: 'in',
        amount_dirhams: amt,
        ref_type: 'invoice',
        ref_id: inv.id,
        note: `${kind === 'deposit' ? 'عربون' : 'تحصيل'} فاتورة ${inv.invoice_number} — ${cust.name}`,
        user: actor,
      });
    }

    const newPaid = inv.paid_dirhams + amt;
    const newRemaining = Math.max(0, inv.total_dirhams - newPaid - inv.credit_applied_dirhams);
    const summary = newRemaining === 0 && inv.total_dirhams > 0 ? method : `partial_${method}`;
    this.db.prepare(
      'UPDATE invoices SET paid_dirhams = ?, remaining_dirhams = ?, payment_method_summary = ?, updated_by = ?, updated_at = ? WHERE id = ?'
    ).run(newPaid, newRemaining, summary, actor?.id ?? null, now, inv.id);
  }

  _applyCreditTx({ invoiceId, amountDirhams, note = '', actor }) {
    const inv = this.db.prepare('SELECT * FROM invoices WHERE id = ?').get(invoiceId);
    if (!inv) throw new Error('الفاتورة غير موجودة.');
    const cust = this.getCustomerById(inv.customer_id);
    if (!cust.credit_allowed) {
      throw new Error('الحساب الآجل غير مفعّل لهذا العميل. يرجى التفعيل من ملف العميل (صلاحية المدير).');
    }
    const amt = Math.trunc(Number(amountDirhams) || 0);
    if (amt <= 0) {
      // Allow marking a provisional invoice as approved credit before measurement
      this.db.prepare("UPDATE invoices SET payment_method_summary = 'credit', updated_at = ? WHERE id = ?").run(this.nowIso(), inv.id);
      return;
    }
    const newDebt = cust.credit_balance_dirhams + amt;
    if (cust.credit_limit_dirhams > 0 && newDebt > cust.credit_limit_dirhams) {
      throw new Error(
        `المبلغ يتجاوز سقف الدين المعتمد للعميل (السقف: ${formatDirhams(cust.credit_limit_dirhams)}، الدين الحالي: ${formatDirhams(cust.credit_balance_dirhams)}).`
      );
    }
    const now = this.nowIso();
    this.db.prepare('UPDATE customers SET credit_balance_dirhams = ?, updated_at = ? WHERE id = ?').run(newDebt, now, cust.id);
    this.db.prepare(
      `INSERT INTO credit_transactions
       (customer_id, type, amount_dirhams, balance_after_dirhams, invoice_id, payment_method, note, user_id, user_name, created_at)
       VALUES (?, 'charge', ?, ?, ?, 'credit', ?, ?, ?, ?)`
    ).run(cust.id, amt, newDebt, inv.id, String(note || `آجل فاتورة ${inv.invoice_number}`), actor?.id ?? null, actor?.display_name ?? '', now);

    this.db.prepare(
      `INSERT INTO payments (invoice_id, customer_id, method, kind, amount_dirhams, business_date, note, user_id, user_name, created_at)
       VALUES (?, ?, 'credit', 'payment', ?, ?, ?, ?, ?, ?)`
    ).run(inv.id, cust.id, amt, todayDateKey(), String(note || 'ترحيل إلى الحساب الآجل'), actor?.id ?? null, actor?.display_name ?? '', now);

    const newCredit = inv.credit_applied_dirhams + amt;
    const newRemaining = Math.max(0, inv.total_dirhams - inv.paid_dirhams - newCredit);
    this.db.prepare(
      "UPDATE invoices SET credit_applied_dirhams = ?, remaining_dirhams = ?, payment_method_summary = 'credit', updated_by = ?, updated_at = ? WHERE id = ?"
    ).run(newCredit, newRemaining, actor?.id ?? null, now, inv.id);
  }

  addInvoicePayment({ invoice_id, amount_dirhams, method = 'cash', kind = 'payment', note = '', business_date }, actor) {
    const bDate = business_date || todayDateKey();
    if (method === 'cash') this.assertDayOpen(bDate);
    return this.tx(() => {
      this._applyPaymentTx({
        invoiceId: invoice_id,
        amountDirhams: amount_dirhams,
        method,
        kind,
        note,
        businessDate: bDate,
        actor,
      });
      this.audit(actor, 'invoice_payment', 'invoice', invoice_id, { amount_dirhams, method, kind });
      return this.getInvoiceDetails(invoice_id);
    });
  }

  finalizeProvisionalInvoice(invoiceId, { items, discount_dirhams, express_fee_dirhams }, actor) {
    return this.tx(() => {
      const inv = this.db.prepare('SELECT * FROM invoices WHERE id = ?').get(invoiceId);
      if (!inv) throw new Error('الفاتورة غير موجودة.');
      if (inv.status === 'cancelled') throw new Error('لا يمكن قياس فاتورة ملغاة.');
      const cust = this.getCustomerById(inv.customer_id);
      const isManager = actor?.role === 'manager';

      const preparedItems = (items || []).map((raw, idx) => {
        const itemType = raw.item_type || 'carpet';
        const category = String(raw.category || 'عادي').trim();
        const catalogPrice = this.findPriceForItem(cust.tier, itemType, category);
        const pricingMode = raw.pricing_mode || catalogPrice?.pricing_mode || (itemType === 'carpet' || itemType === 'moquette' ? 'area' : 'piece');
        let unitPrice = raw.existing_unit_price !== undefined ? Number(raw.existing_unit_price) : (catalogPrice?.price_dirhams || 0);
        if (isManager && raw.unit_price_dirhams !== undefined && raw.unit_price_dirhams !== null) {
          unitPrice = Math.max(0, Math.trunc(Number(raw.unit_price_dirhams) || 0));
        }
        const computed = calcItemValues({
          pricing_mode: pricingMode,
          length_cm: raw.length_cm,
          width_cm: raw.width_cm,
          quantity: raw.quantity || 1,
          unit_price_dirhams: unitPrice,
        });
        if (pricingMode === 'area' && !computed.is_measured) {
          throw new Error(`يرجى إدخال الطول والعرض للقطعة رقم ${idx + 1}.`);
        }
        return {
          piece_number: idx + 1,
          item_type: itemType,
          category,
          defects_note: String(raw.defects_note || '').trim(),
          ...computed,
        };
      });

      if (preparedItems.length === 0) throw new Error('لا توجد قطع لاعتمادها.');

      const discount = isManager && discount_dirhams !== undefined
        ? Math.max(0, Math.trunc(Number(discount_dirhams) || 0))
        : inv.discount_dirhams;
      const express = express_fee_dirhams !== undefined
        ? Math.max(0, Math.trunc(Number(express_fee_dirhams) || 0))
        : inv.express_fee_dirhams;

      const totals = calcInvoiceTotals({
        items: preparedItems,
        discountDirhams: discount,
        expressFeeDirhams: express,
        deliveryFeeDirhams: inv.delivery_fee_dirhams,
        storageFeeDirhams: inv.storage_fee_dirhams,
        paidDirhams: inv.paid_dirhams + inv.credit_applied_dirhams,
      });

      const now = this.nowIso();
      this.db.prepare('DELETE FROM invoice_items WHERE invoice_id = ?').run(inv.id);
      const insItem = this.db.prepare(
        `INSERT INTO invoice_items
         (invoice_id, piece_number, item_type, category, pricing_mode, length_cm, width_cm, area_cm2, quantity, unit_price_dirhams, line_total_dirhams, defects_note, barcode_label)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );
      for (const it of preparedItems) {
        insItem.run(
          inv.id,
          it.piece_number,
          it.item_type,
          it.category,
          it.pricing_mode,
          it.length_cm,
          it.width_cm,
          it.area_cm2,
          it.quantity,
          it.unit_price_dirhams,
          it.line_total_dirhams,
          it.defects_note,
          `${inv.barcode}-${it.piece_number}`
        );
      }

      this.db.prepare(
        `UPDATE invoices SET is_provisional = 0, subtotal_dirhams = ?, discount_dirhams = ?, express_fee_dirhams = ?,
         total_dirhams = ?, remaining_dirhams = ?, updated_by = ?, updated_at = ? WHERE id = ?`
      ).run(totals.subtotal_dirhams, totals.discount_dirhams, totals.express_fee_dirhams, totals.total_dirhams, totals.remaining_dirhams, actor?.id ?? null, now, inv.id);

      this.db.prepare(
        'INSERT INTO invoice_status_history (invoice_id, from_status, to_status, note, user_id, user_name, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
      ).run(inv.id, inv.status, inv.status, 'اعتماد القياسات وتحويل الفاتورة من مبدئية إلى نهائية', actor?.id ?? null, actor?.display_name ?? '', now);

      // Auto-queue message for finalized provisional invoice
      this.queueInvoiceMessage(inv.id, 'finalized', actor);

      this.audit(actor, 'finalize_provisional', 'invoice', inv.id, {
        invoice_number: inv.invoice_number,
        total_dirhams: totals.total_dirhams,
        remaining_dirhams: totals.remaining_dirhams,
      });

      return this.getInvoiceDetails(inv.id);
    });
  }

  transitionInvoiceStatus(invoiceId, targetStatus, note, actor, { insideTx = false, businessDate = todayDateKey() } = {}) {
    const run = () => {
      const inv = this.db.prepare('SELECT * FROM invoices WHERE id = ?').get(invoiceId);
      if (!inv) throw new Error('الفاتورة غير موجودة.');
      if (!['waiting', 'washing', 'ready', 'delivered', 'cancelled'].includes(targetStatus)) {
        throw new Error('الحالة المطلوبة غير صالحة.');
      }
      if (inv.status === 'cancelled') {
        throw new Error('لا يمكن تغيير حالة فاتورة ملغاة.');
      }
      if (inv.status === targetStatus) {
        return this.getInvoiceDetails(invoiceId);
      }

      const cust = this.getCustomerById(inv.customer_id);
      const items = this.db.prepare('SELECT * FROM invoice_items WHERE invoice_id = ?').all(invoiceId);

      if (targetStatus === 'cancelled') {
        if (actor?.role !== 'manager') {
          throw new Error('إلغاء الفاتورة من صلاحيات المدير فقط.');
        }
        if (!String(note || '').trim()) {
          throw new Error('يجب كتابة سبب إلغاء الفاتورة.');
        }
      }

      if (targetStatus === 'washing') {
        const gate = canStartWashing({
          paidDirhams: inv.paid_dirhams,
          creditAppliedDirhams: inv.credit_applied_dirhams,
          isProvisional: Boolean(inv.is_provisional),
          creditAllowed: Boolean(cust?.credit_allowed) && inv.payment_method_summary === 'credit',
        });
        if (!gate.ok) throw new Error(gate.reason);
      }

      if (targetStatus === 'ready' || targetStatus === 'delivered') {
        const check = canCompleteInvoice({ isProvisional: Boolean(inv.is_provisional), items });
        if (!check.ok) throw new Error(check.reason);
      }

      const now = this.nowIso();
      let readyAt = inv.ready_at;
      let readyNotifiedAt = inv.ready_notified_at;
      let deliveredAt = inv.delivered_at;
      let storageFee = inv.storage_fee_dirhams;
      let totalDirhams = inv.total_dirhams;
      let remainingDirhams = inv.remaining_dirhams;
      const settings = this.getSettings();

      if (targetStatus === 'ready') {
        readyAt = now;
      }
      if (targetStatus === 'delivered') {
        deliveredAt = now;
        const st = calcStorageFeeDirhams({
          readyNotifiedAt: inv.ready_notified_at,
          deliveredAt: now,
          graceDays: settings.storage_grace_days,
          feePerDayDirhams: settings.storage_fee_per_day_dirhams,
        });
        storageFee = Math.max(inv.storage_fee_dirhams, st.fee_dirhams);
        totalDirhams = Math.max(0, inv.subtotal_dirhams + inv.express_fee_dirhams + inv.delivery_fee_dirhams + storageFee - inv.discount_dirhams);
        remainingDirhams = Math.max(0, totalDirhams - inv.paid_dirhams - inv.credit_applied_dirhams);
      }

      this.db.prepare(
        `UPDATE invoices SET status = ?, cancel_reason = ?, ready_at = ?, ready_notified_at = ?, delivered_at = ?,
         storage_fee_dirhams = ?, total_dirhams = ?, remaining_dirhams = ?, updated_by = ?, updated_at = ?
         WHERE id = ?`
      ).run(
        targetStatus,
        targetStatus === 'cancelled' ? String(note || '').trim() : inv.cancel_reason,
        readyAt,
        readyNotifiedAt,
        deliveredAt,
        storageFee,
        totalDirhams,
        remainingDirhams,
        actor?.id ?? null,
        now,
        invoiceId
      );

      this.db.prepare(
        'INSERT INTO invoice_status_history (invoice_id, from_status, to_status, note, user_id, user_name, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
      ).run(invoiceId, inv.status, targetStatus, String(note || `تغيير الحالة إلى ${STATUS_LABELS[targetStatus]}`), actor?.id ?? null, actor?.display_name ?? '', now);

      // Auto-queue messages on ready / delivered
      if (targetStatus === 'ready') {
        this.queueInvoiceMessage(invoiceId, 'ready', actor, { markReadyNotified: true });
      } else if (targetStatus === 'delivered') {
        this.queueInvoiceMessage(invoiceId, 'delivered', actor);
      }

      this.audit(actor, 'invoice_status', 'invoice', invoiceId, {
        from: inv.status,
        to: targetStatus,
        note: String(note || ''),
      });

      return this.getInvoiceDetails(invoiceId);
    };

    return insideTx ? run() : this.tx(run);
  }

  updateInvoiceDelivery(invoiceId, patch, actor) {
    const inv = this.db.prepare('SELECT * FROM invoices WHERE id = ?').get(invoiceId);
    if (!inv) throw new Error('الفاتورة غير موجودة.');
    const deliveryStatus = patch.delivery_status || inv.delivery_status;
    if (!['none', 'requested', 'out', 'delivered'].includes(deliveryStatus)) {
      throw new Error('حالة التوصيل غير صالحة.');
    }
    const now = this.nowIso();
    let zoneId = inv.delivery_zone_id;
    let zoneName = inv.delivery_zone_name;
    let fee = inv.delivery_fee_dirhams;
    if (patch.delivery_zone_id !== undefined && patch.delivery_zone_id !== null && patch.delivery_zone_id !== '') {
      const z = this.db.prepare('SELECT * FROM delivery_zones WHERE id = ?').get(patch.delivery_zone_id);
      if (z) {
        zoneId = z.id;
        zoneName = z.name;
        fee = z.fee_dirhams;
      }
    }
    const total = Math.max(0, inv.subtotal_dirhams + inv.express_fee_dirhams + fee + inv.storage_fee_dirhams - inv.discount_dirhams);
    const remaining = Math.max(0, total - inv.paid_dirhams - inv.credit_applied_dirhams);
    this.db.prepare(
      `UPDATE invoices SET delivery_required = ?, delivery_zone_id = ?, delivery_zone_name = ?, delivery_fee_dirhams = ?,
       delivery_address = ?, delivery_scheduled_at = ?, delivery_driver = ?, delivery_status = ?,
       total_dirhams = ?, remaining_dirhams = ?, updated_by = ?, updated_at = ? WHERE id = ?`
    ).run(
      deliveryStatus === 'none' ? 0 : 1,
      zoneId,
      zoneName,
      fee,
      patch.delivery_address !== undefined ? String(patch.delivery_address).trim() : inv.delivery_address,
      patch.delivery_scheduled_at !== undefined ? String(patch.delivery_scheduled_at).trim() : inv.delivery_scheduled_at,
      patch.delivery_driver !== undefined ? String(patch.delivery_driver).trim() : inv.delivery_driver,
      deliveryStatus,
      total,
      remaining,
      actor?.id ?? null,
      now,
      invoiceId
    );
    this.audit(actor, 'update_delivery', 'invoice', invoiceId, { deliveryStatus, driver: patch.delivery_driver });
    return this.getInvoiceDetails(invoiceId);
  }

  /* ================= MESSAGES ================= */

  queueInvoiceMessage(invoiceId, eventKey, actor, { markReadyNotified = false, channel = 'simulation' } = {}) {
    const inv = this.db.prepare(
      'SELECT i.*, c.name AS customer_name, c.phone AS customer_phone, (SELECT COUNT(*) FROM invoice_items ii WHERE ii.invoice_id = i.id) AS pieces_count FROM invoices i JOIN customers c ON c.id = i.customer_id WHERE i.id = ?'
    ).get(invoiceId);
    if (!inv) return null;
    const settings = this.getSettings();
    const tpl = this.db.prepare('SELECT body FROM message_templates WHERE event_key = ?').get(eventKey);
    const body = renderMessageTemplate(tpl?.body || '', {
      name: inv.customer_name,
      invoice_number: inv.invoice_number,
      business_name: settings.business_name,
      total: formatDirhams(inv.total_dirhams),
      paid: formatDirhams(inv.paid_dirhams),
      remaining: formatDirhams(inv.remaining_dirhams),
      currency: settings.currency_label || 'د.ل',
      pieces: inv.pieces_count || 0,
      status: STATUS_LABELS[inv.status] || inv.status,
    });
    const now = this.nowIso();
    const res = this.db.prepare(
      `INSERT INTO message_logs (invoice_id, customer_id, phone, event_key, channel, status, body, error_text, attempts, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 'simulated', ?, '', 1, ?, ?, ?)`
    ).run(inv.id, inv.customer_id, inv.customer_phone, eventKey, channel, body, actor?.id ?? null, now, now);

    // Per PRD: Storage countdown starts from successful Ready notification timestamp
    if (markReadyNotified && !inv.ready_notified_at) {
      this.db.prepare('UPDATE invoices SET ready_notified_at = ? WHERE id = ?').run(now, inv.id);
    }

    return {
      ...this.db.prepare('SELECT * FROM message_logs WHERE id = ?').get(res.lastInsertRowid),
      whatsapp_url: buildWhatsAppLink(inv.customer_phone, body, settings.country_code || '218'),
    };
  }

  listMessageLogs({ status = '', limit = 150 } = {}) {
    const settings = this.getSettings();
    const params = [];
    let sql = `
      SELECT m.*, i.invoice_number, c.name AS customer_name
      FROM message_logs m
      LEFT JOIN invoices i ON i.id = m.invoice_id
      LEFT JOIN customers c ON c.id = m.customer_id
    `;
    if (status && ['simulated', 'sent', 'failed'].includes(status)) {
      sql += ' WHERE m.status = ?';
      params.push(status);
    }
    sql += ' ORDER BY m.id DESC LIMIT ?';
    params.push(Math.min(500, Math.max(1, Number(limit) || 150)));
    return this.db.prepare(sql).all(...params).map((m) => ({
      ...m,
      whatsapp_url: buildWhatsAppLink(m.phone, m.body, settings.country_code || '218'),
    }));
  }

  updateMessageStatus(id, { status, channel = 'simulation', error_text = '' }, actor) {
    const msg = this.db.prepare('SELECT * FROM message_logs WHERE id = ?').get(id);
    if (!msg) throw new Error('الرسالة غير موجودة.');
    const nextStatus = ['simulated', 'sent', 'failed'].includes(status) ? status : 'sent';
    const now = this.nowIso();
    this.db.prepare(
      'UPDATE message_logs SET status = ?, channel = ?, error_text = ?, attempts = attempts + 1, updated_at = ? WHERE id = ?'
    ).run(nextStatus, channel, String(error_text || ''), now, id);
    if (nextStatus === 'sent' && msg.event_key === 'ready' && msg.invoice_id) {
      this.db.prepare('UPDATE invoices SET ready_notified_at = COALESCE(ready_notified_at, ?) WHERE id = ?').run(now, msg.invoice_id);
    }
    this.audit(actor, 'message_status', 'message_log', id, { status: nextStatus, channel });
    return this.db.prepare('SELECT * FROM message_logs WHERE id = ?').get(id);
  }

  /* ================= EXPENSES & PAYROLL ================= */

  listExpenses({ user, date_from = '', date_to = '', category_id = '' } = {}) {
    const params = [];
    const where = [];
    if (user?.role !== 'manager') {
      where.push('user_id = ?');
      params.push(user.id);
    }
    if (date_from) {
      where.push('expense_date >= ?');
      params.push(date_from);
    }
    if (date_to) {
      where.push('expense_date <= ?');
      params.push(date_to);
    }
    if (category_id) {
      where.push('category_id = ?');
      params.push(Number(category_id));
    }
    const sql = `SELECT * FROM expenses ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY id DESC LIMIT 300`;
    return this.db.prepare(sql).all(...params);
  }

  createExpense(data, actor) {
    const amt = Math.trunc(Number(data.amount_dirhams) || 0);
    if (amt <= 0) throw new Error('مبلغ المصروف يجب أن يكون أكبر من صفر.');
    const source = data.source === 'main' ? 'main' : 'daily';
    if (source === 'main' && actor?.role !== 'manager') {
      throw new Error('الصرف من الخزينة الرئيسية من صلاحيات المدير فقط.');
    }
    const expDate = data.expense_date || todayDateKey();
    if (source === 'daily') this.assertDayOpen(expDate);

    return this.tx(() => {
      let catName = String(data.category_name || 'أخرى').trim();
      let catId = data.category_id ? Number(data.category_id) : null;
      if (catId) {
        const cat = this.db.prepare('SELECT * FROM expense_categories WHERE id = ?').get(catId);
        if (cat) catName = cat.name;
      }
      const now = this.nowIso();
      const res = this.db.prepare(
        `INSERT INTO expenses (expense_date, category_id, category_name, amount_dirhams, source, description, user_id, user_name, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(expDate, catId, catName, amt, source, String(data.description || '').trim(), actor?.id ?? null, actor?.display_name ?? '', now);

      this.recordTreasuryMovement({
        treasury_type: source,
        business_date: expDate,
        kind: 'expense',
        direction: 'out',
        amount_dirhams: amt,
        ref_type: 'expense',
        ref_id: Number(res.lastInsertRowid),
        note: `مصروف (${catName}): ${String(data.description || '').trim()}`,
        user: actor,
      });

      this.audit(actor, 'create_expense', 'expense', res.lastInsertRowid, { catName, amount_dirhams: amt, source });
      return this.db.prepare('SELECT * FROM expenses WHERE id = ?').get(res.lastInsertRowid);
    });
  }

  listEmployees() {
    return this.db.prepare('SELECT * FROM employees ORDER BY id ASC').all();
  }

  upsertEmployee(emp, actor) {
    const name = String(emp.name || '').trim();
    if (!name) throw new Error('اسم الموظف مطلوب.');
    const roleTitle = String(emp.role_title || '').trim();
    const phone = String(emp.phone || '').trim();
    const baseSalary = Math.max(0, Math.trunc(Number(emp.base_salary_dirhams) || 0));
    const active = emp.active === 0 || emp.active === false ? 0 : 1;
    if (emp.id) {
      this.db.prepare(
        'UPDATE employees SET name = ?, role_title = ?, phone = ?, base_salary_dirhams = ?, active = ? WHERE id = ?'
      ).run(name, roleTitle, phone, baseSalary, active, emp.id);
      this.audit(actor, 'update_employee', 'employee', emp.id, { name, baseSalary });
      return this.db.prepare('SELECT * FROM employees WHERE id = ?').get(emp.id);
    }
    const res = this.db.prepare(
      'INSERT INTO employees (name, role_title, phone, base_salary_dirhams, active, created_at) VALUES (?, ?, ?, ?, ?, ?)'
    ).run(name, roleTitle, phone, baseSalary, active, this.nowIso());
    this.audit(actor, 'create_employee', 'employee', res.lastInsertRowid, { name, baseSalary });
    return this.db.prepare('SELECT * FROM employees WHERE id = ?').get(res.lastInsertRowid);
  }

  listPayrollEntries(monthKey = '') {
    if (monthKey) {
      return this.db.prepare(
        `SELECT p.*, e.name AS employee_name, e.role_title FROM payroll_entries p
         JOIN employees e ON e.id = p.employee_id WHERE p.month_key = ? ORDER BY p.id DESC`
      ).all(monthKey);
    }
    return this.db.prepare(
      `SELECT p.*, e.name AS employee_name, e.role_title FROM payroll_entries p
       JOIN employees e ON e.id = p.employee_id ORDER BY p.id DESC LIMIT 200`
    ).all();
  }

  createPayrollEntry(data, actor) {
    const emp = this.db.prepare('SELECT * FROM employees WHERE id = ?').get(data.employee_id);
    if (!emp) throw new Error('الموظف غير موجود.');
    const base = Math.max(0, Math.trunc(Number(data.base_salary_dirhams ?? emp.base_salary_dirhams) || 0));
    const advances = Math.max(0, Math.trunc(Number(data.advances_dirhams) || 0));
    const deductions = Math.max(0, Math.trunc(Number(data.deductions_dirhams) || 0));
    const bonus = Math.max(0, Math.trunc(Number(data.bonus_dirhams) || 0));
    const net = Math.max(0, base + bonus - advances - deductions);
    const source = data.source === 'daily' ? 'daily' : 'main';
    const bDate = data.business_date || todayDateKey();
    if (source === 'daily') this.assertDayOpen(bDate);

    return this.tx(() => {
      const now = this.nowIso();
      const res = this.db.prepare(
        `INSERT INTO payroll_entries
         (employee_id, month_key, base_salary_dirhams, advances_dirhams, deductions_dirhams, bonus_dirhams, net_paid_dirhams, source, paid_at, note, user_id, user_name)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(emp.id, String(data.month_key || bDate.slice(0, 7)), base, advances, deductions, bonus, net, source, now, String(data.note || ''), actor?.id ?? null, actor?.display_name ?? '');

      if (net > 0) {
        const salCat = this.db.prepare("SELECT id, name FROM expense_categories WHERE name = 'مرتبات' LIMIT 1").get();
        this.db.prepare(
          `INSERT INTO expenses (expense_date, category_id, category_name, amount_dirhams, source, description, user_id, user_name, created_at)
           VALUES (?, ?, 'مرتبات', ?, ?, ?, ?, ?, ?)`
        ).run(bDate, salCat?.id ?? null, net, source, `صرف راتب شهر ${data.month_key || bDate.slice(0, 7)} — ${emp.name}`, actor?.id ?? null, actor?.display_name ?? '', now);

        this.recordTreasuryMovement({
          treasury_type: source,
          business_date: bDate,
          kind: 'payroll',
          direction: 'out',
          amount_dirhams: net,
          ref_type: 'payroll',
          ref_id: Number(res.lastInsertRowid),
          note: `راتب: ${emp.name} (${data.month_key || bDate.slice(0, 7)})`,
          user: actor,
        });
      }

      this.audit(actor, 'create_payroll', 'payroll', res.lastInsertRowid, { employee: emp.name, net_paid_dirhams: net, source });
      return this.db.prepare('SELECT p.*, e.name AS employee_name FROM payroll_entries p JOIN employees e ON e.id = p.employee_id WHERE p.id = ?').get(res.lastInsertRowid);
    });
  }

  /* ================= TREASURY & CLOSING ================= */

  getDailyTreasurySummary(businessDate = todayDateKey()) {
    const closing = this.db.prepare('SELECT * FROM daily_closings WHERE business_date = ?').get(businessDate);
    const movements = this.db
      .prepare("SELECT * FROM treasury_movements WHERE treasury_type = 'daily' AND business_date = ? ORDER BY id DESC")
      .all(businessDate);

    const openingEntry = movements.find((m) => m.kind === 'opening' && m.direction === 'in');
    const opening = closing
      ? closing.opening_dirhams
      : openingEntry
        ? openingEntry.amount_dirhams
        : this.getLastOpeningFloat(businessDate);

    let cashReceipts = 0;
    let expenses = 0;
    let withdrawals = 0;

    for (const m of movements) {
      if (m.kind === 'opening') continue;
      if (m.direction === 'in') cashReceipts += m.amount_dirhams;
      else if (m.kind === 'withdrawal') withdrawals += m.amount_dirhams;
      else expenses += m.amount_dirhams;
    }

    const expected = calcExpectedDrawerBalance({
      openingDirhams: opening,
      cashReceiptsDirhams: cashReceipts,
      drawerExpensesDirhams: expenses,
      withdrawalsDirhams: withdrawals,
    });

    return {
      business_date: businessDate,
      is_closed: Boolean(closing),
      closing,
      opening_dirhams: opening,
      cash_receipts_dirhams: cashReceipts,
      expenses_dirhams: expenses,
      withdrawals_dirhams: withdrawals,
      expected_dirhams: expected,
      movements,
    };
  }

  getMainTreasurySummary() {
    const rows = this.db.prepare("SELECT * FROM treasury_movements WHERE treasury_type = 'main' ORDER BY id DESC LIMIT 200").all();
    const totals = this.db
      .prepare(
        `SELECT
           COALESCE(SUM(CASE WHEN direction = 'in' THEN amount_dirhams ELSE 0 END), 0) AS total_in,
           COALESCE(SUM(CASE WHEN direction = 'out' THEN amount_dirhams ELSE 0 END), 0) AS total_out
         FROM treasury_movements WHERE treasury_type = 'main'`
      )
      .get();
    const closings = this.db.prepare('SELECT * FROM daily_closings ORDER BY business_date DESC LIMIT 30').all();
    return {
      balance_dirhams: totals.total_in - totals.total_out,
      total_in_dirhams: totals.total_in,
      total_out_dirhams: totals.total_out,
      movements: rows,
      closings,
    };
  }

  addTreasuryMovement({ treasury_type = 'daily', business_date, kind = 'adjustment', direction = 'in', amount_dirhams, note = '' }, actor) {
    const amt = Math.trunc(Number(amount_dirhams) || 0);
    if (amt <= 0) throw new Error('المبلغ يجب أن يكون أكبر من صفر.');
    if (treasury_type === 'main' && actor?.role !== 'manager') {
      throw new Error('الخزينة الرئيسية من صلاحيات المدير فقط.');
    }
    const bDate = business_date || todayDateKey();
    if (treasury_type === 'daily') this.assertDayOpen(bDate);

    return this.tx(() => {
      if (kind === 'withdrawal' && treasury_type === 'daily') {
        this.recordTreasuryMovement({
          treasury_type: 'daily',
          business_date: bDate,
          kind: 'withdrawal',
          direction: 'out',
          amount_dirhams: amt,
          note: note || 'سحب إلى الخزينة الرئيسية',
          user: actor,
        });
        this.recordTreasuryMovement({
          treasury_type: 'main',
          business_date: bDate,
          kind: 'transfer_in',
          direction: 'in',
          amount_dirhams: amt,
          note: note || `تحويل من يومية ${bDate}`,
          user: actor,
        });
      } else {
        this.recordTreasuryMovement({
          treasury_type,
          business_date: bDate,
          kind,
          direction: direction === 'out' ? 'out' : 'in',
          amount_dirhams: amt,
          note: note || '',
          user: actor,
        });
      }
      this.audit(actor, 'treasury_movement', 'treasury', treasury_type, { bDate, kind, direction, amount_dirhams: amt });
      return this.getDailyTreasurySummary(bDate);
    });
  }

  closeDay({ business_date, actual_counted_dirhams, transferred_to_main_dirhams = 0, retained_float_dirhams = 0, note = '' }, actor) {
    const bDate = business_date || todayDateKey();
    this.assertDayOpen(bDate);
    const actual = Math.max(0, Math.trunc(Number(actual_counted_dirhams) || 0));
    const transfer = Math.max(0, Math.trunc(Number(transferred_to_main_dirhams) || 0));
    const floatKeep = Math.max(0, Math.trunc(Number(retained_float_dirhams) || 0));
    if (transfer + floatKeep !== actual) {
      throw new Error(`يجب أن يساوي المحول للرئيسية (${formatDirhams(transfer)}) + الفكة المتبقية (${formatDirhams(floatKeep)}) النقد الفعلي المعدود (${formatDirhams(actual)}).`);
    }

    return this.tx(() => {
      const summary = this.getDailyTreasurySummary(bDate);
      const variance = calcClosingVariance(actual, summary.expected_dirhams);
      const now = this.nowIso();

      this.db.prepare(
        `INSERT INTO daily_closings (
          business_date, opening_dirhams, cash_receipts_dirhams, expenses_dirhams, withdrawals_dirhams,
          expected_dirhams, actual_counted_dirhams, variance_dirhams,
          transferred_to_main_dirhams, retained_float_dirhams, note, closed_by, closed_by_name, closed_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        bDate,
        summary.opening_dirhams,
        summary.cash_receipts_dirhams,
        summary.expenses_dirhams,
        summary.withdrawals_dirhams,
        summary.expected_dirhams,
        actual,
        variance,
        transfer,
        floatKeep,
        String(note || '').trim(),
        actor?.id ?? null,
        actor?.display_name ?? actor?.username ?? '',
        now
      );

      if (transfer > 0) {
        this.recordTreasuryMovement({
          treasury_type: 'main',
          business_date: bDate,
          kind: 'transfer_in',
          direction: 'in',
          amount_dirhams: transfer,
          ref_type: 'daily_closing',
          note: `تحويل إقفال يوم ${bDate}`,
          user: actor,
        });
      }

      this.audit(actor, 'close_day', 'daily_closing', bDate, {
        expected: summary.expected_dirhams,
        actual,
        variance,
        transfer,
        floatKeep,
      });

      return this.getDailyTreasurySummary(bDate);
    });
  }

  /* ================= DASHBOARD & REPORTS ================= */

  getDashboardSummary(user) {
    const counts = this.db
      .prepare(
        `SELECT status, COUNT(*) AS cnt FROM invoices GROUP BY status`
      )
      .all();
    const byStatus = { waiting: 0, washing: 0, ready: 0, delivered: 0, cancelled: 0 };
    for (const r of counts) byStatus[r.status] = r.cnt;

    const provisionalCount = this.db
      .prepare("SELECT COUNT(*) AS cnt FROM invoices WHERE is_provisional = 1 AND status != 'cancelled'")
      .get().cnt;

    const deliveryPending = this.db
      .prepare("SELECT COUNT(*) AS cnt FROM invoices WHERE delivery_status IN ('requested', 'out') AND status != 'cancelled'")
      .get().cnt;

    const activeInvoices = this.db
      .prepare("SELECT * FROM invoices WHERE status IN ('waiting', 'washing', 'ready') ORDER BY id DESC LIMIT 500")
      .all()
      .map((i) => this.enrichInvoice(i));

    const overdueCount = activeInvoices.filter((i) => i.is_overdue).length;
    const approaching20Count = activeInvoices.filter((i) => i.approaching_20_days || i.past_20_days).length;

    const today = todayDateKey();
    const lastBackup = this.db
      .prepare("SELECT value FROM settings WHERE key = 'last_backup_date'")
      .get();
    let lastBackupDate = '';
    if (lastBackup) {
      try { lastBackupDate = JSON.parse(lastBackup.value); } catch { lastBackupDate = ''; }
    }

    const base = {
      counts: byStatus,
      provisional_count: provisionalCount,
      overdue_count: overdueCount,
      approaching_20_count: approaching20Count,
      delivery_pending_count: deliveryPending,
      needs_backup_reminder: lastBackupDate !== today,
      last_backup_date: lastBackupDate,
      urgent_invoices: activeInvoices.filter((i) => i.is_express || i.is_overdue || i.approaching_20_days || i.past_20_days || i.is_provisional).slice(0, 12),
    };

    if (user?.role === 'manager') {
      const todayCash = this.db
        .prepare("SELECT COALESCE(SUM(amount_dirhams), 0) AS s FROM payments WHERE business_date = ? AND method = 'cash'")
        .get(today).s;
      const totalReceivables = this.db
        .prepare("SELECT COALESCE(SUM(remaining_dirhams), 0) AS s FROM invoices WHERE status != 'cancelled'")
        .get().s;
      const walletLiability = this.db
        .prepare('SELECT COALESCE(SUM(wallet_balance_dirhams), 0) AS s FROM customers')
        .get().s;
      const creditDebt = this.db
        .prepare('SELECT COALESCE(SUM(credit_balance_dirhams), 0) AS s FROM customers')
        .get().s;
      base.manager_kpis = {
        today_cash_dirhams: todayCash,
        total_receivables_dirhams: totalReceivables,
        wallet_liability_dirhams: walletLiability,
        credit_debt_dirhams: creditDebt,
      };
    }

    return base;
  }

  getPeriodMetrics(dateFrom, dateTo) {
    const revRow = this.db
      .prepare(
        `SELECT COUNT(*) AS count, COALESCE(SUM(total_dirhams), 0) AS revenue,
                COALESCE(SUM((SELECT SUM(ii.area_cm2) FROM invoice_items ii WHERE ii.invoice_id = invoices.id)), 0) AS area_cm2
         FROM invoices
         WHERE status != 'cancelled' AND substr(received_at, 1, 10) BETWEEN ? AND ?`
      )
      .get(dateFrom, dateTo);

    const cashRow = this.db
      .prepare(
        `SELECT COALESCE(SUM(amount_dirhams), 0) AS cash_receipts
         FROM payments
         WHERE method = 'cash' AND business_date BETWEEN ? AND ?`
      )
      .get(dateFrom, dateTo);

    const expRow = this.db
      .prepare('SELECT COALESCE(SUM(amount_dirhams), 0) AS total_exp FROM expenses WHERE expense_date BETWEEN ? AND ?')
      .get(dateFrom, dateTo);

    const expByCategory = this.db
      .prepare(
        `SELECT category_name, SUM(amount_dirhams) AS total_dirhams, COUNT(*) AS count
         FROM expenses WHERE expense_date BETWEEN ? AND ?
         GROUP BY category_name ORDER BY total_dirhams DESC`
      )
      .all(dateFrom, dateTo);

    const profit = calcProfitMetrics(revRow.revenue, expRow.total_exp);

    const turnaroundRows = this.db
      .prepare(
        `SELECT received_at, delivered_at, expected_delivery_at
         FROM invoices
         WHERE status = 'delivered' AND delivered_at IS NOT NULL AND substr(received_at, 1, 10) BETWEEN ? AND ?`
      )
      .all(dateFrom, dateTo);

    let totalHours = 0;
    let onTimeCount = 0;
    let withDueCount = 0;
    for (const r of turnaroundRows) {
      const start = Date.parse(r.received_at);
      const end = Date.parse(r.delivered_at);
      if (Number.isFinite(start) && Number.isFinite(end) && end >= start) {
        totalHours += (end - start) / 3600000;
      }
      if (r.expected_delivery_at) {
        withDueCount++;
        if (Date.parse(r.delivered_at) <= Date.parse(r.expected_delivery_at)) {
          onTimeCount++;
        }
      }
    }

    const avgTurnaroundHours = turnaroundRows.length > 0 ? Math.round((totalHours / turnaroundRows.length) * 10) / 10 : 0;
    const onTimeRate = withDueCount > 0 ? Math.round((onTimeCount / withDueCount) * 100) : 100;

    return {
      date_from: dateFrom,
      date_to: dateTo,
      invoice_count: revRow.count,
      revenue_dirhams: revRow.revenue,
      cash_receipts_dirhams: cashRow.cash_receipts,
      expenses_dirhams: expRow.total_exp,
      avg_invoice_dirhams: revRow.count > 0 ? Math.round(revRow.revenue / revRow.count) : 0,
      area_cm2: revRow.area_cm2,
      avg_turnaround_hours: avgTurnaroundHours,
      on_time_rate: onTimeRate,
      expenses_by_category: expByCategory,
      ...profit,
    };
  }

  getReports(dateFrom, dateTo) {
    const current = this.getPeriodMetrics(dateFrom, dateTo);
    const startMs = Date.parse(`${dateFrom}T00:00:00Z`);
    const endMs = Date.parse(`${dateTo}T00:00:00Z`);
    const spanDays = Math.max(1, Math.round((endMs - startMs) / 86400000) + 1);
    const prevEnd = new Date(startMs - 86400000).toISOString().slice(0, 10);
    const prevStart = new Date(startMs - spanDays * 86400000).toISOString().slice(0, 10);
    const previous = this.getPeriodMetrics(prevStart, prevEnd);

    const topCustomers = this.db
      .prepare(
        `SELECT c.id, c.account_code, c.name, c.phone, COUNT(i.id) AS invoice_count, SUM(i.total_dirhams) AS total_dirhams
         FROM invoices i JOIN customers c ON c.id = i.customer_id
         WHERE i.status != 'cancelled' AND substr(i.received_at, 1, 10) BETWEEN ? AND ?
         GROUP BY c.id ORDER BY total_dirhams DESC LIMIT 10`
      )
      .all(dateFrom, dateTo);

    const topItems = this.db
      .prepare(
        `SELECT ii.item_type, ii.category, COUNT(*) AS pieces, SUM(ii.area_cm2) AS area_cm2, SUM(ii.line_total_dirhams) AS total_dirhams
         FROM invoice_items ii JOIN invoices i ON i.id = ii.invoice_id
         WHERE i.status != 'cancelled' AND substr(i.received_at, 1, 10) BETWEEN ? AND ?
         GROUP BY ii.item_type, ii.category ORDER BY total_dirhams DESC LIMIT 12`
      )
      .all(dateFrom, dateTo)
      .map((r) => ({ ...r, item_type_label: ITEM_TYPE_LABELS[r.item_type] || r.item_type }));

    const uncollected = this.db
      .prepare(
        `SELECT i.id, i.invoice_number, c.name AS customer_name, c.phone, i.total_dirhams, i.paid_dirhams, i.remaining_dirhams, i.status
         FROM invoices i JOIN customers c ON c.id = i.customer_id
         WHERE i.status != 'cancelled' AND i.remaining_dirhams > 0
         ORDER BY i.remaining_dirhams DESC LIMIT 50`
      )
      .all();

    return {
      current,
      previous,
      top_customers: topCustomers,
      top_items: topItems,
      uncollected_invoices: uncollected,
      total_uncollected_dirhams: uncollected.reduce((s, x) => s + x.remaining_dirhams, 0),
    };
  }

  /* ================= BULK INVOICE IMPORT ================= */

  findInvoiceSeqTaken(seq) {
    return Boolean(this.db.prepare('SELECT 1 FROM invoices WHERE invoice_seq = ?').get(seq));
  }

  findInvoiceConflict(rawRef) {
    const norm = normalizeInvoiceRef(rawRef);
    if (!norm) return null;
    const direct = this.db
      .prepare('SELECT id, invoice_number, barcode, customer_id FROM invoices WHERE LOWER(invoice_number) = LOWER(?) OR LOWER(barcode) = LOWER(?)')
      .get(norm, norm);
    if (direct) return direct;
    if (/^\d+$/.test(norm)) {
      const stripped = norm.replace(/^0+/, '') || '0';
      const numVal = Number(stripped);
      if (Number.isSafeInteger(numVal)) {
        const numericMatch = this.db
          .prepare(
            `SELECT id, invoice_number, barcode, customer_id FROM invoices
             WHERE (invoice_number NOT GLOB '*[^0-9]*' AND CAST(invoice_number AS INTEGER) = ?)
                OR (barcode NOT GLOB '*[^0-9]*' AND CAST(barcode AS INTEGER) = ?)`
          )
          .get(numVal, numVal);
        if (numericMatch) return numericMatch;
      }
    }
    return null;
  }

  allocateDuplicateInvoiceCode(baseNum) {
    const cleanBase = normalizeInvoiceRef(baseNum);
    let idx = 1;
    while (idx < 10000) {
      const displayNum = `${cleanBase}-مكرر-${idx}`;
      const asciiBarcode = `${cleanBase}-D${idx}`;
      if (!this.findInvoiceConflict(displayNum) && !this.findInvoiceConflict(asciiBarcode)) {
        return { invoiceNumber: displayNum, barcode: asciiBarcode };
      }
      idx += 1;
    }
    throw new Error(`تعذر توليد رمز مكرر فريد للفاتورة ${cleanBase}.`);
  }

  allocateFreeInvoiceSeq(preferredNum = null) {
    if (preferredNum !== null && Number.isSafeInteger(preferredNum) && preferredNum > 0) {
      if (!this.findInvoiceSeqTaken(preferredNum)) return preferredNum;
    }
    let seq = this.nextCounter('invoice_seq');
    while (this.findInvoiceSeqTaken(seq)) {
      seq = this.nextCounter('invoice_seq');
    }
    return seq;
  }

  previewBulkInvoices(csvRows) {
    const rules = this.listClassificationRules();
    const groups = new Map();
    const errors = [];

    for (let i = 0; i < csvRows.length; i++) {
      const row = csvRows[i];
      const lineNo = i + 2;
      const extNum = normalizeInvoiceRef(row.invoice_ref);
      const pieceNo = normalizeInvoiceRef(row.piece_no);
      if (!extNum) {
        errors.push({ line: lineNo, message: 'رقم فاتورة السجاد مفقود.' });
        continue;
      }
      if (!pieceNo) {
        errors.push({ line: lineNo, message: `السطر ${lineNo}: ترقيم السجاد مفقود.` });
        continue;
      }
      if (!row.length_cm || row.length_cm <= 0 || !row.width_cm || row.width_cm <= 0) {
        errors.push({ line: lineNo, message: `السطر ${lineNo}: قياس ناقص أو غير صالح.` });
        continue;
      }
      const key = canonicalInvoiceKey(extNum);
      if (!groups.has(key)) {
        groups.set(key, {
          invoice_ref: extNum,
          customer_name: String(row.customer_name || '').trim(),
          customer_phone: String(row.customer_phone || '').trim(),
          customer_sub_code: String(row.customer_sub_code || '').trim(),
          items: [],
          seenPieces: new Set(),
        });
      }
      const g = groups.get(key);
      if (g.seenPieces.has(pieceNo)) {
        errors.push({ line: lineNo, message: `السطر ${lineNo}: ترقيم سجادة مكرر (${pieceNo}) في الفاتورة ${g.invoice_ref}.` });
        continue;
      }
      g.seenPieces.add(pieceNo);
      const auto = autoClassifyItem(row.category || '', row.length_cm, row.width_cm, rules);
      g.items.push({
        piece_no: pieceNo,
        item_type: row.item_type || auto.item_type,
        category: row.category || auto.category,
        length_cm: row.length_cm,
        width_cm: row.width_cm,
      });
      if (!g.customer_name && row.customer_name) g.customer_name = String(row.customer_name).trim();
      if (!g.customer_phone && row.customer_phone) g.customer_phone = String(row.customer_phone).trim();
      if (!g.customer_sub_code && row.customer_sub_code) g.customer_sub_code = String(row.customer_sub_code).trim();
    }

    const invoices = [];
    let duplicateCount = 0;
    let readyCount = 0;
    for (const g of groups.values()) {
      const existingCust = g.customer_phone
        ? this.db.prepare('SELECT id, name, account_code, tier FROM customers WHERE phone = ?').get(g.customer_phone)
        : null;
      const conflict = this.findInvoiceConflict(g.invoice_ref);
      const isDuplicate = Boolean(conflict);
      const missingCustomer = !isDuplicate && !existingCust && (!g.customer_name || !g.customer_phone);
      if (isDuplicate) duplicateCount += 1;
      const canImport = !isDuplicate && !missingCustomer;
      const canSelect = isDuplicate || canImport;
      if (canImport) readyCount += 1;
      if (missingCustomer) {
        errors.push({ line: 0, message: `الفاتورة ${g.invoice_ref}: يلزم اسم العميل ورقم هاتفه للفاتورة الجديدة.` });
      }
      invoices.push({
        invoice_ref: g.invoice_ref,
        customer_name: existingCust ? existingCust.name : g.customer_name,
        customer_phone: g.customer_phone,
        customer_sub_code: g.customer_sub_code,
        customer_exists: Boolean(existingCust),
        is_duplicate: isDuplicate,
        existing_invoice_number: conflict ? conflict.invoice_number : '',
        missing_customer: missingCustomer,
        can_import: canImport,
        can_select: canSelect,
        items: g.items,
      });
    }

    return { invoices, errors, duplicate_count: duplicateCount, ready_count: readyCount };
  }

  commitBulkInvoicesWithReport(invoices, actor) {
    const created = [];
    const merged = [];
    const skipped = [];
    const seenInBatch = new Set();
    this.tx(() => {
      for (const grp of invoices) {
        const invNum = normalizeInvoiceRef(grp.invoice_ref);
        if (!invNum) {
          throw new Error('يوجد رقم فاتورة فارغ في البيانات المستوردة.');
        }
        const action = grp.duplicate_action === 'copy' || grp.duplicate_action === 'merge' ? grp.duplicate_action : 'skip';
        const batchKey = canonicalInvoiceKey(invNum);
        if (seenInBatch.has(batchKey) && action === 'skip') {
          skipped.push({ invoice_ref: invNum, reason: 'duplicate_in_batch' });
          continue;
        }
        seenInBatch.add(batchKey);

        const conflict = this.findInvoiceConflict(invNum);
        if (conflict && action === 'skip') {
          skipped.push({ invoice_ref: invNum, existing_invoice_number: conflict.invoice_number, reason: 'already_exists' });
          continue;
        }

        const now = this.nowIso();

        // Option 1: Merge imported items into the existing invoice with continued piece numbering
        if (conflict && action === 'merge') {
          const existingInv = this.db.prepare('SELECT * FROM invoices WHERE id = ?').get(conflict.id);
          if (!existingInv || existingInv.status === 'cancelled') {
            throw new Error(`لا يمكن دمج قطع داخل الفاتورة الملغاة (${conflict.invoice_number}).`);
          }
          const existingCust = this.getCustomerById(existingInv.customer_id);
          const maxRow = this.db
            .prepare('SELECT COALESCE(MAX(piece_number), 0) AS max_piece FROM invoice_items WHERE invoice_id = ?')
            .get(existingInv.id);
          const startPiece = Number(maxRow?.max_piece || 0);
          const insItem = this.db.prepare(
            `INSERT INTO invoice_items
             (invoice_id, piece_number, item_type, category, pricing_mode, length_cm, width_cm, area_cm2, quantity, unit_price_dirhams, line_total_dirhams, defects_note, barcode_label)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          );
          for (let idx = 0; idx < grp.items.length; idx++) {
            const it = grp.items[idx];
            const priceRow = this.findPriceForItem(existingCust.tier, it.item_type || 'carpet', it.category || 'عادي');
            const computed = calcItemValues({
              pricing_mode: 'area',
              length_cm: it.length_cm,
              width_cm: it.width_cm,
              quantity: 1,
              unit_price_dirhams: priceRow?.price_dirhams || 5000,
            });
            const pieceNo = startPiece + idx + 1;
            const note = it.piece_no ? `مدمجة من ملف الاستيراد — قطعة ${it.piece_no}` : 'مدمجة من ملف الاستيراد';
            insItem.run(
              existingInv.id,
              pieceNo,
              it.item_type || 'carpet',
              it.category || 'عادي',
              computed.pricing_mode,
              computed.length_cm,
              computed.width_cm,
              computed.area_cm2,
              computed.quantity,
              computed.unit_price_dirhams,
              computed.line_total_dirhams,
              note,
              `${existingInv.barcode}-${pieceNo}`
            );
          }
          const allItems = this.db.prepare('SELECT line_total_dirhams FROM invoice_items WHERE invoice_id = ?').all(existingInv.id);
          const totals = calcInvoiceTotals({
            items: allItems,
            discountDirhams: existingInv.discount_dirhams,
            expressFeeDirhams: existingInv.express_fee_dirhams,
            deliveryFeeDirhams: existingInv.delivery_fee_dirhams,
            storageFeeDirhams: existingInv.storage_fee_dirhams,
            paidDirhams: existingInv.paid_dirhams,
          });
          const newRemaining = Math.max(0, totals.total_dirhams - existingInv.paid_dirhams - existingInv.credit_applied_dirhams);
          this.db
            .prepare(
              'UPDATE invoices SET subtotal_dirhams = ?, total_dirhams = ?, remaining_dirhams = ?, updated_by = ?, updated_at = ? WHERE id = ?'
            )
            .run(totals.subtotal_dirhams, totals.total_dirhams, newRemaining, actor?.id ?? null, now, existingInv.id);
          this.db
            .prepare(
              'INSERT INTO invoice_status_history (invoice_id, from_status, to_status, note, user_id, user_name, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
            )
            .run(
              existingInv.id,
              existingInv.status,
              existingInv.status,
              `دمج ${grp.items.length} قطعة من الاستيراد (${invNum})`,
              actor?.id ?? null,
              actor?.display_name ?? '',
              now
            );
          merged.push({
            id: existingInv.id,
            invoice_number: existingInv.invoice_number,
            added_items: grp.items.length,
            total_dirhams: totals.total_dirhams,
          });
          continue;
        }

        // Option 2 (copy) or New invoice
        let cust = grp.customer_phone
          ? this.db.prepare('SELECT * FROM customers WHERE phone = ?').get(grp.customer_phone)
          : null;
        if (!cust && conflict && action === 'copy') {
          cust = this.getCustomerById(conflict.customer_id);
        }
        if (!cust) {
          const seq = this.nextCounter('customer_account');
          const accountCode = `SC-${String(seq).padStart(4, '0')}`;
          const res = this.db.prepare(
            `INSERT INTO customers (account_code, name, phone, tier, address, created_at, updated_at)
             VALUES (?, ?, ?, 'individual', '', ?, ?)`
          ).run(accountCode, grp.customer_name || 'عميل مستورد', grp.customer_phone, now, now);
          cust = this.getCustomerById(Number(res.lastInsertRowid));
        }

        const isDuplicateCopy = Boolean(conflict) && action === 'copy';
        let finalInvNum = invNum;
        let finalBarcode = invNum;
        let seqInv;
        let invoiceNote = 'استيراد جملة من ملف CSV';
        let historyNote = `استيراد جملة (${invNum})`;

        if (isDuplicateCopy) {
          const dupCodes = this.allocateDuplicateInvoiceCode(conflict.invoice_number || invNum);
          finalInvNum = dupCodes.invoiceNumber;
          finalBarcode = dupCodes.barcode;
          seqInv = this.allocateFreeInvoiceSeq(null);
          invoiceNote = `استيراد جملة — نسخة مكررة من الفاتورة رقم ${conflict.invoice_number || invNum}`;
          historyNote = `استيراد جملة — مكررة من (${conflict.invoice_number || invNum})`;
        } else {
          const preferredSeq = /^\d+$/.test(invNum) ? Number(invNum.replace(/^0+/, '') || '0') : null;
          seqInv = this.allocateFreeInvoiceSeq(preferredSeq);
        }

        const items = grp.items.map((it, idx) => {
          const priceRow = this.findPriceForItem(cust.tier, it.item_type || 'carpet', it.category || 'عادي');
          const computed = calcItemValues({
            pricing_mode: 'area',
            length_cm: it.length_cm,
            width_cm: it.width_cm,
            quantity: 1,
            unit_price_dirhams: priceRow?.price_dirhams || 5000,
          });
          return {
            piece_number: idx + 1,
            item_type: it.item_type || 'carpet',
            category: it.category || 'عادي',
            defects_note: it.piece_no ? `رقم القطعة بالملف: ${it.piece_no}` : '',
            ...computed,
          };
        });
        const totals = calcInvoiceTotals({ items });
        const invRes = this.db.prepare(
          `INSERT INTO invoices (
            invoice_seq, invoice_number, barcode, customer_id, customer_sub_code,
            is_provisional, status, is_express, express_fee_dirhams,
            received_at, expected_delivery_at,
            subtotal_dirhams, discount_dirhams, delivery_fee_dirhams, storage_fee_dirhams,
            total_dirhams, paid_dirhams, remaining_dirhams, credit_applied_dirhams, payment_method_summary,
            notes, created_by, created_by_name, updated_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, 0, 'waiting', 0, 0, ?, '', ?, 0, 0, 0, ?, 0, ?, 0, 'unpaid', ?, ?, ?, ?, ?, ?)`
        ).run(
          seqInv,
          finalInvNum,
          finalBarcode,
          cust.id,
          grp.customer_sub_code || '',
          now,
          totals.subtotal_dirhams,
          totals.total_dirhams,
          totals.remaining_dirhams,
          invoiceNote,
          actor?.id ?? null,
          actor?.display_name ?? '',
          actor?.id ?? null,
          now,
          now
        );
        const invId = Number(invRes.lastInsertRowid);
        const insItem = this.db.prepare(
          `INSERT INTO invoice_items
           (invoice_id, piece_number, item_type, category, pricing_mode, length_cm, width_cm, area_cm2, quantity, unit_price_dirhams, line_total_dirhams, defects_note, barcode_label)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        );
        for (const it of items) {
          insItem.run(invId, it.piece_number, it.item_type, it.category, it.pricing_mode, it.length_cm, it.width_cm, it.area_cm2, it.quantity, it.unit_price_dirhams, it.line_total_dirhams, it.defects_note, `${finalBarcode}-${it.piece_number}`);
        }
        this.db.prepare(
          'INSERT INTO invoice_status_history (invoice_id, from_status, to_status, note, user_id, user_name, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
        ).run(invId, 'import', 'waiting', historyNote, actor?.id ?? null, actor?.display_name ?? '', now);
        created.push({
          id: invId,
          invoice_number: finalInvNum,
          invoice_seq: seqInv,
          barcode: finalBarcode,
          is_duplicate_copy: isDuplicateCopy,
          total_dirhams: totals.total_dirhams,
        });
      }
      this.audit(actor, 'bulk_import_invoices', 'invoice', 'batch', {
        created: created.length,
        merged: merged.length,
        skipped: skipped.length,
      });
    });
    return { created, merged, skipped };
  }

  commitBulkInvoices(invoices, actor) {
    return this.commitBulkInvoicesWithReport(invoices, actor).created;
  }

  /* ================= AUDIT LOGS & BACKUP / RESTORE ================= */

  listAuditLogs(limit = 150) {
    return this.db.prepare('SELECT * FROM audit_logs ORDER BY id DESC LIMIT ?').all(Math.min(500, Math.max(1, Number(limit) || 150)));
  }

  exportBackupJson() {
    const tables = [
      'counters',
      'users',
      'settings',
      'price_items',
      'delivery_zones',
      'expense_categories',
      'classification_rules',
      'message_templates',
      'customers',
      'invoices',
      'invoice_items',
      'invoice_status_history',
      'payments',
      'wallet_transactions',
      'credit_transactions',
      'expenses',
      'employees',
      'payroll_entries',
      'treasury_movements',
      'daily_closings',
      'message_logs',
      'audit_logs',
    ];
    const data = {};
    for (const t of tables) {
      data[t] = this.db.prepare(`SELECT * FROM ${t}`).all();
    }
    const today = todayDateKey();
    this.db.prepare(
      "INSERT INTO settings (key, value, updated_at) VALUES ('last_backup_date', ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at"
    ).run(JSON.stringify(today), this.nowIso());

    return {
      app: 'SHINY_CLEAN',
      version: 1,
      exported_at: this.nowIso(),
      tables: data,
    };
  }

  restoreBackupJson(backup, actor) {
    if (!backup || backup.app !== 'SHINY_CLEAN' || !backup.tables) {
      throw new Error('ملف النسخة الاحتياطية غير صالح.');
    }
    const orderedTables = [
      'counters',
      'users',
      'settings',
      'price_items',
      'delivery_zones',
      'expense_categories',
      'classification_rules',
      'message_templates',
      'customers',
      'invoices',
      'invoice_items',
      'invoice_status_history',
      'payments',
      'wallet_transactions',
      'credit_transactions',
      'expenses',
      'employees',
      'payroll_entries',
      'treasury_movements',
      'daily_closings',
      'message_logs',
      'audit_logs',
    ];
    this.db.exec('PRAGMA foreign_keys = OFF');
    try {
      this.tx(() => {
        for (const t of [...orderedTables].reverse()) {
          if (Array.isArray(backup.tables[t])) {
            this.db.prepare(`DELETE FROM ${t}`).run();
          }
        }
        for (const t of orderedTables) {
          const rows = backup.tables[t];
          if (!Array.isArray(rows) || rows.length === 0) continue;
          const cols = Object.keys(rows[0]).filter((c) => /^[a-z_][a-z0-9_]*$/.test(c));
          if (cols.length === 0) continue;
          const placeholders = cols.map(() => '?').join(', ');
          const stmt = this.db.prepare(`INSERT INTO ${t} (${cols.join(', ')}) VALUES (${placeholders})`);
          for (const row of rows) {
            stmt.run(...cols.map((c) => (row[c] === undefined ? null : row[c])));
          }
        }
        this.audit(actor, 'restore_backup', 'system', 'json', { exported_at: backup.exported_at });
      });
    } finally {
      this.db.exec('PRAGMA foreign_keys = ON');
    }
    return { ok: true, restored_at: this.nowIso() };
  }
}
