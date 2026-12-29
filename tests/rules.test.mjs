import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildWhatsAppLink,
  calcAreaPriceDirhams,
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
  normalizeDigits,
  parseCsv,
  parseMetersToCm,
  parseMoneyToDirhams,
  toCsv,
} from '../src/core/rules.mjs';
import { ShinyCleanDB } from '../src/db/database.mjs';

test('normalizes Arabic-Indic digits and decimal commas', () => {
  assert.equal(normalizeDigits('٢،٥٠'), '2.50');
  assert.equal(parseMetersToCm('٢،٥'), 250);
  assert.equal(parseMetersToCm('3,45'), 345);
  assert.equal(parseMoneyToDirhams('١٥٫٧٥٠'), 15750);
  assert.equal(parseMoneyToDirhams('1.005'), 1005);
  assert.equal(formatDirhams(15750), '15.750');
  assert.equal(formatDirhams(5000, { trimZeros: true }), '5');
});

test('calculates carpet area and invoice totals in integer dirhams without drift', () => {
  // 3 items: 2x3m carpet (30.000), 1.5x2.5m carpet (18.750), 1 blanket (10.000)
  const item1 = calcItemValues({ pricing_mode: 'area', length_cm: 200, width_cm: 300, quantity: 1, unit_price_dirhams: 5000 });
  const item2 = calcItemValues({ pricing_mode: 'area', length_cm: 150, width_cm: 250, quantity: 1, unit_price_dirhams: 5000 });
  const item3 = calcItemValues({ pricing_mode: 'piece', quantity: 1, unit_price_dirhams: 10000 });
  assert.equal(item1.line_total_dirhams, 30000);
  assert.equal(item2.line_total_dirhams, 18750);
  assert.equal(item3.line_total_dirhams, 10000);
  assert.equal(calcAreaPriceDirhams(333, 333, 5000), 55445);

  const totals = calcInvoiceTotals({
    items: [item1, item2, item3],
    expressFeeDirhams: 10000,
    deliveryFeeDirhams: 15000,
    discountDirhams: 3750,
    paidDirhams: 20000,
  });
  assert.equal(totals.subtotal_dirhams, 58750);
  assert.equal(totals.total_dirhams, 80000);
  assert.equal(totals.remaining_dirhams, 60000);
});

test('storage fee starts after 3 grace days from successful ready notification only', () => {
  const noNotif = calcStorageFeeDirhams({ readyNotifiedAt: null, nowIso: '2026-12-29T12:00:00Z' });
  assert.equal(noNotif.fee_dirhams, 0);

  const day3 = calcStorageFeeDirhams({
    readyNotifiedAt: '2026-12-20T10:00:00Z',
    nowIso: '2026-12-23T10:00:00Z',
    graceDays: 3,
    feePerDayDirhams: 1000,
  });
  assert.equal(day3.fee_dirhams, 0);

  const day6 = calcStorageFeeDirhams({
    readyNotifiedAt: '2026-12-20T10:00:00Z',
    nowIso: '2026-12-26T10:00:00Z',
    graceDays: 3,
    feePerDayDirhams: 1000,
  });
  assert.equal(day6.billable_days, 3);
  assert.equal(day6.fee_dirhams, 3000);

  const warn = checkLiabilityWindow({
    readyNotifiedAt: '2026-12-10T10:00:00Z',
    status: 'ready',
    nowIso: '2026-12-27T10:00:00Z',
  });
  assert.equal(warn.approaching, true);
  assert.equal(warn.past_limit, false);
});

test('washing allowed without deposit while provisional invoice completion remains guarded', () => {
  assert.equal(canStartWashing({ paidDirhams: 0, creditAppliedDirhams: 0 }).ok, true);
  assert.equal(canStartWashing({ paidDirhams: 5000, creditAppliedDirhams: 0 }).ok, true);
  assert.equal(canStartWashing({ paidDirhams: 0, creditAppliedDirhams: 10000 }).ok, true);
  assert.equal(canCompleteInvoice({ isProvisional: true, items: [] }).ok, false);
  assert.equal(canCompleteInvoice({ isProvisional: false, items: [{ pricing_mode: 'area', length_cm: 200, width_cm: 300 }] }).ok, true);
});

test('treasury closing balance and profit margin math', () => {
  const expected = calcExpectedDrawerBalance({
    openingDirhams: 50000,
    cashReceiptsDirhams: 120000,
    drawerExpensesDirhams: 15000,
    withdrawalsDirhams: 100000,
  });
  assert.equal(expected, 55000);
  assert.equal(calcClosingVariance(54000, expected), -1000);
  const profit = calcProfitMetrics(100000, 25000);
  assert.equal(profit.net_profit_dirhams, 75000);
  assert.equal(profit.margin_percent, '75.00%');
});

test('CSV round-trip and WhatsApp URL builder', () => {
  const csv = toCsv(['الاسم', 'القيمة'], [['أحمد، علي', '=1+1']]);
  const parsed = parseCsv(csv);
  assert.equal(parsed[1][0], 'أحمد، علي');
  assert.equal(parsed[1][1], "'=1+1");
  const url = buildWhatsAppLink('0912345678', 'مرحباً', '218');
  assert.equal(url, 'https://wa.me/218912345678?text=%D9%85%D8%B1%D8%AD%D8%A8%D8%A7%D9%8B');
});

test('end-to-end DB workflow: invoice, provisional finalize, wallet, closing, backup/restore', () => {
  const db = new ShinyCleanDB(':memory:');
  try {
    const manager = db.createUser({
      username: 'admin',
      display_name: 'المدير',
      role: 'manager',
      password_hash: 'h',
      password_salt: 's',
    });

    const cust = db.createCustomer(
      { name: 'محمد علي', phone: '0911112233', tier: 'individual', credit_allowed: true, credit_limit_dirhams: 200000 },
      manager
    );
    assert.equal(cust.account_code, 'SC-0001');

    // Wallet top-up (liability, not revenue)
    const afterTopup = db.walletOperation({ customer_id: cust.id, type: 'topup', amount_dirhams: 50000, payment_method: 'cash', business_date: '2026-12-29' }, manager);
    assert.equal(afterTopup.wallet_balance_dirhams, 50000);

    // Provisional invoice with deposit from wallet
    const prov = db.createInvoice(
      {
        customer_id: cust.id,
        is_provisional: true,
        business_date: '2026-12-29',
        items: [{ item_type: 'carpet', category: 'عادي', quantity: 1 }],
        initial_payment_dirhams: 10000,
        initial_payment_method: 'wallet',
      },
      manager
    );
    assert.equal(prov.is_provisional, 1);
    assert.equal(prov.paid_dirhams, 10000);

    // Cannot mark provisional invoice ready before measuring
    assert.throws(() => db.transitionInvoiceStatus(prov.id, 'ready', '', manager));

    // Can start washing because deposit was paid
    const washing = db.transitionInvoiceStatus(prov.id, 'washing', 'تم استلام العربون', manager);
    assert.equal(washing.status, 'washing');

    // Finalize measurements (2x3m => 30.000)
    const finalized = db.finalizeProvisionalInvoice(
      prov.id,
      { items: [{ item_type: 'carpet', category: 'عادي', length_cm: 200, width_cm: 300, quantity: 1 }] },
      manager
    );
    assert.equal(finalized.is_provisional, 0);
    assert.equal(finalized.total_dirhams, 30000);
    assert.equal(finalized.remaining_dirhams, 20000);

    // Ready & deliver
    const ready = db.transitionInvoiceStatus(prov.id, 'ready', '', manager);
    assert.equal(ready.status, 'ready');
    assert.ok(ready.ready_notified_at);

    // Close day and verify immutability
    const summary = db.getDailyTreasurySummary('2026-12-29');
    assert.equal(summary.cash_receipts_dirhams, 50000);
    const closed = db.closeDay(
      { business_date: '2026-12-29', actual_counted_dirhams: 50000, transferred_to_main_dirhams: 40000, retained_float_dirhams: 10000 },
      manager
    );
    assert.equal(closed.is_closed, true);
    assert.throws(() => db.createExpense({ amount_dirhams: 5000, source: 'daily', expense_date: '2026-12-29', category_name: 'أخرى' }, manager));

    // Backup and restore into fresh DB
    const backup = db.exportBackupJson();
    const db2 = new ShinyCleanDB(':memory:');
    try {
      db2.restoreBackupJson(backup, manager);
      const restored = db2.getInvoiceDetails(prov.id);
      assert.equal(restored.total_dirhams, 30000);
      assert.equal(restored.remaining_dirhams, 20000);
    } finally {
      db2.close();
    }
  } finally {
    db.close();
  }
});

test('bulk invoice import preserves exact invoice numbers, rejects duplicates, and avoids auto-number collisions', () => {
  const db = new ShinyCleanDB(':memory:');
  try {
    const manager = { id: 1, display_name: 'المدير', role: 'manager' };

    const preview = db.previewBulkInvoices([
      {
        invoice_ref: '٤٥٠٩',
        piece_no: '1',
        length_cm: 200,
        width_cm: 300,
        customer_name: 'علي سالم',
        customer_phone: '0911111111',
        category: 'عادي',
      },
      {
        invoice_ref: '000001',
        piece_no: '1',
        length_cm: 150,
        width_cm: 200,
        customer_name: 'منى أحمد',
        customer_phone: '0922222222',
        category: 'عادي',
      },
    ]);
    assert.equal(preview.errors.length, 0);
    assert.equal(preview.invoices[0].invoice_ref, '4509');
    assert.equal(preview.invoices[1].invoice_ref, '000001');

    const imported = db.commitBulkInvoices(preview.invoices, manager);
    assert.equal(imported.length, 2);
    assert.equal(imported[0].invoice_number, '4509');
    assert.equal(imported[0].invoice_seq, 4509);
    assert.equal(imported[0].barcode, '4509');
    assert.equal(imported[1].invoice_number, '000001');
    assert.equal(imported[1].invoice_seq, 1);
    assert.equal(imported[1].barcode, '000001');

    const fetched = db.getInvoiceDetails('4509');
    assert.equal(fetched.invoice_number, '4509');
    assert.equal(fetched.invoice_seq, 4509);

    // Duplicate invoice number (including leading zeros) is flagged as duplicate (not added) without blocking new invoices
    const dupPreview = db.previewBulkInvoices([
      {
        invoice_ref: '004509',
        piece_no: '1',
        length_cm: 200,
        width_cm: 200,
        customer_name: 'علي سالم',
        customer_phone: '0911111111',
        category: 'عادي',
      },
      {
        invoice_ref: '5001',
        piece_no: '1',
        length_cm: 200,
        width_cm: 200,
        customer_name: 'طارق علي',
        customer_phone: '0977777777',
        category: 'عادي',
      },
    ]);
    assert.equal(dupPreview.duplicate_count, 1);
    assert.equal(dupPreview.ready_count, 1);
    assert.equal(dupPreview.invoices[0].is_duplicate, true);
    assert.equal(dupPreview.invoices[0].can_import, false);
    assert.equal(dupPreview.invoices[0].can_select, true);
    assert.equal(dupPreview.invoices[1].is_duplicate, false);
    assert.equal(dupPreview.invoices[1].can_import, true);

    const dupReport = db.commitBulkInvoicesWithReport(dupPreview.invoices, manager);
    assert.equal(dupReport.created.length, 1);
    assert.equal(dupReport.created[0].invoice_number, '5001');
    assert.equal(dupReport.skipped.length, 1);
    assert.equal(dupReport.skipped[0].invoice_ref, '004509');

    // User explicitly selects a duplicate invoice to COPY with duplicate tag
    const copyReport = db.commitBulkInvoicesWithReport(
      [
        {
          invoice_ref: '4509',
          duplicate_action: 'copy',
          customer_name: 'علي سالم',
          customer_phone: '0911111111',
          items: [{ piece_no: '1', length_cm: 200, width_cm: 200 }],
        },
      ],
      manager
    );
    assert.equal(copyReport.created.length, 1);
    assert.equal(copyReport.created[0].invoice_number, '4509-مكرر-1');
    assert.equal(copyReport.created[0].barcode, '4509-D1');
    assert.equal(copyReport.created[0].is_duplicate_copy, true);

    // User explicitly selects a duplicate invoice to MERGE its items into the existing invoice
    const beforeMerge = db.getInvoiceDetails('4509');
    const mergeReport = db.commitBulkInvoicesWithReport(
      [
        {
          invoice_ref: '004509',
          duplicate_action: 'merge',
          customer_name: 'علي سالم',
          customer_phone: '0911111111',
          items: [{ piece_no: '2', length_cm: 200, width_cm: 250 }],
        },
      ],
      manager
    );
    assert.equal(mergeReport.merged.length, 1);
    assert.equal(mergeReport.merged[0].invoice_number, '4509');
    const afterMerge = db.getInvoiceDetails('4509');
    assert.equal(afterMerge.items.length, beforeMerge.items.length + 1);
    assert.equal(afterMerge.total_dirhams, beforeMerge.total_dirhams + 25000);

    // In-batch duplicate invoice numbers (e.g. '77' and '0077') import only the first and skip the second
    const batchReport = db.commitBulkInvoicesWithReport(
      [
        { invoice_ref: '77', customer_name: 'أ', customer_phone: '0944444444', items: [{ piece_no: '1', length_cm: 200, width_cm: 200 }] },
        { invoice_ref: '0077', customer_name: 'ب', customer_phone: '0955555555', items: [{ piece_no: '1', length_cm: 200, width_cm: 200 }] },
      ],
      manager
    );
    assert.equal(batchReport.created.length, 1);
    assert.equal(batchReport.created[0].invoice_number, '77');
    assert.equal(batchReport.skipped.length, 1);
    assert.equal(batchReport.skipped[0].reason, 'duplicate_in_batch');

    // Same invoice number with different leading zeros in preview merges into ONE invoice (never duplicated)
    const mergedPreview = db.previewBulkInvoices([
      { invoice_ref: '88', piece_no: '1', length_cm: 200, width_cm: 200, customer_name: 'سعيد', customer_phone: '0966666666', category: 'عادي' },
      { invoice_ref: '0088', piece_no: '2', length_cm: 250, width_cm: 300, customer_name: 'سعيد', customer_phone: '0966666666', category: 'عادي' },
    ]);
    assert.equal(mergedPreview.errors.length, 0);
    assert.equal(mergedPreview.invoices.length, 1);
    assert.equal(mergedPreview.invoices[0].items.length, 2);

    // Normal invoice creation must skip already-imported '000001' and seq 1
    const cust = db.createCustomer({ name: 'خالد', phone: '0933333333' }, manager);
    const nextInv = db.createInvoice(
      { customer_id: cust.id, items: [{ item_type: 'carpet', category: 'عادي', length_cm: 200, width_cm: 200, quantity: 1 }] },
      manager
    );
    assert.notEqual(nextInv.invoice_number, '000001');
    assert.notEqual(nextInv.invoice_seq, 1);
  } finally {
    db.close();
  }
});
