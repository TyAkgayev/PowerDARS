import React, { useEffect, useState } from 'react';
import { View, Text, ScrollView, StyleSheet, useWindowDimensions, ActivityIndicator, TouchableOpacity, Linking } from 'react-native';

import { collection, onSnapshot, doc, updateDoc, serverTimestamp } from 'firebase/firestore';
import { db } from '../config/firebase';
import { useAuth } from '../context/AuthContext';
import { enablePushNotifications, checkPushNotificationsEnabled } from '../utils/pushNotifications';

const getCreatedAt = alert => alert.createdAt?.toMillis?.() || 0;

function formatCountdown(deadline, now) {
  if (!deadline || !/^\d{4}-\d{2}-\d{2}$/.test(deadline)) return 'Deadline needs review';
  const [year, month, day] = deadline.split('-').map(Number);
  const deadlineStart = new Date(year, month - 1, day);
  if (deadlineStart.getFullYear() !== year || deadlineStart.getMonth() !== month - 1 || deadlineStart.getDate() !== day) {
    return 'Deadline needs review';
  }

  const nextDay = new Date(year, month - 1, day + 1);
  const isDueToday = now >= deadlineStart && now < nextDay;
  const target = now < deadlineStart ? deadlineStart : nextDay;
  const diff = Math.abs(target.getTime() - now.getTime());
  const totalMinutes = Math.ceil(diff / 60000);
  const days = Math.floor(totalMinutes / (24 * 60));
  const hours = Math.floor((totalMinutes % (24 * 60)) / 60);
  const minutes = totalMinutes % 60;
  const duration = days ? `${days}d ${hours}h` : hours ? `${hours}h ${minutes}m` : `${minutes}m`;

  if (isDueToday) return `Due today · ${duration} left`;
  if (now < deadlineStart) return `In ${duration}`;
  return `Overdue · ${duration}`;
}

export default function TimeScreen() {
  const { width } = useWindowDimensions();
  const isMobile = width < 768;
  const { uid } = useAuth();
  const [feed, setFeed] = useState({ uid: null, alerts: [], loading: true, error: null });
  const [linkError, setLinkError] = useState(null);
  const [pushEnabled, setPushEnabled] = useState(false);
  const [pushBusy, setPushBusy] = useState(false);
  const [actionError, setActionError] = useState(null);
  const [resolving, setResolving] = useState(null);
  const [expandedAlertId, setExpandedAlertId] = useState(null);
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 30000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    let active = true;
    setPushEnabled(false);
    if (uid) checkPushNotificationsEnabled().then(enabled => { if (active) setPushEnabled(enabled); });
    return () => { active = false; };
  }, [uid]);

  const enablePush = async () => {
    setPushBusy(true);
    setActionError(null);
    try {
      await enablePushNotifications();
      setPushEnabled(true);
    } catch (error) {
      setActionError(error.message || 'Unable to enable notifications.');
    } finally {
      setPushBusy(false);
    }
  };

  const resolveAlert = async id => {
    setResolving(id);
    setActionError(null);
    try {
      await updateDoc(doc(db, 'users', uid, 'timeSensitiveAlerts', id), {
        status: 'resolved', resolvedAt: serverTimestamp(),
      });
    } catch {
      setActionError('Unable to resolve this alert. Please try again.');
    } finally {
      setResolving(null);
    }
  };

  useEffect(() => {
    setFeed({ uid, alerts: [], loading: true, error: null });
    setLinkError(null);
    if (!uid) return;
    return onSnapshot(collection(db, 'users', uid, 'timeSensitiveAlerts'), snapshot => {
      const alerts = snapshot.docs.map(doc => ({ ...doc.data(), id: doc.id }))
        .filter(alert => alert.status === 'open')
        .sort((a, b) => getCreatedAt(b) - getCreatedAt(a));
      setFeed({ uid, alerts, loading: false, error: null });
    }, () => setFeed({ uid, alerts: [], loading: false, error: 'Unable to load alerts. Please reopen Time to try again.' }));
  }, [uid]);

  const current = feed.uid === uid ? feed : { alerts: [], loading: true, error: null };
  const openSource = async url => {
    setLinkError(null);
    try {
      // Validate again here because user-owned documents can also be edited outside ingestion.
      if (typeof url !== 'string' || new URL(url).protocol !== 'https:') throw new Error('Invalid URL');
      await Linking.openURL(url);
    } catch {
      setLinkError('Unable to open the source link.');
    }
  };

  return (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={[styles.content, isMobile && styles.contentMobile]}
    >
      <View style={styles.header}>
        <Text accessibilityRole="header" style={[styles.title, isMobile && styles.titleMobile]}>⏳ Time</Text>
        <Text style={styles.subtitle}>Important alerts and upcoming deadlines</Text>
      </View>

      <View style={styles.notificationCard}>
        <View style={{ flex: 1 }}>
          <Text style={styles.notificationTitle}>Daily reminders</Text>
          <Text style={styles.notificationText}>Open alerts at 9:00 AM and 3:00 PM · New York time</Text>
        </View>
        <TouchableOpacity accessibilityRole="button" disabled={pushBusy || pushEnabled} onPress={enablePush} style={styles.enableButton}>
          <Text style={styles.sourceButtonText}>{pushBusy ? 'Enabling…' : pushEnabled ? '✓ Notifications enabled' : 'Enable notifications'}</Text>
        </TouchableOpacity>
      </View>
      {actionError && <Text accessibilityRole="alert" style={[styles.error, { marginBottom: 16 }]}>{actionError}</Text>}
      <View style={styles.sectionHeader}>
        <Text accessibilityRole="header" style={styles.sectionTitle}>Needs attention</Text>
        <View style={styles.count}><Text style={styles.countText}>{current.loading || current.error ? '—' : current.alerts.length}</Text></View>
      </View>
      {current.loading ? (
        <ActivityIndicator accessibilityLabel="Loading alerts" color="#4361EE" style={{ marginTop: 32 }} />
      ) : current.error ? (
        <Text accessibilityRole="alert" style={styles.error}>{current.error}</Text>
      ) : current.alerts.length ? (
        <View style={styles.alertList}>
          {linkError && <Text accessibilityRole="alert" style={styles.error}>{linkError}</Text>}
          {current.alerts.map(alert => (
            <View key={alert.id} style={styles.alertCard}>
              <TouchableOpacity
                accessibilityRole="button"
                accessibilityState={{ expanded: expandedAlertId === alert.id }}
                accessibilityLabel={`${expandedAlertId === alert.id ? 'Collapse' : 'Expand'} alert: ${alert.title}`}
                onPress={() => setExpandedAlertId(currentId => currentId === alert.id ? null : alert.id)}
                style={styles.alertToggle}
              >
                <View style={styles.alertRowTop}>
                  <View style={styles.alertMeta}>
                    <Text style={[styles.priority, ['high', 'critical'].includes(alert.priority) && styles.urgent]}>
                      {alert.priority || 'normal'}
                    </Text>
                    <Text style={styles.source}>{alert.category || alert.source}</Text>
                  </View>
                  <Text style={styles.expandIndicator}>{expandedAlertId === alert.id ? '−' : '+'}</Text>
                </View>
                <Text accessibilityRole="header" style={styles.alertTitle}>{alert.title}</Text>
                <Text style={styles.deadline}>{formatCountdown(alert.deadline, now)}</Text>
              </TouchableOpacity>
              {expandedAlertId === alert.id && (
                <View style={styles.alertDetails}>
                  {!!alert.summary && <Text style={styles.summary}>{alert.summary}</Text>}
                  <Text style={styles.detailDeadline}>{alert.deadline ? `Deadline · ${alert.deadline}` : 'Deadline needs review'}</Text>
                  {!!alert.excerpt && <Text style={styles.excerpt}>{alert.excerpt}</Text>}
                  <TouchableOpacity accessibilityRole="button" accessibilityLabel={`Mark ${alert.title} resolved`} disabled={resolving !== null} onPress={() => resolveAlert(alert.id)} style={styles.sourceButton}>
                    <Text style={styles.sourceButtonText}>{resolving === alert.id ? 'Resolving…' : 'Mark resolved'}</Text>
                  </TouchableOpacity>
                  {!!alert.sourceUrl && (
                    <TouchableOpacity accessibilityRole="link" accessibilityLabel={`View source for ${alert.title}`} onPress={() => openSource(alert.sourceUrl)} style={styles.sourceButton}>
                      <Text style={styles.sourceButtonText}>View source ↗</Text>
                    </TouchableOpacity>
                  )}
                </View>
              )}
            </View>
          ))}
        </View>
      ) : (
        <View style={styles.emptyCard}>
          <View style={styles.iconCircle}><Text style={styles.emptyIcon}>⏳</Text></View>
          <Text style={styles.emptyTitle}>No alerts yet</Text>
          <Text style={styles.emptyText}>
            Important notices will appear here when received. Alerts stay visible so you can keep track of what needs your attention.
          </Text>
          <View style={styles.note}>
            <Text style={styles.noteText}>Open alerts are included in your daily reminders until you mark them resolved.</Text>
          </View>
        </View>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  notificationCard: { backgroundColor: '#FFFFFF', borderRadius: 14, padding: 18, marginBottom: 24, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 12 },
  notificationTitle: { fontSize: 15, fontWeight: '700', color: '#1F2937' },
  notificationText: { fontSize: 13, lineHeight: 20, color: '#6B7280', marginTop: 4 },
  enableButton: { minHeight: 44, paddingHorizontal: 12, justifyContent: 'center', backgroundColor: '#EEF2FF', borderRadius: 8 },
  alertList: { gap: 16 },
  alertCard: { backgroundColor: '#FFFFFF', borderRadius: 16, borderWidth: 1, borderColor: '#E5E7EB', padding: 18 },
  alertToggle: { minHeight: 72 },
  alertRowTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  alertMeta: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, alignItems: 'center', marginBottom: 10, flex: 1 },
  expandIndicator: { color: '#6B7280', fontSize: 22, fontWeight: '500', paddingLeft: 12 },
  alertDetails: { borderTopWidth: 1, borderTopColor: '#E5E7EB', marginTop: 14, paddingTop: 2 },
  priority: { fontSize: 12, fontWeight: '700', textTransform: 'uppercase', color: '#4361EE', backgroundColor: '#EEF2FF', paddingHorizontal: 8, paddingVertical: 4, borderRadius: 6 },
  urgent: { color: '#B91C1C', backgroundColor: '#FEF2F2' },
  source: { fontSize: 12, color: '#6B7280', flexShrink: 1 },
  alertTitle: { fontSize: 19, fontWeight: '700', color: '#1F2937' },
  summary: { fontSize: 15, lineHeight: 23, color: '#4B5563', marginTop: 8 },
  deadline: { fontSize: 14, fontWeight: '700', color: '#4361EE', marginTop: 8 },
  detailDeadline: { fontSize: 13, fontWeight: '600', color: '#6B7280', marginTop: 12 },
  excerpt: { fontSize: 13, lineHeight: 20, color: '#6B7280', marginTop: 14, borderLeftWidth: 3, borderLeftColor: '#E5E7EB', paddingLeft: 12 },
  sourceButton: { alignSelf: 'flex-start', minHeight: 44, justifyContent: 'center', marginTop: 8 },
  sourceButtonText: { color: '#4361EE', fontWeight: '600', fontSize: 14 },
  error: { color: '#B91C1C', fontSize: 14, lineHeight: 22 },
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
