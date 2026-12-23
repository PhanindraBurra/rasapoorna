const express = require('express');
const gstService = require('./gst.service');
const { authenticate } = require('../../middleware/authMiddleware');
const { requirePermission } = require('../../middleware/rbacMiddleware');
const { sendSuccess } = require('../../utils/response');

const router = express.Router();
router.use(authenticate);

function sendCsv(res, filename, header, rows) {
  const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const csv = [header.join(','), ...rows.map((r) => r.map(esc).join(','))].join('\n');
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  return res.send(csv);
}

router.get('/dashboard', requirePermission('gst:view'), async (req, res, next) => {
  try {
    return sendSuccess(res, 200, 'GST dashboard loaded.', await gstService.getGstDashboard(req.user, req.query));
  } catch (err) { return next(err); }
});

router.get('/gstr1', requirePermission('gst:view'), async (req, res, next) => {
  try {
    const data = await gstService.getGstr1(req.user, req.query);
    const fmt = String(req.query.format || '').toLowerCase();
    if (fmt === 'json') {
      res.setHeader('Content-Type', 'application/json');
      res.setHeader('Content-Disposition', 'attachment; filename="gstr1-working-draft.json"');
      return res.send(JSON.stringify(data, null, 2));
    }
    if (fmt === 'csv') {
      const allInv = [
        ...data.b2b.map((r) => ['B2B', r.invoiceNumber, r.invoiceDate, r.branchName, r.customerName, r.customerGstin || '', r.placeOfSupply, r.supplyType, r.taxableValue.toFixed(2), r.cgst.toFixed(2), r.sgst.toFixed(2), r.igst.toFixed(2), r.invoiceValue.toFixed(2)]),
        ...data.b2cl.map((r) => ['B2CL', r.invoiceNumber, r.invoiceDate, r.branchName, r.customerName, '', r.placeOfSupply, r.supplyType, r.taxableValue.toFixed(2), r.cgst.toFixed(2), r.sgst.toFixed(2), r.igst.toFixed(2), r.invoiceValue.toFixed(2)]),
        ...data.b2cs.map((r) => ['B2CS', `${r.invoiceCount} invs`, '', '', 'Consolidated B2CS', '', r.placeOfSupply, r.supplyType, r.taxableValue.toFixed(2), r.cgst.toFixed(2), r.sgst.toFixed(2), r.igst.toFixed(2), r.invoiceValue.toFixed(2)]),
        ...data.nilExempt.map((r) => ['NIL_EXEMPT', r.invoiceNumber, r.invoiceDate, r.branchName, r.customerName, r.customerGstin || '', r.placeOfSupply, r.supplyType, r.taxableValue.toFixed(2), '0.00', '0.00', '0.00', r.invoiceValue.toFixed(2)]),
        ...data.creditNotes.map((r) => ['CREDIT_NOTE', r.returnNumber, r.returnDate, r.branchName, r.customerName, r.customerGstin || '', '', '', (-r.taxableValue).toFixed(2), (-r.cgst).toFixed(2), (-r.sgst).toFixed(2), (-r.igst).toFixed(2), (-r.creditValue).toFixed(2)]),
      ];
      return sendCsv(res, 'gstr1-working-draft.csv',
        ['Section', 'Invoice/Ref', 'Date', 'Branch', 'Customer', 'GSTIN', 'Place of Supply', 'Supply Type', 'Taxable Value', 'CGST', 'SGST', 'IGST', 'Invoice Value'],
        allInv
      );
    }
    return sendSuccess(res, 200, 'GSTR-1 working draft generated.', data);
  } catch (err) { return next(err); }
});

router.get('/gstr3b', requirePermission('gst:view'), async (req, res, next) => {
  try {
    const data = await gstService.getGstr3b(req.user, req.query);
    if (String(req.query.format || '').toLowerCase() === 'csv') {
      const o = data.outwardSupplies;
      const i = data.eligibleItc;
      const n = data.netTaxLiability;
      return sendCsv(res, 'gstr3b-working-draft.csv',
        ['Section', 'Taxable Value', 'IGST', 'CGST', 'SGST', 'Cess'],
        [
          ['3.1 Outward Taxable Supplies', o.taxableValue.toFixed(2), o.igst.toFixed(2), o.cgst.toFixed(2), o.sgst.toFixed(2), '0.00'],
          ['3.1 Nil/Exempt Supplies', o.nilExemptValue.toFixed(2), '0.00', '0.00', '0.00', '0.00'],
          ['4. Eligible ITC (from posted purchases)', '', i.igst.toFixed(2), i.cgst.toFixed(2), i.sgst.toFixed(2), '0.00'],
          ['6. Net Tax Payable', '', n.igst.toFixed(2), n.cgst.toFixed(2), n.sgst.toFixed(2), '0.00'],
        ]
      );
    }
    return sendSuccess(res, 200, 'GSTR-3B working draft generated.', data);
  } catch (err) { return next(err); }
});

router.get('/hsn-summary', requirePermission('gst:view'), async (req, res, next) => {
  try {
    const data = await gstService.getHsnSummary(req.user, req.query);
    if (String(req.query.format || '').toLowerCase() === 'csv') {
      return sendCsv(res, 'hsn-sac-summary.csv',
        ['HSN/SAC', 'Kind', 'Unit', 'GST Rate %', 'Qty', 'Taxable Value', 'IGST', 'CGST', 'SGST', 'Total Value'],
        data.rows.map((r) => [r.hsnSacCode, r.supplyKind, r.unit, r.gstRate, r.totalQty, r.taxableValue.toFixed(2), r.igst.toFixed(2), r.cgst.toFixed(2), r.sgst.toFixed(2), r.totalValue.toFixed(2)])
      );
    }
    return sendSuccess(res, 200, 'HSN/SAC summary generated.', data);
  } catch (err) { return next(err); }
});

router.get('/document-register', requirePermission('gst:view'), async (req, res, next) => {
  try {
    const data = await gstService.getDocumentRegister(req.user, req.query);
    if (String(req.query.format || '').toLowerCase() === 'csv') {
      return sendCsv(res, 'document-register.csv',
        ['Branch', 'Prefix', 'FY', 'Doc Type', 'First #', 'Last #', 'Issued', 'Cancelled', 'Gaps', 'Net Active'],
        data.rows.map((r) => [r.branchName, r.seriesPrefix, r.financialYear, r.docType, r.firstNumber, r.lastNumber, r.totalIssued, r.cancelledCount, r.gapCount, r.netActive])
      );
    }
    return sendSuccess(res, 200, 'Document register generated.', data);
  } catch (err) { return next(err); }
});

router.get('/analytics/branch-brand', requirePermission('gst:view'), async (req, res, next) => {
  try {
    const data = await gstService.getBranchBrandAnalytics(req.user, req.query);
    if (String(req.query.format || '').toLowerCase() === 'csv') {
      return sendCsv(res, 'analytics-branch-brand.csv',
        ['Branch', 'Brand', 'Qty', 'Gross Sales', 'Discount', 'Taxable', 'GST', 'Net Sales'],
        data.rows.map((r) => [r.branchName, r.brandName, r.totalQty, r.grossSales.toFixed(2), r.discountAmount.toFixed(2), r.taxableSales.toFixed(2), r.gstAmount.toFixed(2), r.netSales.toFixed(2)])
      );
    }
    return sendSuccess(res, 200, 'Branch x Brand analytics generated.', data);
  } catch (err) { return next(err); }
});

router.get('/analytics/branch-item', requirePermission('gst:view'), async (req, res, next) => {
  try {
    const data = await gstService.getBranchItemAnalytics(req.user, req.query);
    if (String(req.query.format || '').toLowerCase() === 'csv') {
      return sendCsv(res, 'analytics-branch-item.csv',
        ['Branch', 'SKU', 'Item', 'Qty', 'Gross Sales', 'Discount', 'Taxable', 'GST', 'Net Sales'],
        data.rows.map((r) => [r.branchName, r.sku, r.productName, r.totalQty, r.grossSales.toFixed(2), r.discountAmount.toFixed(2), r.taxableSales.toFixed(2), r.gstAmount.toFixed(2), r.netSales.toFixed(2)])
      );
    }
    return sendSuccess(res, 200, 'Branch x Item analytics generated.', data);
  } catch (err) { return next(err); }
});

router.get('/analytics/branch-payment-mode', requirePermission('gst:view'), async (req, res, next) => {
  try {
    const data = await gstService.getBranchPaymentModeAnalytics(req.user, req.query);
    if (String(req.query.format || '').toLowerCase() === 'csv') {
      return sendCsv(res, 'analytics-branch-payment-mode.csv',
        ['Branch', 'Cash', 'UPI', 'Card', 'Bank Transfer', 'Credit', 'Other', 'Total'],
        data.rows.map((r) => [r.branchName, r.CASH.toFixed(2), r.UPI.toFixed(2), r.CARD.toFixed(2), r.BANK_TRANSFER.toFixed(2), r.CREDIT.toFixed(2), r.OTHER.toFixed(2), r.total.toFixed(2)])
      );
    }
    return sendSuccess(res, 200, 'Branch x Payment Mode analytics generated.', data);
  } catch (err) { return next(err); }
});

module.exports = router;
