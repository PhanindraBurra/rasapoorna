/**
 * Reusable Double-Entry Auto-Posting Engine
 *
 * Ensures every operational financial event (POS Bill, Return, Cancel,
 * Catering Payment, Catering Invoice, Expense Payment, Vouchers, Supplier Payment)
 * posts a strictly balanced, idempotent journal entry inside the same
 * PostgreSQL transaction as the source transaction.
 */
const AppError = require('./errors');
const { nextSequenceNumber } = require('./sequences');
const { roundMoney, toPaise, formatDateYMD } = require('./money');

async function getAccountIdByCode(client, code) {
  const res = await client.query(
    'SELECT id FROM chart_of_accounts WHERE account_code = $1 AND is_active = TRUE LIMIT 1',
    [code]
  );
  if (res.rows.length === 0) {
    throw new AppError(500, `Required ledger account (${code}) is missing or inactive in Chart of Accounts.`);
  }
  return res.rows[0].id;
}

function getPaymentAssetCode(methodCode) {
  return String(methodCode || '').toUpperCase() === 'CASH' ? '1010' : '1020';
}

/**
 * Validates that debit lines and credit lines are positive and sum to identical paise.
 */
function normalizeAndValidateLines(lines = []) {
  const cleaned = lines
    .map((l) => ({
      accountId: l.accountId,
      branchId: l.branchId || null,
      debit: roundMoney(l.debit || 0),
      credit: roundMoney(l.credit || 0),
      description: l.description || null,
    }))
    .filter((l) => l.debit > 0 || l.credit > 0);

  if (cleaned.length < 2) {
    throw new AppError(400, 'A journal entry must contain at least two non-zero lines.');
  }

  let debitPaise = 0;
  let creditPaise = 0;
  for (const line of cleaned) {
    if (!line.accountId) {
      throw new AppError(400, 'Every journal line must reference a valid account.');
    }
    if (line.debit > 0 && line.credit > 0) {
      throw new AppError(400, 'A single journal line cannot have both debit and credit amounts.');
    }
    debitPaise += toPaise(line.debit);
    creditPaise += toPaise(line.credit);
  }

  if (debitPaise !== creditPaise) {
    throw new AppError(
      400,
      `Journal entry is unbalanced. Total Debit (${(debitPaise / 100).toFixed(2)}) must equal Total Credit (${(creditPaise / 100).toFixed(2)}).`
    );
  }

  return {
    lines: cleaned,
    totalDebit: roundMoney(debitPaise / 100),
    totalCredit: roundMoney(creditPaise / 100),
  };
}

/**
 * Creates and immediately posts a balanced journal entry.
 * Idempotent per (sourceType, sourceId) via unique partial index `uq_journal_source_active`.
 */
async function postJournalEntry(
  client,
  {
    entryDate = formatDateYMD(),
    referenceNumber = null,
    description,
    sourceType = null,
    sourceId = null,
    branchId = null,
    lines,
    userId = null,
  }
) {
  if (sourceType && sourceId) {
    const existing = await client.query(
      `
      SELECT id, journal_number
      FROM journal_entries
      WHERE source_type = $1 AND source_id = $2 AND status <> 'REVERSED'
      LIMIT 1
      `,
      [sourceType, sourceId]
    );
    if (existing.rows.length > 0) {
      return existing.rows[0];
    }
  }

  const { lines: validLines, totalDebit, totalCredit } = normalizeAndValidateLines(lines);
  const journalNumber = await nextSequenceNumber(client, 'JOURNAL', 'JRN', 4);

  const inserted = await client.query(
    `
    INSERT INTO journal_entries (
      journal_number, entry_date, reference_number, description,
      source_type, source_id, branch_id,
      status, total_debit, total_credit,
      posted_by, posted_at, created_by
    )
    VALUES ($1, $2, $3, $4, $5, $6, $7, 'POSTED', $8, $9, $10, NOW(), $10)
    RETURNING id, journal_number
    `,
    [
      journalNumber,
      entryDate,
      referenceNumber,
      description,
      sourceType,
      sourceId,
      branchId,
      totalDebit,
      totalCredit,
      userId,
    ]
  );

  const journalId = inserted.rows[0].id;

  for (const line of validLines) {
    await client.query(
      `
      INSERT INTO journal_entry_lines (
        journal_entry_id, account_id, branch_id, debit_amount, credit_amount, line_description
      )
      VALUES ($1, $2, $3, $4, $5, $6)
      `,
      [journalId, line.accountId, line.branchId || branchId, line.debit, line.credit, line.description]
    );
  }

  return inserted.rows[0];
}

/**
 * Reverses a posted journal entry by creating an opposite balanced REVERSAL entry
 * and marking the original entry as REVERSED (preserving full audit trail).
 */
async function reverseJournalBySource(client, { sourceType, sourceId, reason, userId }) {
  const originalRes = await client.query(
    `
    SELECT *
    FROM journal_entries
    WHERE source_type = $1 AND source_id = $2 AND status = 'POSTED'
    LIMIT 1
    `,
    [sourceType, sourceId]
  );
  if (originalRes.rows.length === 0) return null;
  const orig = originalRes.rows[0];
  return reverseJournalEntryById(client, { journalId: orig.id, reason, userId });
}

async function reverseJournalEntryById(client, { journalId, reason, userId }) {
  const origRes = await client.query('SELECT * FROM journal_entries WHERE id = $1 FOR UPDATE', [journalId]);
  if (origRes.rows.length === 0) {
    throw new AppError(404, 'Journal entry not found.');
  }
  const orig = origRes.rows[0];
  if (orig.status !== 'POSTED') {
    throw new AppError(400, `Only POSTED journal entries can be reversed (current status: ${orig.status}).`);
  }

  const linesRes = await client.query(
    'SELECT * FROM journal_entry_lines WHERE journal_entry_id = $1 ORDER BY id ASC',
    [orig.id]
  );

  const reversedLines = linesRes.rows.map((l) => ({
    accountId: l.account_id,
    branchId: l.branch_id,
    debit: roundMoney(l.credit_amount),
    credit: roundMoney(l.debit_amount),
    description: `Reversal of ${orig.journal_number}: ${l.line_description || ''}`.trim(),
  }));

  const revNumber = await nextSequenceNumber(client, 'JOURNAL', 'JRN', 4);
  const revIns = await client.query(
    `
    INSERT INTO journal_entries (
      journal_number, entry_date, reference_number, description,
      source_type, source_id, branch_id,
      status, reversed_entry_id, reversal_reason,
      total_debit, total_credit, posted_by, posted_at, created_by
    )
    VALUES ($1, CURRENT_DATE, $2, $3, 'REVERSAL', $4, $5, 'POSTED', $6, $7, $8, $9, $10, NOW(), $10)
    RETURNING id, journal_number
    `,
    [
      revNumber,
      orig.journal_number,
      `Reversal of ${orig.journal_number}: ${reason || 'Authorized reversal'}`,
      orig.id,
      orig.branch_id,
      orig.id,
      reason || 'Authorized reversal',
      orig.total_credit,
      orig.total_debit,
      userId,
    ]
  );

  for (const rl of reversedLines) {
    await client.query(
      `
      INSERT INTO journal_entry_lines (
        journal_entry_id, account_id, branch_id, debit_amount, credit_amount, line_description
      )
      VALUES ($1, $2, $3, $4, $5, $6)
      `,
      [revIns.rows[0].id, rl.accountId, rl.branchId, rl.debit, rl.credit, rl.description]
    );
  }

  await client.query(
    `
    UPDATE journal_entries
    SET status = 'REVERSED',
        reversal_reason = $1
    WHERE id = $2
    `,
    [reason || 'Authorized reversal', orig.id]
  );

  return revIns.rows[0];
}

/**
 * Posts a completed POS bill journal entry.
 */
async function postPosBillJournal(client, { invoice, payments, userId }) {
  const cashAccId = await getAccountIdByCode(client, '1010');
  const bankAccId = await getAccountIdByCode(client, '1020');
  const salesAccId = await getAccountIdByCode(client, '4010');
  const taxAccId = await getAccountIdByCode(client, '2100');

  let cashDebit = 0;
  let bankDebit = 0;
  let remainingChangePaise = toPaise(invoice.change_amount || 0);

  for (const p of payments) {
    let amtPaise = toPaise(p.amount);
    if (String(p.payment_method_code).toUpperCase() === 'CASH') {
      const deducted = Math.min(amtPaise, remainingChangePaise);
      amtPaise -= deducted;
      remainingChangePaise -= deducted;
      cashDebit += amtPaise;
    } else {
      bankDebit += amtPaise;
    }
  }

  const lines = [];
  if (cashDebit > 0) {
    lines.push({
      accountId: cashAccId,
      branchId: invoice.branch_id,
      debit: roundMoney(cashDebit / 100),
      description: `Cash receipt - ${invoice.invoice_number}`,
    });
  }
  if (bankDebit > 0) {
    lines.push({
      accountId: bankAccId,
      branchId: invoice.branch_id,
      debit: roundMoney(bankDebit / 100),
      description: `Digital payment receipt - ${invoice.invoice_number}`,
    });
  }

  const revenueAmt = roundMoney(Number(invoice.taxable_amount) + Number(invoice.extra_charges || 0));
  if (revenueAmt > 0) {
    lines.push({
      accountId: salesAccId,
      branchId: invoice.branch_id,
      credit: revenueAmt,
      description: `POS Sales - ${invoice.invoice_number}`,
    });
  }
  if (Number(invoice.tax_amount) > 0) {
    lines.push({
      accountId: taxAccId,
      branchId: invoice.branch_id,
      credit: roundMoney(invoice.tax_amount),
      description: `Output GST - ${invoice.invoice_number}`,
    });
  }

  return postJournalEntry(client, {
    entryDate: formatDateYMD(invoice.billed_at || new Date()),
    referenceNumber: invoice.invoice_number,
    description: `POS Bill ${invoice.invoice_number}`,
    sourceType: 'POS_BILL',
    sourceId: invoice.id,
    branchId: invoice.branch_id,
    lines,
    userId,
  });
}

/**
 * Posts a POS sales return / refund journal entry.
 */
async function postPosReturnJournal(client, { salesReturn, invoiceNumber, userId }) {
  const refundAssetCode = getPaymentAssetCode(salesReturn.refund_payment_method_code);
  const refundAccId = await getAccountIdByCode(client, refundAssetCode);
  const salesAccId = await getAccountIdByCode(client, '4010');
  const taxAccId = await getAccountIdByCode(client, '2100');

  const lines = [];
  if (Number(salesReturn.subtotal) > 0) {
    lines.push({
      accountId: salesAccId,
      branchId: salesReturn.branch_id,
      debit: roundMoney(salesReturn.subtotal),
      description: `Sales return - ${salesReturn.return_number} (${invoiceNumber})`,
    });
  }
  if (Number(salesReturn.tax_amount) > 0) {
    lines.push({
      accountId: taxAccId,
      branchId: salesReturn.branch_id,
      debit: roundMoney(salesReturn.tax_amount),
      description: `GST reversal on return - ${salesReturn.return_number}`,
    });
  }
  lines.push({
    accountId: refundAccId,
    branchId: salesReturn.branch_id,
    credit: roundMoney(salesReturn.refund_amount),
    description: `Refund paid (${salesReturn.refund_payment_method_code}) - ${salesReturn.return_number}`,
  });

  return postJournalEntry(client, {
    entryDate: formatDateYMD(salesReturn.returned_at || new Date()),
    referenceNumber: salesReturn.return_number,
    description: `POS Return ${salesReturn.return_number} against ${invoiceNumber}`,
    sourceType: 'POS_RETURN',
    sourceId: salesReturn.id,
    branchId: salesReturn.branch_id,
    lines,
    userId,
  });
}

/**
 * Posts a catering advance/additional/final/refund payment.
 */
async function postCateringPaymentJournal(client, { payment, booking, hasFinalInvoice, userId }) {
  const assetAccId = await getAccountIdByCode(client, getPaymentAssetCode(payment.payment_method_code));
  const counterCode = hasFinalInvoice ? '1100' : '2200'; // Receivable if invoiced, Customer Advances before invoice
  const counterAccId = await getAccountIdByCode(client, counterCode);
  const amt = roundMoney(payment.amount);

  const isRefund = payment.payment_type === 'REFUND';
  const lines = isRefund
    ? [
        { accountId: counterAccId, branchId: booking.branch_id, debit: amt, description: `Catering refund - ${booking.booking_number}` },
        { accountId: assetAccId, branchId: booking.branch_id, credit: amt, description: `Refund payout (${payment.payment_method_code}) - ${payment.payment_reference}` },
      ]
    : [
        { accountId: assetAccId, branchId: booking.branch_id, debit: amt, description: `Catering ${payment.payment_type.toLowerCase()} (${payment.payment_method_code}) - ${payment.payment_reference}` },
        { accountId: counterAccId, branchId: booking.branch_id, credit: amt, description: `Catering payment - ${booking.booking_number}` },
      ];

  return postJournalEntry(client, {
    entryDate: formatDateYMD(payment.payment_date || new Date()),
    referenceNumber: payment.payment_reference,
    description: `Catering ${payment.payment_type} payment ${payment.payment_reference} (${booking.booking_number})`,
    sourceType: 'CATERING_PAYMENT',
    sourceId: payment.id,
    branchId: booking.branch_id,
    lines,
    userId,
  });
}

/**
 * Posts a final catering invoice, applying any prior Customer Advances (2200)
 * against the invoice total and recording any balance in Accounts Receivable (1100).
 */
async function postCateringInvoiceJournal(client, { invoice, booking, advancesApplied, userId }) {
  const advancesAccId = await getAccountIdByCode(client, '2200');
  const arAccId = await getAccountIdByCode(client, '1100');
  const incomeAccId = await getAccountIdByCode(client, '4020');
  const taxAccId = await getAccountIdByCode(client, '2100');

  const grandTotal = roundMoney(invoice.grand_total);
  const applied = Math.min(grandTotal, roundMoney(advancesApplied || 0));
  const receivable = roundMoney(grandTotal - applied);

  const lines = [];
  if (applied > 0) {
    lines.push({
      accountId: advancesAccId,
      branchId: booking.branch_id,
      debit: applied,
      description: `Customer advance applied - ${booking.booking_number}`,
    });
  }
  if (receivable > 0) {
    lines.push({
      accountId: arAccId,
      branchId: booking.branch_id,
      debit: receivable,
      description: `Catering receivable - ${invoice.invoice_number}`,
    });
  }

  const incomeTotal = roundMoney(Number(invoice.taxable_amount) + Number(invoice.extra_charges || 0));
  if (incomeTotal > 0) {
    lines.push({
      accountId: incomeAccId,
      branchId: booking.branch_id,
      credit: incomeTotal,
      description: `Catering revenue - ${invoice.invoice_number}`,
    });
  }
  if (Number(invoice.tax_amount) > 0) {
    lines.push({
      accountId: taxAccId,
      branchId: booking.branch_id,
      credit: roundMoney(invoice.tax_amount),
      description: `Output GST - ${invoice.invoice_number}`,
    });
  }

  return postJournalEntry(client, {
    entryDate: formatDateYMD(invoice.billed_at || new Date()),
    referenceNumber: invoice.invoice_number,
    description: `Catering Final Invoice ${invoice.invoice_number} (${booking.booking_number})`,
    sourceType: 'CATERING_INVOICE',
    sourceId: invoice.id,
    branchId: booking.branch_id,
    lines,
    userId,
  });
}

module.exports = {
  getAccountIdByCode,
  getPaymentAssetCode,
  normalizeAndValidateLines,
  postJournalEntry,
  reverseJournalBySource,
  reverseJournalEntryById,
  postPosBillJournal,
  postPosReturnJournal,
  postCateringPaymentJournal,
  postCateringInvoiceJournal,
};
