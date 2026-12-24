import React, { useEffect, useRef, useState } from 'react';
import { BrowserMultiFormatReader } from '@zxing/browser';
import { BarcodeFormat, DecodeHintType } from '@zxing/library';

// Luhn algorithm to validate real 15-digit IMEI numbers
export function isValidImeiLuhn(numStr) {
  if (!/^\d{15}$/.test(numStr)) return false;
  let sum = 0;
  for (let i = 0; i < 15; i++) {
    let digit = Number(numStr[i]);
    if (i % 2 === 1) {
      digit *= 2;
      if (digit > 9) digit -= 9;
    }
    sum += digit;
  }
  return sum % 10 === 0;
}

// Extract the best 15-digit IMEI from raw barcode / QR text (even multi-line labels)
export function extractBestImei(rawText) {
  if (!rawText) return null;
  const cleaned = String(rawText).replace(/[\s\-_/]/g, '');
  const candidates = cleaned.match(/\d{15}/g) || [];
  // Priority 1: Passes Luhn checksum!
  for (const c of candidates) {
    if (isValidImeiLuhn(c)) return { value: c, verified: true };
  }
  // Priority 2: Standard 15-digit IMEI prefix
  for (const c of candidates) {
    if (/^(35|86|01|99|49)/.test(c)) return { value: c, verified: false };
  }
  if (candidates.length > 0) return { value: candidates[0], verified: false };
  return null;
}

function playSuccessBeep() {
  try {
    if (navigator.vibrate) navigator.vibrate([60, 40, 60]);
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.frequency.value = 1150;
    osc.type = 'sine';
    gain.gain.value = 0.12;
    osc.start();
    osc.stop(ctx.currentTime + 0.12);
  } catch (_) {}
}

export default function ImeiScanner({ title = 'مسح رقم الـ IMEI بالكاميرا', onDetected, onClose, allowAnyCode = false }) {
  const videoRef = useRef(null);
  const streamRef = useRef(null);
  const stoppedRef = useRef(false);
  const lastCandidateRef = useRef('');
  const [torchOn, setTorchOn] = useState(false);
  const [hasTorch, setHasTorch] = useState(false);
  const [error, setError] = useState('');
  const [statusMsg, setStatusMsg] = useState('وجّه الكاميرا نحو باركود الـ IMEI على العلبة');
  const [engineName, setEngineName] = useState('');
  const [manual, setManual] = useState('');
  const fileRef = useRef(null);

  const handleRawScan = (text) => {
    if (stoppedRef.current || !text) return;
    const imeiMatch = extractBestImei(text);
    if (imeiMatch && imeiMatch.verified) {
      stoppedRef.current = true;
      playSuccessBeep();
      onDetected(imeiMatch.value);
      return;
    }
    if (imeiMatch && !imeiMatch.verified) {
      // Require 2 consecutive matches for non-Luhn 15-digit codes to prevent misreads
      if (lastCandidateRef.current === imeiMatch.value) {
        stoppedRef.current = true;
        playSuccessBeep();
        onDetected(imeiMatch.value);
        return;
      }
      lastCandidateRef.current = imeiMatch.value;
      setStatusMsg(`تم رصد: ${imeiMatch.value} — ثبّت اليد للتأكيد`);
      return;
    }
    if (allowAnyCode && String(text).trim().length >= 4) {
      stoppedRef.current = true;
      playSuccessBeep();
      onDetected(String(text).trim());
    }
  };

  useEffect(() => {
    stoppedRef.current = false;
    let rafId = null;
    let zxingControls = null;

    async function start() {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: 'environment' },
            width: { ideal: 1920, min: 640 },
            height: { ideal: 1080, min: 480 }
          },
          audio: false
        });
        if (stoppedRef.current) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;

        const track = stream.getVideoTracks()[0];
        if (track && typeof track.getCapabilities === 'function') {
          const caps = track.getCapabilities() || {};
          if (caps.torch) setHasTorch(true);
          if (caps.focusMode && caps.focusMode.includes('continuous')) {
            track.applyConstraints({ advanced: [{ focusMode: 'continuous' }] }).catch(() => {});
          }
        }

        const video = videoRef.current;
        if (!video) return;
        video.srcObject = stream;
        await video.play();

        // Engine 1: Hardware-accelerated BarcodeDetector (fastest & sharpest on Android Chrome)
        if ('BarcodeDetector' in window) {
          try {
            const detector = new window.BarcodeDetector({
              formats: ['code_128', 'ean_13', 'code_39', 'itf', 'qr_code', 'data_matrix']
            });
            setEngineName('Native AI Scanner');
            const scanLoop = async () => {
              if (stoppedRef.current || !videoRef.current) return;
              try {
                if (videoRef.current.readyState >= 2) {
                  const codes = await detector.detect(videoRef.current);
                  for (const c of codes) {
                    if (c.rawValue) handleRawScan(c.rawValue);
                  }
                }
              } catch (_) {}
              rafId = requestAnimationFrame(scanLoop);
            };
            rafId = requestAnimationFrame(scanLoop);
            return;
          } catch (_) {
            // Fall through to ZXing
          }
        }

        // Engine 2: ZXing Multi-Format Reader (universal iOS Safari & desktop fallback)
        setEngineName('ZXing Multi-Format');
        const hints = new Map();
        hints.set(DecodeHintType.POSSIBLE_FORMATS, [
          BarcodeFormat.CODE_128,
          BarcodeFormat.EAN_13,
          BarcodeFormat.CODE_39,
          BarcodeFormat.ITF,
          BarcodeFormat.QR_CODE
        ]);
        hints.set(DecodeHintType.TRY_HARDER, true);
        const reader = new BrowserMultiFormatReader(hints, { delayBetweenScanAttempts: 120 });
        zxingControls = await reader.decodeFromStream(stream, video, (result) => {
          if (result && result.getText) handleRawScan(result.getText());
        });
      } catch (err) {
        setError('تعذر فتح الكاميرا — تأكد من السماح بصلاحية الكاميرا للموقع أو أدخل الرقم يدوياً');
      }
    }

    start();

    return () => {
      stoppedRef.current = true;
      if (rafId) cancelAnimationFrame(rafId);
      if (zxingControls && typeof zxingControls.stop === 'function') {
        try { zxingControls.stop(); } catch (_) {}
      }
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
      }
    };
  }, []);

  const toggleTorch = async () => {
    const track = streamRef.current?.getVideoTracks?.()[0];
    if (!track) return;
    try {
      const next = !torchOn;
      await track.applyConstraints({ advanced: [{ torch: next }] });
      setTorchOn(next);
    } catch (_) {}
  };

  const handlePhotoDecode = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setStatusMsg('جاري تحليل صورة الباركود...');
    const url = URL.createObjectURL(file);
    try {
      const img = await new Promise((res, rej) => {
        const el = new Image();
        el.onload = () => res(el);
        el.onerror = rej;
        el.src = url;
      });
      if ('BarcodeDetector' in window) {
        const det = new window.BarcodeDetector({
          formats: ['code_128', 'ean_13', 'code_39', 'itf', 'qr_code', 'data_matrix']
        });
        const codes = await det.detect(img);
        for (const c of codes) {
          const hit = extractBestImei(c.rawValue);
          if (hit) {
            playSuccessBeep();
            onDetected(hit.value);
            return;
          }
        }
      }
      const reader = new BrowserMultiFormatReader();
      const result = await reader.decodeFromImageUrl(url);
      if (result && result.getText) {
        const hit = extractBestImei(result.getText());
        playSuccessBeep();
        onDetected(hit ? hit.value : result.getText());
        return;
      }
      setStatusMsg('لم يتم العثور على باركود واضح في الصورة — جرّب تقريب الكاميرا أكثر');
    } catch (_) {
      setStatusMsg('لم يتم قراءة الباركود من الصورة — جرّب تصويره بإضاءة أوضح');
    } finally {
      URL.revokeObjectURL(url);
    }
  };

  return (
    <div className="fixed inset-0 z-[100] bg-slate-950 text-white flex flex-col">
      {/* Header */}
      <div className="flex items-center justify-between px-4 py-3 bg-slate-900/90 border-b border-white/10 pt-safe">
        <div>
          <h3 className="font-extrabold text-base">{title}</h3>
          {engineName && <span className="text-[11px] text-emerald-400 font-semibold">● {engineName} • فحص Luhn تلقائي</span>}
        </div>
        <button
          type="button"
          onClick={onClose}
          className="w-10 h-10 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center font-bold text-lg"
        >
          ✕
        </button>
      </div>

      {/* Camera Viewport */}
      <div className="relative flex-1 bg-black overflow-hidden flex items-center justify-center">
        <video
          ref={videoRef}
          playsInline
          muted
          autoPlay
          className="w-full h-full object-cover"
        />

        {/* Aiming Frame */}
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center px-6">
          <div className="w-full max-w-sm h-40 relative rounded-2xl border-2 border-emerald-400/90 shadow-[0_0_0_9999px_rgba(0,0,0,0.48)] overflow-hidden">
            <div className="absolute left-0 right-0 top-0 h-0.5 bg-gradient-to-r from-transparent via-emerald-400 to-transparent shadow-[0_0_12px_#34d399] animate-scan" />
            <div className="absolute top-0 left-0 w-6 h-6 border-t-4 border-l-4 border-emerald-400 rounded-tl-xl" />
            <div className="absolute top-0 right-0 w-6 h-6 border-t-4 border-r-4 border-emerald-400 rounded-tr-xl" />
            <div className="absolute bottom-0 left-0 w-6 h-6 border-b-4 border-l-4 border-emerald-400 rounded-bl-xl" />
            <div className="absolute bottom-0 right-0 w-6 h-6 border-b-4 border-r-4 border-emerald-400 rounded-br-xl" />
          </div>
          <p className="mt-5 text-sm font-bold text-center bg-black/65 px-4 py-1.5 rounded-full">
            {error || statusMsg}
          </p>
        </div>
      </div>

      {/* Controls Footer */}
      <div className="bg-slate-900 px-4 py-4 pb-safe space-y-3 border-t border-white/10">
        <div className="flex items-center gap-2">
          {hasTorch && (
            <button
              type="button"
              onClick={toggleTorch}
              className={`flex-1 py-2.5 rounded-xl font-bold text-sm flex items-center justify-center gap-2 ${
                torchOn ? 'bg-amber-400 text-slate-950' : 'bg-white/10 text-white'
              }`}
            >
              🔦 {torchOn ? 'إطفاء الفلاش' : 'تشغيل الفلاش'}
            </button>
          )}
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            className="flex-1 py-2.5 rounded-xl bg-blue-600 text-white font-bold text-sm flex items-center justify-center gap-2"
          >
            📷 قراءة من صورة مقربة
          </button>
          <input ref={fileRef} type="file" accept="image/*" capture="environment" className="hidden" onChange={handlePhotoDecode} />
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (manual.trim()) onDetected(manual.trim());
          }}
          className="flex gap-2"
        >
          <input
            type="text"
            inputMode="numeric"
            value={manual}
            onChange={(e) => setManual(e.target.value)}
            placeholder="أو اكتب الـ IMEI يدوياً (15 رقم)..."
            className="flex-1 rounded-xl bg-white/10 border border-white/20 px-3.5 py-2.5 text-white placeholder:text-slate-400 font-semibold"
            dir="ltr"
          />
          <button type="submit" className="px-4 py-2.5 rounded-xl bg-emerald-600 font-extrabold text-sm">
            تأكيد
          </button>
        </form>
      </div>
    </div>
  );
}
