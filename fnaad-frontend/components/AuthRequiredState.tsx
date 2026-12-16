import React from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { useTheme } from "../context/ThemeContext";

export default function AuthRequiredState({ message = "Sign in to access this area." }: { message?: string }) {
  const router = useRouter();
  const { colors } = useTheme();
  return <View style={styles.wrap}>
    <Ionicons name="lock-closed-outline" size={42} color={colors.accent} />
    <Text style={[styles.title, { color: colors.text }]}>Sign in required</Text>
    <Text style={[styles.message, { color: colors.textMuted }]}>{message}</Text>
    <Pressable style={[styles.button, { backgroundColor: colors.accent }]} onPress={() => router.push("/login")}>
      <Text style={{ color: colors.accentText, fontWeight: "700" }}>Sign in</Text>
    </Pressable>
  </View>;
}

const styles = StyleSheet.create({
  wrap: { flex: 1, alignItems: "center", justifyContent: "center", padding: 28 },
  title: { fontSize: 18, fontWeight: "800", marginTop: 14 },
  message: { textAlign: "center", fontSize: 13, lineHeight: 19, marginTop: 7, maxWidth: 300 },
  button: { borderRadius: 9, paddingVertical: 12, paddingHorizontal: 28, marginTop: 18 },
});
