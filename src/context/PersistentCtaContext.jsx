import React, { useState, useCallback, useMemo } from 'react';
import { PersistentCtaContext } from './usePersistentCta';

export function PersistentCtaProvider({ children }) {
  const [activeIds, setActiveIds] = useState(() => new Set());

  const registerPersistentCta = useCallback((id) => {
    setActiveIds((prev) => {
      if (prev.has(id)) return prev;
      const next = new Set(prev);
      next.add(id);
      return next;
    });

    return () => {
      setActiveIds((prev) => {
        if (!prev.has(id)) return prev;
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
    };
  }, []);

  const value = useMemo(
    () => ({
      hasPersistentCta: activeIds.size > 0,
      registerPersistentCta
    }),
    [activeIds, registerPersistentCta]
  );

  return (
    <PersistentCtaContext.Provider value={value}>
      {children}
    </PersistentCtaContext.Provider>
  );
}
