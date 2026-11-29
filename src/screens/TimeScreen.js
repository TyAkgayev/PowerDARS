import React from 'react';
import { View, Text, ScrollView, StyleSheet, useWindowDimensions } from 'react-native';

// The alert feed will be connected when ingestion and scheduling are added.
export default function TimeScreen() {
  const { width } = useWindowDimensions();
  const isMobile = width < 768;

  return (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={[styles.content, isMobile && styles.contentMobile]}
    >
      <View style={styles.header}>
        <Text accessibilityRole="header" style={[styles.title, isMobile && styles.titleMobile]}>⏳ Time</Text>
        <Text style={styles.subtitle}>Important alerts and upcoming deadlines</Text>
      </View>

      <View style={styles.sectionHeader}>
        <Text accessibilityRole="header" style={styles.sectionTitle}>Needs attention</Text>
        <View style={styles.count}><Text style={styles.countText}>0</Text></View>
      </View>
      <View style={styles.emptyCard}>
        <View style={styles.iconCircle}><Text style={styles.emptyIcon}>⏳</Text></View>
        <Text style={styles.emptyTitle}>No alerts yet</Text>
        <Text style={styles.emptyText}>
          This is where time-sensitive notices and deadlines will appear, so you can keep track of what needs your attention.
        </Text>
        <View style={styles.note}>
          <Text style={styles.noteText}>Email alerts and reminders are not connected yet.</Text>
        </View>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#F0F4FF' },
  content: { padding: 32, paddingBottom: 40, width: '100%', maxWidth: 1100, alignSelf: 'center' },
  contentMobile: { padding: 20, paddingTop: 24, paddingBottom: 28 },
  header: { marginBottom: 32, paddingRight: 36 },
  title: { fontSize: 30, fontWeight: '800', color: '#1F2937' },
  titleMobile: { fontSize: 26 },
  subtitle: { fontSize: 14, lineHeight: 21, color: '#6B7280', marginTop: 8 },
  sectionHeader: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 14 },
  sectionTitle: { fontSize: 18, fontWeight: '700', color: '#1F2937' },
  count: { backgroundColor: '#E5EAFE', borderRadius: 12, minWidth: 26, paddingHorizontal: 8, paddingVertical: 3, alignItems: 'center' },
  countText: { color: '#4361EE', fontWeight: '700', fontSize: 12 },
  emptyCard: { backgroundColor: '#FFFFFF', borderRadius: 20, borderWidth: 1, borderColor: '#E5E7EB', alignItems: 'center', paddingHorizontal: 24, paddingVertical: 44 },
  iconCircle: { width: 72, height: 72, borderRadius: 36, backgroundColor: '#EEF2FF', alignItems: 'center', justifyContent: 'center', marginBottom: 20 },
  emptyIcon: { fontSize: 32 },
  emptyTitle: { fontSize: 21, fontWeight: '700', color: '#1F2937', textAlign: 'center' },
  emptyText: { fontSize: 15, lineHeight: 23, color: '#6B7280', textAlign: 'center', maxWidth: 420, marginTop: 10 },
  note: { marginTop: 24, backgroundColor: '#F5F7FF', borderRadius: 10, paddingHorizontal: 16, paddingVertical: 12 },
  noteText: { color: '#6B7280', fontSize: 12, lineHeight: 18, textAlign: 'center' },
});
