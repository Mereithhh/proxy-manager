import type React from 'react';
import { createContext, useCallback, useContext, useState } from 'react';

interface ToastItem {
  id: number;
  text: string;
  tone: 'accent' | 'good' | 'critical';
}

interface ToastCtx {
  push: (text: string, tone?: 'accent' | 'good' | 'critical') => void;
}

const Ctx = createContext<ToastCtx>({ push: () => {} });

export const useToast = () => useContext(Ctx);

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);

  const push = useCallback((text: string, tone: 'accent' | 'good' | 'critical' = 'accent') => {
    const id = Date.now() + Math.random();
    setItems((prev) => [...prev.slice(-4), { id, text, tone }]);
    setTimeout(() => {
      setItems((prev) => prev.filter((t) => t.id !== id));
    }, 3200);
  }, []);

  return (
    <Ctx.Provider value={{ push }}>
      {children}
      <div className="toast-stack" role="status" aria-live="polite">
        {items.map((t) => (
          <div key={t.id} className={`toast ${t.tone}`}>
            {t.text}
          </div>
        ))}
      </div>
    </Ctx.Provider>
  );
}
