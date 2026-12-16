import { Stack } from "expo-router";
import React from "react";
import { View, StyleSheet } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { AuthProvider, useAuth } from "../context/AuthContext";
import { LanguageProvider, useLanguage } from "../context/LanguageContext";
import { ThemeProvider } from "../context/ThemeContext";
import { NetworkProvider } from "../context/NetworkContext";
import { usePushNotifications } from "../hooks/usePushNotifications";
import { useWebIncomingCalls } from "../hooks/useWebIncomingCalls";

function AppContent() {
  const { loggedIn, user } = useAuth();
  useLanguage();
  usePushNotifications(loggedIn);
  useWebIncomingCalls(loggedIn, user?.id);

  return <View style={styles.root}><Stack screenOptions={{ headerShown: false }} /></View>;
}

const styles = StyleSheet.create({
  root: { flex: 1 },
});

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <ThemeProvider>
        <LanguageProvider>
          <NetworkProvider>
            <AuthProvider>
              <AppContent />
            </AuthProvider>
          </NetworkProvider>
        </LanguageProvider>
      </ThemeProvider>
    </SafeAreaProvider>
  );
}
