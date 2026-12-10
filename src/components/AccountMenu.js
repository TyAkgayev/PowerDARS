import React, { useMemo, useState } from 'react';
import { Alert, Platform, Pressable, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { useApp } from '../context/AppContext';
import { useAuth } from '../context/AuthContext';

function initialsFor(name) {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return 'U';
  if (parts.length > 1) return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
  return parts[0].slice(0, 2).toUpperCase();
}

export default function AccountMenu() {
  const { user, logout } = useAuth();
  const { userName, saveUserName } = useApp();
  const [open, setOpen] = useState(false);
  const [nameDraft, setNameDraft] = useState('');
  const [saving, setSaving] = useState(false);
  const initials = useMemo(() => initialsFor(userName || user?.displayName || user?.email), [userName, user?.displayName, user?.email]);

  const showMenu = () => {
    setNameDraft(userName || user?.displayName || '');
    setOpen(true);
  };

  const saveName = async () => {
    const value = nameDraft.trim();
    if (!value) return;
    setSaving(true);
    try { await saveUserName(value); setOpen(false); }
    catch { if (Platform.OS === 'web') window.alert('Your name could not be saved. Please try again.'); else Alert.alert('Could not save name', 'Please try again.'); }
    finally { setSaving(false); }
  };

  const confirmSignOut = () => {
    const proceed = () => { setOpen(false); logout(); };
    if (Platform.OS === 'web') {
      if (window.confirm('Are you sure you want to sign out?')) proceed();
      return;
    }
    Alert.alert('Sign out?', 'Are you sure you want to sign out?', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Sign out', style: 'destructive', onPress: proceed },
    ]);
  };

  return <View style={styles.anchor} pointerEvents="box-none">
    <TouchableOpacity accessibilityRole="button" accessibilityLabel="Open account menu" accessibilityState={{ expanded: open }} onPress={showMenu} style={styles.avatarButton} activeOpacity={0.8}>
      <Text style={styles.avatarText}>{initials}</Text>
    </TouchableOpacity>
    {open && <View pointerEvents="box-none" style={styles.overlay}>
      <Pressable accessibilityLabel="Close account menu" onPress={() => setOpen(false)} style={StyleSheet.absoluteFill} />
      <View style={styles.menu}>
        <View style={styles.menuHeader}>
          <View style={styles.menuAvatar}><Text style={styles.avatarText}>{initials}</Text></View>
          <View style={styles.userCopy}><Text numberOfLines={1} style={styles.userName}>{userName || user?.displayName || 'Your account'}</Text><Text numberOfLines={1} style={styles.userEmail}>{user?.email || ''}</Text></View>
          <TouchableOpacity accessibilityLabel="Close account menu" onPress={() => setOpen(false)} style={styles.closeButton}><Text style={styles.closeText}>×</Text></TouchableOpacity>
        </View>
        <View style={styles.separator} />
        <Text style={styles.fieldLabel}>Display name</Text>
        <View style={styles.nameRow}>
          <TextInput accessibilityLabel="Display name" value={nameDraft} onChangeText={setNameDraft} placeholder="Your name" placeholderTextColor="#98A2B3" returnKeyType="done" onSubmitEditing={saveName} style={styles.nameInput} maxLength={80} />
          <TouchableOpacity accessibilityRole="button" accessibilityLabel="Save display name" disabled={saving || !nameDraft.trim()} onPress={saveName} style={[styles.saveButton, (saving || !nameDraft.trim()) && styles.disabled]}><Text style={styles.saveText}>{saving ? '…' : 'Save'}</Text></TouchableOpacity>
        </View>
        <View style={styles.separator} />
        <TouchableOpacity accessibilityRole="button" onPress={confirmSignOut} style={styles.signOutButton}><Text style={styles.signOutIcon}>↪</Text><Text style={styles.signOutText}>Sign out</Text></TouchableOpacity>
      </View>
    </View>}
  </View>;
}

const styles = StyleSheet.create({
  anchor: { ...StyleSheet.absoluteFillObject, zIndex: 1000 },
  avatarButton: { position: 'absolute', top: 13, right: 14, width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(255,255,255,0.84)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.95)', shadowColor: '#14213D', shadowOffset: { width: 0, height: 3 }, shadowOpacity: 0.14, shadowRadius: 12, elevation: 5 },
  avatarText: { color: '#334155', fontSize: 13, fontWeight: '800', letterSpacing: 0.2 },
  overlay: { ...StyleSheet.absoluteFillObject, zIndex: 1100 },
  menu: { position: 'absolute', top: 51, right: 0, width: 292, padding: 15, borderRadius: 22, backgroundColor: 'rgba(255,255,255,0.92)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.96)', shadowColor: '#18243A', shadowOffset: { width: 0, height: 12 }, shadowOpacity: 0.18, shadowRadius: 28, elevation: 15 },
  menuHeader: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  menuAvatar: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(230,237,255,0.95)' },
  userCopy: { flex: 1, minWidth: 0 }, userName: { color: '#172033', fontSize: 13, fontWeight: '750' }, userEmail: { color: '#7C8799', fontSize: 10, marginTop: 3 },
  closeButton: { width: 27, height: 27, alignItems: 'center', justifyContent: 'center', borderRadius: 14, backgroundColor: 'rgba(235,238,244,0.75)' }, closeText: { color: '#647084', fontSize: 20, lineHeight: 22 },
  separator: { height: 1, backgroundColor: 'rgba(45,57,77,0.09)', marginVertical: 13 },
  fieldLabel: { color: '#677286', fontSize: 10, fontWeight: '700', marginBottom: 6 },
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  nameInput: { flex: 1, height: 39, paddingHorizontal: 11, borderRadius: 12, color: '#172033', fontSize: 12, backgroundColor: 'rgba(245,247,251,0.9)', borderWidth: 1, borderColor: 'rgba(215,221,231,0.9)' },
  saveButton: { height: 37, minWidth: 57, borderRadius: 11, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 12, backgroundColor: '#4169E1' }, saveText: { color: '#FFFFFF', fontSize: 11, fontWeight: '700' }, disabled: { opacity: 0.5 },
  signOutButton: { minHeight: 39, flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 9, borderRadius: 11, backgroundColor: 'rgba(255,245,245,0.72)' }, signOutIcon: { color: '#C24141', fontSize: 17 }, signOutText: { color: '#B93838', fontSize: 12, fontWeight: '700' },
});
