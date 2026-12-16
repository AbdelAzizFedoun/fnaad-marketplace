import React, { useEffect, useId, useRef } from "react";
import { Pressable, Text, View, useWindowDimensions } from "react-native";

type GoogleCredentialResponse = { credential?: string };
type GoogleIdentity = {
  initialize: (options: {
    client_id: string;
    callback: (response: GoogleCredentialResponse) => void;
  }) => void;
  renderButton: (
    parent: HTMLElement,
    options: { theme: string; size: string; text: string; shape: string; width: number }
  ) => void;
};

declare global {
  interface Window {
    google?: { accounts: { id: GoogleIdentity } };
  }
}

type Props = {
  disabled?: boolean;
  label: string;
  onCredential: (idToken: string) => Promise<void>;
  onError: (message: string) => void;
};

const webClientId = process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID;
const SCRIPT_URL = "https://accounts.google.com/gsi/client";

export default function GoogleCredentialButton({ disabled, label, onCredential, onError }: Props) {
  const { width } = useWindowDimensions();
  const containerId = `fnaad-google-${useId().replace(/:/g, "")}`;
  const initialized = useRef(false);
  const buttonWidth = Math.max(220, Math.min(400, width - 48));

  useEffect(() => {
    if (disabled || initialized.current) return;
    if (!webClientId) return;

    let active = true;
    const renderGoogleButton = () => {
      if (!active || !window.google?.accounts.id) return;
      const container = document.getElementById(containerId);
      if (!container) return;
      initialized.current = true;
      container.replaceChildren();
      window.google.accounts.id.initialize({
        client_id: webClientId,
        callback: (response) => {
          if (!active) return;
          if (!response.credential) {
            onError("googleSignInError");
            return;
          }
          void onCredential(response.credential).catch(() => onError("googleSignInError"));
        },
      });
      window.google.accounts.id.renderButton(container, {
        theme: "outline",
        size: "large",
        text: "continue_with",
        shape: "rectangular",
        width: buttonWidth,
      });
    };

    const existingScript = document.querySelector<HTMLScriptElement>(`script[src="${SCRIPT_URL}"]`);
    if (window.google?.accounts.id) {
      renderGoogleButton();
    } else if (existingScript) {
      existingScript.addEventListener("load", renderGoogleButton, { once: true });
    } else {
      const script = document.createElement("script");
      script.src = SCRIPT_URL;
      script.async = true;
      script.defer = true;
      script.addEventListener("load", renderGoogleButton, { once: true });
      script.addEventListener("error", () => onError("googleSignInError"), { once: true });
      document.head.appendChild(script);
    }

    return () => {
      active = false;
      initialized.current = false;
      existingScript?.removeEventListener("load", renderGoogleButton);
    };
  }, [buttonWidth, containerId, disabled, onCredential, onError]);

  if (!webClientId) {
    return (
      <Pressable
        onPress={() => onError("googleNotConfigured")}
        disabled={disabled}
        accessibilityRole="button"
        style={{ minHeight: 48, borderRadius: 8, borderWidth: 1, borderColor: "#DADCE0", backgroundColor: "#FFFFFF", alignItems: "center", justifyContent: "center", opacity: disabled ? 0.6 : 1 }}
      >
        <Text style={{ color: "#3C4043", fontSize: 14, fontWeight: "600" }}>{label}</Text>
      </Pressable>
    );
  }

  return <View nativeID={containerId} style={{ alignItems: "center", minHeight: 48, opacity: disabled ? 0.55 : 1 }} />;
}
