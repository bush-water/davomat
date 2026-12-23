'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { adminApi } from '@/lib/admin';
import { sha256Words } from '@/lib/sha256';

export interface RobotProof { challenge: string; nonce: string }

// Bitta tanaffussiz hisoblanadigan urinishlar soni (sahifa qotib qolmasligi uchun)
const BATCH = 20000;

// Backend bergan topshiriq: sha256(salt + nonce) boshi `difficulty` ta "0" bo'ladigan nonce
async function solve(salt: string, difficulty: number, cancelled: () => boolean) {
  const shift = 32 - difficulty * 4;
  for (let n = 0; ; n += BATCH) {
    for (let i = n; i < n + BATCH; i++) {
      if ((sha256Words(salt + i)[0] >>> shift) === 0) return String(i);
    }
    await new Promise((r) => setTimeout(r, 0));
    if (cancelled()) return null;
  }
}

const ShieldIcon = () => (
  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" /><polyline points="9 12 11 14 15 10" />
  </svg>
);

// "Robot emasman" vidjeti: ochilishi bilan o'zi tekshiradi.
// Qayta boshlash uchun ota komponent `key` ni o'zgartiradi.
export default function RobotCheck({ onProof }: { onProof: (proof: RobotProof | null) => void }) {
  const [state, setState] = useState<'checking' | 'ok' | 'error'>('checking');
  const onProofRef = useRef(onProof);
  onProofRef.current = onProof;
  const run = useRef(0);

  const start = useCallback(async () => {
    const id = ++run.current;
    const cancelled = () => id !== run.current;
    setState('checking');
    onProofRef.current(null);
    try {
      const startedAt = Date.now();
      const { challenge, salt, difficulty } = await adminApi<{ challenge: string; salt: string; difficulty: number }>('/challenge');
      const nonce = await solve(salt, difficulty, cancelled);
      // Juda tez bo'lsa ham aylanish ko'rinib tursin
      await new Promise((r) => setTimeout(r, Math.max(0, 700 - (Date.now() - startedAt))));
      if (nonce === null || cancelled()) return;
      setState('ok');
      onProofRef.current({ challenge, nonce });
    } catch {
      if (!cancelled()) setState('error');
    }
  }, []);

  useEffect(() => {
    start();
    return () => { run.current++; };
  }, [start]);

  return (
    <div className="robot-check" aria-live="polite">
      <div className="robot-check-status">
        {state === 'checking' && <><span className="robot-check-spinner" /> Tekshirilmoqda...</>}
        {state === 'ok' && <><span className="robot-check-ok">✓</span> Muvaffaqiyatli.</>}
        {state === 'error' && (
          <button type="button" className="robot-check-retry" onClick={start}>
            <span className="robot-check-box" /> Men robot emasman
          </button>
        )}
      </div>
      <div className="robot-check-brand">
        <ShieldIcon />
        <span>Himoyalangan</span>
      </div>
    </div>
  );
}
