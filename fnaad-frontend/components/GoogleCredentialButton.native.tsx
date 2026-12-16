import React, { useState } from "react";
import { GoogleSignin, GoogleSigninButton } from "@react-native-google-signin/google-signin";

type Props = {
  disabled?: boolean;
  label: string;
  onCredential: (idToken: string) => Promise<void>;
  onError: (message: string) => void;
};

const webClientId = process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID;

GoogleSignin.configure({
  webClientId,
  offlineAccess: false,
});

export default function GoogleCredentialButton({ disabled, label: _label, onCredential, onError }: Props) {
  const [busy, setBusy] = useState(false);

  const signIn = async () => {
    if (!webClientId) {
      onError("googleNotConfigured");
      return;
    }

    setBusy(true);
    try {
      await GoogleSignin.hasPlayServices({ showPlayServicesUpdateDialog: true });
      const response = await GoogleSignin.signIn();
      if (response.type === "cancelled") return;
      const idToken = response.data.idToken;
      if (!idToken) {
        onError("googleSignInError");
        return;
      }
      await onCredential(idToken);
    } catch {
      onError("googleSignInError");
    } finally {
      setBusy(false);
    }
  };

  return (
    <GoogleSigninButton
      style={{ width: "100%", height: 48 }}
      size={GoogleSigninButton.Size.Wide}
      color={GoogleSigninButton.Color.Light}
      disabled={disabled || busy}
      onPress={() => void signIn()}
    />
  );
}
