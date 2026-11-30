import AsyncStorage from '@react-native-async-storage/async-storage';
import React, { useEffect, useRef, useState } from 'react';
import { AppearanceContext, useDeviceColorScheme, type AppearancePreference } from './AppearanceContext';

const STORAGE_KEY = 'appearancePreference';

export function AppearanceProvider({ children }: { children: React.ReactNode }) {
  const systemScheme = useDeviceColorScheme();
  const [preference, setPreference] = useState<AppearancePreference>('system');
  const [loading, setLoading] = useState(true);
  const [storageError, setStorageError] = useState(false);
  const mounted = useRef(false);
  const writes = useRef<Promise<void>>(Promise.resolve());
  const colorScheme = preference === 'system' ? systemScheme : preference;

  useEffect(() => {
    let active = true;
    mounted.current = true;
    AsyncStorage.getItem(STORAGE_KEY).then((value) => {
      if (!active) return;
      if (value === 'system' || value === 'light' || value === 'dark') {
        setPreference(value);
      } else if (value !== null) {
        console.error('Invalid saved appearance preference');
        setStorageError(true);
      }
    }).catch((error) => {
      console.error('Unable to load appearance preference', error);
      if (active) setStorageError(true);
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; mounted.current = false; };
  }, []);

  const updatePreference = (next: AppearancePreference) => {
    setPreference(next);
    writes.current = writes.current.then(async () => {
      try {
        await AsyncStorage.setItem(STORAGE_KEY, next);
        if (mounted.current) setStorageError(false);
      } catch (error) {
        console.error('Unable to save appearance preference', error);
        if (mounted.current) setStorageError(true);
      }
    });
  };

  return (
    <AppearanceContext.Provider value={{
      colorScheme,
      useDefault: preference === 'system',
      loading,
      storageError,
      setUseDefault: (value) => updatePreference(value ? 'system' : colorScheme),
      setDarkMode: (value) => updatePreference(value ? 'dark' : 'light'),
    }}>
      {children}
    </AppearanceContext.Provider>
  );
}
