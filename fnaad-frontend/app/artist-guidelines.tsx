import React from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import ScreenHeader from "../components/ScreenHeader";

const sections = [
  ["Create original work", "List work you created or are authorized to sell. Do not upload copies, stolen images, or work that infringes another person’s rights."],
  ["Describe listings honestly", "Use accurate titles, dimensions, materials, condition, price, delivery details, and photographs. Do not make misleading claims about authenticity or availability."],
  ["Respect buyers and the community", "Communicate clearly, keep commitments, and do not use harassment, hate speech, scams, or abusive content."],
  ["Copyright and evidence", "FNAAD may request evidence of authorship or authorization and may hide, review, or remove content when a rights concern is reported."],
  ["Seller responsibility", "Artists are responsible for fulfilling agreed transactions, communicating delivery arrangements, and following applicable laws and tax obligations."],
];

export default function ArtistGuidelinesScreen() {
  return <View style={styles.container}><ScreenHeader title="Artist guidelines" /><ScrollView contentContainerStyle={styles.content}><Text style={styles.intro}>These guidelines help artists present trustworthy work and keep FNAAD safe for buyers and creators.</Text>{sections.map(([title, body]) => <View key={title}><Text style={styles.title}>{title}</Text><Text style={styles.body}>{body}</Text></View>)}</ScrollView></View>;
}

const styles = StyleSheet.create({ container: { flex: 1, backgroundColor: "#0B0A0C" }, content: { padding: 24, paddingBottom: 60 }, intro: { color: "#B7B2B8", fontSize: 14, lineHeight: 21, marginBottom: 8 }, title: { color: "#F0ECE4", fontSize: 15, fontWeight: "700", marginTop: 18, marginBottom: 7 }, body: { color: "#B7B2B8", fontSize: 13, lineHeight: 20 } });
