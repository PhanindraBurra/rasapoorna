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
      posCounterId: l.posCounterId || null,
      customerId: l.customerId || null,
      supplierId: l.supplierId || null,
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
        journal_entry_id, account_id, branch_id, pos_counter_id, customer_id, supplier_id,
        debit_amount, credit_amount, line_description
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
      `,
      [
        journalId,
        line.accountId,
        line.branchId || branchId,
        line.posCounterId || null,
        line.customerId || null,
        line.supplierId || null,
        line.debit,
        line.credit,
        line.description,
      ]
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
    posCounterId: l.pos_counter_id || null,
    customerId: l.customer_id || null,
    supplierId: l.supplier_id || null,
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
        journal_entry_id, account_id, branch_id, pos_counter_id, customer_id, supplier_id,
        debit_amount, credit_amount, line_description
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
      `,
      [revIns.rows[0].id, rl.accountId, rl.branchId, rl.posCounterId, rl.customerId, rl.supplierId, rl.debit, rl.credit, rl.description]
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

async function buildOutputTaxLines(client, { taxAmount, cgstAmount, sgstAmount, igstAmount, branchId, label, isDebit = false }) {
  const cgst = roundMoney(cgstAmount || 0);
  const sgst = roundMoney(sgstAmount || 0);
  const igst = roundMoney(igstAmount || 0);
  const total = roundMoney(taxAmount || 0);
  const lines = [];

  if (cgst > 0 || sgst > 0 || igst > 0) {
    if (cgst > 0) {
      lines.push({
        accountId: await getAccountIdByCode(client, '2101'),
        branchId,
        [isDebit ? 'debit' : 'credit']: cgst,
        description: `Output CGST - ${label}`,
      });
    }
    if (sgst > 0) {
      lines.push({
        accountId: await getAccountIdByCode(client, '2102'),
        branchId,
        [isDebit ? 'debit' : 'credit']: sgst,
        description: `Output SGST - ${label}`,
      });
    }
    if (igst > 0) {
      lines.push({
        accountId: await getAccountIdByCode(client, '2103'),
        branchId,
        [isDebit ? 'debit' : 'credit']: igst,
        description: `Output IGST - ${label}`,
      });
    }
  } else if (total > 0) {
    lines.push({
      accountId: await getAccountIdByCode(client, '2100'),
      branchId,
      [isDebit ? 'debit' : 'credit']: total,
      description: `Output GST - ${label}`,
    });
  }
  return lines;
}

/**
 * Posts a completed POS bill journal entry.
 * Routes CASH -> 1010 (tagged with posCounterId), CREDIT -> 1100 AR (tagged with customerId),
 * UPI/CARD/BANK -> 1020, and splits GST into 2101/2102/2103.
 */
async function postPosBillJournal(client, { invoice, payments, userId }) {
  const cashAccId = await getAccountIdByCode(client, '1010');
  const bankAccId = await getAccountIdByCode(client, '1020');
  const arAccId = await getAccountIdByCode(client, '1100');
  const salesAccId = await getAccountIdByCode(client, '4010');

  let cashDebit = 0;
  let bankDebit = 0;
  let creditDebit = 0;
  let remainingChangePaise = toPaise(invoice.change_amount || 0);

  for (const p of payments) {
    let amtPaise = toPaise(p.amount);
    const code = String(p.payment_method_code).toUpperCase();
    if (code === 'CASH') {
      const deducted = Math.min(amtPaise, remainingChangePaise);
      amtPaise -= deducted;
      remainingChangePaise -= deducted;
      cashDebit += amtPaise;
    } else if (code === 'CREDIT') {
      creditDebit += amtPaise;
    } else {
      bankDebit += amtPaise;
    }
  }

  const lines = [];
  if (cashDebit > 0) {
    lines.push({
      accountId: cashAccId,
      branchId: invoice.branch_id,
      posCounterId: invoice.pos_counter_id || null,
      debit: roundMoney(cashDebit / 100),
      description: `Cash receipt - ${invoice.invoice_number}`,
    });
  }
  if (bankDebit > 0) {
    lines.push({
      accountId: bankAccId,
      branchId: invoice.branch_id,
      posCounterId: invoice.pos_counter_id || null,
      debit: roundMoney(bankDebit / 100),
      description: `Digital payment receipt - ${invoice.invoice_number}`,
    });
  }
  if (creditDebit > 0) {
    lines.push({
      accountId: arAccId,
      branchId: invoice.branch_id,
      customerId: invoice.customer_id || null,
      debit: roundMoney(creditDebit / 100),
      description: `Credit sale receivable - ${invoice.invoice_number}`,
    });
  }

  const revenueAmt = roundMoney(Number(invoice.taxable_amount) + Number(invoice.extra_charges || 0));
  if (revenueAmt > 0) {
    lines.push({
      accountId: salesAccId,
      branchId: invoice.branch_id,
      posCounterId: invoice.pos_counter_id || null,
      credit: revenueAmt,
      description: `POS Sales - ${invoice.invoice_number}`,
    });
  }

  const taxLines = await buildOutputTaxLines(client, {
    taxAmount: invoice.tax_amount,
    cgstAmount: invoice.cgst_amount,
    sgstAmount: invoice.sgst_amount,
    igstAmount: invoice.igst_amount,
    branchId: invoice.branch_id,
    label: invoice.invoice_number,
    isDebit: false,
  });
  lines.push(...taxLines);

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
 * Posts a POS sales return / refund journal entry with CGST/SGST/IGST reversal.
 */
async function postPosReturnJournal(client, { salesReturn, invoiceNumber, userId }) {
  const refundAssetCode = getPaymentAssetCode(salesReturn.refund_payment_method_code);
  const refundAccId = await getAccountIdByCode(client, refundAssetCode);
  const salesAccId = await getAccountIdByCode(client, '4010');

  const lines = [];
  if (Number(salesReturn.subtotal) > 0) {
    lines.push({
      accountId: salesAccId,
      branchId: salesReturn.branch_id,
      posCounterId: salesReturn.pos_counter_id || null,
      debit: roundMoney(salesReturn.subtotal),
      description: `Sales return - ${salesReturn.return_number} (${invoiceNumber})`,
    });
  }
  const taxLines = await buildOutputTaxLines(client, {
    taxAmount: salesReturn.tax_amount,
    cgstAmount: salesReturn.cgst_amount,
    sgstAmount: salesReturn.sgst_amount,
    igstAmount: salesReturn.igst_amount,
    branchId: salesReturn.branch_id,
    label: salesReturn.return_number,
    isDebit: true,
  });
  lines.push(...taxLines);

  lines.push({
    accountId: refundAccId,
    branchId: salesReturn.branch_id,
    posCounterId: salesReturn.pos_counter_id || null,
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
        { accountId: counterAccId, branchId: booking.branch_id, customerId: booking.customer_id || null, debit: amt, description: `Catering refund - ${booking.booking_number}` },
        { accountId: assetAccId, branchId: booking.branch_id, credit: amt, description: `Refund payout (${payment.payment_method_code}) - ${payment.payment_reference}` },
      ]
    : [
        { accountId: assetAccId, branchId: booking.branch_id, debit: amt, description: `Catering ${payment.payment_type.toLowerCase()} (${payment.payment_method_code}) - ${payment.payment_reference}` },
        { accountId: counterAccId, branchId: booking.branch_id, customerId: booking.customer_id || null, credit: amt, description: `Catering payment - ${booking.booking_number}` },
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

  const grandTotal = roundMoney(invoice.grand_total);
  const applied = Math.min(grandTotal, roundMoney(advancesApplied || 0));
  const receivable = roundMoney(grandTotal - applied);

  const lines = [];
  if (applied > 0) {
    lines.push({
      accountId: advancesAccId,
      branchId: booking.branch_id,
      customerId: booking.customer_id || null,
      debit: applied,
      description: `Customer advance applied - ${booking.booking_number}`,
    });
  }
  if (receivable > 0) {
    lines.push({
      accountId: arAccId,
      branchId: booking.branch_id,
      customerId: booking.customer_id || null,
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
  const taxLines = await buildOutputTaxLines(client, {
    taxAmount: invoice.tax_amount,
    cgstAmount: invoice.cgst_amount,
    sgstAmount: invoice.sgst_amount,
    igstAmount: invoice.igst_amount,
    branchId: booking.branch_id,
    label: invoice.invoice_number,
    isDebit: false,
  });
  lines.push(...taxLines);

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

/**
 * Posts a customer AR collection payment (Dr Cash/Bank / Cr 1100 AR).
 */
async function postCustomerPaymentJournal(client, { payment, invoiceNumber, userId }) {
  const assetAccId = await getAccountIdByCode(client, getPaymentAssetCode(payment.payment_method_code));
  const arAccId = await getAccountIdByCode(client, '1100');
  const amt = roundMoney(payment.amount);

  return postJournalEntry(client, {
    entryDate: formatDateYMD(payment.payment_date || new Date()),
    referenceNumber: payment.payment_reference,
    description: `Customer AR collection ${payment.payment_reference} for ${invoiceNumber}`,
    sourceType: 'CUSTOMER_PAYMENT',
    sourceId: payment.id,
    branchId: payment.branch_id,
    lines: [
      {
        accountId: assetAccId,
        branchId: payment.branch_id,
        posCounterId: payment.pos_counter_id || null,
        debit: amt,
        description: `Collected (${payment.payment_method_code}) - ${invoiceNumber}`,
      },
      {
        accountId: arAccId,
        branchId: payment.branch_id,
        customerId: payment.customer_id,
        credit: amt,
        description: `AR settled - ${invoiceNumber}`,
      },
    ],
    userId,
  });
}

/**
 * Posts a Purchase Invoice journal entry with GST Input Tax Credit (ITC) split.
 * Eligible CGST/SGST/IGST post to 1301/1302/1303; ineligible tax capitalizes into Inventory (1200).
 */
async function postPurchaseJournal(client, { purchase, items = [], userId }) {
  const inventoryAccId = await getAccountIdByCode(client, '1200');
  const apAccId = await getAccountIdByCode(client, '2010');
  const cgstInAccId = await getAccountIdByCode(client, '1301');
  const sgstInAccId = await getAccountIdByCode(client, '1302');
  const igstInAccId = await getAccountIdByCode(client, '1303');

  let eligibleCgstPaise = 0;
  let eligibleSgstPaise = 0;
  let eligibleIgstPaise = 0;
  let capitalizedTaxPaise = 0;

  if (items.length > 0) {
    for (const it of items) {
      const cgstP = toPaise(it.cgst_amount || 0);
      const sgstP = toPaise(it.sgst_amount || 0);
      const igstP = toPaise(it.igst_amount || 0);
      const lineTaxP = cgstP + sgstP + igstP;
      const status = String(it.itc_eligibility || purchase.itc_eligibility || 'ELIGIBLE').toUpperCase();

      if (status === 'ELIGIBLE') {
        eligibleCgstPaise += cgstP;
        eligibleSgstPaise += sgstP;
        eligibleIgstPaise += igstP;
      } else if (status === 'PARTIALLY_ELIGIBLE' && lineTaxP > 0) {
        const eligP = Math.min(lineTaxP, toPaise(it.eligible_itc_amount || 0));
        const ratio = eligP / lineTaxP;
        const eCgst = Math.round(cgstP * ratio);
        const eSgst = Math.round(sgstP * ratio);
        const eIgst = eligP - eCgst - eSgst;
        eligibleCgstPaise += Math.max(0, eCgst);
        eligibleSgstPaise += Math.max(0, eSgst);
        eligibleIgstPaise += Math.max(0, eIgst);
        capitalizedTaxPaise += lineTaxP - eligP;
      } else {
        // INELIGIBLE or PENDING_REVIEW: capitalize into inventory cost until approved
        capitalizedTaxPaise += lineTaxP;
      }
    }
  } else {
    const status = String(purchase.itc_eligibility || 'ELIGIBLE').toUpperCase();
    if (status === 'ELIGIBLE') {
      eligibleCgstPaise = toPaise(purchase.cgst_amount || 0);
      eligibleSgstPaise = toPaise(purchase.sgst_amount || 0);
      eligibleIgstPaise = toPaise(purchase.igst_amount || 0);
    } else {
      capitalizedTaxPaise = toPaise(purchase.cgst_amount || 0) + toPaise(purchase.sgst_amount || 0) + toPaise(purchase.igst_amount || 0);
    }
  }

  const grandTotalPaise = toPaise(purchase.total_amount || 0);
  const invDebitPaise = grandTotalPaise - eligibleCgstPaise - eligibleSgstPaise - eligibleIgstPaise;

  const lines = [];
  if (invDebitPaise > 0) {
    lines.push({
      accountId: inventoryAccId,
      branchId: purchase.branch_id,
      debit: roundMoney(invDebitPaise / 100),
      description: `Purchase ${purchase.invoice_number} (Inventory/Cost${capitalizedTaxPaise > 0 ? ' incl. non-ITC tax' : ''})`,
    });
  }
  if (eligibleCgstPaise > 0) {
    lines.push({
      accountId: cgstInAccId,
      branchId: purchase.branch_id,
      debit: roundMoney(eligibleCgstPaise / 100),
      description: `Input CGST - ${purchase.invoice_number}`,
    });
  }
  if (eligibleSgstPaise > 0) {
    lines.push({
      accountId: sgstInAccId,
      branchId: purchase.branch_id,
      debit: roundMoney(eligibleSgstPaise / 100),
      description: `Input SGST - ${purchase.invoice_number}`,
    });
  }
  if (eligibleIgstPaise > 0) {
    lines.push({
      accountId: igstInAccId,
      branchId: purchase.branch_id,
      debit: roundMoney(eligibleIgstPaise / 100),
      description: `Input IGST - ${purchase.invoice_number}`,
    });
  }
  lines.push({
    accountId: apAccId,
    branchId: purchase.branch_id,
    credit: roundMoney(grandTotalPaise / 100),
    supplierId: purchase.supplier_id,
    description: `Accounts Payable - ${purchase.invoice_number}`,
  });

  const entry = await postJournalEntry(client, {
    entryDate: formatDateYMD(purchase.invoice_date || new Date()),
    referenceNumber: purchase.invoice_number,
    description: `Purchase Invoice ${purchase.invoice_number}`,
    sourceType: 'PURCHASE_INVOICE',
    sourceId: purchase.id,
    branchId: purchase.branch_id,
    lines,
    userId,
  });

  // Attach supplier_id on AP line for party ledger queries
  await client.query(
    `UPDATE journal_entry_lines SET supplier_id = $1 WHERE journal_entry_id = $2 AND account_id = $3 AND supplier_id IS NULL`,
    [purchase.supplier_id, entry.id, apAccId]
  );

  return entry;
}

/**
 * Posts an Opening Stock journal entry: Dr Inventory (1200) / Cr Opening Balance Equity (3030).
 */
async function postOpeningStockJournal(client, { doc, totalValue, userId }) {
  const amt = roundMoney(totalValue || 0);
  if (amt <= 0) return null;
  const inventoryAccId = await getAccountIdByCode(client, '1200');
  const equityAccId = await getAccountIdByCode(client, '3030');

  return postJournalEntry(client, {
    entryDate: formatDateYMD(doc.opening_date || new Date()),
    referenceNumber: doc.document_number,
    description: `Opening Stock ${doc.document_number}`,
    sourceType: 'OPENING_STOCK',
    sourceId: doc.id,
    branchId: doc.branch_id,
    lines: [
      { accountId: inventoryAccId, branchId: doc.branch_id, debit: amt, description: `Opening stock valuation - ${doc.document_number}` },
      { accountId: equityAccId, branchId: doc.branch_id, credit: amt, description: `Opening stock equity - ${doc.document_number}` },
    ],
    userId,
  });
}

/**
 * Posts a Stock Adjustment / Wastage write-off journal entry.
 * Negative impact (loss/wastage): Dr Wastage & Spoilage (5080) / Cr Inventory (1200).
 * Positive impact (found surplus): Dr Inventory (1200) / Cr Wastage & Spoilage (5080).
 */
async function postStockAdjustmentJournal(client, { adjustment, totalCostImpact, userId }) {
  const signedAmt = roundMoney(totalCostImpact || 0);
  if (signedAmt === 0) return null;
  const amt = Math.abs(signedAmt);
  const inventoryAccId = await getAccountIdByCode(client, '1200');
  const wastageAccId = await getAccountIdByCode(client, '5080');

  const lines =
    signedAmt < 0
      ? [
          { accountId: wastageAccId, branchId: adjustment.branch_id, debit: amt, description: `${adjustment.adjustment_type}: ${adjustment.reason}` },
          { accountId: inventoryAccId, branchId: adjustment.branch_id, credit: amt, description: `Inventory write-off - ${adjustment.adjustment_number}` },
        ]
      : [
          { accountId: inventoryAccId, branchId: adjustment.branch_id, debit: amt, description: `Inventory count surplus - ${adjustment.adjustment_number}` },
          { accountId: wastageAccId, branchId: adjustment.branch_id, credit: amt, description: `${adjustment.adjustment_type}: ${adjustment.reason}` },
        ];

  return postJournalEntry(client, {
    entryDate: formatDateYMD(adjustment.adjustment_date || new Date()),
    referenceNumber: adjustment.adjustment_number,
    description: `Stock Adjustment ${adjustment.adjustment_number} (${adjustment.adjustment_type})`,
    sourceType: 'STOCK_ADJUSTMENT',
    sourceId: adjustment.id,
    branchId: adjustment.branch_id,
    lines,
    userId,
  });
}

/**
 * Posts a configurable Production Batch valuation transfer journal entry:
 *   Dr Finished Goods Inventory (1201)
 *   Cr Raw Material Inventory   (1202)
 *   Cr Production Overhead Applied (5095) [only if capitaliseOverheads enabled]
 */
async function postProductionJournal(client, { batch, capitaliseOverheads = false, userId }) {
  const matCost = roundMoney(batch.actual_material_cost || 0);
  const extraCost = capitaliseOverheads
    ? roundMoney(Number(batch.labour_cost || 0) + Number(batch.overhead_cost || 0))
    : 0;
  const totalDebit = roundMoney(matCost + extraCost);
  if (totalDebit <= 0) return null;

  const fgAccId = await getAccountIdByCode(client, '1201');
  const rmAccId = await getAccountIdByCode(client, '1202');

  const lines = [
    {
      accountId: fgAccId,
      branchId: batch.branch_id,
      debit: totalDebit,
      description: `Finished goods output - ${batch.batch_number}`,
    },
  ];
  if (matCost > 0) {
    lines.push({
      accountId: rmAccId,
      branchId: batch.branch_id,
      credit: matCost,
      description: `Raw materials consumed - ${batch.batch_number}`,
    });
  }
  if (extraCost > 0) {
    const ohAccId = await getAccountIdByCode(client, '5095');
    lines.push({
      accountId: ohAccId,
      branchId: batch.branch_id,
      credit: extraCost,
      description: `Labour & overhead applied - ${batch.batch_number}`,
    });
  }

  return postJournalEntry(client, {
    entryDate: formatDateYMD(batch.mfg_date || new Date()),
    referenceNumber: batch.batch_number,
    description: `Production Batch ${batch.batch_number}`,
    sourceType: 'PRODUCTION_BATCH',
    sourceId: batch.id,
    branchId: batch.branch_id,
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
  postCustomerPaymentJournal,
  postPurchaseJournal,
  postOpeningStockJournal,
  postStockAdjustmentJournal,
  postProductionJournal,
};
