import React, { useEffect, useRef, useState } from "react";
import { Animated, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, View, Vibration, useWindowDimensions } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { SafeAreaView } from "react-native-safe-area-context";
import VoiceCallAudio from "./VoiceCallAudio";
import Image from "./MediaImage";
import IconWallpaper from "./IconWallpaper";
import { useTheme } from "../context/ThemeContext";
import { createAudioPlayer, setAudioModeAsync, type AudioPlayer } from "expo-audio";

const DEFAULT_RINGTONE = require("../assets/sounds/fnaad_ringtone.wav");

type CallPhase = "idle" | "incoming" | "outgoing" | "connecting" | "connected" | "ended" | "error";

type Props = {
  phase: CallPhase;
  remoteName: string;
  remoteAvatar?: string | null;
  remoteArtwork?: string | null;
  remoteStream: any;
  muted: boolean;
  elapsedSeconds: number;
  error: string;
  colors: { accent: string; accentText: string; background: string; text: string; textMuted: string; surface: string };
  t: (key: string) => string;
  onAccept: () => void;
  onDecline: () => void;
  onEnd: () => void;
  onToggleMute: () => void;
  onDismiss: () => void;
};

function formatDuration(seconds: number) {
  const minutes = Math.floor(seconds / 60).toString().padStart(2, "0");
  const remainder = (seconds % 60).toString().padStart(2, "0");
  return `${minutes}:${remainder}`;
}

export default function VoiceCallOverlay({
  phase,
  remoteName,
  remoteAvatar,
  remoteArtwork,
  remoteStream,
  muted,
  elapsedSeconds,
  error,
  colors,
  t,
  onAccept,
  onDecline,
  onEnd,
  onToggleMute,
  onDismiss,
}: Props) {
  const { width, height } = useWindowDimensions();
  const { mode } = useTheme();
  const isWideLayout = width >= 768 && height >= 480;
  const panelWidth = Math.min(440, width - 48);
  const panelHeight = Math.min(680, height - 48);
  const visible = phase !== "idle";
  const terminal = phase === "ended" || phase === "error";
  const serverFailure = phase === "error" && /status code 5\d{2}/i.test(error);
  const avatarSize = Math.min(132, Math.max(92, isWideLayout ? 112 : width * 0.32));
  const actionSize = Math.min(68, Math.max(58, width * 0.17));
  const actionGap = Math.min(24, Math.max(12, width * 0.07));
  // Start on the phone earpiece to prevent acoustic feedback and background hiss.
  // The user can enable speaker mode explicitly when needed.
  const [speaker, setSpeaker] = useState(false);
  const pulse = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    if (phase !== "incoming" && phase !== "outgoing") { pulse.stopAnimation(); pulse.setValue(1); return; }
    const animation = Animated.loop(Animated.sequence([
      Animated.timing(pulse, { toValue: 1.12, duration: 850, useNativeDriver: Platform.OS !== "web" }),
      Animated.timing(pulse, { toValue: 1, duration: 850, useNativeDriver: Platform.OS !== "web" }),
    ]));
    animation.start();
    return () => animation.stop();
  }, [phase, pulse]);
  useEffect(() => {
    if (phase !== "incoming") return;
    let audioContext: AudioContext | null = null;
    let timer: ReturnType<typeof setInterval> | null = null;
    let ringtonePlayer: AudioPlayer | null = null;

    if (Platform.OS !== "web") {
      let cancelled = false;
      Vibration.vibrate([0, 1000, 1000], true);
      void setAudioModeAsync({
        playsInSilentMode: true,
        interruptionMode: "doNotMix",
        allowsRecording: false,
        shouldRouteThroughEarpiece: false,
      })
        .then(() => {
          if (cancelled) return;
          ringtonePlayer = createAudioPlayer(DEFAULT_RINGTONE);
          ringtonePlayer.loop = true;
          ringtonePlayer.volume = 1;
          ringtonePlayer.play();
        })
        .catch(() => {
          // Vibration still alerts the user if audio playback is unavailable.
        });
      return () => {
        cancelled = true;
        Vibration.cancel();
        if (ringtonePlayer) {
          try {
            ringtonePlayer.pause();
            ringtonePlayer.remove();
          } catch {
            // Player may already be released on unmount.
          }
        }
      };
    }

    let webAudio: HTMLAudioElement | null = null;
    let fallbackStarted = false;
    const startOscillatorFallback = () => {
      if (fallbackStarted || typeof window === "undefined") return;
      fallbackStarted = true;
      const ring = () => {
        try {
          audioContext = new window.AudioContext();
          const oscillator = audioContext.createOscillator();
          const gain = audioContext.createGain();
          oscillator.frequency.value = 740;
          gain.gain.value = 0.035;
          oscillator.connect(gain); gain.connect(audioContext.destination);
          oscillator.start(); oscillator.stop(audioContext.currentTime + 0.18);
        } catch { /* Browser may require a prior user gesture for audio. */ }
      };
      ring();
      timer = setInterval(ring, 1800);
    };

    if (typeof window !== "undefined" && typeof Audio !== "undefined") {
      try {
        const source = typeof DEFAULT_RINGTONE === "string"
          ? DEFAULT_RINGTONE
          : (DEFAULT_RINGTONE?.uri || DEFAULT_RINGTONE?.default || "/fnaad_ringtone.wav");
        webAudio = new Audio(source);
        webAudio.loop = true;
        webAudio.volume = 0.9;
        void webAudio.play().catch(() => {
          startOscillatorFallback();
        });
      } catch {
        startOscillatorFallback();
      }
    } else {
      startOscillatorFallback();
    }
    return () => {
      if (timer) clearInterval(timer);
      if (webAudio) {
        webAudio.pause();
        webAudio.currentTime = 0;
      }
      void audioContext?.close();
    };
  }, [phase]);
  useEffect(() => {
    if (phase !== "connected" && phase !== "connecting") return;
    void setAudioModeAsync({ playsInSilentMode: true, interruptionMode: "doNotMix", allowsRecording: true, shouldRouteThroughEarpiece: !speaker }).catch(() => undefined);
  }, [phase, speaker]);
  const title = phase === "incoming"
    ? t("voiceCallIncoming")
    : phase === "outgoing"
      ? t("voiceCallCalling")
      : phase === "connected"
        ? formatDuration(elapsedSeconds)
        : phase === "error"
          ? serverFailure
            ? t("voiceCallServerError")
            : error || t("voiceCallFailed")
          : phase === "ended"
            ? t("voiceCallEnded")
            : t("voiceCallConnecting");

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={phase === "incoming" ? onDecline : onEnd}>
      <View
        style={[
          styles.backdrop,
          isWideLayout && styles.desktopBackdrop,
          { backgroundColor: isWideLayout ? "rgba(12, 10, 14, 0.58)" : colors.background },
        ]}
      >
        {remoteStream && <VoiceCallAudio stream={remoteStream} accessibilityLabel={t("voiceCallRemoteAudio")} />}
        <View
          style={[
            styles.panel,
            { backgroundColor: colors.background },
            isWideLayout && styles.desktopPanel,
            isWideLayout && { width: panelWidth, height: panelHeight, borderColor: colors.surface },
          ]}
        >
          {remoteArtwork ? (
            <>
              <View pointerEvents="none" style={StyleSheet.absoluteFill}>
                <Image
                  source={{ uri: remoteArtwork }}
                  resizeMode="cover"
                  blurRadius={18}
                  style={[
                    StyleSheet.absoluteFill,
                    styles.artworkWallpaper,
                    mode === "light" && styles.lightArtworkWallpaper,
                  ]}
                />
              </View>
              <View
                pointerEvents="none"
                style={[
                  StyleSheet.absoluteFill,
                  mode === "light" ? styles.lightWallpaperShade : styles.wallpaperShade,
                ]}
              />
            </>
          ) : (
            <IconWallpaper variant="calls" color={colors.accent} />
          )}
          <SafeAreaView style={styles.safeArea}>
            <View style={styles.topBar}>
              <View style={styles.topBarTitle}>
                <Ionicons name="call-outline" size={18} color={colors.accent} />
                <Text style={[styles.topBarText, { color: colors.text }]}>FNAAD Call</Text>
              </View>
              <Pressable
                onPress={terminal ? onDismiss : onEnd}
                hitSlop={12}
                accessibilityRole="button"
                accessibilityLabel={terminal ? t("voiceCallClose") : t("voiceCallEnd")}
                style={styles.topBarClose}
              >
                <Ionicons name="close" size={22} color={colors.textMuted} />
              </Pressable>
            </View>
            <ScrollView
              style={styles.identityScroll}
              contentContainerStyle={styles.identityContent}
              bounces={false}
            >
              <View style={styles.identity}>
                <Animated.View
                  style={[{ transform: [{ scale: pulse }] },
                    styles.avatarHalo,
                    {
                      width: avatarSize + 24,
                      height: avatarSize + 24,
                      backgroundColor: colors.surface,
                      borderColor: colors.accent,
                    },
                  ]}
                >
                  <View
                    style={[
                      styles.avatar,
                      {
                        width: avatarSize,
                        height: avatarSize,
                        borderRadius: avatarSize / 2,
                        backgroundColor: colors.background,
                      },
                    ]}
                  >
                    {remoteAvatar ? <Image source={{ uri: remoteAvatar }} style={{ width: avatarSize, height: avatarSize, borderRadius: avatarSize / 2 }} /> : <Ionicons name="person" size={avatarSize * 0.42} color={colors.accent} />}
                  </View>
                </Animated.View>
                <Text style={[styles.name, { color: colors.text }]} numberOfLines={2}>
                  {remoteName}
                </Text>
                <View style={[styles.statusPill, { backgroundColor: colors.surface }]}>
                  <View
                    style={[
                      styles.statusDot,
                      { backgroundColor: phase === "error" ? "#B0524F" : phase === "connected" ? "#39835A" : colors.accent },
                    ]}
                  />
                  <Text style={[styles.status, { color: colors.textMuted }]} numberOfLines={2}>
                    {title}
                  </Text>
                </View>
                {phase === "error" && (
                  <View style={[styles.errorCard, { backgroundColor: colors.surface }]}>
                    <Ionicons name="alert-circle-outline" size={20} color="#B0524F" />
                    <Text style={[styles.errorHint, { color: colors.textMuted }]}>
                      {t(serverFailure ? "voiceCallServerHint" : "voiceCallNetworkHint")}
                    </Text>
                  </View>
                )}
              </View>
            </ScrollView>
            <View style={[styles.actions, { columnGap: actionGap }]}>
              {phase === "incoming" ? (
                <>
                  <CallButton icon="close" label={t("voiceCallDecline")} color="#B0524F" size={actionSize} textColor={colors.text} onPress={onDecline} />
                  <CallButton icon="call" label={t("voiceCallAnswer")} color="#39835A" size={actionSize} textColor={colors.text} onPress={onAccept} />
                </>
              ) : terminal ? (
                <CallButton icon="close" label={t("voiceCallClose")} color={colors.surface} iconColor={colors.text} size={actionSize} textColor={colors.text} onPress={onDismiss} />
              ) : (
                <>
                  {(phase === "connected" || phase === "connecting") && (
                    <>
                      <CallButton icon={muted ? "mic-off" : "mic"} label={muted ? t("voiceCallUnmute") : t("voiceCallMute")} color={colors.surface} iconColor={colors.text} size={actionSize} textColor={colors.text} onPress={onToggleMute} />
                      <CallButton icon={speaker ? "volume-high" : "volume-mute"} label={speaker ? t("voiceCallSpeaker") : t("voiceCallEarpiece")} color={colors.surface} iconColor={colors.text} size={actionSize} textColor={colors.text} onPress={() => setSpeaker((value) => !value)} />
                    </>
                  )}
                  <CallButton icon="call" label={t("voiceCallEnd")} color="#B0524F" size={actionSize} textColor={colors.text} onPress={onEnd} />
                </>
              )}
            </View>
          </SafeAreaView>
        </View>
      </View>
    </Modal>
  );
}

function CallButton({
  icon,
  label,
  color,
  iconColor = "#FFFFFF",
  size,
  textColor,
  onPress,
}: {
  icon: "close" | "call" | "mic" | "mic-off" | "volume-high" | "volume-mute";
  label: string;
  color: string;
  iconColor?: string;
  size: number;
  textColor: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      style={({ pressed }) => [styles.action, pressed && styles.actionPressed]}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
    >
      <View style={[styles.actionIcon, { width: size, height: size, borderRadius: size / 2, backgroundColor: color }]}>
        <Ionicons name={icon} size={24} color={iconColor} />
      </View>
      <Text style={[styles.actionLabel, { color: textColor }]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1 },
  desktopBackdrop: { alignItems: "center", justifyContent: "center", padding: 24 },
  panel: { flex: 1, width: "100%", overflow: "hidden" },
  desktopPanel: { flex: 0, borderWidth: 1, borderRadius: 28 },
  artworkWallpaper: { opacity: 0.62 },
  lightArtworkWallpaper: { opacity: 0.3 },
  wallpaperShade: { backgroundColor: "rgba(10, 14, 13, 0.56)" },
  lightWallpaperShade: { backgroundColor: "rgba(255, 255, 255, 0.74)" },
  safeArea: { flex: 1 },
  topBar: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 18, paddingVertical: 10 },
  topBarTitle: { flexDirection: "row", alignItems: "center", gap: 8 },
  topBarText: { fontSize: 15, fontWeight: "700" },
  topBarClose: { padding: 4 },
  identityScroll: { flex: 1 },
  identityContent: {
    flexGrow: 1,
    alignItems: "center",
    justifyContent: "center",
    width: "100%",
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  identity: { minHeight: 240, width: "100%", alignItems: "center", justifyContent: "center" },
  avatarHalo: { borderWidth: 1, borderRadius: 999, alignItems: "center", justifyContent: "center" },
  avatar: { alignItems: "center", justifyContent: "center" },
  name: { fontSize: 26, fontWeight: "700", marginTop: 24, textAlign: "center", maxWidth: "100%" },
  statusPill: {
    flexDirection: "row",
    alignItems: "center",
    borderRadius: 20,
    paddingHorizontal: 14,
    paddingVertical: 8,
    marginTop: 14,
  },
  statusDot: { width: 7, height: 7, borderRadius: 4, marginRight: 8 },
  status: { fontSize: 15, textAlign: "center" },
  errorCard: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 12,
    marginTop: 18,
    maxWidth: 360,
  },
  errorHint: { flex: 1, fontSize: 13, marginLeft: 8, textAlign: "center" },
  actions: { width: "100%", flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "center", paddingTop: 16, paddingBottom: 16, rowGap: 12 },
  action: { alignItems: "center", justifyContent: "center", minWidth: 68, minHeight: 78, flexShrink: 1 },
  actionPressed: { opacity: 0.72 },
  actionIcon: { alignItems: "center", justifyContent: "center" },
  actionLabel: { fontSize: 12, marginTop: 10, textAlign: "center" },
});
