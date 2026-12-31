import { useEffect, useState } from 'react';
import { useApp } from '../context/AppContext';

/** Vrai si l'utilisateur a réduit les animations (système ou réglage JARVIS). */
export function useReducedMotion(): boolean {
  const { settings } = useApp();
  const [systemReduced, setSystemReduced] = useState<boolean>(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  });

  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const media = window.matchMedia('(prefers-reduced-motion: reduce)');
    const handler = () => setSystemReduced(media.matches);
    handler();
    media.addEventListener?.('change', handler);
    return () => media.removeEventListener?.('change', handler);
  }, []);

  return settings.reduceMotion || systemReduced;
}
