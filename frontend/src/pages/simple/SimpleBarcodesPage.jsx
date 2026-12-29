import { useCallback, useEffect, useState } from 'react';
import { Barcode, Printer, CheckCircle2 } from 'lucide-react';
import AppLayout from '../../components/AppLayout';
import BarcodeSvg from '../../components/BarcodeSvg';
import ToastContainer from '../../components/Toast';
import { simpleService } from '../../services/simpleService';
import { formatDate } from '../../utils/validation';
import '../../styles/simple.css';

function qty(n) {
  return Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 });
}

function money(n) {
  return `₹${Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
}

export default function SimpleBarcodesPage() {
  const [items, setItems] = useState([]);
  const [selectedIds, setSelectedIds] = useState([]);
  const [labels, setLabels] = useState([]);
  const [printMode, setPrintMode] = useState('a4'); // a4 | thermal
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [fallbackNote, setFallbackNote] = useState(false);
  const [toasts, setToasts] = useState([]);

  const pushToast = useCallback((message, type = 'success') => {
    const id = Date.now() + Math.random();
    setToasts((p) => [...p, { id, message, type }]);
    setTimeout(() => setToasts((p) => p.filter((t) => t.id !== id)), 3500);
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await simpleService.getMadeFoodForBarcodes();
      setItems(res.data?.items || []);
      setFallbackNote(Boolean(res.data?.showingKitchenStockFallback));
    } catch (err) {
      pushToast(err.message || 'Could not load made food.', 'error');
    } finally {
      setLoading(false);
    }
  }, [pushToast]);

  useEffect(() => { load(); }, [load]);

  const toggleAll = (checked) => {
    setSelectedIds(checked ? items.map((i) => i.batchId) : []);
  };

  const toggleOne = (id) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const handleGenerate = async () => {
    if (selectedIds.length === 0) {
      pushToast('Please tick at least one item checkbox.', 'error');
      return;
    }
    setBusy(true);
    try {
      const res = await simpleService.generateBarcodes(selectedIds);
      setLabels(res.data?.labels || []);
      pushToast(res.message || 'Barcodes generated!');
      load();
    } catch (err) {
      pushToast(err.message || 'Could not generate barcodes.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handlePrint = () => {
    if (labels.length === 0) return;
    const styleId = 'sm-print-page-rule';
    let tag = document.getElementById(styleId);
    if (!tag) {
      tag = document.createElement('style');
      tag.id = styleId;
      document.head.appendChild(tag);
    }
    tag.textContent = printMode === 'thermal'
      ? '@media print { @page { size: 50mm 25mm; margin: 0; } }'
      : '@media print { @page { size: A4 portrait; margin: 8mm; } }';
    document.body.classList.add('printing-simple-labels');
    const cleanup = () => {
      document.body.classList.remove('printing-simple-labels');
      window.removeEventListener('afterprint', cleanup);
    };
    window.addEventListener('afterprint', cleanup);
    setTimeout(() => {
      window.print();
      setTimeout(cleanup, 1500);
    }, 100);
  };

  const allChecked = items.length > 0 && selectedIds.length === items.length;

  return (
    <AppLayout title="Barcodes">
      <div className="sm-hero">
        <div>
          <h1>Barcodes for Made Food</h1>
          <p>Tick the items you made, click Generate Barcode, and print clean stickers.</p>
        </div>
        <div className="sm-period-bar">
          <button
            type="button"
            className="btn btn-primary"
            style={{ background: '#FFFFFF', color: '#1756A9', fontWeight: 700 }}
            disabled={selectedIds.length === 0 || busy}
            onClick={handleGenerate}
          >
            <Barcode size={17} /> {busy ? 'Generating…' : `Generate Barcode (${selectedIds.length})`}
          </button>
        </div>
      </div>

      {fallbackNote && (
        <div className="alert alert-info" style={{ marginBottom: 14 }}>
          Showing available sweets stock. When you make a new item in <strong>Kitchen &amp; Stock</strong>, it appears at the top automatically!
        </div>
      )}

      {/* Checklist Table */}
      <div className="sm-card">
        <div className="sm-card-head">
          <h2><Barcode size={19} color="#2477D4" /> Made Food List</h2>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 600, fontSize: '0.9rem', cursor: 'pointer' }}>
            <input type="checkbox" checked={allChecked} onChange={(e) => toggleAll(e.target.checked)} style={{ width: 18, height: 18 }} />
            Select All
          </label>
        </div>
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th style={{ width: 48 }}>Pick</th>
                <th>Item Name</th>
                <th className="text-right">Quantity</th>
                <th className="text-right">Price</th>
                <th>Date Made</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td colSpan={6} className="empty-state">Loading…</td></tr>
              ) : items.length === 0 ? (
                <tr><td colSpan={6} className="empty-state">No made food items yet. Click <strong>Kitchen &amp; Stock → + Make Sweets</strong> first!</td></tr>
              ) : items.map((it) => (
                <tr key={it.batchId} className="sm-shop-row" onClick={() => toggleOne(it.batchId)}>
                  <td onClick={(e) => e.stopPropagation()}>
                    <input
                      type="checkbox"
                      checked={selectedIds.includes(it.batchId)}
                      onChange={() => toggleOne(it.batchId)}
                      style={{ width: 18, height: 18, cursor: 'pointer' }}
                    />
                  </td>
                  <td><strong>{it.itemName}</strong><div className="user-cell-sub">{it.brandName}</div></td>
                  <td className="text-right sm-num-big">{qty(it.qty)} {it.unit}</td>
                  <td className="text-right money">{money(it.price)}</td>
                  <td>{formatDate(it.mfgDate)}</td>
                  <td>
                    {it.hasBarcode ? (
                      <span className="badge badge-success" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                        <CheckCircle2 size={13} /> Ready
                      </span>
                    ) : (
                      <span className="badge badge-warning">Not Generated</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Simple Printable Labels Preview */}
      {labels.length > 0 && (
        <div className="sm-card sm-print-area">
          <div className="sm-card-head no-print">
            <h2>Ready Labels ({labels.length})</h2>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button type="button" className={`btn btn-sm ${printMode === 'a4' ? 'btn-primary' : 'btn-secondary'}`} onClick={() => setPrintMode('a4')}>
                A4 Sheet
              </button>
              <button type="button" className={`btn btn-sm ${printMode === 'thermal' ? 'btn-primary' : 'btn-secondary'}`} onClick={() => setPrintMode('thermal')}>
                Sticker Roll (50×25)
              </button>
              <button type="button" className="btn btn-primary btn-sm" onClick={handlePrint}>
                <Printer size={15} /> Print Labels
              </button>
            </div>
          </div>
          <div style={{ padding: 18 }}>
            <div className={`sm-label-grid ${printMode}`}>
              {labels.map((lbl, idx) => (
                <div key={`${lbl.barcodeValue}-${idx}`} className="sm-label-card">
                  <div className="sm-lbl-item">{lbl.itemName}</div>
                  <div className="sm-lbl-meta">Qty: {qty(lbl.qty)} {lbl.unit} · {money(lbl.price)}</div>
                  <BarcodeSvg value={lbl.barcodeValue} height={printMode === 'thermal' ? 30 : 44} width={1.5} displayValue />
                  {lbl.mfgDate && <div className="sm-lbl-date">Made: {formatDate(lbl.mfgDate)}</div>}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      <ToastContainer toasts={toasts} />
    </AppLayout>
  );
}
