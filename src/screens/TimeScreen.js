import React, { useEffect, useState } from 'react';
import { View, Text, ScrollView, StyleSheet, useWindowDimensions, ActivityIndicator, TouchableOpacity, Linking, TextInput } from 'react-native';

import { collection, onSnapshot, doc, updateDoc, serverTimestamp, setDoc } from 'firebase/firestore';
import { db } from '../config/firebase';
import { useAuth } from '../context/AuthContext';
import { enablePushNotifications, checkPushNotificationsEnabled } from '../utils/pushNotifications';

const getCreatedAt = alert => alert.createdAt?.toMillis?.() || 0;

function formatCountdown(deadline, deadlineTime, now) {
  if (!deadline || !/^\d{4}-\d{2}-\d{2}$/.test(deadline)) return 'Deadline needs review';
  const [year, month, day] = deadline.split('-').map(Number);
  const deadlineStart = new Date(year, month - 1, day);
  if (deadlineStart.getFullYear() !== year || deadlineStart.getMonth() !== month - 1 || deadlineStart.getDate() !== day) {
    return 'Deadline needs review';
  }

  if (deadlineTime) {
    if (!isValidDeadlineTime(deadlineTime)) return 'Deadline needs review';
    const [hours, minutes] = deadlineTime.split(':').map(Number);
    const target = new Date(year, month - 1, day, hours, minutes);
    const totalSeconds = Math.ceil(Math.abs(target.getTime() - now.getTime()) / 1000);
    const duration = formatDuration(totalSeconds);
    return now < target ? `Due in ${duration}` : `Overdue · ${duration}`;
  }

  const nextDay = new Date(year, month - 1, day + 1);
  const isDueToday = now >= deadlineStart && now < nextDay;
  const target = now < deadlineStart ? deadlineStart : nextDay;
  const totalSeconds = Math.ceil(Math.abs(target.getTime() - now.getTime()) / 1000);
  const duration = formatDuration(totalSeconds);

  if (isDueToday) return `Due today · ${duration} left`;
  if (now < deadlineStart) return `In ${duration}`;
  return `Overdue · ${duration}`;
}

function formatDuration(totalSeconds) {
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (days) return `${days}d ${hours}h ${minutes}m ${seconds}s`;
  if (hours) return `${hours}h ${minutes}m ${seconds}s`;
  if (minutes) return `${minutes}m ${seconds}s`;
  return `${seconds}s`;
}

function isValidDeadlineTime(value) {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
}

function isValidDeadline(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function parseDeadlineInput(value) {
  const trimmed = value.trim();
  let month;
  let day;
  let year;

  const compact = /^(\d{2})(\d{2})(\d{2}|\d{4})$/.exec(trimmed);
  const separated = /^(\d{1,2})[-/](\d{1,2})[-/](\d{2}|\d{4})$/.exec(trimmed);
  if (compact) {
    [, month, day, year] = compact;
  } else if (separated) {
    [, month, day, year] = separated;
  } else {
    return null;
  }

  if (year.length === 2) year = `20${year}`;
  const isoDate = `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`;
  return isValidDeadline(isoDate) ? isoDate : null;
}

function formatDeadlineInput(value, previousValue) {
  const onlyDigits = /^\d+$/.test(value);
  const appendingDigit =
    /^\d{2}-\d{1,2}(?:-\d{1,4})?$/.test(previousValue) &&
    value.startsWith(previousValue) &&
    /^\d$/.test(value.slice(previousValue.length));
  // Preserve pasted separators: a short month or day carries a real boundary.
  if (!onlyDigits && !appendingDigit) return value;

  const digits = value.replace(/\D/g, '');
  if (digits.length <= 2) return digits;
  if (digits.length <= 4) return `${digits.slice(0, 2)}-${digits.slice(2)}`;
  return `${digits.slice(0, 2)}-${digits.slice(2, 4)}-${digits.slice(4)}`;
}

function normalizeDeadlineInput(value) {
  const parsed = parseDeadlineInput(value);
  if (!parsed) return value;
  const [year, month, day] = parsed.split('-');
  return `${month}-${day}-${year}`;
}

function formatDeadline(deadline, deadlineTime) {
  if (!deadline || !isValidDeadline(deadline)) return 'Deadline needs review';
  const [year, month, day] = deadline.split('-');
  const date = `${month}-${day}-${year}`;
  return deadlineTime && isValidDeadlineTime(deadlineTime) ? `${date} at ${deadlineTime}` : date;
}

function isAlertOverdue(alert, now) {
  if (!alert.deadline || !isValidDeadline(alert.deadline)) return false;
  const [year, month, day] = alert.deadline.split('-').map(Number);
  if (alert.deadlineTime && isValidDeadlineTime(alert.deadlineTime)) {
    const [hours, minutes] = alert.deadlineTime.split(':').map(Number);
    return now >= new Date(year, month - 1, day, hours, minutes);
  }
  const dayAfterDeadline = new Date(year, month - 1, day + 1);
  return now >= dayAfterDeadline;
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
  const [showAlertForm, setShowAlertForm] = useState(false);
  const [customTitle, setCustomTitle] = useState('');
  const [customSummary, setCustomSummary] = useState('');
  const [customDeadline, setCustomDeadline] = useState('');
  const [customDeadlineTime, setCustomDeadlineTime] = useState('');
  const [customCategory, setCustomCategory] = useState('');
  const [customPriority, setCustomPriority] = useState('normal');
  const [savingCustomAlert, setSavingCustomAlert] = useState(false);
  const [customAlertError, setCustomAlertError] = useState(null);

  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 1000);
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

  const saveCustomAlert = async () => {
    const title = customTitle.trim();
    const summary = customSummary.trim();
    const deadlineInput = customDeadline.trim();
    const deadlineTime = customDeadlineTime.trim();
    const deadline = deadlineInput ? parseDeadlineInput(deadlineInput) : null;
    const category = customCategory.trim();
    setCustomAlertError(null);

    if (!title || !summary) {
      setCustomAlertError('Add a title and description for this alert.');
      return;
    }
    if (!uid) {
      setCustomAlertError('Sign in before saving a custom alert.');
      return;
    }
    if (deadlineInput && !deadline) {
      setCustomAlertError('Enter a real deadline like MM-DD-YYYY, MM/DD/YYYY, 101226, or 10122026.');
      return;
    }
    if (deadlineTime && !isValidDeadlineTime(deadlineTime)) {
      setCustomAlertError('Enter a time in 24-hour HH:MM format, such as 16:30.');
      return;
    }
    if (deadlineTime && !deadline) {
      setCustomAlertError('Add a deadline date before adding a time.');
      return;
    }

    setSavingCustomAlert(true);
    try {
      const alertRef = doc(collection(db, 'users', uid, 'timeSensitiveAlerts'));
      await setDoc(alertRef, {
        source: 'manual',
        externalId: alertRef.id,
        title,
        summary,
        priority: customPriority,
        deadline,
        deadlineTime: deadlineTime || null,
        category: category || 'Personal',
        excerpt: null,
        sourceUrl: null,
        status: 'open',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      setCustomTitle('');
      setCustomSummary('');
      setCustomDeadline('');
      setCustomDeadlineTime('');
      setCustomCategory('');
      setCustomPriority('normal');
      setShowAlertForm(false);
    } catch {
      setCustomAlertError('Unable to save this alert. Please try again.');
    } finally {
      setSavingCustomAlert(false);
    }
  };

  useEffect(() => {
    setFeed({ uid, alerts: [], loading: true, error: null });
    setLinkError(null);
    if (!uid) return;
    return onSnapshot(collection(db, 'users', uid, 'timeSensitiveAlerts'), snapshot => {
      const alerts = snapshot.docs.map(doc => ({ ...doc.data(), id: doc.id }))
        .filter(alert => alert.status === 'open')
        .sort((a, b) => {
          const deadlineTime = (alert) => {
            if (!alert.deadline || !isValidDeadline(alert.deadline)) return Infinity;
            const [year, month, day] = alert.deadline.split('-').map(Number);
            const time = alert.deadlineTime && isValidDeadlineTime(alert.deadlineTime)
              ? alert.deadlineTime.split(':').map(Number)
              : [23, 59];
            return new Date(year, month - 1, day, time[0], time[1]).getTime();
          };
          return deadlineTime(a) - deadlineTime(b) || getCreatedAt(b) - getCreatedAt(a);
        });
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
      <View style={styles.customAlertSection}>
        <TouchableOpacity
          accessibilityRole="button"
          accessibilityState={{ expanded: showAlertForm }}
          onPress={() => { setShowAlertForm(value => !value); setCustomAlertError(null); }}
          style={styles.addAlertButton}
        >
          <Text style={styles.addAlertButtonText}>{showAlertForm ? '−  Cancel custom alert' : '+  Add custom alert'}</Text>
        </TouchableOpacity>
        {showAlertForm && (
          <View style={styles.customAlertCard}>
            <Text style={styles.customAlertTitle}>Create an alert</Text>
            <Text style={styles.inputLabel}>Title</Text>
            <TextInput
              accessibilityLabel="Alert title"
              style={styles.input}
              value={customTitle}
              onChangeText={setCustomTitle}
              placeholder="e.g. Renew car insurance"
              placeholderTextColor="#9CA3AF"
              maxLength={200}
              returnKeyType="next"
            />
            <Text style={styles.inputLabel}>Description</Text>
            <TextInput
              accessibilityLabel="Alert description"
              style={[styles.input, styles.multilineInput]}
              value={customSummary}
              onChangeText={setCustomSummary}
              placeholder="What do you need to remember?"
              placeholderTextColor="#9CA3AF"
              maxLength={4000}
              multiline
              textAlignVertical="top"
            />
            <View style={styles.optionalFields}>
              <View style={styles.optionalField}>
                <Text style={styles.inputLabel}>Deadline (optional)</Text>
                <TextInput
                  accessibilityLabel="Alert deadline"
                  style={styles.input}
                  value={customDeadline}
                  onChangeText={value => setCustomDeadline(previous => formatDeadlineInput(value, previous))}
                  onBlur={() => setCustomDeadline(value => normalizeDeadlineInput(value))}
                  placeholder="MM-DD-YYYY"
                  placeholderTextColor="#9CA3AF"
                  maxLength={10}
                  autoCapitalize="none"
                  keyboardType="numbers-and-punctuation"
                />
              </View>
              <View style={styles.optionalField}>
                <Text style={styles.inputLabel}>Time (optional, 24-hour)</Text>
                <TextInput
                  accessibilityLabel="Alert deadline time"
                  style={styles.input}
                  value={customDeadlineTime}
                  onChangeText={setCustomDeadlineTime}
                  placeholder="HH:MM"
                  placeholderTextColor="#9CA3AF"
                  maxLength={5}
                  autoCapitalize="none"
                  keyboardType="numbers-and-punctuation"
                />
              </View>
              <View style={styles.optionalField}>
                <Text style={styles.inputLabel}>Category (optional)</Text>
                <TextInput
                  accessibilityLabel="Alert category"
                  style={styles.input}
                  value={customCategory}
                  onChangeText={setCustomCategory}
                  placeholder="Personal"
                  placeholderTextColor="#9CA3AF"
                  maxLength={80}
                />
              </View>
            </View>
            <Text style={styles.inputLabel}>Priority</Text>
            <View style={styles.priorityOptions}>
              {['low', 'normal', 'high', 'critical'].map(priority => (
                <TouchableOpacity
                  key={priority}
                  accessibilityRole="button"
                  accessibilityState={{ selected: customPriority === priority }}
                  onPress={() => setCustomPriority(priority)}
                  style={[styles.priorityOption, customPriority === priority && styles.priorityOptionSelected]}
                >
                  <Text style={[styles.priorityOptionText, customPriority === priority && styles.priorityOptionTextSelected]}>{priority}</Text>
                </TouchableOpacity>
              ))}
            </View>
            {customAlertError && <Text accessibilityRole="alert" style={styles.error}>{customAlertError}</Text>}
            <TouchableOpacity accessibilityRole="button" disabled={savingCustomAlert} onPress={saveCustomAlert} style={[styles.saveAlertButton, savingCustomAlert && styles.disabledButton]}>
              <Text style={styles.saveAlertButtonText}>{savingCustomAlert ? 'Saving…' : 'Save alert'}</Text>
            </TouchableOpacity>
          </View>
        )}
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
                <Text style={[styles.deadline, isAlertOverdue(alert, now) && styles.overdueDeadline]}>{formatCountdown(alert.deadline, alert.deadlineTime, now)}</Text>
              </TouchableOpacity>
              {expandedAlertId === alert.id && (
                <View style={styles.alertDetails}>
                  {!!alert.summary && <Text style={styles.summary}>{alert.summary}</Text>}
                  <Text style={styles.detailDeadline}>{alert.deadline ? `Deadline · ${formatDeadline(alert.deadline, alert.deadlineTime)}` : 'Deadline needs review'}</Text>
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
            Add a custom alert above or wait for an important notice to arrive. Open alerts stay here until you mark them resolved.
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
  customAlertSection: { marginTop: -8, marginBottom: 22 },
  addAlertButton: { alignSelf: 'flex-start', minHeight: 44, justifyContent: 'center', paddingHorizontal: 4 },
  addAlertButtonText: { color: '#4361EE', fontWeight: '700', fontSize: 14 },
  customAlertCard: { backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: '#E5E7EB', borderRadius: 14, padding: 18, marginTop: 8, gap: 8 },
  customAlertTitle: { color: '#1F2937', fontSize: 17, fontWeight: '700', marginBottom: 4 },
  inputLabel: { color: '#4B5563', fontSize: 13, fontWeight: '600', marginTop: 4 },
  input: { width: '100%', minHeight: 44, borderWidth: 1, borderColor: '#D1D5DB', borderRadius: 9, paddingHorizontal: 12, paddingVertical: 10, color: '#1F2937', fontSize: 14, backgroundColor: '#FFFFFF' },
  multilineInput: { minHeight: 88, paddingTop: 10 },
  optionalFields: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  optionalField: { flex: 1, minWidth: 200, gap: 8 },
  priorityOptions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 2 },
  priorityOption: { paddingHorizontal: 12, paddingVertical: 8, borderWidth: 1, borderColor: '#D1D5DB', borderRadius: 20, backgroundColor: '#FFFFFF' },
  priorityOptionSelected: { borderColor: '#4361EE', backgroundColor: '#EEF2FF' },
  priorityOptionText: { color: '#6B7280', fontSize: 12, fontWeight: '600', textTransform: 'capitalize' },
  priorityOptionTextSelected: { color: '#4361EE' },
  saveAlertButton: { alignSelf: 'flex-start', minHeight: 44, justifyContent: 'center', paddingHorizontal: 18, borderRadius: 9, backgroundColor: '#4361EE', marginTop: 8 },
  saveAlertButtonText: { color: '#FFFFFF', fontWeight: '700', fontSize: 14 },
  disabledButton: { opacity: 0.6 },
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
  overdueDeadline: { color: '#B91C1C' },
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
