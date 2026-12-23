/**
 * GST Split Helper (CGST + SGST for INTRA_STATE, IGST for INTER_STATE).
 * Uses integer paise splitting so cgstAmount + sgstAmount === taxAmount always holds.
 */
const { roundMoney, toPaise, fromPaise } = require('./money');

const INDIAN_STATE_CODES = {
  '01': 'Jammu and Kashmir', '02': 'Himachal Pradesh', '03': 'Punjab', '04': 'Chandigarh',
  '05': 'Uttarakhand', '06': 'Haryana', '07': 'Delhi', '08': 'Rajasthan', '09': 'Uttar Pradesh',
  '10': 'Bihar', '11': 'Sikkim', '12': 'Arunachal Pradesh', '13': 'Nagaland', '14': 'Manipur',
  '15': 'Mizoram', '16': 'Tripura', '17': 'Meghalaya', '18': 'Assam', '19': 'West Bengal',
  '20': 'Jharkhand', '21': 'Odisha', '22': 'Chhattisgarh', '23': 'Madhya Pradesh', '24': 'Gujarat',
  '26': 'Dadra and Nagar Haveli and Daman and Diu', '27': 'Maharashtra', '28': 'Andhra Pradesh (Old)',
  '29': 'Karnataka', '30': 'Goa', '31': 'Lakshadweep', '32': 'Kerala', '33': 'Tamil Nadu',
  '34': 'Puducherry', '35': 'Andaman and Nicobar Islands', '36': 'Telangana', '37': 'Andhra Pradesh',
  '38': 'Ladakh',
};

const GSTIN_REGEX = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/;

function isValidGstin(gstin) {
  if (!gstin) return false;
  return GSTIN_REGEX.test(String(gstin).trim().toUpperCase());
}

function getStateCodeByName(stateName) {
  if (!stateName) return null;
  const clean = String(stateName).trim().toLowerCase();
  for (const [code, name] of Object.entries(INDIAN_STATE_CODES)) {
    if (name.toLowerCase() === clean) return code;
  }
  return null;
}

/**
 * Resolves INTRA_STATE vs INTER_STATE based on supplier state code vs
 * customer GSTIN prefix or explicit place-of-supply state.
 */
function resolveSupplyContext({ supplierStateCode, supplierStateName, placeOfSupply, placeOfSupplyCode, customerGstin, explicitSupplyType }) {
  const sCode = String(supplierStateCode || getStateCodeByName(supplierStateName) || '37').padStart(2, '0');
  const cleanGstin = customerGstin ? String(customerGstin).trim().toUpperCase() : '';
  let posCode = placeOfSupplyCode ? String(placeOfSupplyCode).trim().padStart(2, '0') : null;
  if (!posCode && cleanGstin.length >= 2 && /^[0-9]{2}/.test(cleanGstin)) {
    posCode = cleanGstin.slice(0, 2);
  }
  if (!posCode && placeOfSupply) {
    posCode = getStateCodeByName(placeOfSupply);
  }
  if (!posCode) posCode = sCode;

  const posName = INDIAN_STATE_CODES[posCode] || placeOfSupply || supplierStateName || 'Andhra Pradesh';

  let supplyType = 'INTRA_STATE';
  if (explicitSupplyType && ['INTRA_STATE', 'INTER_STATE'].includes(String(explicitSupplyType).toUpperCase())) {
    supplyType = String(explicitSupplyType).toUpperCase();
  } else {
    supplyType = posCode === sCode ? 'INTRA_STATE' : 'INTER_STATE';
  }

  return {
    supplierStateCode: sCode,
    placeOfSupplyCode: posCode,
    placeOfSupply: posName,
    supplyType,
  };
}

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
  INDIAN_STATE_CODES,
  GSTIN_REGEX,
  isValidGstin,
  getStateCodeByName,
  resolveSupplyContext,
  computeGstSplit,
};
