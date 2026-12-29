-- SHINY CLEAN — SQLite Schema
-- Optimized for 20,000+ invoices with strict integer currency (Dirhams: 1 Dinar = 1000).

PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS counters (
  name TEXT PRIMARY KEY,
  value INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  display_name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('manager', 'receptionist')),
  password_hash TEXT NOT NULL,
  password_salt TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS price_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tier TEXT NOT NULL CHECK (tier IN ('individual', 'laundry', 'organization')),
  item_type TEXT NOT NULL CHECK (item_type IN ('carpet', 'moquette', 'sofa', 'curtains', 'blanket', 'other')),
  category TEXT NOT NULL,
  pricing_mode TEXT NOT NULL CHECK (pricing_mode IN ('area', 'piece')),
  price_dirhams INTEGER NOT NULL CHECK (price_dirhams >= 0),
  active INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL,
  UNIQUE(tier, item_type, category)
);

CREATE TABLE IF NOT EXISTS delivery_zones (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  fee_dirhams INTEGER NOT NULL CHECK (fee_dirhams >= 0),
  active INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS expense_categories (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  is_system INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS classification_rules (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  keyword TEXT NOT NULL,
  item_type TEXT NOT NULL CHECK (item_type IN ('carpet', 'moquette', 'sofa', 'curtains', 'blanket', 'other')),
  category TEXT NOT NULL,
  priority INTEGER NOT NULL DEFAULT 10,
  active INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS message_templates (
  event_key TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  body TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS customers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  account_code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  phone TEXT NOT NULL UNIQUE,
  tier TEXT NOT NULL DEFAULT 'individual' CHECK (tier IN ('individual', 'laundry', 'organization')),
  address TEXT NOT NULL DEFAULT '',
  credit_allowed INTEGER NOT NULL DEFAULT 0,
  credit_limit_dirhams INTEGER NOT NULL DEFAULT 0 CHECK (credit_limit_dirhams >= 0),
  credit_balance_dirhams INTEGER NOT NULL DEFAULT 0 CHECK (credit_balance_dirhams >= 0),
  wallet_balance_dirhams INTEGER NOT NULL DEFAULT 0 CHECK (wallet_balance_dirhams >= 0),
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS invoices (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  invoice_seq INTEGER NOT NULL UNIQUE,
  invoice_number TEXT NOT NULL UNIQUE,
  barcode TEXT NOT NULL UNIQUE,
  customer_id INTEGER NOT NULL,
  customer_sub_code TEXT NOT NULL DEFAULT '',
  is_provisional INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'washing', 'ready', 'delivered', 'cancelled')),
  cancel_reason TEXT NOT NULL DEFAULT '',
  is_express INTEGER NOT NULL DEFAULT 0,
  express_fee_dirhams INTEGER NOT NULL DEFAULT 0 CHECK (express_fee_dirhams >= 0),
  received_at TEXT NOT NULL,
  expected_delivery_at TEXT NOT NULL DEFAULT '',
  ready_at TEXT,
  ready_notified_at TEXT,
  delivered_at TEXT,
  subtotal_dirhams INTEGER NOT NULL DEFAULT 0 CHECK (subtotal_dirhams >= 0),
  discount_dirhams INTEGER NOT NULL DEFAULT 0 CHECK (discount_dirhams >= 0),
  delivery_fee_dirhams INTEGER NOT NULL DEFAULT 0 CHECK (delivery_fee_dirhams >= 0),
  storage_fee_dirhams INTEGER NOT NULL DEFAULT 0 CHECK (storage_fee_dirhams >= 0),
  total_dirhams INTEGER NOT NULL DEFAULT 0 CHECK (total_dirhams >= 0),
  paid_dirhams INTEGER NOT NULL DEFAULT 0 CHECK (paid_dirhams >= 0),
  remaining_dirhams INTEGER NOT NULL DEFAULT 0 CHECK (remaining_dirhams >= 0),
  credit_applied_dirhams INTEGER NOT NULL DEFAULT 0 CHECK (credit_applied_dirhams >= 0),
  payment_method_summary TEXT NOT NULL DEFAULT 'unpaid',
  delivery_required INTEGER NOT NULL DEFAULT 0,
  delivery_zone_id INTEGER,
  delivery_zone_name TEXT NOT NULL DEFAULT '',
  delivery_address TEXT NOT NULL DEFAULT '',
  delivery_scheduled_at TEXT NOT NULL DEFAULT '',
  delivery_driver TEXT NOT NULL DEFAULT '',
  delivery_status TEXT NOT NULL DEFAULT 'none' CHECK (delivery_status IN ('none', 'requested', 'out', 'delivered')),
  notes TEXT NOT NULL DEFAULT '',
  created_by INTEGER,
  created_by_name TEXT NOT NULL DEFAULT '',
  updated_by INTEGER,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (customer_id) REFERENCES customers(id)
);

CREATE TABLE IF NOT EXISTS invoice_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  invoice_id INTEGER NOT NULL,
  piece_number INTEGER NOT NULL,
  item_type TEXT NOT NULL CHECK (item_type IN ('carpet', 'moquette', 'sofa', 'curtains', 'blanket', 'other')),
  category TEXT NOT NULL DEFAULT 'عادي',
  pricing_mode TEXT NOT NULL CHECK (pricing_mode IN ('area', 'piece')),
  length_cm INTEGER NOT NULL DEFAULT 0 CHECK (length_cm >= 0),
  width_cm INTEGER NOT NULL DEFAULT 0 CHECK (width_cm >= 0),
  area_cm2 INTEGER NOT NULL DEFAULT 0 CHECK (area_cm2 >= 0),
  quantity INTEGER NOT NULL DEFAULT 1 CHECK (quantity >= 1),
  unit_price_dirhams INTEGER NOT NULL DEFAULT 0 CHECK (unit_price_dirhams >= 0),
  line_total_dirhams INTEGER NOT NULL DEFAULT 0 CHECK (line_total_dirhams >= 0),
  defects_note TEXT NOT NULL DEFAULT '',
  barcode_label TEXT NOT NULL DEFAULT '',
  FOREIGN KEY (invoice_id) REFERENCES invoices(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS invoice_status_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  invoice_id INTEGER NOT NULL,
  from_status TEXT NOT NULL,
  to_status TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  user_id INTEGER,
  user_name TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  FOREIGN KEY (invoice_id) REFERENCES invoices(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS payments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  invoice_id INTEGER,
  customer_id INTEGER NOT NULL,
  method TEXT NOT NULL CHECK (method IN ('cash', 'wallet', 'credit', 'bank')),
  kind TEXT NOT NULL CHECK (kind IN ('payment', 'deposit', 'refund', 'credit_settle')),
  amount_dirhams INTEGER NOT NULL CHECK (amount_dirhams > 0),
  business_date TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  user_id INTEGER,
  user_name TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  FOREIGN KEY (invoice_id) REFERENCES invoices(id),
  FOREIGN KEY (customer_id) REFERENCES customers(id)
);

CREATE TABLE IF NOT EXISTS wallet_transactions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  customer_id INTEGER NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('topup', 'payment', 'refund')),
  amount_dirhams INTEGER NOT NULL CHECK (amount_dirhams > 0),
  balance_after_dirhams INTEGER NOT NULL CHECK (balance_after_dirhams >= 0),
  invoice_id INTEGER,
  payment_method TEXT NOT NULL DEFAULT 'cash',
  note TEXT NOT NULL DEFAULT '',
  user_id INTEGER,
  user_name TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  FOREIGN KEY (customer_id) REFERENCES customers(id)
);

CREATE TABLE IF NOT EXISTS credit_transactions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  customer_id INTEGER NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('charge', 'payment', 'adjustment')),
  amount_dirhams INTEGER NOT NULL CHECK (amount_dirhams > 0),
  balance_after_dirhams INTEGER NOT NULL CHECK (balance_after_dirhams >= 0),
  invoice_id INTEGER,
  payment_method TEXT NOT NULL DEFAULT 'credit',
  note TEXT NOT NULL DEFAULT '',
  user_id INTEGER,
  user_name TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  FOREIGN KEY (customer_id) REFERENCES customers(id)
);

CREATE TABLE IF NOT EXISTS expenses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  expense_date TEXT NOT NULL,
  category_id INTEGER,
  category_name TEXT NOT NULL,
  amount_dirhams INTEGER NOT NULL CHECK (amount_dirhams > 0),
  source TEXT NOT NULL CHECK (source IN ('daily', 'main')),
  description TEXT NOT NULL DEFAULT '',
  user_id INTEGER,
  user_name TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS employees (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  role_title TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  base_salary_dirhams INTEGER NOT NULL DEFAULT 0 CHECK (base_salary_dirhams >= 0),
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS payroll_entries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  employee_id INTEGER NOT NULL,
  month_key TEXT NOT NULL,
  base_salary_dirhams INTEGER NOT NULL DEFAULT 0 CHECK (base_salary_dirhams >= 0),
  advances_dirhams INTEGER NOT NULL DEFAULT 0 CHECK (advances_dirhams >= 0),
  deductions_dirhams INTEGER NOT NULL DEFAULT 0 CHECK (deductions_dirhams >= 0),
  bonus_dirhams INTEGER NOT NULL DEFAULT 0 CHECK (bonus_dirhams >= 0),
  net_paid_dirhams INTEGER NOT NULL DEFAULT 0 CHECK (net_paid_dirhams >= 0),
  source TEXT NOT NULL CHECK (source IN ('daily', 'main')),
  paid_at TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  user_id INTEGER,
  user_name TEXT NOT NULL DEFAULT '',
  FOREIGN KEY (employee_id) REFERENCES employees(id)
);

CREATE TABLE IF NOT EXISTS treasury_movements (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  treasury_type TEXT NOT NULL CHECK (treasury_type IN ('daily', 'main')),
  business_date TEXT NOT NULL,
  kind TEXT NOT NULL,
  direction TEXT NOT NULL CHECK (direction IN ('in', 'out')),
  amount_dirhams INTEGER NOT NULL CHECK (amount_dirhams >= 0),
  ref_type TEXT NOT NULL DEFAULT '',
  ref_id INTEGER,
  note TEXT NOT NULL DEFAULT '',
  user_id INTEGER,
  user_name TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS daily_closings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  business_date TEXT NOT NULL UNIQUE,
  opening_dirhams INTEGER NOT NULL,
  cash_receipts_dirhams INTEGER NOT NULL,
  expenses_dirhams INTEGER NOT NULL,
  withdrawals_dirhams INTEGER NOT NULL,
  expected_dirhams INTEGER NOT NULL,
  actual_counted_dirhams INTEGER NOT NULL,
  variance_dirhams INTEGER NOT NULL,
  transferred_to_main_dirhams INTEGER NOT NULL,
  retained_float_dirhams INTEGER NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  closed_by INTEGER,
  closed_by_name TEXT NOT NULL DEFAULT '',
  closed_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS message_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  invoice_id INTEGER,
  customer_id INTEGER,
  phone TEXT NOT NULL,
  event_key TEXT NOT NULL,
  channel TEXT NOT NULL DEFAULT 'simulation',
  status TEXT NOT NULL CHECK (status IN ('simulated', 'sent', 'failed')),
  body TEXT NOT NULL,
  error_text TEXT NOT NULL DEFAULT '',
  attempts INTEGER NOT NULL DEFAULT 1,
  created_by INTEGER,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER,
  user_name TEXT NOT NULL DEFAULT '',
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL DEFAULT '',
  details_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);

-- Indexes for fast lookup at 20,000+ invoices
CREATE INDEX IF NOT EXISTS idx_invoices_status ON invoices(status);
CREATE INDEX IF NOT EXISTS idx_invoices_customer ON invoices(customer_id);
CREATE INDEX IF NOT EXISTS idx_invoices_sub_code ON invoices(customer_sub_code);
CREATE INDEX IF NOT EXISTS idx_invoices_received_at ON invoices(received_at);
CREATE INDEX IF NOT EXISTS idx_invoices_provisional ON invoices(is_provisional);
CREATE INDEX IF NOT EXISTS idx_invoices_delivery_status ON invoices(delivery_status);
CREATE INDEX IF NOT EXISTS idx_invoice_items_invoice ON invoice_items(invoice_id);
CREATE INDEX IF NOT EXISTS idx_customers_phone ON customers(phone);
CREATE INDEX IF NOT EXISTS idx_customers_name ON customers(name);
CREATE INDEX IF NOT EXISTS idx_payments_invoice ON payments(invoice_id);
CREATE INDEX IF NOT EXISTS idx_payments_date ON payments(business_date);
CREATE INDEX IF NOT EXISTS idx_wallet_customer ON wallet_transactions(customer_id);
CREATE INDEX IF NOT EXISTS idx_credit_customer ON credit_transactions(customer_id);
CREATE INDEX IF NOT EXISTS idx_expenses_date ON expenses(expense_date);
CREATE INDEX IF NOT EXISTS idx_expenses_user ON expenses(user_id);
CREATE INDEX IF NOT EXISTS idx_treasury_type_date ON treasury_movements(treasury_type, business_date);
CREATE INDEX IF NOT EXISTS idx_messages_invoice ON message_logs(invoice_id);
CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_logs(created_at);
