'use client';
import { useEffect, useRef, useState } from 'react';

/** Camera QR scanner. Calls onResult with the 12-digit card number from a "JB:<number>" code. */
export default function Scanner({ onResult, onClose }) {
  const [err, setErr] = useState('');
  const cb = useRef(onResult);
  cb.current = onResult;
  useEffect(() => {
    let scanner;
    let done = false;
    let stopped = false;
    (async () => {
      try {
        const { Html5Qrcode } = await import('html5-qrcode');
        if (stopped) return;
        scanner = new Html5Qrcode('qr-reader');
        await scanner.start({ facingMode: 'environment' }, { fps: 10, qrbox: 240 }, (text) => {
          const m = /(\d{12})/.exec(text || '');
          if (m && !done) { done = true; cb.current(m[1]); }
        }, () => {});
      } catch (e) { setErr('Camera unavailable. Allow camera access, or type the card number.'); }
    })();
    return () => { stopped = true; if (scanner?.isScanning) scanner.stop().catch(() => {}); };
  }, []);
  return (
    <div className="stack">
      <div id="qr-reader" />
      {err && <p className="err">{err}</p>}
      <button type="button" className="btn ghost" onClick={onClose}>Cancel scan</button>
    </div>
  );
}
