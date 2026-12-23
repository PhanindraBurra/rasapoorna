/**
 * GST Split Helper (CGST + SGST for INTRA_STATE, IGST for INTER_STATE).
 * Uses integer paise splitting so cgstAmount + sgstAmount === taxAmount always holds.
 */
const { roundMoney, toPaise, fromPaise } = require('./money');

function computeGstSplit({ taxableAmount, taxPercent, supplyType = 'INTRA_STATE' }) {
  const cleanType = String(supplyType || 'INTRA_STATE').toUpperCase() === 'INTER_STATE'
    ? 'INTER_STATE'
    : 'INTRA_STATE';
  const rate = Number(taxPercent) || 0;
  const taxAmount = roundMoney((roundMoney(taxableAmount) * rate) / 100);

  if (cleanType === 'INTER_STATE') {
    return {
      supplyType: cleanType,
      taxAmount,
      cgstPercent: 0,
      sgstPercent: 0,
      igstPercent: rate,
      cgstAmount: 0,
      sgstAmount: 0,
      igstAmount: taxAmount,
    };
  }

  const totalPaise = toPaise(taxAmount);
  const cgstPaise = Math.floor(totalPaise / 2);
  const sgstPaise = totalPaise - cgstPaise;
  const halfRate = Math.round((rate / 2) * 100) / 100;

  return {
    supplyType: cleanType,
    taxAmount,
    cgstPercent: halfRate,
    sgstPercent: halfRate,
    igstPercent: 0,
    cgstAmount: roundMoney(fromPaise(cgstPaise)),
    sgstAmount: roundMoney(fromPaise(sgstPaise)),
    igstAmount: 0,
  };
}

module.exports = {
  computeGstSplit,
};
