const express = require('express');
const driversService = require('./drivers.service');
const transfersService = require('./transfers.service');
const { authenticate } = require('../../middleware/authMiddleware');
const { requirePermission } = require('../../middleware/rbacMiddleware');
const { sendSuccess } = require('../../utils/response');

const driversRouter = express.Router();
driversRouter.use(authenticate);

driversRouter.get('/', requirePermission('drivers:view'), async (req, res, next) => {
  try { return sendSuccess(res, 200, 'Drivers retrieved.', { drivers: await driversService.listDrivers(req.query) }); }
  catch (err) { return next(err); }
});
driversRouter.get('/:id', requirePermission('drivers:view'), async (req, res, next) => {
  try { return sendSuccess(res, 200, 'Driver retrieved.', await driversService.getDriverById(req.params.id)); }
  catch (err) { return next(err); }
});
driversRouter.post('/', requirePermission('drivers:manage'), async (req, res, next) => {
  try { return sendSuccess(res, 201, 'Driver added.', { driver: await driversService.createDriver(req.body, req.user, req.ip) }); }
  catch (err) { return next(err); }
});
driversRouter.put('/:id', requirePermission('drivers:manage'), async (req, res, next) => {
  try { return sendSuccess(res, 200, 'Driver updated.', { driver: await driversService.updateDriver(req.params.id, req.body, req.user, req.ip) }); }
  catch (err) { return next(err); }
});
driversRouter.patch('/:id/status', requirePermission('drivers:manage'), async (req, res, next) => {
  try { return sendSuccess(res, 200, 'Driver status updated.', { driver: await driversService.setDriverStatus(req.params.id, req.body.is_active, req.user, req.ip) }); }
  catch (err) { return next(err); }
});

const transfersRouter = express.Router();
transfersRouter.use(authenticate);

transfersRouter.get('/dashboard', requirePermission('transfers:view'), async (req, res, next) => {
  try { return sendSuccess(res, 200, 'Transfers dashboard retrieved.', await transfersService.getDashboard(req.user)); }
  catch (err) { return next(err); }
});
transfersRouter.get('/', requirePermission('transfers:view'), async (req, res, next) => {
  try { return sendSuccess(res, 200, 'Transfers retrieved.', { transfers: await transfersService.listTransfers(req.user, req.query) }); }
  catch (err) { return next(err); }
});
transfersRouter.post('/', requirePermission('transfers:create'), async (req, res, next) => {
  try { return sendSuccess(res, 201, 'Transfer draft created.', { transfer: await transfersService.createTransfer(req.body, req.user, req.ip) }); }
  catch (err) { return next(err); }
});
transfersRouter.get('/:id', requirePermission('transfers:view'), async (req, res, next) => {
  try { return sendSuccess(res, 200, 'Transfer retrieved.', { transfer: await transfersService.getTransferById(req.params.id, req.user) }); }
  catch (err) { return next(err); }
});
transfersRouter.post('/:id/prepare', requirePermission('transfers:create'), async (req, res, next) => {
  try { return sendSuccess(res, 200, 'Transfer ready for dispatch.', { transfer: await transfersService.prepareTransfer(req.params.id, req.user) }); }
  catch (err) { return next(err); }
});
transfersRouter.post('/:id/dispatch', requirePermission('transfers:dispatch'), async (req, res, next) => {
  try { return sendSuccess(res, 200, 'Transfer dispatched to In Transit.', { transfer: await transfersService.dispatchTransfer(req.params.id, req.body, req.user, req.ip) }); }
  catch (err) { return next(err); }
});
transfersRouter.post('/:id/receive', requirePermission('transfers:receive'), async (req, res, next) => {
  try { return sendSuccess(res, 200, 'Branch receipt recorded.', { transfer: await transfersService.receiveTransfer(req.params.id, req.body, req.user, req.ip) }); }
  catch (err) { return next(err); }
});
transfersRouter.post('/:id/cancel', requirePermission('transfers:cancel'), async (req, res, next) => {
  try { return sendSuccess(res, 200, 'Transfer cancelled.', { transfer: await transfersService.cancelTransfer(req.params.id, req.body.reason, req.user, req.ip) }); }
  catch (err) { return next(err); }
});
transfersRouter.get('/:id/challan', requirePermission('transfers:view'), async (req, res, next) => {
  try { return sendSuccess(res, 200, 'Delivery challan retrieved.', await transfersService.getChallan(req.params.id, req.user)); }
  catch (err) { return next(err); }
});
transfersRouter.post('/:id/challan/reprint', requirePermission('transfers:view'), async (req, res, next) => {
  try { return sendSuccess(res, 200, 'Challan print recorded.', { transfer: await transfersService.reprintChallan(req.params.id, req.user, req.ip) }); }
  catch (err) { return next(err); }
});
transfersRouter.get('/:id/events', requirePermission('transfers:view'), async (req, res, next) => {
  try {
    const t = await transfersService.getTransferById(req.params.id, req.user);
    return sendSuccess(res, 200, 'Transfer events retrieved.', { events: t.events });
  } catch (err) { return next(err); }
});

const reportsRouter = express.Router();
reportsRouter.use(authenticate);

reportsRouter.get('/vehicle-movements', requirePermission('transfers:view'), async (req, res, next) => {
  try {
    const rows = await transfersService.getVehicleMovementReport(req.query);
    if (String(req.query.format || '').toLowerCase() === 'csv') {
      const header = ['Trip Date', 'Transfer #', 'Challan #', 'Vehicle', 'Driver', 'From', 'To', 'Start KM', 'End KM', 'Distance KM', 'Status'];
      const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
      const csvRows = rows.map((r) => [
        r.tripDate || '', r.transferNumber, r.challanNumber || '', r.vehicleReg || '', r.driverName || '',
        r.sourceName, r.destinationName, r.odometerStartKm ?? '', r.odometerEndKm ?? '', r.distanceKm ?? '', r.status,
      ].map(esc).join(','));
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="vehicle-movement-log.csv"');
      return res.send([header.join(','), ...csvRows].join('\n'));
    }
    return sendSuccess(res, 200, 'Vehicle movement report retrieved.', { rows });
  } catch (err) { return next(err); }
});

reportsRouter.get('/stock-transfers', requirePermission('transfers:view'), async (req, res, next) => {
  try {
    const transfers = await transfersService.listTransfers(req.user, req.query);
    return sendSuccess(res, 200, 'Stock transfer report retrieved.', { transfers });
  } catch (err) { return next(err); }
});

module.exports = { driversRouter, transfersRouter, reportsRouter };
