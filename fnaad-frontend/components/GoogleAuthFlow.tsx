import React, { useState } from "react";
import {
  ActivityIndicator,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { useRouter } from "expo-router";
import { googleAuthUser } from "../services/api";
import { useAuth } from "../context/AuthContext";
import { useLanguage } from "../context/LanguageContext";
import { useTheme } from "../context/ThemeContext";
import GoogleCredentialButton from "./GoogleCredentialButton";

type GoogleRole = "customer" | "artist";
type Props = { initialRole?: GoogleRole | null };

const REGIONS = [
  "adamaoua",
  "centre",
  "est",
  "extreme_nord",
  "littoral",
  "nord",
  "nord_ouest",
  "ouest",
  "sud",
  "sud_ouest",
] as const;

export default function GoogleAuthFlow({ initialRole }: Props) {
  const router = useRouter();
  const { setLoggedIn, refreshUser } = useAuth();
  const { t } = useLanguage();
  const { colors } = useTheme();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [idToken, setIdToken] = useState("");
  const [role, setRole] = useState<GoogleRole>(initialRole || "customer");
  const [phone, setPhone] = useState("");
  const [region, setRegion] = useState("");
  const [nationalId, setNationalId] = useState("");

  const finishSignIn = async (token: string) => {
    await refreshUser();
    setLoggedIn(true);
    setIdToken("");
    router.replace("/");
  };

  const handleCredential = async (credential: string) => {
    setError("");
    setLoading(true);
    try {
      const response = await googleAuthUser({ id_token: credential });
      if (response.data.requires_profile) {
        setIdToken(credential);
        if (initialRole) setRole(initialRole);
        return;
      }
      await finishSignIn(credential);
    } catch (requestError: any) {
      setError(requestError?.response?.data?.detail || t("googleSignInError"));
    } finally {
      setLoading(false);
    }
  };

  const completeProfile = async () => {
    if (!idToken) return;
    if (role === "artist" && (!region || !/^\d{9,}$/.test(nationalId.trim()))) {
      setError(t("googleArtistDetailsRequired"));
      return;
    }
    setLoading(true);
    setError("");
    try {
      const response = await googleAuthUser({
        id_token: idToken,
        role,
        phone_number: phone.trim() || null,
        region: role === "artist" ? region : undefined,
        national_id_number: role === "artist" ? nationalId.trim() : undefined,
      });
      if (response.data.requires_profile) {
        setError(t("googleSignInError"));
        return;
      }
      await finishSignIn(idToken);
    } catch (requestError: any) {
      const data = requestError?.response?.data;
      setError(
        data?.detail
          || data?.phone_number?.[0]
          || data?.region?.[0]
          || data?.national_id_number?.[0]
          || t("googleSignInError")
      );
    } finally {
      setLoading(false);
    }
  };

  const styles = createStyles(colors);
  return (
    <>
      <View style={styles.buttonWrap}>
        <GoogleCredentialButton
          disabled={loading}
          label={t("googleContinue")}
          onCredential={handleCredential}
          onError={(message) => setError(t(message))}
        />
        {loading ? <ActivityIndicator color={colors.accent} style={styles.spinner} /> : null}
      </View>
      {error && !idToken ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}

      <Modal
        visible={!!idToken}
        transparent
        animationType="slide"
        onRequestClose={() => setIdToken("")}
      >
        <View style={styles.backdrop}>
          <View style={[styles.sheet, { backgroundColor: colors.background }]}>
            <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.sheetContent}>
              <Text style={[styles.title, { color: colors.text }]}>{t("googleAccountSetup")}</Text>
              <Text style={[styles.hint, { color: colors.textMuted }]}>{t("googleRolePrompt")}</Text>

              {(["customer", "artist"] as const).map((value) => (
                <Pressable
                  key={value}
                  onPress={() => setRole(value)}
                  accessibilityRole="radio"
                  accessibilityState={{ selected: role === value }}
                  style={[
                    styles.roleOption,
                    { borderColor: role === value ? colors.accent : colors.border, backgroundColor: colors.surface },
                  ]}
                >
                  <Text style={[styles.roleText, { color: colors.text }]}>
                    {t(value === "artist" ? "googleArtistRole" : "googleCustomerRole")}
                  </Text>
                  <View style={[styles.radio, { borderColor: role === value ? colors.accent : colors.textMuted }]}>
                    {role === value ? <View style={[styles.radioDot, { backgroundColor: colors.accent }]} /> : null}
                  </View>
                </Pressable>
              ))}

              <Text style={[styles.label, { color: colors.text }]}>
                {t(role === "artist" ? "googlePhoneRequired" : "googlePhoneOptional")}
              </Text>
              <TextInput
                value={phone}
                onChangeText={setPhone}
                placeholder={t("phoneField")}
                placeholderTextColor={colors.textMuted}
                keyboardType="phone-pad"
                style={[styles.input, { color: colors.text, borderColor: colors.border, backgroundColor: colors.surface }]}
              />

              {role === "artist" ? (
                <>
                  <Text style={[styles.label, { color: colors.text }]}>{t("regionLabel")}</Text>
                  <View style={styles.regionGrid}>
                    {REGIONS.map((value) => (
                      <Pressable
                        key={value}
                        onPress={() => setRegion(value)}
                        accessibilityRole="radio"
                        accessibilityState={{ selected: region === value }}
                        style={[
                          styles.regionOption,
                          { borderColor: region === value ? colors.accent : colors.border, backgroundColor: colors.surface },
                        ]}
                      >
                        <Text style={[styles.regionText, { color: colors.text }]}>{t(`region_${value}`)}</Text>
                      </Pressable>
                    ))}
                  </View>
                  <Text style={[styles.label, { color: colors.text }]}>{t("nationalIdLabel")}</Text>
                  <TextInput
                    value={nationalId}
                    onChangeText={setNationalId}
                    placeholder={t("nationalIdPlaceholder")}
                    placeholderTextColor={colors.textMuted}
                    keyboardType="number-pad"
                    style={[styles.input, { color: colors.text, borderColor: colors.border, backgroundColor: colors.surface }]}
                  />
                </>
              ) : null}

              {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
              <Pressable
                onPress={() => void completeProfile()}
                disabled={loading}
                style={[styles.submit, { backgroundColor: colors.accent, opacity: loading ? 0.65 : 1 }]}
              >
                {loading ? <ActivityIndicator color={colors.accentText} /> : <Text style={[styles.submitText, { color: colors.accentText }]}>{t("googleCreateAccount")}</Text>}
              </Pressable>
              <Pressable onPress={() => { setIdToken(""); setError(""); }} style={styles.cancel}>
                <Text style={[styles.cancelText, { color: colors.textMuted }]}>{t("cancel")}</Text>
              </Pressable>
            </ScrollView>
          </View>
        </View>
      </Modal>
    </>
  );
}

function createStyles(colors: ReturnType<typeof import("../context/ThemeContext").useTheme>["colors"]) {
  return StyleSheet.create({
    buttonWrap: { minHeight: 50, justifyContent: "center", position: "relative" },
    spinner: { position: "absolute", right: 12 },
    backdrop: { flex: 1, justifyContent: "flex-end", backgroundColor: "rgba(0,0,0,0.55)" },
    sheet: { width: "100%", maxHeight: "92%", borderTopLeftRadius: 22, borderTopRightRadius: 22 },
    sheetContent: { width: "100%", maxWidth: 520, alignSelf: "center", padding: 22, paddingBottom: 36 },
    title: { fontSize: 22, fontWeight: "800", textAlign: "center" },
    hint: { fontSize: 14, lineHeight: 20, textAlign: "center", marginTop: 8, marginBottom: 18 },
    roleOption: { borderWidth: 1, borderRadius: 12, padding: 14, marginBottom: 10, flexDirection: "row", alignItems: "center" },
    roleText: { flex: 1, fontSize: 14, fontWeight: "700" },
    radio: { width: 20, height: 20, borderRadius: 10, borderWidth: 2, alignItems: "center", justifyContent: "center" },
    radioDot: { width: 10, height: 10, borderRadius: 5 },
    label: { fontSize: 13, fontWeight: "700", marginTop: 12, marginBottom: 6 },
    input: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, minHeight: 46, fontSize: 14 },
    regionGrid: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
    regionOption: { borderWidth: 1, borderRadius: 18, paddingHorizontal: 11, paddingVertical: 8 },
    regionText: { fontSize: 12, fontWeight: "600" },
    error: { color: "#B0524F", fontSize: 13, marginTop: 10, textAlign: "center" },
    submit: { minHeight: 48, borderRadius: 12, alignItems: "center", justifyContent: "center", marginTop: 18 },
    submitText: { fontSize: 14, fontWeight: "800" },
    cancel: { alignItems: "center", padding: 14 },
    cancelText: { fontSize: 14, fontWeight: "600" },
  });
}
