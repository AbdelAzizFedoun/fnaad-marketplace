import React from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import ScreenHeader from "../components/ScreenHeader";

const sections = [
  ["1. Complete your artist profile", "Add your artist or brand name, profile photo, biography, location, artistic practice, and contact details."],
  ["2. Prepare your artwork", "Use a clear title and high-quality photos. Add dimensions, materials, condition, creation method, price, availability, and delivery information."],
  ["3. Prove originality", "Only list work you created or are authorized to sell. Add sketches, work-in-progress photos, studio images, or other creation evidence when available."],
  ["4. Submit for review", "New artworks may be pending until FNAAD reviews them. Approved artworks become visible in the marketplace and can appear in Stories. Do not create duplicates while waiting."],
  ["5. Promote your work", "Use Studio Stories to show your process, new work, exhibitions, and availability. Keep captions accurate and link to the artwork listing."],
  ["6. Respond to buyers", "Check messages and purchase inquiries regularly. Answer questions about price, size, materials, delivery, and timing clearly."],
  ["7. Complete the transaction", "Confirm the artwork, price, delivery arrangement, and payment details. Package the work safely and keep the buyer informed."],
  ["8. Keep your storefront current", "Update prices, availability, delivery details, and photos when something changes. Remove sold or unavailable work."],
  ["9. Community and legal responsibility", "Do not use harassment, hate speech, scams, spam, or abusive content. You remain responsible for copyright, authenticity, fulfilment, tax, and legal obligations."],
];

export default function ArtistGuidelinesScreen() {
  return <View style={styles.container}><ScreenHeader title="Artist guide" /><ScrollView contentContainerStyle={styles.content}><Text style={styles.intro}>Follow these steps to set up your artist space, publish trustworthy work, attract buyers, and complete sales on FNAAD.</Text>{sections.map(([title, body]) => <View key={title}><Text style={styles.title}>{title}</Text><Text style={styles.body}>{body}</Text></View>)}</ScrollView></View>;
}

const styles = StyleSheet.create({ container: { flex: 1, backgroundColor: "#0B0A0C" }, content: { padding: 24, paddingBottom: 60 }, intro: { color: "#B7B2B8", fontSize: 14, lineHeight: 21, marginBottom: 8 }, title: { color: "#F0ECE4", fontSize: 15, fontWeight: "700", marginTop: 18, marginBottom: 7 }, body: { color: "#B7B2B8", fontSize: 13, lineHeight: 20 } });
