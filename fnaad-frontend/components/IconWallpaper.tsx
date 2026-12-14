import React from "react";
import { StyleSheet, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useTheme } from "../context/ThemeContext";

type IconName = React.ComponentProps<typeof Ionicons>["name"];
export type IconWallpaperVariant =
  | "home"
  | "calls"
  | "favorites"
  | "notifications"
  | "messages"
  | "profile"
  | "artist";

const ICONS_BY_VARIANT: Record<IconWallpaperVariant, readonly IconName[]> = {
  home: [
    "color-palette-outline",
    "brush-outline",
    "image-outline",
    "camera-outline",
    "star-outline",
  ],
  calls: [
    "call-outline",
    "call",
    "mic-outline",
    "chatbubble-outline",
    "radio-outline",
  ],
  favorites: [
    "heart-outline",
    "heart",
    "star-outline",
    "image-outline",
    "color-palette-outline",
  ],
  notifications: [
    "notifications-outline",
    "mail-outline",
    "heart-outline",
    "person-add-outline",
    "bag-outline",
    "star-outline",
  ],
  messages: [
    "chatbubble-outline",
    "chatbubbles-outline",
    "image-outline",
    "mic-outline",
    "location-outline",
    "document-outline",
  ],
  profile: [
    "person-outline",
    "person-circle-outline",
    "settings-outline",
    "heart-outline",
    "bag-handle-outline",
    "color-palette-outline",
  ],
  artist: [
    "add-circle-outline",
    "radio-outline",
    "images-outline",
    "bar-chart-outline",
    "star-outline",
    "clipboard-outline",
    "brush-outline",
  ],
};

const POSITIONS = [
  { left: "6%", top: "7%", size: 26, rotation: -18 },
  { left: "31%", top: "12%", size: 30, rotation: 14 },
  { left: "62%", top: "7%", size: 24, rotation: 22 },
  { left: "88%", top: "16%", size: 28, rotation: -12 },
  { left: "14%", top: "28%", size: 24, rotation: 15 },
  { left: "46%", top: "25%", size: 30, rotation: -20 },
  { left: "78%", top: "31%", size: 26, rotation: -10 },
  { left: "95%", top: "38%", size: 24, rotation: 18 },
  { left: "4%", top: "48%", size: 28, rotation: -8 },
  { left: "29%", top: "44%", size: 24, rotation: 12 },
  { left: "66%", top: "49%", size: 28, rotation: -16 },
  { left: "84%", top: "56%", size: 24, rotation: 10 },
  { left: "19%", top: "68%", size: 28, rotation: 16 },
  { left: "51%", top: "64%", size: 24, rotation: -14 },
  { left: "92%", top: "73%", size: 26, rotation: 20 },
  { left: "5%", top: "88%", size: 24, rotation: -8 },
  { left: "37%", top: "84%", size: 28, rotation: 12 },
  { left: "73%", top: "91%", size: 24, rotation: -18 },
] as const;

type IconWallpaperProps = {
  variant: IconWallpaperVariant;
  color: string;
};

export default function IconWallpaper({ variant, color }: IconWallpaperProps) {
  const { mode } = useTheme();
  const icons = ICONS_BY_VARIANT[variant];
  const wallpaperColor = mode === "light" ? "#76571F" : color;
  const opacity = mode === "light" ? 0.2 : 0.09;

  return (
    <View
      pointerEvents="none"
      accessible={false}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={StyleSheet.absoluteFill}
    >
      {POSITIONS.map((position, index) => (
        <Ionicons
          key={`${variant}-${index}`}
          name={icons[index % icons.length]}
          size={position.size}
          color={wallpaperColor}
          style={{
            position: "absolute",
            left: position.left,
            top: position.top,
            opacity,
            transform: [{ rotate: `${position.rotation}deg` }],
          }}
        />
      ))}
    </View>
  );
}
