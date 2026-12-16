import React from "react";
import { Pressable, Text } from "react-native";

type Props = {
  disabled?: boolean;
  label: string;
  onCredential: (idToken: string) => Promise<void>;
  onError: (message: string) => void;
};

export default function GoogleCredentialButton({ disabled, label, onError }: Props) {
  return (
    <Pressable
      onPress={() => onError("googleNotConfigured")}
      disabled={disabled}
      accessibilityRole="button"
      style={{ minHeight: 48, alignItems: "center", justifyContent: "center", opacity: disabled ? 0.6 : 1 }}
    >
      <Text>{label}</Text>
    </Pressable>
  );
}
