import React, { useMemo } from "react";
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import type { useTheme } from "../context/ThemeContext";
import { CATEGORIES, MOODS, REGIONS, SORT_OPTIONS } from "./homeTypes";

type HomeFilterModalProps = {
  visible: boolean;
  onClose: () => void;
  selectedRegion: string;
  onSelectRegion: (region: string) => void;
  selectedCategory: string;
  onSelectCategory: (category: string) => void;
  selectedMood: string;
  onSelectMood: (mood: string) => void;
  selectedSort: string;
  onSelectSort: (sort: string) => void;
  onClearAll: () => void;
  colors: ReturnType<typeof useTheme>["colors"];
  t: (key: string, params?: Record<string, string>) => string;
};

/**
 * Filter sheet for Region, Category, Mood, and Sort order.
 */
export function HomeFilterModal({
  visible,
  onClose,
  selectedRegion,
  onSelectRegion,
  selectedCategory,
  onSelectCategory,
  selectedMood,
  onSelectMood,
  selectedSort,
  onSelectSort,
  onClearAll,
  colors,
  t,
}: HomeFilterModalProps) {
  const styles = useMemo(() => createStyles(colors), [colors]);

  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose}>
        <View style={styles.modal} onStartShouldSetResponder={() => true}>
          <View style={styles.header}>
            <Text style={styles.title}>{t("filtersTitle")}</Text>
            <Pressable
              onPress={onClose}
              hitSlop={10}
              accessibilityRole="button"
              accessibilityLabel={t("closeFilters")}
            >
              <Ionicons name="close-outline" size={24} color={colors.text} />
            </Pressable>
          </View>

          <Text style={styles.hint}>{t("filterChangesApplyImmediately")}</Text>

          <ScrollView contentContainerStyle={styles.content}>
            <Text style={styles.sectionLabel}>{t("filterRegion")}</Text>
            <View style={styles.chipRow}>
              {REGIONS.map((r) => {
                const selected = selectedRegion === r.value;
                return (
                  <Pressable
                    key={r.value || "all"}
                    style={[styles.chip, selected && styles.chipSelected]}
                    onPress={() => onSelectRegion(r.value)}
                  >
                    <Text style={[styles.chipText, selected && styles.chipTextSelected]}>
                      {r.value === "" ? t(r.labelKey) : r.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            <Text style={styles.sectionLabel}>{t("filterCategory")}</Text>
            <View style={styles.chipRow}>
              {CATEGORIES.map((c) => {
                const selected = selectedCategory === c.value;
                return (
                  <Pressable
                    key={c.value || "all"}
                    style={[styles.chip, selected && styles.chipSelected]}
                    onPress={() => onSelectCategory(c.value)}
                  >
                    <Text style={[styles.chipText, selected && styles.chipTextSelected]}>
                      {t(c.labelKey)}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            <Text style={styles.sectionLabel}>{t("filterMood")}</Text>
            <View style={styles.chipRow}>
              <Pressable
                style={[styles.chip, selectedMood === "" && styles.chipSelected]}
                onPress={() => onSelectMood("")}
              >
                <Text style={[styles.chipText, selectedMood === "" && styles.chipTextSelected]}>
                  {t("allMoods")}
                </Text>
              </Pressable>
              {MOODS.map((m) => {
                const selected = selectedMood === m.value;
                return (
                  <Pressable
                    key={m.value}
                    style={[styles.chip, styles.chipWithIcon, selected && styles.chipSelected]}
                    onPress={() => onSelectMood(selected ? "" : m.value)}
                  >
                    <Ionicons
                      name={m.icon as any}
                      size={14}
                      color={selected ? colors.accentText : colors.accent}
                    />
                    <Text style={[styles.chipText, selected && styles.chipTextSelected]}>
                      {t(m.labelKey)}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            <Text style={styles.sectionLabel}>{t("filterSortBy")}</Text>
            <View style={styles.chipRow}>
              {SORT_OPTIONS.map((s) => {
                const selected = selectedSort === s.value;
                return (
                  <Pressable
                    key={s.value}
                    style={[styles.chip, selected && styles.chipSelected]}
                    onPress={() => onSelectSort(s.value)}
                  >
                    <Text style={[styles.chipText, selected && styles.chipTextSelected]}>
                      {t(s.labelKey)}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </ScrollView>

          <Pressable style={styles.clearButton} onPress={onClearAll}>
            <Text style={styles.clearButtonText}>{t("filterClearAll")}</Text>
          </Pressable>
        </View>
      </Pressable>
    </Modal>
  );
}

function createStyles(colors: ReturnType<typeof useTheme>["colors"]) {
  return StyleSheet.create({
    backdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.5)", justifyContent: "flex-end" },
    modal: {
      maxHeight: "82%",
      minHeight: 340,
      backgroundColor: colors.background,
      borderTopLeftRadius: 24,
      borderTopRightRadius: 24,
      paddingTop: 16,
    },
    header: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      paddingHorizontal: 20,
      paddingBottom: 14,
      borderBottomWidth: 1,
      borderColor: colors.border,
    },
    title: { color: colors.text, fontSize: 17, fontWeight: "700" },
    hint: { color: colors.textMuted, fontSize: 12, paddingHorizontal: 20, paddingTop: 12, lineHeight: 18 },
    content: { paddingHorizontal: 20, paddingBottom: 20 },
    sectionLabel: {
      color: colors.textMuted,
      fontSize: 11,
      fontWeight: "700",
      textTransform: "uppercase",
      marginTop: 18,
      marginBottom: 8,
      letterSpacing: 0.5,
    },
    chipRow: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
    chip: {
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: 20,
      paddingVertical: 9,
      paddingHorizontal: 15,
      backgroundColor: colors.surface,
    },
    chipWithIcon: { flexDirection: "row", alignItems: "center", gap: 6 },
    chipSelected: { backgroundColor: colors.accent, borderColor: colors.accent },
    chipText: { color: colors.textMuted, fontSize: 12, fontWeight: "600" },
    chipTextSelected: { color: colors.accentText, fontWeight: "700" },
    clearButton: {
      marginHorizontal: 20,
      marginBottom: 20,
      padding: 14,
      alignItems: "center",
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: 12,
    },
    clearButtonText: { color: colors.textMuted, fontSize: 14, fontWeight: "600" },
  });
}
