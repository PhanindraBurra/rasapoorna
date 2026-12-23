const { query, withTransaction } = require('../../config/db');
const AppError = require('../../utils/errors');
const { roundMoney, toPaise, formatDateYMD } = require('../../utils/money');
const { nextSequenceNumber } = require('../../utils/sequences');
const { parsePositiveInt, normalizeString } = require('../../utils/validators');
const {
  normalizeAndValidateLines,
  postJournalEntry,
  reverseJournalEntryById,
  postCustomerPaymentJournal,
  getAccountIdByCode,
} = require('../../utils/accountingPoster');

function buildBranchDateFilter({ branchId, fromDate, toDate }, tableAlias = 'je', branchCol = 'branch_id', dateCol = 'entry_date') {
  const conds = [];
  const params = [];
  const qualifiedBranch = branchCol.includes('.') ? branchCol : `${tableAlias}.${branchCol}`;
  const qualifiedDate = dateCol.includes('.') || dateCol.includes('(') ? dateCol : `${tableAlias}.${dateCol}`;
  if (parsePositiveInt(branchId)) {
    params.push(parsePositiveInt(branchId));
    conds.push(`${qualifiedBranch} = $${params.length}`);
  }
  if (fromDate) {
    params.push(fromDate);
    conds.push(`${qualifiedDate} >= $${params.length}`);
  }
  if (toDate) {
    params.push(toDate);
    conds.push(`${qualifiedDate} <= $${params.length}`);
  }
  return { conds, params };
}

// ==================== Chart of Accounts ====================
async function listCategories() {
  const res = await query('SELECT * FROM account_categories ORDER BY id ASC');
  return res.rows;
}

async function listAccounts({ categoryCode, subtype, activeOnly = false } = {}) {
  const conds = [];
  const params = [];

  if (categoryCode) {
    params.push(String(categoryCode).toUpperCase());
    conds.push(`ac.category_code = $${params.length}`);
  }
  if (subtype) {
    params.push(String(subtype).toUpperCase());
    conds.push(`coa.account_subtype = $${params.length}`);
  }
  if (activeOnly) {
    conds.push('coa.is_active = TRUE');
  }

  const where = conds.length > 0 ? `WHERE ${conds.join(' AND ')}` : '';
  const res = await query(
    `
    SELECT
      coa.*,
      ac.category_code,
      ac.category_name,
      ac.normal_balance,
      p.account_name AS parent_account_name,
      COALESCE(SUM(CASE WHEN je.status IN ('POSTED','REVERSED') THEN jel.debit_amount ELSE 0 END), 0) AS total_debit,
      COALESCE(SUM(CASE WHEN je.status IN ('POSTED','REVERSED') THEN jel.credit_amount ELSE 0 END), 0) AS total_credit
    FROM chart_of_accounts coa
    JOIN account_categories ac ON ac.id = coa.category_id
    LEFT JOIN chart_of_accounts p ON p.id = coa.parent_account_id
    LEFT JOIN journal_entry_lines jel ON jel.account_id = coa.id
    LEFT JOIN journal_entries je ON je.id = jel.journal_entry_id
    ${where}
    GROUP BY coa.id, ac.category_code, ac.category_name, ac.normal_balance, p.account_name
    ORDER BY coa.account_code ASC
    `,
    params
  );

  return res.rows.map((r) => {
    const td = roundMoney(r.total_debit);
    const tc = roundMoney(r.total_credit);
    const balance = r.normal_balance === 'DEBIT' ? roundMoney(td - tc) : roundMoney(tc - td);
    return {
      id: r.id,
      accountCode: r.account_code,
      accountName: r.account_name,
      categoryId: r.category_id,
      categoryCode: r.category_code,
      categoryName: r.category_name,
      normalBalance: r.normal_balance,
      parentAccountId: r.parent_account_id,
      parentAccountName: r.parent_account_name,
      accountSubtype: r.account_subtype,
      isSystem: r.is_system,
      isActive: r.is_active,
      description: r.description,
      totalDebit: td,
      totalCredit: tc,
      balance,
    };
  });
}

async function getAccountById(id) {
  const accId = parsePositiveInt(id);
  if (!accId) throw new AppError(400, 'Invalid account ID.');

  const all = await listAccounts();
  const account = all.find((a) => a.id === accId);
  if (!account) throw new AppError(404, 'Account not found.');

  const ledgerRes = await query(
    `
    SELECT je.id AS journal_id, je.journal_number, je.entry_date, je.reference_number,
           je.description, je.source_type, je.status,
           jel.debit_amount, jel.credit_amount, jel.line_description,
           b.branch_name
    FROM journal_entry_lines jel
    JOIN journal_entries je ON je.id = jel.journal_entry_id
    LEFT JOIN branches b ON b.id = jel.branch_id
    WHERE jel.account_id = $1 AND je.status IN ('POSTED', 'REVERSED')
    ORDER BY je.entry_date DESC, jel.id DESC
    LIMIT 100
    `,
    [accId]
  );

  return {
    account,
    ledger: ledgerRes.rows.map((r) => ({
      journalId: r.journal_id,
      journalNumber: r.journal_number,
      entryDate: r.entry_date,
      referenceNumber: r.reference_number,
      description: r.line_description || r.description,
      sourceType: r.source_type,
      status: r.status,
      branchName: r.branch_name,
      debit: Number(r.debit_amount),
      credit: Number(r.credit_amount),
    })),
  };
}

async function createAccount(body) {
  const accountCode = normalizeString(body.account_code).toUpperCase();
  const accountName = normalizeString(body.account_name);
  const categoryId = parsePositiveInt(body.category_id);
  const parentId = parsePositiveInt(body.parent_account_id);
  const subtype = normalizeString(body.account_subtype || 'OTHER').toUpperCase();

  if (!accountCode || !accountName || !categoryId) {
    throw new AppError(400, 'Account code, name, and category are required.');
  }

  if (parentId) {
    const pRes = await query('SELECT category_id FROM chart_of_accounts WHERE id = $1', [parentId]);
    if (pRes.rows.length === 0) throw new AppError(400, 'Parent account not found.');
    if (pRes.rows[0].category_id !== categoryId) {
      throw new AppError(400, 'Parent account must belong to the same category.');
    }
  }

  const ins = await query(
    `
    INSERT INTO chart_of_accounts (account_code, account_name, category_id, parent_account_id, account_subtype, description, is_system, is_active)
    VALUES ($1, $2, $3, $4, $5, $6, FALSE, TRUE)
    RETURNING id
    `,
    [accountCode, accountName, categoryId, parentId, subtype, normalizeString(body.description) || null]
  );
  return (await getAccountById(ins.rows[0].id)).account;
}

async function updateAccount(id, body) {
  const accId = parsePositiveInt(id);
  const curRes = await query('SELECT * FROM chart_of_accounts WHERE id = $1', [accId]);
  if (curRes.rows.length === 0) throw new AppError(404, 'Account not found.');
  const cur = curRes.rows[0];

  await query(
    `
    UPDATE chart_of_accounts
    SET account_name = $1,
        description = $2,
        parent_account_id = $3
    WHERE id = $4
    `,
    [
      normalizeString(body.account_name) || cur.account_name,
      body.description !== undefined ? normalizeString(body.description) || null : cur.description,
      body.parent_account_id !== undefined ? parsePositiveInt(body.parent_account_id) : cur.parent_account_id,
      accId,
    ]
  );
  return (await getAccountById(accId)).account;
}

async function updateAccountStatus(id, isActive) {
  const accId = parsePositiveInt(id);
  if (typeof isActive !== 'boolean') throw new AppError(400, 'is_active must be boolean.');
  const curRes = await query('SELECT is_system FROM chart_of_accounts WHERE id = $1', [accId]);
  if (curRes.rows.length === 0) throw new AppError(404, 'Account not found.');
  if (curRes.rows[0].is_system && !isActive) {
    throw new AppError(400, 'System ledger accounts cannot be deactivated.');
  }
  await query('UPDATE chart_of_accounts SET is_active = $1 WHERE id = $2', [isActive, accId]);
  return (await getAccountById(accId)).account;
}

// ==================== Journal Entries ====================
async function getJournalByIdWithClient(exec, id) {
  const res = await exec(
    `
    SELECT je.*, b.branch_name, u.full_name AS created_by_name, p.full_name AS posted_by_name
    FROM journal_entries je
    LEFT JOIN branches b ON b.id = je.branch_id
    LEFT JOIN users u ON u.id = je.created_by
    LEFT JOIN users p ON p.id = je.posted_by
    WHERE je.id = $1
    `,
    [id]
  );
  if (res.rows.length === 0) return null;
  const je = res.rows[0];
  const linesRes = await exec(
    `
    SELECT jel.*, coa.account_code, coa.account_name, b.branch_name
    FROM journal_entry_lines jel
    JOIN chart_of_accounts coa ON coa.id = jel.account_id
    LEFT JOIN branches b ON b.id = jel.branch_id
    WHERE jel.journal_entry_id = $1
    ORDER BY jel.id ASC
    `,
    [je.id]
  );
  return {
    id: je.id,
    journalNumber: je.journal_number,
    entryDate: je.entry_date,
    referenceNumber: je.reference_number,
    description: je.description,
    sourceType: je.source_type,
    sourceId: je.source_id,
    branchId: je.branch_id,
    branchName: je.branch_name,
    status: je.status,
    reversedEntryId: je.reversed_entry_id,
    reversalReason: je.reversal_reason,
    totalDebit: Number(je.total_debit),
    totalCredit: Number(je.total_credit),
    createdByName: je.created_by_name,
    postedByName: je.posted_by_name,
    postedAt: je.posted_at,
    createdAt: je.created_at,
    lines: linesRes.rows.map((l) => ({
      id: l.id,
      accountId: l.account_id,
      accountCode: l.account_code,
      accountName: l.account_name,
      branchId: l.branch_id,
      branchName: l.branch_name,
      debit: Number(l.debit_amount),
      credit: Number(l.credit_amount),
      description: l.line_description,
    })),
  };
}

async function createJournal(body, user) {
  const description = normalizeString(body.description);
  const entryDate = normalizeString(body.entry_date) || formatDateYMD();
  const branchId = parsePositiveInt(body.branch_id);
  const postImmediately = Boolean(body.post_immediately);

  if (!description) throw new AppError(400, 'Journal description is required.');

  const rawLines = (Array.isArray(body.lines) ? body.lines : []).map((l) => ({
    accountId: parsePositiveInt(l.account_id),
    branchId: parsePositiveInt(l.branch_id) || branchId,
    debit: roundMoney(l.debit_amount ?? l.debit ?? 0),
    credit: roundMoney(l.credit_amount ?? l.credit ?? 0),
    description: normalizeString(l.description || l.line_description) || null,
  }));

  const validated = normalizeAndValidateLines(rawLines);

  return withTransaction(async (client) => {
    const journalNumber = await nextSequenceNumber(client, 'JOURNAL', 'JRN', 4);
    const status = postImmediately ? 'POSTED' : 'DRAFT';

    const ins = await client.query(
      `
      INSERT INTO journal_entries (
        journal_number, entry_date, reference_number, description,
        source_type, branch_id, status, total_debit, total_credit,
        posted_by, posted_at, created_by
      )
      VALUES ($1,$2,$3,$4,'MANUAL',$5,$6,$7,$8,$9,$10,$11)
      RETURNING id
      `,
      [
        journalNumber,
        entryDate,
        normalizeString(body.reference_number) || null,
        description,
        branchId,
        status,
        validated.totalDebit,
        validated.totalCredit,
        postImmediately ? user.id : null,
        postImmediately ? new Date() : null,
        user.id,
      ]
    );
    const journalId = ins.rows[0].id;

    for (const line of validated.lines) {
      await client.query(
        `
        INSERT INTO journal_entry_lines (journal_entry_id, account_id, branch_id, debit_amount, credit_amount, line_description)
        VALUES ($1,$2,$3,$4,$5,$6)
        `,
        [journalId, line.accountId, line.branchId, line.debit, line.credit, line.description]
      );
    }

    return getJournalByIdWithClient(client.query.bind(client), journalId);
  });
}

async function listJournals(filters = {}) {
  const { conds, params } = buildBranchDateFilter({
    branchId: filters.branch_id,
    fromDate: filters.from_date,
    toDate: filters.to_date,
  });
  if (filters.status) {
    params.push(String(filters.status).toUpperCase());
    conds.push(`je.status = $${params.length}`);
  }
  if (filters.source_type) {
    params.push(String(filters.source_type).toUpperCase());
    conds.push(`je.source_type = $${params.length}`);
  }
  const where = conds.length > 0 ? `WHERE ${conds.join(' AND ')}` : '';
  const res = await query(
    `
    SELECT je.*, b.branch_name, u.full_name AS created_by_name
    FROM journal_entries je
    LEFT JOIN branches b ON b.id = je.branch_id
    LEFT JOIN users u ON u.id = je.created_by
    ${where}
    ORDER BY je.entry_date DESC, je.id DESC
    LIMIT 100
    `,
    params
  );
  return res.rows.map((j) => ({
    id: j.id,
    journalNumber: j.journal_number,
    entryDate: j.entry_date,
    referenceNumber: j.reference_number,
    description: j.description,
    sourceType: j.source_type,
    branchName: j.branch_name,
    status: j.status,
    totalDebit: Number(j.total_debit),
    totalCredit: Number(j.total_credit),
    createdByName: j.created_by_name,
    postedAt: j.posted_at,
  }));
}

async function getJournalById(id) {
  const jId = parsePositiveInt(id);
  if (!jId) throw new AppError(400, 'Invalid journal ID.');
  const je = await getJournalByIdWithClient(query, jId);
  if (!je) throw new AppError(404, 'Journal entry not found.');
  return je;
}

async function postJournal(id, user) {
  const jId = parsePositiveInt(id);
  return withTransaction(async (client) => {
    const res = await client.query('SELECT * FROM journal_entries WHERE id = $1 FOR UPDATE', [jId]);
    if (res.rows.length === 0) throw new AppError(404, 'Journal entry not found.');
    const je = res.rows[0];
    if (je.status !== 'DRAFT') {
      throw new AppError(400, `Only DRAFT entries can be posted (current: ${je.status}).`);
    }

    const linesRes = await client.query('SELECT * FROM journal_entry_lines WHERE journal_entry_id = $1', [jId]);
    const validated = normalizeAndValidateLines(
      linesRes.rows.map((l) => ({
        accountId: l.account_id,
        branchId: l.branch_id,
        debit: l.debit_amount,
        credit: l.credit_amount,
        description: l.line_description,
      }))
    );

    await client.query(
      "UPDATE journal_entries SET status = 'POSTED', total_debit = $1, total_credit = $2, posted_by = $3, posted_at = NOW() WHERE id = $4",
      [validated.totalDebit, validated.totalCredit, user.id, jId]
    );

    return getJournalByIdWithClient(client.query.bind(client), jId);
  });
}

async function reverseJournal(id, reason, user) {
  const jId = parsePositiveInt(id);
  return withTransaction(async (client) => {
    await reverseJournalEntryById(client, { journalId: jId, reason: normalizeString(reason), userId: user.id });
    return getJournalByIdWithClient(client.query.bind(client), jId);
  });
}

// ==================== Expenses ====================
async function getExpenseByIdWithClient(exec, id) {
  const res = await exec(
    `
    SELECT e.*, coa.account_code, coa.account_name AS expense_account_name,
           b.branch_name, s.supplier_name, pm.method_name,
           u.full_name AS created_by_name, ap.full_name AS approved_by_name
    FROM expenses e
    JOIN chart_of_accounts coa ON coa.id = e.account_id
    JOIN branches b ON b.id = e.branch_id
    LEFT JOIN suppliers s ON s.id = e.supplier_id
    LEFT JOIN payment_methods pm ON pm.id = e.payment_method_id
    JOIN users u ON u.id = e.created_by
    LEFT JOIN users ap ON ap.id = e.approved_by
    WHERE e.id = $1
    `,
    [id]
  );
  if (res.rows.length === 0) return null;
  const e = res.rows[0];
  const histRes = await exec(
    `
    SELECT ea.*, u.full_name AS acted_by_name
    FROM expense_approvals ea
    JOIN users u ON u.id = ea.acted_by
    WHERE ea.expense_id = $1
    ORDER BY ea.created_at DESC
    `,
    [id]
  );
  return {
    id: e.id,
    expenseNumber: e.expense_number,
    expenseDate: e.expense_date,
    accountId: e.account_id,
    accountCode: e.account_code,
    expenseAccountName: e.expense_account_name,
    paymentAccountId: e.payment_account_id,
    paymentMethodId: e.payment_method_id,
    paymentMethodName: e.method_name,
    branchId: e.branch_id,
    branchName: e.branch_name,
    supplierId: e.supplier_id,
    supplierName: e.supplier_name,
    amount: Number(e.amount),
    taxAmount: Number(e.tax_amount),
    totalAmount: Number(e.total_amount),
    referenceNumber: e.reference_number,
    description: e.description,
    status: e.status,
    rejectionReason: e.rejection_reason,
    journalEntryId: e.journal_entry_id,
    createdById: e.created_by,
    createdByName: e.created_by_name,
    approvedByName: e.approved_by_name,
    approvedAt: e.approved_at,
    createdAt: e.created_at,
    approvals: histRes.rows,
  };
}

async function getExpenseById(id) {
  const expId = parsePositiveInt(id);
  if (!expId) throw new AppError(400, 'Invalid expense ID.');
  const exp = await getExpenseByIdWithClient(query, expId);
  if (!exp) throw new AppError(404, 'Expense not found.');
  return exp;
}

async function createExpense(body, user) {
  const accountId = parsePositiveInt(body.account_id);
  const branchId = parsePositiveInt(body.branch_id) || user.branchId;
  const amount = roundMoney(body.amount);
  const taxAmount = Math.max(0, roundMoney(body.tax_amount || 0));
  const description = normalizeString(body.description);

  if (!accountId || !branchId || amount <= 0 || !description) {
    throw new AppError(400, 'Expense account, branch, positive amount, and description are required.');
  }
  const totalAmount = roundMoney(amount + taxAmount);

  return withTransaction(async (client) => {
    const expNum = await nextSequenceNumber(client, 'EXPENSE', 'EXP', 4);
    const ins = await client.query(
      `
      INSERT INTO expenses (
        expense_number, expense_date, account_id, payment_account_id, payment_method_id,
        branch_id, supplier_id, amount, tax_amount, total_amount,
        reference_number, description, attachment_url, status, created_by
      )
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,'DRAFT',$14)
      RETURNING id
      `,
      [
        expNum,
        normalizeString(body.expense_date) || formatDateYMD(),
        accountId,
        parsePositiveInt(body.payment_account_id),
        parsePositiveInt(body.payment_method_id),
        branchId,
        parsePositiveInt(body.supplier_id),
        amount,
        taxAmount,
        totalAmount,
        normalizeString(body.reference_number) || null,
        description,
        normalizeString(body.attachment_url) || null,
        user.id,
      ]
    );
    return getExpenseByIdWithClient(client.query.bind(client), ins.rows[0].id);
  });
}

async function listExpenses(filters = {}) {
  const { conds, params } = buildBranchDateFilter(
    { branchId: filters.branch_id, fromDate: filters.from_date, toDate: filters.to_date },
    'e', 'branch_id', 'expense_date'
  );
  if (filters.status) {
    params.push(String(filters.status).toUpperCase());
    conds.push(`e.status = $${params.length}`);
  }
  const where = conds.length > 0 ? `WHERE ${conds.join(' AND ')}` : '';
  const res = await query(
    `
    SELECT e.*, coa.account_name AS expense_account_name, b.branch_name, u.full_name AS created_by_name
    FROM expenses e
    JOIN chart_of_accounts coa ON coa.id = e.account_id
    JOIN branches b ON b.id = e.branch_id
    JOIN users u ON u.id = e.created_by
    ${where}
    ORDER BY e.expense_date DESC, e.id DESC
    LIMIT 100
    `,
    params
  );
  return res.rows.map((e) => ({
    id: e.id,
    expenseNumber: e.expense_number,
    expenseDate: e.expense_date,
    expenseAccountName: e.expense_account_name,
    branchName: e.branch_name,
    amount: Number(e.amount),
    taxAmount: Number(e.tax_amount),
    totalAmount: Number(e.total_amount),
    description: e.description,
    status: e.status,
    createdByName: e.created_by_name,
  }));
}

async function updateExpense(id, body) {
  const expId = parsePositiveInt(id);
  const curRes = await query('SELECT * FROM expenses WHERE id = $1', [expId]);
  if (curRes.rows.length === 0) throw new AppError(404, 'Expense not found.');
  const cur = curRes.rows[0];
  if (!['DRAFT', 'REJECTED'].includes(cur.status)) {
    throw new AppError(400, 'Only DRAFT or REJECTED expenses can be edited.');
  }

  const amount = body.amount !== undefined ? roundMoney(body.amount) : Number(cur.amount);
  const taxAmount = body.tax_amount !== undefined ? Math.max(0, roundMoney(body.tax_amount)) : Number(cur.tax_amount);
  if (amount <= 0) throw new AppError(400, 'Expense amount must be greater than zero.');
  const totalAmount = roundMoney(amount + taxAmount);

  await query(
    `
    UPDATE expenses
    SET account_id = $1, branch_id = $2, amount = $3, tax_amount = $4, total_amount = $5,
        description = $6, reference_number = $7, expense_date = $8, status = 'DRAFT'
    WHERE id = $9
    `,
    [
      parsePositiveInt(body.account_id) || cur.account_id,
      parsePositiveInt(body.branch_id) || cur.branch_id,
      amount, taxAmount, totalAmount,
      normalizeString(body.description) || cur.description,
      body.reference_number !== undefined ? normalizeString(body.reference_number) || null : cur.reference_number,
      normalizeString(body.expense_date) || cur.expense_date,
      expId,
    ]
  );
  return getExpenseByIdWithClient(query, expId);
}

async function submitExpense(id, user) {
  const expId = parsePositiveInt(id);
  return withTransaction(async (client) => {
    const res = await client.query('SELECT * FROM expenses WHERE id = $1 FOR UPDATE', [expId]);
    if (res.rows.length === 0) throw new AppError(404, 'Expense not found.');
    if (!['DRAFT', 'REJECTED'].includes(res.rows[0].status)) {
      throw new AppError(400, 'Only DRAFT or REJECTED expenses can be submitted.');
    }
    await client.query("UPDATE expenses SET status = 'SUBMITTED', submitted_at = NOW() WHERE id = $1", [expId]);
    await client.query("INSERT INTO expense_approvals (expense_id, action, acted_by) VALUES ($1, 'SUBMITTED', $2)", [expId, user.id]);
    return getExpenseByIdWithClient(client.query.bind(client), expId);
  });
}

async function approveExpense(id, body, user) {
  const expId = parsePositiveInt(id);
  const markPaid = body.mark_paid !== false;

  return withTransaction(async (client) => {
    const res = await client.query('SELECT * FROM expenses WHERE id = $1 FOR UPDATE', [expId]);
    if (res.rows.length === 0) throw new AppError(404, 'Expense not found.');
    const exp = res.rows[0];
    if (exp.status !== 'SUBMITTED') {
      throw new AppError(400, 'Only SUBMITTED expenses can be approved.');
    }
    if (exp.created_by === user.id && user.role !== 'SUPER_ADMIN') {
      throw new AppError(403, 'You cannot approve your own submitted expense.');
    }

    let journalEntryId = exp.journal_entry_id;
    let nextStatus = 'APPROVED';

    if (markPaid) {
      const paymentAccountId = parsePositiveInt(body.payment_account_id) || exp.payment_account_id || (await getAccountIdByCode(client, '1010'));
      const lines = [
        { accountId: exp.account_id, branchId: exp.branch_id, debit: roundMoney(exp.amount), description: `Expense ${exp.expense_number}: ${exp.description}` },
      ];
      if (Number(exp.tax_amount) > 0) {
        const inputTaxId = await getAccountIdByCode(client, '1300');
        lines.push({ accountId: inputTaxId, branchId: exp.branch_id, debit: roundMoney(exp.tax_amount), description: `Input GST - ${exp.expense_number}` });
      }
      lines.push({
        accountId: paymentAccountId,
        branchId: exp.branch_id,
        credit: roundMoney(exp.total_amount),
        description: `Expense payout - ${exp.expense_number}`,
      });

      const posted = await postJournalEntry(client, {
        entryDate: formatDateYMD(exp.expense_date),
        referenceNumber: exp.expense_number,
        description: `Approved Expense ${exp.expense_number}`,
        sourceType: 'EXPENSE',
        sourceId: exp.id,
        branchId: exp.branch_id,
        lines,
        userId: user.id,
      });
      journalEntryId = posted.id;
      nextStatus = 'PAID';
    }

    await client.query(
      'UPDATE expenses SET status = $1, approved_by = $2, approved_at = NOW(), journal_entry_id = $3 WHERE id = $4',
      [nextStatus, user.id, journalEntryId, expId]
    );
    await client.query(
      'INSERT INTO expense_approvals (expense_id, action, notes, acted_by) VALUES ($1, $2, $3, $4)',
      [expId, 'APPROVED', normalizeString(body.notes) || null, user.id]
    );
    if (nextStatus === 'PAID') {
      await client.query("INSERT INTO expense_approvals (expense_id, action, notes, acted_by) VALUES ($1, 'PAID', 'Posted to ledger', $2)", [expId, user.id]);
    }
    return getExpenseByIdWithClient(client.query.bind(client), expId);
  });
}

async function rejectExpense(id, reason, user) {
  const expId = parsePositiveInt(id);
  const cleanReason = normalizeString(reason);
  if (!cleanReason) throw new AppError(400, 'Rejection reason is required.');

  return withTransaction(async (client) => {
    const res = await client.query('SELECT * FROM expenses WHERE id = $1 FOR UPDATE', [expId]);
    if (res.rows.length === 0) throw new AppError(404, 'Expense not found.');
    if (res.rows[0].status !== 'SUBMITTED') {
      throw new AppError(400, 'Only SUBMITTED expenses can be rejected.');
    }
    await client.query("UPDATE expenses SET status = 'REJECTED', rejection_reason = $1, approved_by = $2, approved_at = NOW() WHERE id = $3", [cleanReason, user.id, expId]);
    await client.query("INSERT INTO expense_approvals (expense_id, action, notes, acted_by) VALUES ($1, 'REJECTED', $2, $3)", [expId, cleanReason, user.id]);
    return getExpenseByIdWithClient(client.query.bind(client), expId);
  });
}

// ==================== Vouchers ====================
async function createPaymentVoucher(body, user) {
  const paidTo = normalizeString(body.paid_to);
  const debitAccountId = parsePositiveInt(body.debit_account_id);
  const creditAccountId = parsePositiveInt(body.credit_account_id);
  const paymentMethodId = parsePositiveInt(body.payment_method_id);
  const amount = roundMoney(body.amount);
  const voucherDate = normalizeString(body.voucher_date) || formatDateYMD();
  const branchId = parsePositiveInt(body.branch_id);

  if (!paidTo || !debitAccountId || !creditAccountId || !paymentMethodId || amount <= 0) {
    throw new AppError(400, 'Paid to, debit account, credit (cash/bank) account, payment method, and positive amount are required.');
  }

  return withTransaction(async (client) => {
    const voucherNumber = await nextSequenceNumber(client, 'PAY_VOUCHER', 'PV', 4);
    const ins = await client.query(
      `
      INSERT INTO payment_vouchers (
        voucher_number, voucher_date, paid_to, debit_account_id, credit_account_id,
        payment_method_id, branch_id, amount, reference_number, description,
        supplier_id, purchase_invoice_id, created_by
      )
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
      RETURNING *
      `,
      [
        voucherNumber, voucherDate, paidTo, debitAccountId, creditAccountId,
        paymentMethodId, branchId, amount,
        normalizeString(body.reference_number) || null,
        normalizeString(body.description) || `Payment to ${paidTo}`,
        parsePositiveInt(body.supplier_id),
        parsePositiveInt(body.purchase_invoice_id),
        user.id,
      ]
    );
    const pv = ins.rows[0];

    const je = await postJournalEntry(client, {
      entryDate: voucherDate,
      referenceNumber: voucherNumber,
      description: `Payment Voucher ${voucherNumber} - ${paidTo}`,
      sourceType: 'PAYMENT_VOUCHER',
      sourceId: pv.id,
      branchId,
      lines: [
        { accountId: debitAccountId, branchId, debit: amount, description: pv.description },
        { accountId: creditAccountId, branchId, credit: amount, description: `Paid to ${paidTo}` },
      ],
      userId: user.id,
    });

    await client.query('UPDATE payment_vouchers SET journal_entry_id = $1 WHERE id = $2', [je.id, pv.id]);
    return { ...pv, journal_entry_id: je.id, journal_number: je.journal_number };
  });
}

async function listPaymentVouchers() {
  const res = await query(`
    SELECT pv.*, da.account_name AS debit_account_name, ca.account_name AS credit_account_name,
           pm.method_name, b.branch_name
    FROM payment_vouchers pv
    JOIN chart_of_accounts da ON da.id = pv.debit_account_id
    JOIN chart_of_accounts ca ON ca.id = pv.credit_account_id
    JOIN payment_methods pm ON pm.id = pv.payment_method_id
    LEFT JOIN branches b ON b.id = pv.branch_id
    ORDER BY pv.voucher_date DESC, pv.id DESC
    LIMIT 100
  `);
  return res.rows;
}

async function createReceiptVoucher(body, user) {
  const receivedFrom = normalizeString(body.received_from);
  const debitAccountId = parsePositiveInt(body.debit_account_id);
  const creditAccountId = parsePositiveInt(body.credit_account_id);
  const paymentMethodId = parsePositiveInt(body.payment_method_id);
  const amount = roundMoney(body.amount);
  const voucherDate = normalizeString(body.voucher_date) || formatDateYMD();
  const branchId = parsePositiveInt(body.branch_id);

  if (!receivedFrom || !debitAccountId || !creditAccountId || !paymentMethodId || amount <= 0) {
    throw new AppError(400, 'Received from, debit (cash/bank) account, credit account, payment method, and positive amount are required.');
  }

  return withTransaction(async (client) => {
    const voucherNumber = await nextSequenceNumber(client, 'REC_VOUCHER', 'RV', 4);
    const ins = await client.query(
      `
      INSERT INTO receipt_vouchers (
        voucher_number, voucher_date, received_from, debit_account_id, credit_account_id,
        payment_method_id, branch_id, amount, reference_number, description,
        customer_id, invoice_id, created_by
      )
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
      RETURNING *
      `,
      [
        voucherNumber, voucherDate, receivedFrom, debitAccountId, creditAccountId,
        paymentMethodId, branchId, amount,
        normalizeString(body.reference_number) || null,
        normalizeString(body.description) || `Receipt from ${receivedFrom}`,
        parsePositiveInt(body.customer_id),
        parsePositiveInt(body.invoice_id),
        user.id,
      ]
    );
    const rv = ins.rows[0];

    const je = await postJournalEntry(client, {
      entryDate: voucherDate,
      referenceNumber: voucherNumber,
      description: `Receipt Voucher ${voucherNumber} - ${receivedFrom}`,
      sourceType: 'RECEIPT_VOUCHER',
      sourceId: rv.id,
      branchId,
      lines: [
        { accountId: debitAccountId, branchId, debit: amount, description: `Received from ${receivedFrom}` },
        { accountId: creditAccountId, branchId, credit: amount, description: rv.description },
      ],
      userId: user.id,
    });

    await client.query('UPDATE receipt_vouchers SET journal_entry_id = $1 WHERE id = $2', [je.id, rv.id]);
    return { ...rv, journal_entry_id: je.id, journal_number: je.journal_number };
  });
}

async function listReceiptVouchers() {
  const res = await query(`
    SELECT rv.*, da.account_name AS debit_account_name, ca.account_name AS credit_account_name,
           pm.method_name, b.branch_name
    FROM receipt_vouchers rv
    JOIN chart_of_accounts da ON da.id = rv.debit_account_id
    JOIN chart_of_accounts ca ON ca.id = rv.credit_account_id
    JOIN payment_methods pm ON pm.id = rv.payment_method_id
    LEFT JOIN branches b ON b.id = rv.branch_id
    ORDER BY rv.voucher_date DESC, rv.id DESC
    LIMIT 100
  `);
  return res.rows;
}

// ==================== Customer Receivables & Supplier Payables ====================
async function getCustomerOutstanding() {
  const res = await query(`
    SELECT
      si.id, si.invoice_number, si.source_type, si.billed_at,
      c.id AS customer_id, COALESCE(c.full_name, 'Walk-in Customer') AS customer_name, c.phone AS customer_phone,
      b.branch_name,
      si.grand_total AS invoice_amount,
      si.paid_amount,
      GREATEST(0, si.grand_total - si.paid_amount) AS balance_amount,
      si.payment_status
    FROM sales_invoices si
    LEFT JOIN customers c ON c.id = si.customer_id
    JOIN branches b ON b.id = si.branch_id
    WHERE si.status = 'COMPLETED'
      AND (si.grand_total - si.paid_amount) > 0.009
    ORDER BY si.billed_at ASC
  `);
  return res.rows.map((r) => ({
    id: r.id,
    invoiceNumber: r.invoice_number,
    sourceType: r.source_type,
    billedAt: r.billed_at,
    customerId: r.customer_id,
    customerName: r.customer_name,
    customerPhone: r.customer_phone,
    branchName: r.branch_name,
    invoiceAmount: Number(r.invoice_amount),
    paidAmount: Number(r.paid_amount),
    balanceAmount: Number(r.balance_amount),
    paymentStatus: r.payment_status,
  }));
}

async function getSupplierOutstanding() {
  const res = await query(`
    SELECT
      pi.id, pi.invoice_number, pi.invoice_date, pi.due_date,
      s.id AS supplier_id, s.supplier_name, s.phone AS supplier_phone,
      b.branch_name,
      pi.total_amount AS invoice_amount,
      pi.paid_amount,
      GREATEST(0, pi.total_amount - pi.paid_amount) AS balance_amount,
      pi.payment_status
    FROM purchase_invoices pi
    JOIN suppliers s ON s.id = pi.supplier_id
    JOIN branches b ON b.id = pi.branch_id
    ORDER BY pi.invoice_date ASC
  `);
  return res.rows.map((r) => ({
    id: r.id,
    invoiceNumber: r.invoice_number,
    invoiceDate: r.invoice_date,
    dueDate: r.due_date,
    supplierId: r.supplier_id,
    supplierName: r.supplier_name,
    supplierPhone: r.supplier_phone,
    branchName: r.branch_name,
    invoiceAmount: Number(r.invoice_amount),
    paidAmount: Number(r.paid_amount),
    balanceAmount: Number(r.balance_amount),
    paymentStatus: r.payment_status,
  }));
}

async function recordSupplierPayment(body, user) {
  const purchaseInvoiceId = parsePositiveInt(body.purchase_invoice_id);
  const amount = roundMoney(body.amount);
  const methodCode = normalizeString(body.payment_method_code || 'BANK_TRANSFER').toUpperCase();

  if (!purchaseInvoiceId || amount <= 0) {
    throw new AppError(400, 'Purchase invoice ID and positive amount are required.');
  }

  return withTransaction(async (client) => {
    const piRes = await client.query('SELECT * FROM purchase_invoices WHERE id = $1 FOR UPDATE', [purchaseInvoiceId]);
    if (piRes.rows.length === 0) throw new AppError(404, 'Purchase invoice not found.');
    const pi = piRes.rows[0];
    const balance = roundMoney(Number(pi.total_amount) - Number(pi.paid_amount));
    if (toPaise(amount) > toPaise(balance)) {
      throw new AppError(400, `Payment (${amount.toFixed(2)}) exceeds supplier balance (${balance.toFixed(2)}).`);
    }

    const pmRes = await client.query('SELECT * FROM payment_methods WHERE UPPER(method_code) = $1 AND is_active = TRUE', [methodCode]);
    if (pmRes.rows.length === 0) throw new AppError(400, 'Invalid payment method.');
    const pm = pmRes.rows[0];

    const payRef = await nextSequenceNumber(client, 'SUP_PAY', 'SPAY', 4);
    const ins = await client.query(
      `
      INSERT INTO supplier_payments (
        payment_reference, purchase_invoice_id, supplier_id,
        payment_method_id, payment_method_code, amount, reference_number, notes, paid_by
      )
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
      RETURNING *
      `,
      [payRef, pi.id, pi.supplier_id, pm.id, pm.method_code, amount, normalizeString(body.reference_number) || null, normalizeString(body.notes) || null, user.id]
    );
    const payment = ins.rows[0];

    const newPaid = roundMoney(Number(pi.paid_amount) + amount);
    const newStatus = toPaise(newPaid) >= toPaise(pi.total_amount) ? 'PAID' : 'PARTIALLY_PAID';
    await client.query('UPDATE purchase_invoices SET paid_amount = $1, payment_status = $2 WHERE id = $3', [newPaid, newStatus, pi.id]);

    // Auto-post balanced Supplier Payment journal entry
    const apId = await getAccountIdByCode(client, '2010');
    const payAssetCode = pm.method_code === 'CASH' ? '1010' : '1020';
    const assetId = await getAccountIdByCode(client, payAssetCode);
    await postJournalEntry(client, {
      entryDate: formatDateYMD(),
      referenceNumber: payRef,
      description: `Supplier payment ${payRef} for ${pi.invoice_number}`,
      sourceType: 'SUPPLIER_PAYMENT',
      sourceId: payment.id,
      branchId: pi.branch_id,
      lines: [
        { accountId: apId, branchId: pi.branch_id, debit: amount, description: `AP settled - ${pi.invoice_number}` },
        { accountId: assetId, branchId: pi.branch_id, credit: amount, description: `Paid via ${pm.method_code}` },
      ],
      userId: user.id,
    });

    return payment;
  });
}

// ==================== Bank Accounts & Reconciliations ====================
async function listBankAccounts() {
  const res = await query(`
    SELECT
      ba.*, coa.account_code, coa.account_name,
      COALESCE(SUM(CASE WHEN je.status IN ('POSTED','REVERSED') THEN jel.debit_amount - jel.credit_amount ELSE 0 END), 0) AS balance
    FROM bank_accounts ba
    JOIN chart_of_accounts coa ON coa.id = ba.account_id
    LEFT JOIN journal_entry_lines jel ON jel.account_id = ba.account_id
    LEFT JOIN journal_entries je ON je.id = jel.journal_entry_id
    GROUP BY ba.id, coa.account_code, coa.account_name
    ORDER BY ba.id ASC
  `);
  return res.rows.map((r) => ({
    id: r.id,
    accountId: r.account_id,
    accountCode: r.account_code,
    accountName: r.account_name,
    bankName: r.bank_name,
    accountNumberMasked: r.account_number_masked,
    ifscCode: r.ifsc_code,
    branchName: r.branch_name,
    balance: roundMoney(r.balance),
  }));
}

async function createBankReconciliation(body, user) {
  const bankAccountId = parsePositiveInt(body.bank_account_id);
  const startDate = normalizeString(body.statement_start_date);
  const endDate = normalizeString(body.statement_end_date);
  const openingBalance = roundMoney(body.opening_balance || 0);
  const closingBalance = roundMoney(body.closing_balance || 0);

  if (!bankAccountId || !startDate || !endDate) {
    throw new AppError(400, 'Bank account, start date, and end date are required.');
  }

  return withTransaction(async (client) => {
    const baRes = await client.query('SELECT * FROM bank_accounts WHERE id = $1', [bankAccountId]);
    if (baRes.rows.length === 0) throw new AppError(404, 'Bank account not found.');
    const ba = baRes.rows[0];

    const sysRes = await client.query(
      `
      SELECT COALESCE(SUM(jel.debit_amount - jel.credit_amount), 0) AS sys_bal
      FROM journal_entry_lines jel
      JOIN journal_entries je ON je.id = jel.journal_entry_id
      WHERE jel.account_id = $1 AND je.status IN ('POSTED','REVERSED') AND je.entry_date <= $2
      `,
      [ba.account_id, endDate]
    );
    const systemClosing = roundMoney(sysRes.rows[0].sys_bal);
    const diff = roundMoney(closingBalance - systemClosing);
    const status = toPaise(diff) === 0 ? 'RECONCILED' : 'IN_PROGRESS';
    const recNum = await nextSequenceNumber(client, 'BANK_REC', 'BREC', 4);

    const ins = await client.query(
      `
      INSERT INTO bank_reconciliations (
        reconciliation_number, bank_account_id, statement_start_date, statement_end_date,
        opening_balance, closing_balance, system_closing_balance, difference_amount,
        status, notes, reconciled_by, reconciled_at
      )
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
      RETURNING *
      `,
      [
        recNum, bankAccountId, startDate, endDate,
        openingBalance, closingBalance, systemClosing, diff,
        status, normalizeString(body.notes) || null, user.id,
        status === 'RECONCILED' ? new Date() : null,
      ]
    );
    return ins.rows[0];
  });
}

async function listBankReconciliations() {
  const res = await query(`
    SELECT br.*, ba.bank_name, ba.account_number_masked, u.full_name AS reconciled_by_name
    FROM bank_reconciliations br
    JOIN bank_accounts ba ON ba.id = br.bank_account_id
    JOIN users u ON u.id = br.reconciled_by
    ORDER BY br.created_at DESC
    LIMIT 50
  `);
  return res.rows;
}

// ==================== Reports (Strictly derived from Posted Journals) ====================
async function getTrialBalance({ fromDate, toDate, branchId } = {}) {
  const conds = ["je.status IN ('POSTED','REVERSED')"];
  const params = [];
  if (fromDate) { params.push(fromDate); conds.push(`je.entry_date >= $${params.length}`); }
  if (toDate) { params.push(toDate); conds.push(`je.entry_date <= $${params.length}`); }
  if (parsePositiveInt(branchId)) { params.push(parsePositiveInt(branchId)); conds.push(`jel.branch_id = $${params.length}`); }

  const res = await query(
    `
    SELECT
      coa.id, coa.account_code, coa.account_name, ac.category_code, ac.normal_balance,
      COALESCE(SUM(jel.debit_amount), 0) AS sum_debit,
      COALESCE(SUM(jel.credit_amount), 0) AS sum_credit
    FROM journal_entry_lines jel
    JOIN journal_entries je ON je.id = jel.journal_entry_id
    JOIN chart_of_accounts coa ON coa.id = jel.account_id
    JOIN account_categories ac ON ac.id = coa.category_id
    WHERE ${conds.join(' AND ')}
    GROUP BY coa.id, coa.account_code, coa.account_name, ac.category_code, ac.normal_balance
    HAVING COALESCE(SUM(jel.debit_amount), 0) > 0 OR COALESCE(SUM(jel.credit_amount), 0) > 0
    ORDER BY coa.account_code ASC
    `,
    params
  );

  let totalDebit = 0;
  let totalCredit = 0;
  const rows = res.rows.map((r) => {
    const net = roundMoney(Number(r.sum_debit) - Number(r.sum_credit));
    const debitBalance = net > 0 ? net : 0;
    const creditBalance = net < 0 ? Math.abs(net) : 0;
    totalDebit += debitBalance;
    totalCredit += creditBalance;
    return {
      accountId: r.id,
      accountCode: r.account_code,
      accountName: r.account_name,
      categoryCode: r.category_code,
      debitBalance,
      creditBalance,
    };
  });

  return {
    rows,
    totalDebit: roundMoney(totalDebit),
    totalCredit: roundMoney(totalCredit),
    isBalanced: toPaise(totalDebit) === toPaise(totalCredit),
  };
}

async function getProfitAndLoss({ fromDate, toDate, branchId } = {}) {
  const tb = await getTrialBalance({ fromDate, toDate, branchId });
  const income = [];
  const cogs = [];
  const operatingExpenses = [];

  for (const r of tb.rows) {
    if (r.categoryCode === 'INCOME') {
      income.push({ ...r, amount: roundMoney(r.creditBalance - r.debitBalance) });
    } else if (r.categoryCode === 'EXPENSE') {
      const amt = roundMoney(r.debitBalance - r.creditBalance);
      if (r.accountCode === '5010') cogs.push({ ...r, amount: amt });
      else operatingExpenses.push({ ...r, amount: amt });
    }
  }

  const totalIncome = roundMoney(income.reduce((s, r) => s + r.amount, 0));
  const totalCogs = roundMoney(cogs.reduce((s, r) => s + r.amount, 0));
  const grossProfit = roundMoney(totalIncome - totalCogs);
  const totalExpenses = roundMoney(operatingExpenses.reduce((s, r) => s + r.amount, 0));
  const netProfit = roundMoney(grossProfit - totalExpenses);

  return { income, cogs, operatingExpenses, totalIncome, totalCogs, grossProfit, totalExpenses, netProfit };
}

async function getBalanceSheet({ toDate, branchId } = {}) {
  const tb = await getTrialBalance({ toDate, branchId });
  const pnl = await getProfitAndLoss({ toDate, branchId });

  const assets = [];
  const liabilities = [];
  const equity = [];

  for (const r of tb.rows) {
    if (r.categoryCode === 'ASSET') assets.push({ ...r, amount: roundMoney(r.debitBalance - r.creditBalance) });
    else if (r.categoryCode === 'LIABILITY') liabilities.push({ ...r, amount: roundMoney(r.creditBalance - r.debitBalance) });
    else if (r.categoryCode === 'EQUITY') equity.push({ ...r, amount: roundMoney(r.creditBalance - r.debitBalance) });
  }

  if (pnl.netProfit !== 0) {
    equity.push({
      accountCode: 'NET',
      accountName: pnl.netProfit >= 0 ? 'Current Period Profit' : 'Current Period Loss',
      categoryCode: 'EQUITY',
      amount: pnl.netProfit,
    });
  }

  const totalAssets = roundMoney(assets.reduce((s, r) => s + r.amount, 0));
  const totalLiabilities = roundMoney(liabilities.reduce((s, r) => s + r.amount, 0));
  const totalEquity = roundMoney(equity.reduce((s, r) => s + r.amount, 0));
  const totalLiabilitiesAndEquity = roundMoney(totalLiabilities + totalEquity);

  return {
    assets, liabilities, equity,
    totalAssets, totalLiabilities, totalEquity, totalLiabilitiesAndEquity,
    isBalanced: toPaise(totalAssets) === toPaise(totalLiabilitiesAndEquity),
  };
}

async function getAccountBook(accountCode, { fromDate, toDate, branchId, posCounterId, cashierUserId } = {}) {
  const baseConds = ['coa.account_code = $1', "je.status IN ('POSTED','REVERSED')"];
  const baseParams = [accountCode];
  if (parsePositiveInt(branchId)) {
    baseParams.push(parsePositiveInt(branchId));
    baseConds.push(`jel.branch_id = $${baseParams.length}`);
  }
  if (parsePositiveInt(posCounterId)) {
    baseParams.push(parsePositiveInt(posCounterId));
    baseConds.push(`jel.pos_counter_id = $${baseParams.length}`);
  }
  if (parsePositiveInt(cashierUserId)) {
    baseParams.push(parsePositiveInt(cashierUserId));
    baseConds.push(`je.created_by = $${baseParams.length}`);
  }

  let openingBalance = 0;
  if (fromDate) {
    const openParams = [...baseParams, fromDate];
    const openRes = await query(
      `
      SELECT COALESCE(SUM(jel.debit_amount - jel.credit_amount), 0) AS opening
      FROM journal_entry_lines jel
      JOIN journal_entries je ON je.id = jel.journal_entry_id
      JOIN chart_of_accounts coa ON coa.id = jel.account_id
      WHERE ${baseConds.join(' AND ')} AND je.entry_date < $${openParams.length}
      `,
      openParams
    );
    openingBalance = roundMoney(openRes.rows[0].opening || 0);
  }

  const conds = [...baseConds];
  const params = [...baseParams];
  if (fromDate) { params.push(fromDate); conds.push(`je.entry_date >= $${params.length}`); }
  if (toDate) { params.push(toDate); conds.push(`je.entry_date <= $${params.length}`); }

  const res = await query(
    `
    SELECT je.entry_date, je.journal_number, je.reference_number, je.description, je.source_type,
           jel.line_description, jel.debit_amount, jel.credit_amount,
           b.branch_name, pc.counter_name, u.full_name AS created_by_name
    FROM journal_entry_lines jel
    JOIN journal_entries je ON je.id = jel.journal_entry_id
    JOIN chart_of_accounts coa ON coa.id = jel.account_id
    LEFT JOIN branches b ON b.id = jel.branch_id
    LEFT JOIN pos_counters pc ON pc.id = jel.pos_counter_id
    LEFT JOIN users u ON u.id = je.created_by
    WHERE ${conds.join(' AND ')}
    ORDER BY je.entry_date ASC, je.id ASC, jel.id ASC
    `,
    params
  );

  let running = openingBalance;
  const summary = {
    openingBalance,
    cashSales: 0,
    cashCollections: 0,
    cashExpenses: 0,
    cashTransfersIn: 0,
    cashTransfersOut: 0,
    cashRefunds: 0,
    totalIn: 0,
    totalOut: 0,
    closingBalance: openingBalance,
  };

  const entries = res.rows.map((r) => {
    const received = roundMoney(r.debit_amount);
    const paid = roundMoney(r.credit_amount);
    running = roundMoney(running + received - paid);
    summary.totalIn = roundMoney(summary.totalIn + received);
    summary.totalOut = roundMoney(summary.totalOut + paid);

    const st = String(r.source_type || '').toUpperCase();
    if (st === 'POS_BILL') summary.cashSales = roundMoney(summary.cashSales + received - paid);
    else if (st === 'CUSTOMER_PAYMENT' || st === 'CATERING_PAYMENT' || st === 'RECEIPT_VOUCHER') {
      summary.cashCollections = roundMoney(summary.cashCollections + received);
      summary.cashRefunds = roundMoney(summary.cashRefunds + paid);
    } else if (st === 'EXPENSE' || st === 'PAYMENT_VOUCHER' || st === 'SUPPLIER_PAYMENT') {
      summary.cashExpenses = roundMoney(summary.cashExpenses + paid);
    } else if (st === 'CONTRA_VOUCHER') {
      summary.cashTransfersIn = roundMoney(summary.cashTransfersIn + received);
      summary.cashTransfersOut = roundMoney(summary.cashTransfersOut + paid);
    } else if (st === 'POS_RETURN') {
      summary.cashRefunds = roundMoney(summary.cashRefunds + paid);
    }

    return {
      entryDate: r.entry_date,
      journalNumber: r.journal_number,
      referenceNumber: r.reference_number,
      sourceType: r.source_type,
      description: r.line_description || r.description,
      branchName: r.branch_name,
      counterName: r.counter_name,
      createdByName: r.created_by_name,
      received,
      paid,
      runningBalance: running,
    };
  });

  summary.closingBalance = running;
  return { openingBalance, entries, summary, closingBalance: running };
}

// ==================== Contra Vouchers (Cash <-> Bank / Bank <-> Bank) ====================
async function createContraVoucher(body, user) {
  const fromAccountId = parsePositiveInt(body.from_account_id);
  const toAccountId = parsePositiveInt(body.to_account_id);
  const amount = roundMoney(body.amount);
  const voucherDate = normalizeString(body.voucher_date) || formatDateYMD();
  const branchId = parsePositiveInt(body.branch_id) || user.branchId || null;
  const posCounterId = parsePositiveInt(body.pos_counter_id) || null;
  const narration = normalizeString(body.narration || body.description);
  const idempotencyKey = normalizeString(body.idempotency_key) || null;

  if (!fromAccountId || !toAccountId) {
    throw new AppError(400, 'Both transferring (From) and receiving (To) accounts are required.');
  }
  if (fromAccountId === toAccountId) {
    throw new AppError(400, 'From and To accounts cannot be the same.');
  }
  if (amount <= 0) {
    throw new AppError(400, 'Transfer amount must be greater than zero.');
  }
  if (!narration) {
    throw new AppError(400, 'Narration is required for a Contra Voucher.');
  }

  return withTransaction(async (client) => {
    if (idempotencyKey) {
      const dup = await client.query('SELECT * FROM contra_vouchers WHERE idempotency_key = $1', [idempotencyKey]);
      if (dup.rows.length > 0) return dup.rows[0];
    }

    const accRes = await client.query(
      'SELECT id, account_code, account_name, account_subtype, is_active FROM chart_of_accounts WHERE id = ANY($1::int[])',
      [[fromAccountId, toAccountId]]
    );
    const accMap = new Map(accRes.rows.map((a) => [a.id, a]));
    const fromAcc = accMap.get(fromAccountId);
    const toAcc = accMap.get(toAccountId);

    if (!fromAcc || !fromAcc.is_active || !toAcc || !toAcc.is_active) {
      throw new AppError(400, 'Selected accounts must exist and be active.');
    }
    const allowedSubtypes = new Set(['CASH', 'BANK']);
    if (!allowedSubtypes.has(fromAcc.account_subtype) || !allowedSubtypes.has(toAcc.account_subtype)) {
      throw new AppError(400, 'Contra Vouchers are allowed only between CASH and BANK accounts.');
    }

    const voucherNumber = await nextSequenceNumber(client, 'CONTRA_VOUCHER', 'CN', 4);
    const ins = await client.query(
      `
      INSERT INTO contra_vouchers (
        voucher_number, voucher_date, from_account_id, to_account_id,
        branch_id, pos_counter_id, amount, reference_number, narration,
        idempotency_key, status, created_by
      )
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'POSTED',$11)
      RETURNING *
      `,
      [
        voucherNumber, voucherDate, fromAccountId, toAccountId,
        branchId, posCounterId, amount,
        normalizeString(body.reference_number) || null, narration,
        idempotencyKey, user.id,
      ]
    );
    const cv = ins.rows[0];

    const je = await postJournalEntry(client, {
      entryDate: voucherDate,
      referenceNumber: voucherNumber,
      description: `Contra ${voucherNumber}: ${fromAcc.account_name} → ${toAcc.account_name}`,
      sourceType: 'CONTRA_VOUCHER',
      sourceId: cv.id,
      branchId,
      lines: [
        {
          accountId: toAccountId, branchId, posCounterId,
          debit: amount,
          description: `Received from ${fromAcc.account_name} (${narration})`,
        },
        {
          accountId: fromAccountId, branchId, posCounterId,
          credit: amount,
          description: `Transferred to ${toAcc.account_name} (${narration})`,
        },
      ],
      userId: user.id,
    });

    await client.query('UPDATE contra_vouchers SET journal_entry_id = $1 WHERE id = $2', [je.id, cv.id]);
    return {
      ...cv,
      journal_entry_id: je.id,
      journal_number: je.journal_number,
      from_account_name: fromAcc.account_name,
      to_account_name: toAcc.account_name,
    };
  });
}

async function listContraVouchers(filters = {}) {
  const conds = [];
  const params = [];
  if (parsePositiveInt(filters.branch_id)) { params.push(parsePositiveInt(filters.branch_id)); conds.push(`cv.branch_id = $${params.length}`); }
  if (filters.from_date) { params.push(filters.from_date); conds.push(`cv.voucher_date >= $${params.length}`); }
  if (filters.to_date) { params.push(filters.to_date); conds.push(`cv.voucher_date <= $${params.length}`); }
  const where = conds.length > 0 ? `WHERE ${conds.join(' AND ')}` : '';

  const res = await query(
    `
    SELECT cv.*, fa.account_code AS from_code, fa.account_name AS from_account_name,
           ta.account_code AS to_code, ta.account_name AS to_account_name,
           b.branch_name, pc.counter_name, u.full_name AS created_by_name,
           je.journal_number
    FROM contra_vouchers cv
    JOIN chart_of_accounts fa ON fa.id = cv.from_account_id
    JOIN chart_of_accounts ta ON ta.id = cv.to_account_id
    LEFT JOIN branches b ON b.id = cv.branch_id
    LEFT JOIN pos_counters pc ON pc.id = cv.pos_counter_id
    JOIN users u ON u.id = cv.created_by
    LEFT JOIN journal_entries je ON je.id = cv.journal_entry_id
    ${where}
    ORDER BY cv.voucher_date DESC, cv.id DESC
    LIMIT 100
    `,
    params
  );
  return res.rows.map((r) => ({
    id: r.id,
    voucherNumber: r.voucher_number,
    voucherDate: r.voucher_date,
    fromAccountId: r.from_account_id,
    fromAccountName: `${r.from_code} - ${r.from_account_name}`,
    toAccountId: r.to_account_id,
    toAccountName: `${r.to_code} - ${r.to_account_name}`,
    branchName: r.branch_name,
    counterName: r.counter_name,
    amount: Number(r.amount),
    referenceNumber: r.reference_number,
    narration: r.narration,
    status: r.status,
    journalNumber: r.journal_number,
    createdByName: r.created_by_name,
  }));
}

// ==================== Customer AR Payment Collection ====================
async function recordCustomerPayment(body, user) {
  const invoiceId = parsePositiveInt(body.invoice_id);
  const amount = roundMoney(body.amount);
  const methodCode = normalizeString(body.payment_method_code || 'CASH').toUpperCase();
  const idempotencyKey = normalizeString(body.idempotency_key) || null;
  const paymentDate = normalizeString(body.payment_date) || formatDateYMD();
  const posCounterId = parsePositiveInt(body.pos_counter_id) || user.posCounterId || null;

  if (!invoiceId || amount <= 0) {
    throw new AppError(400, 'Invoice ID and positive collection amount are required.');
  }
  if (methodCode === 'CREDIT') {
    throw new AppError(400, 'Cannot collect a receivable using CREDIT payment method.');
  }

  return withTransaction(async (client) => {
    if (idempotencyKey) {
      const dup = await client.query('SELECT * FROM customer_payments WHERE idempotency_key = $1', [idempotencyKey]);
      if (dup.rows.length > 0) return dup.rows[0];
    }

    const invRes = await client.query('SELECT * FROM sales_invoices WHERE id = $1 FOR UPDATE', [invoiceId]);
    if (invRes.rows.length === 0) throw new AppError(404, 'Invoice not found.');
    const inv = invRes.rows[0];
    if (inv.status !== 'COMPLETED') throw new AppError(400, 'Cannot collect payment against a non-completed invoice.');
    if (!inv.customer_id) throw new AppError(400, 'Invoice has no linked customer account.');

    const balance = roundMoney(Number(inv.grand_total) - Number(inv.paid_amount));
    if (balance <= 0.009) throw new AppError(400, 'This invoice is already fully paid.');
    if (toPaise(amount) > toPaise(balance)) {
      throw new AppError(400, `Collection (${amount.toFixed(2)}) exceeds customer balance (${balance.toFixed(2)}).`);
    }

    const pmRes = await client.query('SELECT * FROM payment_methods WHERE UPPER(method_code) = $1 AND is_active = TRUE', [methodCode]);
    if (pmRes.rows.length === 0) throw new AppError(400, `Invalid payment method: ${methodCode}`);
    const pm = pmRes.rows[0];

    const payRef = await nextSequenceNumber(client, 'CUST_PAY', 'CPY', 4);
    const ins = await client.query(
      `
      INSERT INTO customer_payments (
        payment_reference, invoice_id, customer_id, branch_id, pos_counter_id,
        payment_method_id, payment_method_code, amount, reference_number,
        payment_date, notes, idempotency_key, received_by
      )
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
      RETURNING *
      `,
      [
        payRef, inv.id, inv.customer_id, inv.branch_id, posCounterId,
        pm.id, pm.method_code, amount, normalizeString(body.reference_number) || null,
        paymentDate, normalizeString(body.notes) || null, idempotencyKey, user.id,
      ]
    );
    const payment = ins.rows[0];

    const newPaid = roundMoney(Number(inv.paid_amount) + amount);
    const newPayStatus = toPaise(newPaid) >= toPaise(inv.grand_total) ? 'PAID' : 'PARTIALLY_PAID';
    await client.query('UPDATE sales_invoices SET paid_amount = $1, payment_status = $2 WHERE id = $3', [newPaid, newPayStatus, inv.id]);

    const je = await postCustomerPaymentJournal(client, {
      payment,
      invoiceNumber: inv.invoice_number,
      userId: user.id,
    });
    await client.query('UPDATE customer_payments SET journal_entry_id = $1 WHERE id = $2', [je.id, payment.id]);

    return {
      ...payment,
      invoice_number: inv.invoice_number,
      new_paid_amount: newPaid,
      new_balance: roundMoney(Number(inv.grand_total) - newPaid),
      payment_status: newPayStatus,
      journal_number: je.journal_number,
    };
  });
}

// ==================== Day Book (All Posted Journal Lines) ====================
async function getDayBook({ fromDate, toDate, branchId, sourceType, accountId } = {}) {
  const conds = ["je.status IN ('POSTED','REVERSED')"];
  const params = [];
  if (fromDate) { params.push(fromDate); conds.push(`je.entry_date >= $${params.length}`); }
  if (toDate) { params.push(toDate); conds.push(`je.entry_date <= $${params.length}`); }
  if (parsePositiveInt(branchId)) { params.push(parsePositiveInt(branchId)); conds.push(`jel.branch_id = $${params.length}`); }
  if (sourceType) { params.push(String(sourceType).toUpperCase()); conds.push(`je.source_type = $${params.length}`); }
  if (parsePositiveInt(accountId)) { params.push(parsePositiveInt(accountId)); conds.push(`jel.account_id = $${params.length}`); }

  const res = await query(
    `
    SELECT je.id AS journal_id, je.journal_number, je.entry_date, je.reference_number,
           je.source_type, je.description, je.status,
           coa.account_code, coa.account_name,
           b.branch_name,
           jel.debit_amount, jel.credit_amount, jel.line_description
    FROM journal_entry_lines jel
    JOIN journal_entries je ON je.id = jel.journal_entry_id
    JOIN chart_of_accounts coa ON coa.id = jel.account_id
    LEFT JOIN branches b ON b.id = jel.branch_id
    WHERE ${conds.join(' AND ')}
    ORDER BY je.entry_date DESC, je.id DESC, jel.id ASC
    LIMIT 1000
    `,
    params
  );

  let totalDebit = 0;
  let totalCredit = 0;
  const rows = res.rows.map((r) => {
    const debit = roundMoney(r.debit_amount);
    const credit = roundMoney(r.credit_amount);
    totalDebit += debit;
    totalCredit += credit;
    return {
      journalId: r.journal_id,
      journalNumber: r.journal_number,
      entryDate: r.entry_date,
      referenceNumber: r.reference_number,
      sourceType: r.source_type,
      accountCode: r.account_code,
      accountName: r.account_name,
      branchName: r.branch_name,
      narration: r.line_description || r.description,
      debit,
      credit,
      status: r.status,
    };
  });

  return {
    rows,
    totalDebit: roundMoney(totalDebit),
    totalCredit: roundMoney(totalCredit),
    isBalanced: toPaise(totalDebit) === toPaise(totalCredit),
  };
}

// ==================== Customer Party Ledger (Reconciles with 1100 AR) ====================
async function getCustomerPartyLedger(customerId, { fromDate, toDate, branchId } = {}) {
  const custId = parsePositiveInt(customerId);
  if (!custId) throw new AppError(400, 'Valid customer ID is required.');

  const cRes = await query('SELECT * FROM customers WHERE id = $1', [custId]);
  if (cRes.rows.length === 0) throw new AppError(404, 'Customer not found.');
  const customer = cRes.rows[0];

  const baseConds = ["coa.account_code = '1100'", 'jel.customer_id = $1', "je.status IN ('POSTED','REVERSED')"];
  const baseParams = [custId];
  if (parsePositiveInt(branchId)) { baseParams.push(parsePositiveInt(branchId)); baseConds.push(`jel.branch_id = $${baseParams.length}`); }

  let openingBalance = 0;
  if (fromDate) {
    const oParams = [...baseParams, fromDate];
    const oRes = await query(
      `
      SELECT COALESCE(SUM(jel.debit_amount - jel.credit_amount), 0) AS opening
      FROM journal_entry_lines jel
      JOIN journal_entries je ON je.id = jel.journal_entry_id
      JOIN chart_of_accounts coa ON coa.id = jel.account_id
      WHERE ${baseConds.join(' AND ')} AND je.entry_date < $${oParams.length}
      `,
      oParams
    );
    openingBalance = roundMoney(oRes.rows[0].opening || 0);
  }

  const conds = [...baseConds];
  const params = [...baseParams];
  if (fromDate) { params.push(fromDate); conds.push(`je.entry_date >= $${params.length}`); }
  if (toDate) { params.push(toDate); conds.push(`je.entry_date <= $${params.length}`); }

  const res = await query(
    `
    SELECT je.entry_date, je.journal_number, je.reference_number, je.source_type,
           je.description, jel.line_description, jel.debit_amount, jel.credit_amount, b.branch_name
    FROM journal_entry_lines jel
    JOIN journal_entries je ON je.id = jel.journal_entry_id
    JOIN chart_of_accounts coa ON coa.id = jel.account_id
    LEFT JOIN branches b ON b.id = jel.branch_id
    WHERE ${conds.join(' AND ')}
    ORDER BY je.entry_date ASC, je.id ASC, jel.id ASC
    `,
    params
  );

  let running = openingBalance;
  let totalDebit = 0;
  let totalCredit = 0;
  const entries = res.rows.map((r) => {
    const debit = roundMoney(r.debit_amount);
    const credit = roundMoney(r.credit_amount);
    totalDebit += debit;
    totalCredit += credit;
    running = roundMoney(running + debit - credit);
    return {
      entryDate: r.entry_date,
      journalNumber: r.journal_number,
      referenceNumber: r.reference_number,
      sourceType: r.source_type,
      description: r.line_description || r.description,
      branchName: r.branch_name,
      debit,
      credit,
      runningBalance: running,
    };
  });

  // Also check total AR account balance for transparency
  const arRes = await query(
    `
    SELECT COALESCE(SUM(jel.debit_amount - jel.credit_amount), 0) AS ar_total
    FROM journal_entry_lines jel
    JOIN journal_entries je ON je.id = jel.journal_entry_id
    JOIN chart_of_accounts coa ON coa.id = jel.account_id
    WHERE coa.account_code = '1100' AND je.status IN ('POSTED','REVERSED')
    `
  );

  return {
    customer: {
      id: customer.id,
      customerCode: customer.customer_code,
      fullName: customer.full_name,
      phone: customer.phone,
      gstin: customer.gstin,
    },
    openingBalance,
    totalDebit: roundMoney(totalDebit),
    totalCredit: roundMoney(totalCredit),
    closingBalance: running,
    arControlBalance: roundMoney(arRes.rows[0].ar_total || 0),
    entries,
  };
}

async function getDashboard(filters = {}) {
  const pnl = await getProfitAndLoss(filters);
  const cashBook = await getAccountBook('1010', filters);
  const bankBook = await getAccountBook('1020', filters);

  const salesFilter = buildBranchDateFilter(filters, 'si', 'branch_id', 'DATE(si.billed_at)');
  const salesWhere = salesFilter.conds.length > 0 ? `WHERE ${salesFilter.conds.join(' AND ')}` : '';
  const salesRes = await query(
    `
    SELECT
      COALESCE(SUM(CASE WHEN si.status = 'COMPLETED' THEN si.grand_total ELSE 0 END), 0) AS total_sales,
      COALESCE(SUM(CASE WHEN si.status = 'COMPLETED' THEN GREATEST(0, si.grand_total - si.paid_amount) ELSE 0 END), 0) AS customer_receivables
    FROM sales_invoices si
    ${salesWhere}
    `,
    salesFilter.params
  );

  const purFilter = buildBranchDateFilter(filters, 'pi', 'branch_id', 'invoice_date');
  const purWhere = purFilter.conds.length > 0 ? `WHERE ${purFilter.conds.join(' AND ')}` : '';
  const purRes = await query(
    `
    SELECT
      COALESCE(SUM(pi.total_amount), 0) AS total_purchases,
      COALESCE(SUM(GREATEST(0, pi.total_amount - pi.paid_amount)), 0) AS supplier_payables
    FROM purchase_invoices pi
    ${purWhere}
    `,
    purFilter.params
  );

  const recentFilter = buildBranchDateFilter(filters, 'je', 'branch_id', 'entry_date');
  const recentWhere = recentFilter.conds.length > 0 ? `WHERE ${recentFilter.conds.join(' AND ')}` : '';
  const recentRes = await query(
    `
    SELECT je.id, je.journal_number, je.entry_date, je.description, je.source_type, je.status, je.total_debit, je.total_credit
    FROM journal_entries je
    ${recentWhere}
    ORDER BY je.created_at DESC
    LIMIT 8
    `,
    recentFilter.params
  );

  const brConds = ["b.branch_type = 'SALES'"];
  const brParams = [];
  if (parsePositiveInt(filters.branchId)) {
    brParams.push(parsePositiveInt(filters.branchId));
    brConds.push(`b.id = $${brParams.length}`);
  }
  const branchJoinDate = [];
  if (filters.fromDate) {
    brParams.push(filters.fromDate);
    branchJoinDate.push(`DATE(si.billed_at) >= $${brParams.length}`);
  }
  if (filters.toDate) {
    brParams.push(filters.toDate);
    branchJoinDate.push(`DATE(si.billed_at) <= $${brParams.length}`);
  }
  const branchJoinExtra = branchJoinDate.length > 0 ? `AND ${branchJoinDate.join(' AND ')}` : '';
  const branchRes = await query(
    `
    SELECT b.branch_name,
           COALESCE(SUM(CASE WHEN si.status = 'COMPLETED' THEN si.grand_total ELSE 0 END), 0) AS sales_total
    FROM branches b
    LEFT JOIN sales_invoices si ON si.branch_id = b.id ${branchJoinExtra}
    WHERE ${brConds.join(' AND ')}
    GROUP BY b.id, b.branch_name
    ORDER BY b.branch_name ASC
    `,
    brParams
  );

  return {
    totalIncome: pnl.totalIncome,
    totalExpenses: roundMoney(pnl.totalCogs + pnl.totalExpenses),
    netProfit: pnl.netProfit,
    totalSales: roundMoney(salesRes.rows[0].total_sales),
    totalPurchaseValue: roundMoney(purRes.rows[0].total_purchases),
    customerReceivables: roundMoney(salesRes.rows[0].customer_receivables),
    supplierPayables: roundMoney(purRes.rows[0].supplier_payables),
    cashBalance: cashBook.closingBalance,
    bankBalance: bankBook.closingBalance,
    branchSummary: branchRes.rows.map((r) => ({ branchName: r.branch_name, salesTotal: roundMoney(r.sales_total) })),
    recentTransactions: recentRes.rows.map((r) => ({
      id: r.id,
      journalNumber: r.journal_number,
      entryDate: r.entry_date,
      description: r.description,
      sourceType: r.source_type,
      status: r.status,
      amount: Number(r.total_debit),
    })),
  };
}

async function getSalesSummary({ fromDate, toDate, branchId } = {}) {
  const { conds, params } = buildBranchDateFilter({ branchId, fromDate, toDate }, 'si', 'branch_id', 'DATE(si.billed_at)');
  conds.push("si.status = 'COMPLETED'");
  const where = `WHERE ${conds.join(' AND ')}`;

  const byBranch = await query(
    `
    SELECT b.branch_name, si.source_type, COUNT(*)::int AS bill_count, COALESCE(SUM(si.grand_total), 0) AS total
    FROM sales_invoices si
    JOIN branches b ON b.id = si.branch_id
    ${where}
    GROUP BY b.branch_name, si.source_type
    ORDER BY b.branch_name ASC
    `,
    params
  );

  const byMethod = await query(
    `
    SELECT sp.payment_method_code, COALESCE(SUM(sp.amount), 0) AS total
    FROM sales_payments sp
    JOIN sales_invoices si ON si.id = sp.invoice_id
    ${where} AND sp.status = 'COMPLETED'
    GROUP BY sp.payment_method_code
    `,
    params
  );

  return {
    byBranchAndSource: byBranch.rows.map((r) => ({
      branchName: r.branch_name, sourceType: r.source_type, billCount: r.bill_count, total: roundMoney(r.total),
    })),
    byPaymentMethod: byMethod.rows.map((r) => ({
      methodCode: r.payment_method_code, total: roundMoney(r.total),
    })),
  };
}

module.exports = {
  listCategories,
  listAccounts,
  getAccountById,
  createAccount,
  updateAccount,
  updateAccountStatus,
  createJournal,
  listJournals,
  getJournalById,
  postJournal,
  reverseJournal,
  createExpense,
  listExpenses,
  getExpenseById,
  updateExpense,
  submitExpense,
  approveExpense,
  rejectExpense,
  createPaymentVoucher,
  listPaymentVouchers,
  createReceiptVoucher,
  listReceiptVouchers,
  createContraVoucher,
  listContraVouchers,
  recordCustomerPayment,
  getDayBook,
  getCustomerPartyLedger,
  getCustomerOutstanding,
  getSupplierOutstanding,
  recordSupplierPayment,
  listBankAccounts,
  createBankReconciliation,
  listBankReconciliations,
  getTrialBalance,
  getProfitAndLoss,
  getBalanceSheet,
  getAccountBook,
  getDashboard,
  getSalesSummary,
};
