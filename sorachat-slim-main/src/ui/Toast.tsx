import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from 'react';

export type ToastKind = 'success' | 'info' | 'warn' | 'danger';
export type ToastPosition = 'bottom-right' | 'top-right' | 'bottom-center';

type ToastItem = { id: number; message: string; kind: ToastKind; leaving: boolean };
type PushToast = (message: string, kind?: ToastKind) => void;

const ToastContext = createContext<PushToast>(() => {});

export type ToastProviderProps = {
  children: ReactNode;
  /** How long a toast stays before leaving, in milliseconds. */
  duration?: number;
  position?: ToastPosition;
};

/** Wrap your app once. Toasts stack, slide in, and leave on click or after `duration`. */
export function ToastProvider({ children, duration = 3200, position = 'bottom-right' }: ToastProviderProps) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const nextId = useRef(1);

  const dismiss = useCallback((id: number) => {
    setItems((xs) => xs.map((x) => (x.id === id ? { ...x, leaving: true } : x)));
    setTimeout(() => setItems((xs) => xs.filter((x) => x.id !== id)), 300);
  }, []);

  const push = useCallback<PushToast>(
    (message, kind = 'info') => {
      const id = nextId.current++;
      setItems((xs) => [...xs, { id, message, kind, leaving: false }]);
      setTimeout(() => dismiss(id), duration);
    },
    [dismiss, duration],
  );

  return (
    <ToastContext.Provider value={push}>
      {children}
      <div className={`ui-toasts ui-pos-${position}`} aria-live="polite">
        {items.map((t) => (
          <div
            key={t.id}
            role="status"
            className={`ui-toast ui-toast-${t.kind} ${t.leaving ? 'leaving' : ''}`}
            onClick={() => dismiss(t.id)}
          >
            {t.message}
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

/** Returns push(message, kind) for showing a toast from any component. */
export const useToast = () => useContext(ToastContext);
