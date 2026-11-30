import { createContext, useContext, useEffect, useState } from 'react';
import { Platform, useColorScheme as useSystemColorScheme } from 'react-native';

export type ColorScheme = 'light' | 'dark';
export type AppearancePreference = 'system' | ColorScheme;

export type AppearanceSettings = {
  colorScheme: ColorScheme;
  useDefault: boolean;
  loading: boolean;
  storageError: boolean;
  setUseDefault: (value: boolean) => void;
  setDarkMode: (value: boolean) => void;
};

export const AppearanceContext = createContext<AppearanceSettings | null>(null);

export function useDeviceColorScheme(): ColorScheme {
  const systemScheme = useSystemColorScheme();
  const [hydrated, setHydrated] = useState(Platform.OS !== 'web');
  useEffect(() => { setHydrated(true); }, []);
  return hydrated ? systemScheme ?? 'light' : 'light';
}

export function useAppearance() {
  const settings = useContext(AppearanceContext);
  if (!settings) throw new Error('useAppearance must be used within AppearanceProvider');
  return settings;
}

export function useColorScheme(): ColorScheme {
  const settings = useContext(AppearanceContext);
  const systemScheme = useDeviceColorScheme();
  return settings?.colorScheme ?? systemScheme;
}
