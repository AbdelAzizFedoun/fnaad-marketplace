import React from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import ScreenHeader from "../components/ScreenHeader";

const sections = [
  ["Information we collect", "FNAAD collects account details, contact information, profile content, artwork listings, orders, messages, and device notification details needed to provide the service."],
  ["How we use information", "We use this information to operate accounts, show artwork, process marketplace activity, support communication, prevent abuse, and improve the platform."],
  ["Sharing and visibility", "Public profile and artwork information may be visible to visitors. We do not sell personal information. We share information only when needed to provide a requested service, comply with law, or protect users and FNAAD."],
  ["Your choices", "You may update your profile, manage notifications, pause your account, or request account deletion from Settings. Some records may be retained where required for legal, safety, or financial reasons."],
  ["Contact", "For privacy questions or requests, contact FNAAD through the support page in this app."],
];

export default function PrivacyScreen() {
  return <View style={styles.container}><ScreenHeader title="Privacy policy" /><ScrollView contentContainerStyle={styles.content}>{sections.map(([title, body]) => <View key={title}><Text style={styles.title}>{title}</Text><Text style={styles.body}>{body}</Text></View>)}<Text style={styles.footer}>Last updated: December 2026</Text></ScrollView></View>;
}

const styles = StyleSheet.create({ container: { flex: 1, backgroundColor: "#0B0A0C" }, content: { padding: 24, paddingBottom: 60 }, title: { color: "#F0ECE4", fontSize: 15, fontWeight: "700", marginTop: 18, marginBottom: 7 }, body: { color: "#B7B2B8", fontSize: 13, lineHeight: 20 }, footer: { color: "#7D7880", fontSize: 10, textAlign: "center", marginTop: 32 } });
