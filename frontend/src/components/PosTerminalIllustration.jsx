/**
 * Pure coded HTML/SVG illustration of a modern RasaPOS touchscreen terminal
 * and compact thermal receipt printer (zero raster screenshots).
 */
export default function PosTerminalIllustration() {
  const items = [
    { name: 'Mysore Pak', price: '₹140', color: '#f5b942', bg: '#fff6de' },
    { name: 'Kaju Katli', price: '₹220', color: '#e6c896', bg: '#fbf6ec' },
    { name: 'Laddu Box', price: '₹180', color: '#f09436', bg: '#fff2e5' },
    { name: 'Pootharekulu', price: '₹160', color: '#9ec5ab', bg: '#eef7f1' },
    { name: 'Plum Cake', price: '₹190', color: '#d47c62', bg: '#fceee9' },
    { name: 'Filter Coffee', price: '₹60', color: '#8e6c56', bg: '#f5efea' },
  ];

  return (
    <div className="rp-device-scene" aria-hidden="true">
      {/* Subtle bokeh pendant lights in the soft airy backdrop */}
      <div className="rp-backdrop-light l1" />
      <div className="rp-backdrop-light l2" />
      <div className="rp-backdrop-light l3" />
      <div className="rp-counter-surface" />

      {/* Main tilted touchscreen POS monitor */}
      <div className="rp-pos-unit">
        <div className="rp-pos-bezel">
          <div className="rp-pos-screen">
            <div className="rp-pos-sidebar">
              <div className="rp-pos-sb-dot active" />
              <div className="rp-pos-sb-line" />
              <div className="rp-pos-sb-line" />
              <div className="rp-pos-sb-line" />
              <div className="rp-pos-sb-line short" />
            </div>
            <div className="rp-pos-main">
              <div className="rp-pos-topbar">
                <span className="rp-pos-brand-mini">RasaPOS</span>
                <span className="rp-pos-search-mini" />
              </div>
              <div className="rp-pos-grid">
                {items.map((it) => (
                  <div key={it.name} className="rp-pos-tile">
                    <div className="rp-pos-thumb" style={{ background: it.bg }}>
                      <div className="rp-pos-swatch" style={{ background: it.color }} />
                    </div>
                    <div className="rp-pos-tile-name">{it.name}</div>
                    <div className="rp-pos-tile-price">{it.price}</div>
                  </div>
                ))}
              </div>
              <div className="rp-pos-checkout">
                <div>
                  <div className="rp-pos-total-lbl">Total</div>
                  <div className="rp-pos-total-val">₹450.00</div>
                </div>
                <div className="rp-pos-bill-btn">Bill</div>
              </div>
            </div>
          </div>
        </div>
        <div className="rp-pos-neck" />
        <div className="rp-pos-base" />
      </div>

      {/* Compact Thermal Receipt Printer */}
      <div className="rp-printer-unit">
        <div className="rp-receipt-slip">
          <div className="rp-rcp-head">RASAPOORNA</div>
          <div className="rp-rcp-line" />
          <div className="rp-rcp-row"><span /><span className="sm" /></div>
          <div className="rp-rcp-row"><span /><span className="sm" /></div>
          <div className="rp-rcp-row"><span /><span className="sm" /></div>
          <div className="rp-rcp-line" />
          <div className="rp-rcp-total">₹450.00</div>
        </div>
        <div className="rp-printer-body">
          <div className="rp-printer-slot" />
          <div className="rp-printer-leds">
            <span className="led green" />
            <span className="led blue" />
          </div>
        </div>
      </div>
    </div>
  );
}
