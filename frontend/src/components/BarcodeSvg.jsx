import { useEffect, useRef } from 'react';
import JsBarcode from 'jsbarcode';

/**
 * Crisp inline SVG Code-128 barcode renderer (never blurry raster images).
 */
export default function BarcodeSvg({
  value,
  format = 'CODE128',
  width = 1.4,
  height = 36,
  fontSize = 10,
  margin = 4,
  displayValue = true,
  className = '',
}) {
  const svgRef = useRef(null);

  useEffect(() => {
    if (!svgRef.current || !value) return;
    try {
      JsBarcode(svgRef.current, String(value), {
        format: format === 'EAN13' ? 'EAN13' : 'CODE128',
        width,
        height,
        fontSize,
        margin,
        displayValue,
        background: '#ffffff',
        lineColor: '#000000',
        fontOptions: 'bold',
        textMargin: 1,
      });
    } catch {
      // Fallback to CODE128 if a legacy value doesn't match EAN13 check digit
      try {
        JsBarcode(svgRef.current, String(value), {
          format: 'CODE128',
          width,
          height,
          fontSize,
          margin,
          displayValue,
          background: '#ffffff',
          lineColor: '#000000',
          textMargin: 1,
        });
      } catch {
        // leave empty
      }
    }
  }, [value, format, width, height, fontSize, margin, displayValue]);

  return <svg ref={svgRef} className={className} style={{ maxWidth: '100%', height: 'auto', display: 'block' }} />;
}
