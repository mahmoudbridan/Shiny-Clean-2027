/**
 * SHINY CLEAN — Local LAN Server (Node.js built-in modules ONLY)
 * Zero external runtime dependencies. Enforces RBAC on every API route.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DELIVERY_LABELS,
  formatAreaCm2,
  formatDirhams,
  ITEM_TYPE_LABELS,
  parseCsv,
  parseMetersToCm,
  parseMoneyToDirhams,
  STATUS_LABELS,
  TIER_LABELS,
  toCsv,
  todayDateKey,
} from './src/core/rules.mjs';
import { ShinyCleanDB } from './src/db/database.mjs';

const ROOT_DIR = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.resolve(ROOT_DIR, 'public');

function loadEnvFile() {
  const envPath = path.resolve(ROOT_DIR, '.env');
  if (!fs.existsSync(envPath)) return;
  const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq === -1) continue;
    const key = trimmed.slice(0, eq).trim();
    let val = trimmed.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (!(key in process.env)) {
      process.env[key] = val;
    }
  }
}

loadEnvFile();

const PORT = Number(process.env.PORT || 3000);
const DB_PATH = path.resolve(ROOT_DIR, process.env.DB_PATH || 'data/shiny-clean.sqlite');
const BACKUP_DIR = path.resolve(ROOT_DIR, process.env.BACKUP_DIR || 'data/backups');
const ADMIN_PASSCODE = process.env.ADMIN_PASSCODE || '';

fs.mkdirSync(BACKUP_DIR, { recursive: true });
const db = new ShinyCleanDB(DB_PATH);

/* ================= SECURITY & HELPERS ================= */

function hashPassword(secret, existingSalt = null) {
  const salt = existingSalt || crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(String(secret), salt, 64).toString('hex');
  return { hash, salt };
}

function verifyPassword(secret, expectedHash, salt) {
  if (!secret || !expectedHash || !salt) return false;
  const { hash } = hashPassword(secret, salt);
  const a = Buffer.from(hash, 'hex');
  const b = Buffer.from(expectedHash, 'hex');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function hashToken(rawToken) {
  return crypto.createHash('sha256').update(String(rawToken)).digest('hex');
}

function extractBearerToken(req) {
  const auth = req.headers.authorization || '';
  if (!auth.startsWith('Bearer ')) return '';
  return auth.slice(7).trim();
}

function setSecurityHeaders(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Cache-Control', 'no-store');
}

function sendJson(res, status, payload) {
  setSecurityHeaders(res);
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(payload));
}

function sendCsv(res, filename, csvString) {
  setSecurityHeaders(res);
  res.statusCode = 200;
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${filename.replace(/[^a-zA-Z0-9._-]/g, '_')}"`);
  res.end(Buffer.from(csvString, 'utf8'));
}

function readJsonBody(req, maxBytes = 2 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(Object.assign(new Error('حجم البيانات المرسلة أكبر من الحد المسموح.'), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(Object.assign(new Error('صيغة البيانات المرسلة غير صالحة (JSON).'), { status: 400 }));
      }
    });
    req.on('error', reject);
  });
}

function parseMoneyField(val, fallback = undefined) {
  if (val === undefined || val === null || val === '') return fallback;
  if (typeof val === 'number' && Number.isInteger(val)) return val;
  const parsed = parseMoneyToDirhams(val);
  if (parsed === null) throw new Error('قيمة مالية غير صالحة.');
  return parsed;
}

function parseMetersField(val, fallback = 0) {
  if (val === undefined || val === null || val === '') return fallback;
  const parsed = parseMetersToCm(val);
  if (parsed === null) return fallback;
  return parsed;
}

function requireAuth(req, res) {
  const token = extractBearerToken(req);
  const user = token ? db.getSessionUser(hashToken(token)) : null;
  if (!user) {
    sendJson(res, 401, { error: 'يرجى تسجيل الدخول للمتابعة.', code: 'AUTH_REQUIRED' });
    return null;
  }
  return { user, tokenHash: hashToken(token) };
}

function requireManager(req, res) {
  const session = requireAuth(req, res);
  if (!session) return null;
  if (session.user.role !== 'manager') {
    sendJson(res, 403, { error: 'هذا الإجراء مخصص لحساب المدير فقط.', code: 'FORBIDDEN' });
    return null;
  }
  return session;
}

function runDailyAutoBackup() {
  try {
    const today = todayDateKey();
    const targetFile = path.resolve(BACKUP_DIR, `shiny-clean-${today}.json`);
    if (!targetFile.startsWith(BACKUP_DIR + path.sep)) return;
    if (fs.existsSync(targetFile)) return;
    if (db.countUsers() === 0) return;
    const backup = db.exportBackupJson();
    fs.writeFileSync(targetFile, JSON.stringify(backup), 'utf8');
  } catch (err) {
    console.error('Auto backup warning:', err.message);
  }
}

runDailyAutoBackup();
setInterval(runDailyAutoBackup, 6 * 3600000).unref();

/* ================= STATIC FILE SERVING ================= */

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
};

function serveStatic(req, res, pathname) {
  let relPath = pathname === '/' ? '/index.html' : decodeURIComponent(pathname);
  const resolved = path.resolve(PUBLIC_DIR, '.' + relPath);
  if (!resolved.startsWith(PUBLIC_DIR + path.sep)) {
    res.statusCode = 403;
    res.end('Forbidden');
    return;
  }
  let target = resolved;
  if (!fs.existsSync(target) || fs.statSync(target).isDirectory()) {
    if (!path.extname(relPath)) {
      target = path.resolve(PUBLIC_DIR, 'index.html');
    } else {
      res.statusCode = 404;
      res.end('Not found');
      return;
    }
  }
  const ext = path.extname(target).toLowerCase();
  res.statusCode = 200;
  res.setHeader('Content-Type', MIME_TYPES[ext] || 'application/octet-stream');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  fs.createReadStream(target).pipe(res);
}

/* ================= ROUTE HANDLER ================= */

async function handleApi(req, res, url) {
  const { pathname, searchParams } = url;
  const method = req.method || 'GET';

  try {
    /* ---------- AUTH ---------- */
    if (method === 'GET' && pathname === '/api/auth/status') {
      const settings = db.getSettings();
      return sendJson(res, 200, {
        needs_setup: db.countUsers() === 0,
        business_name: settings.business_name,
        logo_data_url: settings.logo_data_url,
        has_env_passcode: Boolean(ADMIN_PASSCODE),
      });
    }

    if (method === 'POST' && pathname === '/api/auth/setup') {
      if (db.countUsers() > 0) {
        return sendJson(res, 403, { error: 'تم إعداد حساب المدير مسبقاً.' });
      }
      const body = await readJsonBody(req);
      const username = String(body.username || '').trim();
      const displayName = String(body.display_name || username).trim();
      const pin = String(body.password || '');
      if (username.length < 2) return sendJson(res, 400, { error: 'اسم المستخدم قصير جداً.' });
      if (pin.length < 4) return sendJson(res, 400, { error: 'الرمز السري يجب أن يكون 4 خانات على الأقل.' });

      const { hash, salt } = hashPassword(pin);
      const user = db.createUser({ username, display_name: displayName, role: 'manager', password_hash: hash, password_salt: salt });
      const rawToken = crypto.randomBytes(32).toString('hex');
      db.createSession(hashToken(rawToken), user.id);
      return sendJson(res, 201, { token: rawToken, user });
    }

    if (method === 'POST' && pathname === '/api/auth/login') {
      const body = await readJsonBody(req);
      const username = String(body.username || '').trim();
      const pin = String(body.password || '');
      if (!username || !pin) return sendJson(res, 400, { error: 'يرجى إدخال اسم المستخدم والرمز السري.' });

      const userRow = db.getUserByUsername(username);
      let ok = false;
      if (userRow && userRow.active) {
        ok = verifyPassword(pin, userRow.password_hash, userRow.password_salt);
        // Optional deployment ADMIN_PASSCODE override for manager accounts
        if (!ok && ADMIN_PASSCODE && userRow.role === 'manager') {
          const a = Buffer.from(pin);
          const b = Buffer.from(ADMIN_PASSCODE);
          if (a.length === b.length && crypto.timingSafeEqual(a, b)) ok = true;
        }
      }
      if (!ok) {
        return sendJson(res, 401, { error: 'اسم المستخدم أو الرمز السري غير صحيح.' });
      }
      const rawToken = crypto.randomBytes(32).toString('hex');
      db.createSession(hashToken(rawToken), userRow.id);
      const user = db.getUserById(userRow.id);
      db.audit(user, 'login', 'auth', user.id, {});
      return sendJson(res, 200, { token: rawToken, user });
    }

    if (method === 'POST' && pathname === '/api/auth/logout') {
      const session = requireAuth(req, res);
      if (!session) return;
      db.deleteSession(session.tokenHash);
      return sendJson(res, 200, { ok: true });
    }

    if (method === 'GET' && pathname === '/api/auth/me') {
      const session = requireAuth(req, res);
      if (!session) return;
      return sendJson(res, 200, { user: session.user });
    }

    /* ---------- BOOTSTRAP & DASHBOARD ---------- */
    if (method === 'GET' && pathname === '/api/bootstrap') {
      const session = requireAuth(req, res);
      if (!session) return;
      return sendJson(res, 200, {
        user: session.user,
        catalog: db.getBootstrapCatalog(),
        today: todayDateKey(),
      });
    }

    if (method === 'GET' && pathname === '/api/dashboard') {
      const session = requireAuth(req, res);
      if (!session) return;
      return sendJson(res, 200, db.getDashboardSummary(session.user));
    }

    /* ---------- CUSTOMERS ---------- */
    if (method === 'GET' && pathname === '/api/customers') {
      const session = requireAuth(req, res);
      if (!session) return;
      return sendJson(
        res,
        200,
        db.listCustomers({
          q: searchParams.get('q') || '',
          tier: searchParams.get('tier') || '',
          limit: searchParams.get('limit') || 100,
        })
      );
    }

    if (method === 'POST' && pathname === '/api/customers') {
      const session = requireAuth(req, res);
      if (!session) return;
      const body = await readJsonBody(req);
      const cust = db.createCustomer(
        {
          name: body.name,
          phone: body.phone,
          tier: body.tier,
          address: body.address,
          notes: body.notes,
          credit_allowed: body.credit_allowed,
          credit_limit_dirhams: body.credit_limit !== undefined ? parseMoneyField(body.credit_limit, 0) : body.credit_limit_dirhams,
        },
        session.user
      );
      return sendJson(res, 201, cust);
    }

    const custMatch = /^\/api\/customers\/(\d+)$/.exec(pathname);
    if (custMatch) {
      const custId = Number(custMatch[1]);
      if (method === 'GET') {
        const session = requireAuth(req, res);
        if (!session) return;
        const c = db.getCustomerById(custId);
        if (!c) return sendJson(res, 404, { error: 'العميل غير موجود.' });
        return sendJson(res, 200, c);
      }
      if (method === 'PUT') {
        const session = requireAuth(req, res);
        if (!session) return;
        const body = await readJsonBody(req);
        const updated = db.updateCustomer(
          custId,
          {
            ...body,
            credit_limit_dirhams: body.credit_limit !== undefined ? parseMoneyField(body.credit_limit, 0) : body.credit_limit_dirhams,
          },
          session.user
        );
        return sendJson(res, 200, updated);
      }
    }

    const stmtMatch = /^\/api\/customers\/(\d+)\/statement$/.exec(pathname);
    if (stmtMatch && method === 'GET') {
      const session = requireAuth(req, res);
      if (!session) return;
      return sendJson(res, 200, db.getCustomerStatement(Number(stmtMatch[1])));
    }

    const walletMatch = /^\/api\/customers\/(\d+)\/wallet$/.exec(pathname);
    if (walletMatch && method === 'POST') {
      const session = requireAuth(req, res);
      if (!session) return;
      const body = await readJsonBody(req);
      const amount = body.amount !== undefined ? parseMoneyField(body.amount, 0) : Number(body.amount_dirhams || 0);
      const cust = db.walletOperation(
        {
          customer_id: Number(walletMatch[1]),
          type: body.type,
          amount_dirhams: amount,
          payment_method: body.payment_method || 'cash',
          note: body.note || '',
          business_date: body.business_date || todayDateKey(),
        },
        session.user
      );
      return sendJson(res, 200, cust);
    }

    const creditPayMatch = /^\/api\/customers\/(\d+)\/credit-payment$/.exec(pathname);
    if (creditPayMatch && method === 'POST') {
      const session = requireAuth(req, res);
      if (!session) return;
      const body = await readJsonBody(req);
      const amount = body.amount !== undefined ? parseMoneyField(body.amount, 0) : Number(body.amount_dirhams || 0);
      const result = db.payCustomerCredit(
        {
          customer_id: Number(creditPayMatch[1]),
          amount_dirhams: amount,
          payment_method: body.payment_method || 'cash',
          note: body.note || '',
          business_date: body.business_date || todayDateKey(),
        },
        session.user
      );
      return sendJson(res, 200, result);
    }

    /* ---------- INVOICES ---------- */
    if (method === 'GET' && pathname === '/api/invoices') {
      const session = requireAuth(req, res);
      if (!session) return;
      return sendJson(
        res,
        200,
        db.listInvoices({
          q: searchParams.get('q') || '',
          status: searchParams.get('status') || '',
          provisional: searchParams.get('provisional') || '',
          delivery: searchParams.get('delivery') || '',
          date_from: searchParams.get('date_from') || '',
          date_to: searchParams.get('date_to') || '',
          limit: searchParams.get('limit') || 150,
        })
      );
    }

    if (method === 'POST' && pathname === '/api/invoices') {
      const session = requireAuth(req, res);
      if (!session) return;
      const body = await readJsonBody(req);
      const items = (body.items || []).map((it) => ({
        item_type: it.item_type || 'carpet',
        category: it.category || 'عادي',
        pricing_mode: it.pricing_mode,
        length_cm: it.length_cm !== undefined ? Number(it.length_cm) : parseMetersField(it.length_m, 0),
        width_cm: it.width_cm !== undefined ? Number(it.width_cm) : parseMetersField(it.width_m, 0),
        quantity: Number(it.quantity || 1),
        unit_price_dirhams: it.unit_price !== undefined && it.unit_price !== '' ? parseMoneyField(it.unit_price) : it.unit_price_dirhams,
        defects_note: it.defects_note || '',
      }));
      const created = db.createInvoice(
        {
          customer_id: Number(body.customer_id),
          customer_sub_code: body.customer_sub_code || '',
          is_provisional: Boolean(body.is_provisional),
          is_express: Boolean(body.is_express),
          express_fee_dirhams: body.express_fee !== undefined ? parseMoneyField(body.express_fee, 0) : Number(body.express_fee_dirhams || 0),
          expected_delivery_at: body.expected_delivery_at || '',
          discount_dirhams: body.discount !== undefined ? parseMoneyField(body.discount, 0) : Number(body.discount_dirhams || 0),
          delivery_required: Boolean(body.delivery_required),
          delivery_zone_id: body.delivery_zone_id ? Number(body.delivery_zone_id) : null,
          delivery_fee_dirhams: body.delivery_fee !== undefined ? parseMoneyField(body.delivery_fee, undefined) : undefined,
          delivery_address: body.delivery_address || '',
          delivery_scheduled_at: body.delivery_scheduled_at || '',
          delivery_driver: body.delivery_driver || '',
          notes: body.notes || '',
          items,
          initial_payment_dirhams: body.initial_payment !== undefined ? parseMoneyField(body.initial_payment, 0) : Number(body.initial_payment_dirhams || 0),
          initial_payment_method: body.initial_payment_method || 'cash',
          use_credit: Boolean(body.use_credit),
          start_washing: Boolean(body.start_washing),
          business_date: body.business_date || todayDateKey(),
        },
        session.user
      );
      return sendJson(res, 201, created);
    }

    const invGetMatch = /^\/api\/invoices\/([A-Za-z0-9-]+)$/.exec(pathname);
    if (invGetMatch && method === 'GET') {
      const session = requireAuth(req, res);
      if (!session) return;
      const inv = db.getInvoiceDetails(invGetMatch[1]);
      if (!inv) return sendJson(res, 404, { error: 'لم يتم العثور على الفاتورة.' });
      return sendJson(res, 200, inv);
    }

    const invPayMatch = /^\/api\/invoices\/(\d+)\/payments$/.exec(pathname);
    if (invPayMatch && method === 'POST') {
      const session = requireAuth(req, res);
      if (!session) return;
      const body = await readJsonBody(req);
      const amount = body.amount !== undefined ? parseMoneyField(body.amount, 0) : Number(body.amount_dirhams || 0);
      const updated = db.addInvoicePayment(
        {
          invoice_id: Number(invPayMatch[1]),
          amount_dirhams: amount,
          method: body.method || 'cash',
          kind: body.kind || 'payment',
          note: body.note || '',
          business_date: body.business_date || todayDateKey(),
        },
        session.user
      );
      return sendJson(res, 200, updated);
    }

    const invFinalizeMatch = /^\/api\/invoices\/(\d+)\/finalize$/.exec(pathname);
    if (invFinalizeMatch && method === 'POST') {
      const session = requireAuth(req, res);
      if (!session) return;
      const body = await readJsonBody(req);
      const items = (body.items || []).map((it) => ({
        item_type: it.item_type || 'carpet',
        category: it.category || 'عادي',
        pricing_mode: it.pricing_mode,
        length_cm: it.length_cm !== undefined ? Number(it.length_cm) : parseMetersField(it.length_m, 0),
        width_cm: it.width_cm !== undefined ? Number(it.width_cm) : parseMetersField(it.width_m, 0),
        quantity: Number(it.quantity || 1),
        unit_price_dirhams: it.unit_price !== undefined && it.unit_price !== '' ? parseMoneyField(it.unit_price) : it.unit_price_dirhams,
        defects_note: it.defects_note || '',
      }));
      const updated = db.finalizeProvisionalInvoice(
        Number(invFinalizeMatch[1]),
        {
          items,
          discount_dirhams: body.discount !== undefined && body.discount !== '' ? parseMoneyField(body.discount, 0) : undefined,
          express_fee_dirhams: body.express_fee !== undefined && body.express_fee !== '' ? parseMoneyField(body.express_fee, 0) : undefined,
        },
        session.user
      );
      return sendJson(res, 200, updated);
    }

    const invStatusMatch = /^\/api\/invoices\/(\d+)\/status$/.exec(pathname);
    if (invStatusMatch && method === 'POST') {
      const session = requireAuth(req, res);
      if (!session) return;
      const body = await readJsonBody(req);
      const updated = db.transitionInvoiceStatus(Number(invStatusMatch[1]), body.status, body.note || '', session.user);
      return sendJson(res, 200, updated);
    }

    const invDelivMatch = /^\/api\/invoices\/(\d+)\/delivery$/.exec(pathname);
    if (invDelivMatch && method === 'PUT') {
      const session = requireAuth(req, res);
      if (!session) return;
      const body = await readJsonBody(req);
      const updated = db.updateInvoiceDelivery(Number(invDelivMatch[1]), body, session.user);
      return sendJson(res, 200, updated);
    }

    const invMsgMatch = /^\/api\/invoices\/(\d+)\/message$/.exec(pathname);
    if (invMsgMatch && method === 'POST') {
      const session = requireAuth(req, res);
      if (!session) return;
      const body = await readJsonBody(req);
      const msg = db.queueInvoiceMessage(Number(invMsgMatch[1]), body.event_key || 'ready', session.user, {
        markReadyNotified: body.event_key === 'ready',
        channel: body.channel || 'whatsapp_link',
      });
      return sendJson(res, 201, msg);
    }

    /* ---------- EXPENSES & PAYROLL ---------- */
    if (method === 'GET' && pathname === '/api/expenses') {
      const session = requireAuth(req, res);
      if (!session) return;
      return sendJson(
        res,
        200,
        db.listExpenses({
          user: session.user,
          date_from: searchParams.get('date_from') || '',
          date_to: searchParams.get('date_to') || '',
          category_id: searchParams.get('category_id') || '',
        })
      );
    }

    if (method === 'POST' && pathname === '/api/expenses') {
      const session = requireAuth(req, res);
      if (!session) return;
      const body = await readJsonBody(req);
      const amt = body.amount !== undefined ? parseMoneyField(body.amount, 0) : Number(body.amount_dirhams || 0);
      const exp = db.createExpense(
        {
          expense_date: body.expense_date || todayDateKey(),
          category_id: body.category_id,
          category_name: body.category_name,
          amount_dirhams: amt,
          source: body.source || 'daily',
          description: body.description || '',
        },
        session.user
      );
      return sendJson(res, 201, exp);
    }

    if (method === 'GET' && pathname === '/api/employees') {
      const session = requireManager(req, res);
      if (!session) return;
      return sendJson(res, 200, db.listEmployees());
    }

    if (method === 'POST' && pathname === '/api/employees') {
      const session = requireManager(req, res);
      if (!session) return;
      const body = await readJsonBody(req);
      const emp = db.upsertEmployee(
        {
          ...body,
          base_salary_dirhams: body.base_salary !== undefined ? parseMoneyField(body.base_salary, 0) : Number(body.base_salary_dirhams || 0),
        },
        session.user
      );
      return sendJson(res, 201, emp);
    }

    const empPutMatch = /^\/api\/employees\/(\d+)$/.exec(pathname);
    if (empPutMatch && method === 'PUT') {
      const session = requireManager(req, res);
      if (!session) return;
      const body = await readJsonBody(req);
      const emp = db.upsertEmployee(
        {
          ...body,
          id: Number(empPutMatch[1]),
          base_salary_dirhams: body.base_salary !== undefined ? parseMoneyField(body.base_salary, 0) : Number(body.base_salary_dirhams || 0),
        },
        session.user
      );
      return sendJson(res, 200, emp);
    }

    if (method === 'GET' && pathname === '/api/payroll') {
      const session = requireManager(req, res);
      if (!session) return;
      return sendJson(res, 200, db.listPayrollEntries(searchParams.get('month_key') || ''));
    }

    if (method === 'POST' && pathname === '/api/payroll') {
      const session = requireManager(req, res);
      if (!session) return;
      const body = await readJsonBody(req);
      const entry = db.createPayrollEntry(
        {
          employee_id: Number(body.employee_id),
          month_key: body.month_key,
          business_date: body.business_date || todayDateKey(),
          base_salary_dirhams: body.base_salary !== undefined ? parseMoneyField(body.base_salary, 0) : undefined,
          advances_dirhams: body.advances !== undefined ? parseMoneyField(body.advances, 0) : 0,
          deductions_dirhams: body.deductions !== undefined ? parseMoneyField(body.deductions, 0) : 0,
          bonus_dirhams: body.bonus !== undefined ? parseMoneyField(body.bonus, 0) : 0,
          source: body.source || 'main',
          note: body.note || '',
        },
        session.user
      );
      return sendJson(res, 201, entry);
    }

    /* ---------- TREASURY ---------- */
    if (method === 'GET' && pathname === '/api/treasury/daily') {
      const session = requireAuth(req, res);
      if (!session) return;
      return sendJson(res, 200, db.getDailyTreasurySummary(searchParams.get('date') || todayDateKey()));
    }

    if (method === 'GET' && pathname === '/api/treasury/main') {
      const session = requireManager(req, res);
      if (!session) return;
      return sendJson(res, 200, db.getMainTreasurySummary());
    }

    if (method === 'POST' && pathname === '/api/treasury/movements') {
      const session = requireAuth(req, res);
      if (!session) return;
      const body = await readJsonBody(req);
      const amt = body.amount !== undefined ? parseMoneyField(body.amount, 0) : Number(body.amount_dirhams || 0);
      const summary = db.addTreasuryMovement(
        {
          treasury_type: body.treasury_type || 'daily',
          business_date: body.business_date || todayDateKey(),
          kind: body.kind || 'adjustment',
          direction: body.direction || 'in',
          amount_dirhams: amt,
          note: body.note || '',
        },
        session.user
      );
      return sendJson(res, 201, summary);
    }

    if (method === 'POST' && pathname === '/api/treasury/close-day') {
      const session = requireAuth(req, res);
      if (!session) return;
      const body = await readJsonBody(req);
      const result = db.closeDay(
        {
          business_date: body.business_date || todayDateKey(),
          actual_counted_dirhams: body.actual_counted !== undefined ? parseMoneyField(body.actual_counted, 0) : Number(body.actual_counted_dirhams || 0),
          transferred_to_main_dirhams: body.transferred_to_main !== undefined ? parseMoneyField(body.transferred_to_main, 0) : Number(body.transferred_to_main_dirhams || 0),
          retained_float_dirhams: body.retained_float !== undefined ? parseMoneyField(body.retained_float, 0) : Number(body.retained_float_dirhams || 0),
          note: body.note || '',
        },
        session.user
      );
      return sendJson(res, 200, result);
    }

    /* ---------- REPORTS (MANAGER ONLY) ---------- */
    if (method === 'GET' && pathname === '/api/reports') {
      const session = requireManager(req, res);
      if (!session) return;
      const today = todayDateKey();
      const dateFrom = searchParams.get('date_from') || today.slice(0, 8) + '01';
      const dateTo = searchParams.get('date_to') || today;
      return sendJson(res, 200, db.getReports(dateFrom, dateTo));
    }

    /* ---------- MESSAGES ---------- */
    if (method === 'GET' && pathname === '/api/messages') {
      const session = requireAuth(req, res);
      if (!session) return;
      return sendJson(res, 200, db.listMessageLogs({ status: searchParams.get('status') || '' }));
    }

    const msgMatch = /^\/api\/messages\/(\d+)$/.exec(pathname);
    if (msgMatch && method === 'PUT') {
      const session = requireAuth(req, res);
      if (!session) return;
      const body = await readJsonBody(req);
      return sendJson(res, 200, db.updateMessageStatus(Number(msgMatch[1]), body, session.user));
    }

    /* ---------- CSV EXPORT & BULK IMPORT (MANAGER ONLY) ---------- */
    const expMatch = /^\/api\/export\/(invoices|customers|expenses|treasury)$/.exec(pathname);
    if (expMatch && method === 'GET') {
      const session = requireManager(req, res);
      if (!session) return;
      const type = expMatch[1];
      if (type === 'invoices') {
        const list = db.listInvoices({ limit: 500 });
        const csv = toCsv(
          ['رقم الفاتورة', 'رمز QR', 'العميل', 'الهاتف', 'كود زبون المغسلة', 'نوع الفاتورة', 'الحالة', 'الاستعجال', 'عدد القطع', 'المساحة م2', 'الإجمالي', 'المدفوع', 'المتبقي', 'التوصيل', 'تاريخ الاستلام'],
          list.map((i) => [
            i.invoice_number,
            i.barcode,
            i.customer_name,
            i.customer_phone,
            i.customer_sub_code,
            i.is_provisional ? 'مبدئية' : 'نهائية',
            STATUS_LABELS[i.status] || i.status,
            i.is_express ? 'مستعجل' : 'عادي',
            i.pieces_count,
            formatAreaCm2(i.total_area_cm2),
            formatDirhams(i.live_total_dirhams),
            formatDirhams(i.paid_dirhams),
            formatDirhams(i.live_remaining_dirhams),
            DELIVERY_LABELS[i.delivery_status] || '',
            i.received_at.slice(0, 10),
          ])
        );
        return sendCsv(res, `shiny-clean-invoices-${todayDateKey()}.csv`, csv);
      }
      if (type === 'customers') {
        const list = db.listCustomers({ limit: 500 });
        const csv = toCsv(
          ['رقم الحساب', 'الاسم', 'الهاتف', 'النوع', 'العنوان', 'رصيد المحفظة', 'آجل مسموح', 'سقف الآجل', 'المديونية'],
          list.map((c) => [
            c.account_code,
            c.name,
            c.phone,
            TIER_LABELS[c.tier] || c.tier,
            c.address,
            formatDirhams(c.wallet_balance_dirhams),
            c.credit_allowed ? 'نعم' : 'لا',
            formatDirhams(c.credit_limit_dirhams),
            formatDirhams(c.credit_balance_dirhams),
          ])
        );
        return sendCsv(res, `shiny-clean-customers-${todayDateKey()}.csv`, csv);
      }
      if (type === 'expenses') {
        const list = db.listExpenses({ user: session.user });
        const csv = toCsv(
          ['التاريخ', 'التصنيف', 'المبلغ', 'المصدر', 'البيان', 'المستخدم'],
          list.map((e) => [e.expense_date, e.category_name, formatDirhams(e.amount_dirhams), e.source === 'main' ? 'الرئيسية' : 'اليومية', e.description, e.user_name])
        );
        return sendCsv(res, `shiny-clean-expenses-${todayDateKey()}.csv`, csv);
      }
      const main = db.getMainTreasurySummary();
      const csv = toCsv(
        ['التاريخ', 'النوع', 'الاتجاه', 'المبلغ', 'البيان', 'المستخدم'],
        main.movements.map((m) => [m.business_date, m.kind, m.direction === 'in' ? 'داخل' : 'خارج', formatDirhams(m.amount_dirhams), m.note, m.user_name])
      );
      return sendCsv(res, `shiny-clean-treasury-${todayDateKey()}.csv`, csv);
    }

    if (method === 'POST' && pathname === '/api/import/invoices/preview') {
      const session = requireManager(req, res);
      if (!session) return;
      const body = await readJsonBody(req);
      const rawRows = parseCsv(body.csv_text || '');
      if (rawRows.length < 2) return sendJson(res, 400, { error: 'ملف CSV فارغ أو لا يحتوي على بيانات بعد العناوين.' });
      const dataRows = rawRows.slice(1).map((cols) => ({
        invoice_ref: cols[0] || '',
        piece_no: cols[1] || '',
        length_cm: parseMetersToCm(cols[2] || ''),
        width_cm: parseMetersToCm(cols[3] || ''),
        customer_name: cols[4] || '',
        customer_phone: cols[5] || '',
        customer_sub_code: cols[6] || '',
        category: cols[7] || '',
      }));
      return sendJson(res, 200, db.previewBulkInvoices(dataRows));
    }

    if (method === 'POST' && pathname === '/api/import/invoices/commit') {
      const session = requireManager(req, res);
      if (!session) return;
      const body = await readJsonBody(req);
      if (!Array.isArray(body.invoices) || body.invoices.length === 0) {
        return sendJson(res, 400, { error: 'لا توجد فواتير صالحة للحفظ.' });
      }
      const { created, merged, skipped } = db.commitBulkInvoicesWithReport(body.invoices, session.user);
      return sendJson(res, 201, {
        created_count: created.length,
        merged_count: merged.length,
        skipped_count: skipped.length,
        invoices: created,
        merged,
        skipped,
      });
    }

    /* ---------- BACKUP / RESTORE (MANAGER ONLY) ---------- */
    if (method === 'GET' && pathname === '/api/backup/json') {
      const session = requireManager(req, res);
      if (!session) return;
      const backup = db.exportBackupJson();
      const snapshotPath = path.resolve(BACKUP_DIR, `shiny-clean-${todayDateKey()}.json`);
      if (snapshotPath.startsWith(BACKUP_DIR + path.sep)) {
        fs.writeFileSync(snapshotPath, JSON.stringify(backup), 'utf8');
      }
      return sendJson(res, 200, backup);
    }

    if (method === 'GET' && pathname === '/api/backup/list') {
      const session = requireManager(req, res);
      if (!session) return;
      const files = fs
        .readdirSync(BACKUP_DIR)
        .filter((f) => f.endsWith('.json'))
        .map((f) => {
          const st = fs.statSync(path.resolve(BACKUP_DIR, f));
          return { name: f, size: st.size, modified_at: st.mtime.toISOString() };
        })
        .sort((a, b) => b.modified_at.localeCompare(a.modified_at));
      return sendJson(res, 200, files);
    }

    if (method === 'POST' && pathname === '/api/backup/restore') {
      const session = requireManager(req, res);
      if (!session) return;
      const body = await readJsonBody(req, 10 * 1024 * 1024);
      const result = db.restoreBackupJson(body, session.user);
      return sendJson(res, 200, result);
    }

    /* ---------- SETTINGS, PRICES, ZONES, USERS, AUDIT (MANAGER ONLY) ---------- */
    if (method === 'PUT' && pathname === '/api/settings') {
      const session = requireManager(req, res);
      if (!session) return;
      const body = await readJsonBody(req);
      const patch = { ...body };
      if (patch.storage_fee_per_day !== undefined) {
        patch.storage_fee_per_day_dirhams = parseMoneyField(patch.storage_fee_per_day, 1000);
        delete patch.storage_fee_per_day;
      }
      if (patch.default_credit_limit !== undefined) {
        patch.default_credit_limit_dirhams = parseMoneyField(patch.default_credit_limit, 300000);
        delete patch.default_credit_limit;
      }
      return sendJson(res, 200, db.updateSettings(patch, session.user));
    }

    if (method === 'POST' && pathname === '/api/prices') {
      const session = requireManager(req, res);
      if (!session) return;
      const body = await readJsonBody(req);
      const item = db.upsertPriceItem(
        {
          ...body,
          price_dirhams: body.price !== undefined ? parseMoneyField(body.price, 0) : Number(body.price_dirhams || 0),
        },
        session.user
      );
      return sendJson(res, 201, item);
    }

    const priceMatch = /^\/api\/prices\/(\d+)$/.exec(pathname);
    if (priceMatch) {
      const session = requireManager(req, res);
      if (!session) return;
      if (method === 'PUT') {
        const body = await readJsonBody(req);
        const item = db.upsertPriceItem(
          {
            ...body,
            id: Number(priceMatch[1]),
            price_dirhams: body.price !== undefined ? parseMoneyField(body.price, 0) : Number(body.price_dirhams || 0),
          },
          session.user
        );
        return sendJson(res, 200, item);
      }
      if (method === 'DELETE') {
        db.deletePriceItem(Number(priceMatch[1]), session.user);
        return sendJson(res, 200, { ok: true });
      }
    }

    if (method === 'POST' && pathname === '/api/zones') {
      const session = requireManager(req, res);
      if (!session) return;
      const body = await readJsonBody(req);
      return sendJson(
        res,
        201,
        db.upsertDeliveryZone(
          { ...body, fee_dirhams: body.fee !== undefined ? parseMoneyField(body.fee, 0) : Number(body.fee_dirhams || 0) },
          session.user
        )
      );
    }

    const zoneMatch = /^\/api\/zones\/(\d+)$/.exec(pathname);
    if (zoneMatch) {
      const session = requireManager(req, res);
      if (!session) return;
      if (method === 'PUT') {
        const body = await readJsonBody(req);
        return sendJson(
          res,
          200,
          db.upsertDeliveryZone(
            { ...body, id: Number(zoneMatch[1]), fee_dirhams: body.fee !== undefined ? parseMoneyField(body.fee, 0) : Number(body.fee_dirhams || 0) },
            session.user
          )
        );
      }
      if (method === 'DELETE') {
        db.deleteDeliveryZone(Number(zoneMatch[1]), session.user);
        return sendJson(res, 200, { ok: true });
      }
    }

    if (method === 'POST' && pathname === '/api/expense-categories') {
      const session = requireManager(req, res);
      if (!session) return;
      const body = await readJsonBody(req);
      return sendJson(res, 201, db.createExpenseCategory(body.name, session.user));
    }

    if (method === 'POST' && pathname === '/api/rules') {
      const session = requireManager(req, res);
      if (!session) return;
      const body = await readJsonBody(req);
      return sendJson(res, 201, db.upsertClassificationRule(body, session.user));
    }

    const ruleMatch = /^\/api\/rules\/(\d+)$/.exec(pathname);
    if (ruleMatch) {
      const session = requireManager(req, res);
      if (!session) return;
      if (method === 'PUT') {
        const body = await readJsonBody(req);
        return sendJson(res, 200, db.upsertClassificationRule({ ...body, id: Number(ruleMatch[1]) }, session.user));
      }
      if (method === 'DELETE') {
        db.deleteClassificationRule(Number(ruleMatch[1]), session.user);
        return sendJson(res, 200, { ok: true });
      }
    }

    const tplMatch = /^\/api\/templates\/([a-z_]+)$/.exec(pathname);
    if (tplMatch && method === 'PUT') {
      const session = requireManager(req, res);
      if (!session) return;
      const body = await readJsonBody(req);
      return sendJson(res, 200, db.updateMessageTemplate(tplMatch[1], body.body, session.user));
    }

    if (method === 'GET' && pathname === '/api/users') {
      const session = requireManager(req, res);
      if (!session) return;
      return sendJson(res, 200, db.listUsers());
    }

    if (method === 'POST' && pathname === '/api/users') {
      const session = requireManager(req, res);
      if (!session) return;
      const body = await readJsonBody(req);
      if (!body.password || String(body.password).length < 4) {
        return sendJson(res, 400, { error: 'الرمز السري يجب أن يكون 4 خانات على الأقل.' });
      }
      const { hash, salt } = hashPassword(body.password);
      const user = db.createUser(
        { username: body.username, display_name: body.display_name, role: body.role || 'receptionist', password_hash: hash, password_salt: salt },
        session.user
      );
      return sendJson(res, 201, user);
    }

    const userMatch = /^\/api\/users\/(\d+)$/.exec(pathname);
    if (userMatch && method === 'PUT') {
      const session = requireManager(req, res);
      if (!session) return;
      const body = await readJsonBody(req);
      const patch = { display_name: body.display_name, role: body.role, active: body.active };
      if (body.password && String(body.password).length >= 4) {
        const { hash, salt } = hashPassword(body.password);
        patch.password_hash = hash;
        patch.password_salt = salt;
      }
      return sendJson(res, 200, db.updateUser(Number(userMatch[1]), patch, session.user));
    }

    if (method === 'GET' && pathname === '/api/audit-logs') {
      const session = requireManager(req, res);
      if (!session) return;
      return sendJson(res, 200, db.listAuditLogs(searchParams.get('limit') || 150));
    }

    return sendJson(res, 404, { error: 'المسار غير موجود.' });
  } catch (err) {
    const status = err.status || (err.message?.includes('UNIQUE') ? 409 : 400);
    const msg = err.message?.includes('UNIQUE') ? 'القيمة مدخلة مسبقاً ولا يمكن تكرارها.' : (err.message || 'حدث خطأ أثناء تنفيذ العملية.');
    return sendJson(res, status, { error: msg });
  }
}

/* ================= SERVER BOOT ================= */

const server = http.createServer((req, res) => {
  const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  if (url.pathname.startsWith('/api/')) {
    handleApi(req, res, url);
  } else {
    serveStatic(req, res, url.pathname);
  }
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`SHINY CLEAN server running at http://0.0.0.0:${PORT}`);
  console.log(`Database: ${DB_PATH}`);
  console.log(`Backups:  ${BACKUP_DIR}`);
});

process.on('SIGINT', () => {
  db.close();
  process.exit(0);
});
process.on('SIGTERM', () => {
  db.close();
  process.exit(0);
});
