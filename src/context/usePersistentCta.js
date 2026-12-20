import { createContext, useContext, useEffect } from 'react';

export const PersistentCtaContext = createContext({
  hasPersistentCta: false,
  registerPersistentCta: () => () => {}
});

export function usePersistentCta() {
  return useContext(PersistentCtaContext);
}

export function useRegisterPersistentCta(isActive, id) {
  const { registerPersistentCta } = useContext(PersistentCtaContext);
  useEffect(() => {
    if (!isActive || !id) return undefined;
    return registerPersistentCta(id);
  }, [isActive, id, registerPersistentCta]);
}
