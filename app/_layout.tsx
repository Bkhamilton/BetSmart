import FontAwesome from '@expo/vector-icons/FontAwesome';
import { DarkTheme, DefaultTheme, ThemeProvider } from 'expo-router/react-navigation';
import { useFonts } from 'expo-font';
import { Stack } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { Suspense, useEffect } from 'react';
import { ActivityIndicator } from 'react-native';
import { SQLiteProvider } from 'expo-sqlite';
import { initializeDatabase } from '@/api/sqlite/startup';
import { UserContextProvider } from '@/contexts/UserContext';
import { DBContextProvider } from '@/contexts/DBContext';
import { SupabaseContextProvider } from '@/contexts/SupabaseContext';
import { HistorySyncProvider } from '@/contexts/HistorySyncContext';
import { AppearanceProvider } from '@/contexts/AppearanceProvider';
import { StatusBar } from 'expo-status-bar';

import { useColorScheme } from '@/components/useColorScheme';

export {
  // Catch any errors thrown by the Layout component.
  ErrorBoundary,
} from 'expo-router';

export const unstable_settings = {
  // Ensure that reloading on `/modal` keeps a back button present.
  initialRouteName: '(tabs)',
};

// Prevent the splash screen from auto-hiding before asset loading is complete.
SplashScreen.preventAutoHideAsync();

export default function RootLayout() {
  const [loaded, error] = useFonts({
    SpaceMono: require('../assets/fonts/SpaceMono-Regular.ttf'),
    ...FontAwesome.font,
  });

  // Expo Router uses Error Boundaries to catch errors in the navigation tree.
  useEffect(() => {
    if (error) throw error;
  }, [error]);

  useEffect(() => {
    if (loaded) {
      SplashScreen.hideAsync();
    }
  }, [loaded]);

  if (!loaded) {
    return null;
  }

  return (
    <AppearanceProvider>
      <Suspense fallback={<ActivityIndicator style={{ flex: 1 }} size="large" />}>
        <SQLiteProvider databaseName="BetSmart.db" options={{ enableChangeListener: true }} onInit={initializeDatabase} useSuspense={true}>
          <SupabaseContextProvider>
            <UserContextProvider>
              <DBContextProvider>
                <HistorySyncProvider>
                  <RootLayoutNav />
                </HistorySyncProvider>
              </DBContextProvider>
            </UserContextProvider>
          </SupabaseContextProvider>
        </SQLiteProvider>
      </Suspense>
    </AppearanceProvider>
  );
}

function RootLayoutNav() {
  const colorScheme = useColorScheme();

  return (
    <ThemeProvider value={colorScheme === 'dark' ? DarkTheme : DefaultTheme}>
      <StatusBar style={colorScheme === 'dark' ? 'light' : 'dark'} />
      <Stack>
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        <Stack.Screen name="onboarding" options={{ presentation: 'modal' }} />
      </Stack>
    </ThemeProvider>
  );
}
