import React from "react";
import { Linking, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import ScreenHeader from "../components/ScreenHeader";

export default function SupportScreen() {
  const openWhatsApp = () => void Linking.openURL("https://wa.me/237688254466");
  return <View style={styles.container}><ScreenHeader title="Contact and support" /><ScrollView contentContainerStyle={styles.content}><Text style={styles.title}>We are here to help</Text><Text style={styles.body}>For account, artwork, order, payment, or copyright questions, contact the FNAAD support team. Include your account email and a short description of the issue.</Text><Pressable style={styles.button} onPress={openWhatsApp}><Text style={styles.buttonText}>Contact support on WhatsApp</Text></Pressable><Text style={styles.title}>FNAAD</Text><Text style={styles.body}>FNAAD is a marketplace helping people discover and connect with artists and original artwork from Cameroon and beyond.</Text><Text style={styles.body}>Company and founder information can be added here when the official legal entity details are finalized.</Text></ScrollView></View>;
}

const styles = StyleSheet.create({ container: { flex: 1, backgroundColor: "#0B0A0C" }, content: { padding: 24, paddingBottom: 60 }, title: { color: "#F0ECE4", fontSize: 17, fontWeight: "700", marginTop: 20, marginBottom: 8 }, body: { color: "#B7B2B8", fontSize: 13, lineHeight: 20, marginBottom: 12 }, button: { alignSelf: "flex-start", backgroundColor: "#D4AF37", borderRadius: 9, paddingVertical: 12, paddingHorizontal: 16, marginTop: 10 }, buttonText: { color: "#18130A", fontWeight: "700" } });
