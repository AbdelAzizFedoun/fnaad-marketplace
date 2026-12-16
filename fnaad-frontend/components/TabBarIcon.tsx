import React from "react";
import { View, StyleSheet, useWindowDimensions, type ColorValue } from "react-native";
import { Ionicons } from "@expo/vector-icons";

type IoniconsName = React.ComponentProps<typeof Ionicons>["name"];

interface TabBarIconProps {
  /** The Ionicons glyph name when the tab is active */
  activeIcon: IoniconsName;
  /** The Ionicons glyph name when the tab is inactive (outline variant) */
  inactiveIcon: IoniconsName;
  /** Whether this tab is currently focused */
  focused: boolean;
  /** Active or inactive tint colour passed by the tab bar */
  color: ColorValue;
  /** Optional override for the icon size (auto-calculated if omitted) */
  size?: number;
}

/**
 * Responsive tab-bar icon with a proportional focus pill that never crowds
 * or clips the tab label underneath.
 */
export default function TabBarIcon({
  activeIcon,
  inactiveIcon,
  focused,
  color,
  size: sizeProp,
}: TabBarIconProps) {
  const { width } = useWindowDimensions();
  const iconSize = sizeProp ?? Math.min(24, Math.max(20, Math.round(width * 0.052)));

  return (
    <View style={[styles.wrapper, focused && styles.wrapperFocused]}>
      <Ionicons
        name={focused ? activeIcon : inactiveIcon}
        size={iconSize}
        color={color}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    alignItems: "center",
    justifyContent: "center",
    width: 44,
    height: 28,
    borderRadius: 14,
  },
  wrapperFocused: {
    backgroundColor: "rgba(201, 162, 75, 0.16)",
  },
});
