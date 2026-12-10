import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator, Alert, Image, Linking, Platform, View, Text, ScrollView, TextInput, Modal,
  TouchableOpacity, StyleSheet, Switch, useWindowDimensions,
} from 'react-native';
import * as DocumentPicker from 'expo-document-picker';
import * as FileSystem from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';
import JSZip from 'jszip';
import { collection, deleteDoc, doc, onSnapshot, serverTimestamp, setDoc } from 'firebase/firestore';
import { deleteObject, getDownloadURL, ref, uploadBytes } from 'firebase/storage';
import { useApp } from '../context/AppContext';
import { db, storage } from '../config/firebase';
import { useAuth } from '../context/AuthContext';

const C = {
  primary: '#4361EE',
  primaryLight: '#EEF2FF',
  bg: '#F0F4FF',
  card: '#FFFFFF',
  text: '#1F2937',
  muted: '#6B7280',
  faint: '#9CA3AF',
  border: '#E5E7EB',
  green: '#22C55E',
  red: '#EF4444',
  orange: '#F59E0B',
};

const RN_DOCUMENT_TILES = [
  { id: 'id', title: 'ID', icon: '🪪' },
  { id: 'physical', title: 'Physical', icon: '🩺' },
  { id: 'rn-license', title: 'RN License', icon: '🏥' },
  { id: 'rn-registration', title: 'RN Registration', icon: '📋' },
  { id: 'tncc', title: 'TNCC', icon: '🚑' },
  { id: 'acls', title: 'ACLS', icon: '❤️' },
  { id: 'bls', title: 'BLS', icon: '🫀' },
  { id: 'resume', title: 'Resume', icon: '📄' },
  { id: 'covid', title: 'COVID', icon: '🧪' },
  { id: 'quantiferon', title: 'Quantiferon', icon: '🔬' },
  { id: 'social-security', title: 'Social Security', icon: '🔒' },
  { id: 'mmr', title: 'MMR', icon: '💉' },
  { id: 'flu-shot', title: 'Flu Shot', icon: '🌡️' },
];

function fileLabel(value = '') {
  return value.replace(/[\\/:*?"<>|]/g, '_').slice(0, 120) || 'document';
}

function isImageFile(file) {
  return String(file.mimeType || '').startsWith('image/');
}

function documentDate(value) {
  const date = value?.toDate?.() || (value ? new Date(value) : null);
  return date && !Number.isNaN(date.getTime()) ? date.toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' }) : '';
}

// ─── Edit Modal ─────────────────────────────────────────────────────────────
function RNEditModal({ visible, profile, onSave, onClose }) {
  const [form, setForm] = useState({
    licenseNumber: profile.licenseNumber || '',
    expiration: profile.expiration || '',
    state: profile.state || '',
    compact: profile.compact || false,
    ceCredits: profile.ceCredits || '',
    ceRequired: profile.ceRequired || '',
    notes: profile.notes || '',
  });

  const set = (key, val) => setForm(f => ({ ...f, [key]: val }));

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <TouchableOpacity style={m.overlay} onPress={onClose} activeOpacity={1}>
        <TouchableOpacity activeOpacity={1} style={m.box}>
          <Text style={m.title}>RN License Details</Text>

          <Text style={m.label}>License Number</Text>
          <TextInput
            style={m.input}
            value={form.licenseNumber}
            onChangeText={v => set('licenseNumber', v)}
            placeholder="e.g. RN-1234567"
            placeholderTextColor={C.faint}
            autoFocus
          />

          <Text style={m.label}>Expiration Date</Text>
          <TextInput
            style={m.input}
            value={form.expiration}
            onChangeText={v => set('expiration', v)}
            placeholder="MM/DD/YYYY"
            placeholderTextColor={C.faint}
          />

          <Text style={m.label}>State</Text>
          <TextInput
            style={m.input}
            value={form.state}
            onChangeText={v => set('state', v)}
            placeholder="e.g. NY"
            placeholderTextColor={C.faint}
            autoCapitalize="characters"
          />

          <View style={m.switchRow}>
            <Text style={m.switchLabel}>Compact License</Text>
            <Switch
              value={form.compact}
              onValueChange={v => set('compact', v)}
              trackColor={{ false: C.border, true: C.primary }}
              thumbColor="#fff"
            />
          </View>

          <Text style={m.label}>CE Credits Completed</Text>
          <TextInput
            style={m.input}
            value={form.ceCredits}
            onChangeText={v => set('ceCredits', v)}
            placeholder="e.g. 18"
            placeholderTextColor={C.faint}
            keyboardType="number-pad"
          />

          <Text style={m.label}>CE Credits Required</Text>
          <TextInput
            style={m.input}
            value={form.ceRequired}
            onChangeText={v => set('ceRequired', v)}
            placeholder="e.g. 30"
            placeholderTextColor={C.faint}
            keyboardType="number-pad"
          />

          <Text style={m.label}>Notes</Text>
          <TextInput
            style={[m.input, m.textarea]}
            value={form.notes}
            onChangeText={v => set('notes', v)}
            placeholder="Any additional notes..."
            placeholderTextColor={C.faint}
            multiline
          />

          <View style={m.actions}>
            <TouchableOpacity style={m.cancelBtn} onPress={onClose}>
              <Text style={m.cancelTxt}>Cancel</Text>
            </TouchableOpacity>
            <TouchableOpacity style={m.saveBtn} onPress={() => { onSave(form); onClose(); }}>
              <Text style={m.saveTxt}>Save</Text>
            </TouchableOpacity>
          </View>
        </TouchableOpacity>
      </TouchableOpacity>
    </Modal>
  );
}

// ─── Info Row ───────────────────────────────────────────────────────────────
function InfoRow({ label, value, color }) {
  return (
    <View style={r.row}>
      <Text style={r.label}>{label}</Text>
      <Text style={[r.value, color && { color }]}>{value || '—'}</Text>
    </View>
  );
}

// ─── CE Progress Bar ────────────────────────────────────────────────────────
function CEProgress({ completed, required }) {
  const c = parseInt(completed) || 0;
  const r2 = parseInt(required) || 0;
  const pct = r2 > 0 ? Math.min(c / r2, 1) : 0;
  const color = pct >= 1 ? C.green : pct >= 0.5 ? C.orange : C.red;

  return (
    <View style={ce.wrap}>
      <View style={ce.header}>
        <Text style={ce.label}>CE Credits Progress</Text>
        <Text style={[ce.count, { color }]}>{c} / {r2 || '?'}</Text>
      </View>
      <View style={ce.track}>
        <View style={[ce.fill, { width: `${pct * 100}%`, backgroundColor: color }]} />
      </View>
    </View>
  );
}

function daysUntilExpiry(dateStr) {
  if (!dateStr) return null;
  const parts = dateStr.split('/');
  if (parts.length !== 3) return null;
  const d = new Date(`${parts[2]}-${parts[0].padStart(2,'0')}-${parts[1].padStart(2,'0')}T00:00:00`);
  if (isNaN(d)) return null;
  const today = new Date(); today.setHours(0,0,0,0);
  return Math.round((d - today) / 86400000);
}

function RNDocumentTile({ tile, files, onOpen, onShare, sharing }) {
  const newest = files[0];
  return <View style={s.documentTile}>
    <TouchableOpacity accessibilityRole="button" accessibilityLabel={`${tile.title}, ${files.length} files`} onPress={onOpen} activeOpacity={0.82}>
      <View style={s.documentTileHeader}><Text style={s.documentTileIcon}>{tile.icon}</Text><Text numberOfLines={1} style={s.documentCount}>{files.length || '—'}</Text></View>
      {newest && isImageFile(newest)
        ? <Image source={{ uri: newest.url }} style={s.documentPreviewImage} resizeMode="cover" />
        : <View style={s.documentPreview}><Text style={s.documentPreviewIcon}>{newest?.mimeType === 'application/pdf' ? '📕' : '📄'}</Text><Text numberOfLines={2} style={s.documentPreviewName}>{newest?.name || 'Tap to add documents'}</Text></View>}
      <Text numberOfLines={1} style={s.documentTileTitle}>{tile.title}</Text>
      {newest?.createdAt && <Text style={s.documentDate}>{documentDate(newest.createdAt)}</Text>}
    </TouchableOpacity>
    {files.length > 0 && <TouchableOpacity accessibilityRole="button" accessibilityLabel={`Share ${tile.title} documents`} disabled={sharing} onPress={onShare} style={s.documentShareButton}>
      {sharing ? <ActivityIndicator size="small" color={C.primary} /> : <Text style={s.documentShareText}>Share ↗</Text>}
    </TouchableOpacity>}
  </View>;
}

// ─── Main Screen ────────────────────────────────────────────────────────────
export default function RNScreen() {
  const { rnProfile, saveRNProfile } = useApp();
  const { uid } = useAuth();
  const { width } = useWindowDimensions();
  const isMobile = width < 768;
  const [editVisible, setEditVisible] = useState(false);
  const [filesByTile, setFilesByTile] = useState({});
  const [selectedTile, setSelectedTile] = useState(null);
  const [uploadingTile, setUploadingTile] = useState(null);
  const [sharingTile, setSharingTile] = useState(null);
  const [documentError, setDocumentError] = useState('');

  useEffect(() => {
    if (!uid) { setFilesByTile({}); return undefined; }
    let active = true;
    const unsubscribers = RN_DOCUMENT_TILES.map(tile => onSnapshot(
      collection(db, 'users', uid, 'rnDocumentTiles', tile.id, 'files'),
      async snapshot => {
        try {
          const files = await Promise.all(snapshot.docs.map(async item => {
            const data = item.data();
            const url = data.url || await getDownloadURL(ref(storage, data.storagePath));
            return { id: item.id, ...data, url };
          }));
          if (!active) return;
          files.sort((a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0));
          setFilesByTile(current => ({ ...current, [tile.id]: files }));
        } catch {
          if (active) setDocumentError('Unable to load your RN documents. Check your connection and try again.');
        }
      },
      () => setDocumentError('Unable to load your RN documents. Check your connection and try again.'),
    ));
    return () => { active = false; unsubscribers.forEach(unsubscribe => unsubscribe()); };
  }, [uid]);

  const uploadToTile = async tile => {
    if (!uid || uploadingTile) return;
    setDocumentError('');
    try {
      const picked = await DocumentPicker.getDocumentAsync({ type: '*/*', multiple: true, copyToCacheDirectory: true });
      if (picked.canceled || !picked.assets?.length) return;
      setUploadingTile(tile.id);
      for (const asset of picked.assets) {
        if (asset.size && asset.size > 25 * 1024 * 1024) {
          setDocumentError(`${asset.name} is larger than the 25 MB per-file limit.`);
          continue;
        }
        const fileRef = doc(collection(db, 'users', uid, 'rnDocumentTiles', tile.id, 'files'));
        const storagePath = `users/${uid}/rnDocuments/${tile.id}/${fileRef.id}`;
        const response = await fetch(asset.uri);
        if (!response.ok) throw new Error(`Could not read ${asset.name}.`);
        const blob = await response.blob();
        const objectRef = ref(storage, storagePath);
        try {
          await uploadBytes(objectRef, blob, { contentType: asset.mimeType || 'application/octet-stream' });
          await setDoc(fileRef, {
            name: asset.name || 'Document',
            mimeType: asset.mimeType || blob.type || 'application/octet-stream',
            size: asset.size || blob.size || null,
            storagePath,
            createdAt: serverTimestamp(),
          });
        } catch (error) {
          await deleteObject(objectRef).catch(() => {});
          throw error;
        }
      }
    } catch (error) {
      setDocumentError(error.message || 'Unable to upload these files. Please try again.');
    } finally { setUploadingTile(null); }
  };

  const shareTile = async tile => {
    const files = filesByTile[tile.id] || [];
    if (!files.length || sharingTile) return;
    setDocumentError('');
    let temporaryUri = null;
    setSharingTile(tile.id);
    try {
      if (!(await Sharing.isAvailableAsync())) throw new Error('Sharing is not available on this device.');
      if (files.length === 1) {
        const file = files[0];
        temporaryUri = `${FileSystem.cacheDirectory}${Date.now()}-${fileLabel(file.name)}`;
        await FileSystem.downloadAsync(file.url, temporaryUri);
        await Sharing.shareAsync(temporaryUri, { mimeType: file.mimeType, dialogTitle: `Share ${tile.title}` });
      } else {
        const archive = new JSZip();
        for (const [index, file] of files.entries()) {
          const response = await fetch(file.url);
          if (!response.ok) throw new Error(`Could not download ${file.name} for sharing.`);
          archive.file(`${String(index + 1).padStart(2, '0')}-${fileLabel(file.name)}`, await response.arrayBuffer(), { date: file.createdAt?.toDate?.() || new Date() });
        }
        const base64 = await archive.generateAsync({ type: 'base64', compression: 'STORE' });
        temporaryUri = `${FileSystem.cacheDirectory}${fileLabel(tile.title)}-${Date.now()}.zip`;
        await FileSystem.writeAsStringAsync(temporaryUri, base64, { encoding: FileSystem.EncodingType.Base64 });
        await Sharing.shareAsync(temporaryUri, { mimeType: 'application/zip', dialogTitle: `Share ${tile.title}` });
      }
    } catch (error) {
      setDocumentError(error.message || 'Unable to share these documents.');
    } finally {
      if (temporaryUri) FileSystem.deleteAsync(temporaryUri, { idempotent: true }).catch(() => {});
      setSharingTile(null);
    }
  };

  const removeDocument = async (tile, file) => {
    try {
      await deleteObject(ref(storage, file.storagePath));
      await deleteDoc(doc(db, 'users', uid, 'rnDocumentTiles', tile.id, 'files', file.id));
    } catch {
      setDocumentError('Unable to remove this document. Please try again.');
    }
  };

  const openDocument = async file => {
    try { await Linking.openURL(file.url); }
    catch { setDocumentError('Unable to open this document preview.'); }
  };

  const confirmRemoveDocument = (tile, file) => {
    const remove = () => removeDocument(tile, file);
    if (Platform.OS === 'web') {
      if (window.confirm(`Remove ${file.name} from ${tile.title}?`)) remove();
      return;
    }
    Alert.alert('Remove document?', `Remove ${file.name} from ${tile.title}?`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Remove', style: 'destructive', onPress: remove },
    ]);
  };

  const days = daysUntilExpiry(rnProfile.expiration);
  const expiryColor = days === null ? C.muted : days < 30 ? C.red : days < 90 ? C.orange : C.green;
  const expiryLabel = days === null ? '—' : days < 0 ? 'Expired' : `${days}d`;

  return (
    <ScrollView
      style={s.screen}
      contentContainerStyle={[s.content, isMobile && s.contentMobile]}
      showsVerticalScrollIndicator={false}
    >
      {/* Header */}
      <View style={[s.header, isMobile && s.headerMobile]}>
        <View>
          <Text style={[s.title, isMobile && s.titleMobile]}>🏥 RN License</Text>
          <Text style={s.sub}>Registered Nurse License Tracker</Text>
        </View>
        <TouchableOpacity style={s.editBtn} onPress={() => setEditVisible(true)}>
          <Text style={s.editBtnTxt}>Edit</Text>
        </TouchableOpacity>
      </View>

      <View style={s.documentsSection}>
        <View style={s.documentsHeading}>
          <View><Text style={s.documentsTitle}>Work documents</Text><Text style={s.documentsSubtitle}>Upload and share your work credentials and records.</Text></View>
        </View>
        {!!documentError && <Text accessibilityRole="alert" style={s.documentError}>{documentError}</Text>}
        <View style={s.documentGrid}>
          {RN_DOCUMENT_TILES.map(tile => <RNDocumentTile
            key={tile.id}
            tile={tile}
            files={filesByTile[tile.id] || []}
            onOpen={() => { setSelectedTile(tile); setDocumentError(''); }}
            onShare={() => shareTile(tile)}
            sharing={sharingTile === tile.id}
          />)}
        </View>
      </View>

      {/* License Card */}
      <TouchableOpacity
        style={[s.card, isMobile && s.cardMobile]}
        onPress={() => setEditVisible(true)}
        activeOpacity={0.85}
      >
        {/* Left: license badge */}
        <View style={s.badge}>
          <Text style={s.badgeIcon}>🏥</Text>
          <Text style={s.badgeTitle}>RN</Text>
          <Text style={s.badgeSub}>{rnProfile.state || '??'}</Text>
          {rnProfile.compact && (
            <View style={s.compactTag}>
              <Text style={s.compactTxt}>COMPACT</Text>
            </View>
          )}
        </View>

        {/* Right: details */}
        <View style={s.details}>
          <InfoRow label="License #" value={rnProfile.licenseNumber} />
          <InfoRow label="Expiration" value={rnProfile.expiration} color={expiryColor} />
          <InfoRow label="State" value={rnProfile.state} />
          <View style={r.row}>
            <Text style={r.label}>Days to Expiry</Text>
            <Text style={[r.value, { color: expiryColor, fontWeight: '800' }]}>{expiryLabel}</Text>
          </View>
        </View>
      </TouchableOpacity>

      {/* CE Progress */}
      <View style={s.ceCard}>
        <CEProgress completed={rnProfile.ceCredits} required={rnProfile.ceRequired} />
      </View>

      {/* Notes */}
      {!!rnProfile.notes && (
        <View style={s.notesCard}>
          <Text style={s.notesLabel}>Notes</Text>
          <Text style={s.notesText}>{rnProfile.notes}</Text>
        </View>
      )}

      {/* Empty state hint */}
      {!rnProfile.licenseNumber && (
        <View style={s.empty}>
          <Text style={s.emptyIcon}>🏥</Text>
          <Text style={s.emptyTitle}>No license info yet</Text>
          <Text style={s.emptySub}>Tap "Edit" to add your RN license details.</Text>
        </View>
      )}

      <RNEditModal
        visible={editVisible}
        profile={rnProfile}
        onSave={saveRNProfile}
        onClose={() => setEditVisible(false)}
      />
      <Modal visible={!!selectedTile} transparent animationType="fade" onRequestClose={() => setSelectedTile(null)}>
        <View style={s.documentModalBackdrop}>
          <View style={[s.documentModal, isMobile && s.documentModalMobile]}>
            {!!selectedTile && <>
              <View style={s.documentModalHeader}>
                <View style={s.documentModalHeading}><Text style={s.documentModalIcon}>{selectedTile.icon}</Text><View><Text style={s.documentModalTitle}>{selectedTile.title}</Text><Text style={s.documentModalSub}>{(filesByTile[selectedTile.id] || []).length} uploaded {(filesByTile[selectedTile.id] || []).length === 1 ? 'file' : 'files'}</Text></View></View>
                <TouchableOpacity accessibilityLabel="Close documents" onPress={() => setSelectedTile(null)} style={s.documentClose}><Text style={s.documentCloseText}>×</Text></TouchableOpacity>
              </View>
              {!!documentError && <Text accessibilityRole="alert" style={s.documentError}>{documentError}</Text>}
              <View style={s.documentModalActions}>
                <TouchableOpacity disabled={uploadingTile === selectedTile.id} onPress={() => uploadToTile(selectedTile)} style={[s.documentPrimaryButton, uploadingTile === selectedTile.id && s.documentDisabled]}>
                  {uploadingTile === selectedTile.id ? <ActivityIndicator color="#fff" /> : <Text style={s.documentPrimaryText}>＋ Add files</Text>}
                </TouchableOpacity>
                {!!filesByTile[selectedTile.id]?.length && <TouchableOpacity disabled={sharingTile === selectedTile.id} onPress={() => shareTile(selectedTile)} style={s.documentSecondaryButton}>
                  {sharingTile === selectedTile.id ? <ActivityIndicator color={C.primary} /> : <Text style={s.documentSecondaryText}>Share {filesByTile[selectedTile.id].length > 1 ? 'all' : 'file'} ↗</Text>}
                </TouchableOpacity>}
              </View>
              <ScrollView style={s.documentFileList} contentContainerStyle={s.documentFileListContent}>
                {(filesByTile[selectedTile.id] || []).length ? filesByTile[selectedTile.id].map(file => <View key={file.id} style={s.documentFileCard}>
                  <TouchableOpacity accessibilityRole="button" accessibilityLabel={`Preview ${file.name}`} onPress={() => openDocument(file)} style={s.documentFilePreview}>
                    {isImageFile(file) ? <Image source={{ uri: file.url }} style={s.documentFileImage} resizeMode="cover" /> : <View style={s.documentFileIcon}><Text style={s.documentFileIconText}>{file.mimeType === 'application/pdf' ? '📕' : '📄'}</Text></View>}
                    <View style={s.documentFileInfo}><Text numberOfLines={2} style={s.documentFileName}>{file.name}</Text><Text style={s.documentFileMeta}>{file.size ? `${(file.size / (1024 * 1024)).toFixed(1)} MB` : 'File'}{documentDate(file.createdAt) ? ` · ${documentDate(file.createdAt)}` : ''}</Text><Text style={s.documentPreviewLink}>Tap to preview</Text></View>
                  </TouchableOpacity>
                  <TouchableOpacity accessibilityRole="button" accessibilityLabel={`Remove ${file.name}`} onPress={() => confirmRemoveDocument(selectedTile, file)} style={s.documentRemove}><Text style={s.documentRemoveText}>Remove</Text></TouchableOpacity>
                </View>) : <View style={s.documentEmpty}><Text style={s.documentEmptyIcon}>{selectedTile.icon}</Text><Text style={s.documentEmptyTitle}>No files yet</Text><Text style={s.documentEmptyCopy}>Add one or more files to this document tile.</Text></View>}
              </ScrollView>
            </>}
          </View>
        </View>
      </Modal>
    </ScrollView>
  );
}

// ─── Styles ─────────────────────────────────────────────────────────────────
const s = StyleSheet.create({
  documentsSection: { marginBottom: 22 },
  documentsHeading: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 },
  documentsTitle: { color: C.text, fontSize: 18, fontWeight: '800' },
  documentsSubtitle: { color: C.muted, fontSize: 12, marginTop: 4 },
  documentGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  documentTile: { width: '31.8%', minWidth: 145, padding: 11, borderRadius: 15, backgroundColor: 'rgba(255,255,255,0.94)', borderWidth: 1, borderColor: '#E7ECF5', shadowColor: '#12203A', shadowOffset: { width: 0, height: 3 }, shadowOpacity: 0.06, shadowRadius: 10, elevation: 2 },
  documentTileHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 7 },
  documentTileIcon: { fontSize: 20 },
  documentCount: { color: C.faint, fontSize: 10, fontWeight: '700' },
  documentPreview: { minHeight: 66, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, padding: 7, borderRadius: 9, backgroundColor: '#F4F6FB' },
  documentPreviewImage: { width: '100%', height: 66, borderRadius: 9, backgroundColor: '#F4F6FB' },
  documentPreviewIcon: { fontSize: 20 },
  documentPreviewName: { flex: 1, color: C.muted, fontSize: 9, lineHeight: 13 },
  documentTileTitle: { color: C.text, fontSize: 12, fontWeight: '750', marginTop: 8 },
  documentDate: { color: C.faint, fontSize: 9, marginTop: 3 },
  documentShareButton: { minHeight: 30, alignItems: 'center', justifyContent: 'center', marginTop: 8, borderRadius: 9, backgroundColor: C.primaryLight },
  documentShareText: { color: C.primary, fontSize: 10, fontWeight: '700' },
  documentError: { color: C.red, fontSize: 11, lineHeight: 16, padding: 10, marginBottom: 9, borderRadius: 10, backgroundColor: '#FEF2F2' },
  documentModalBackdrop: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 16, backgroundColor: 'rgba(17,24,39,0.48)' },
  documentModal: { width: '100%', maxWidth: 600, maxHeight: '88%', padding: 18, borderRadius: 22, backgroundColor: '#FFFFFF' },
  documentModalMobile: { maxHeight: '82%' },
  documentModalHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 13 },
  documentModalHeading: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  documentModalIcon: { fontSize: 27 },
  documentModalTitle: { color: C.text, fontSize: 18, fontWeight: '800' },
  documentModalSub: { color: C.muted, fontSize: 11, marginTop: 3 },
  documentClose: { width: 32, height: 32, alignItems: 'center', justifyContent: 'center', borderRadius: 16, backgroundColor: '#F1F3F8' },
  documentCloseText: { color: C.muted, fontSize: 22, lineHeight: 23 },
  documentModalActions: { flexDirection: 'row', gap: 8, marginBottom: 12 },
  documentPrimaryButton: { minHeight: 40, flex: 1, alignItems: 'center', justifyContent: 'center', borderRadius: 11, backgroundColor: C.primary },
  documentPrimaryText: { color: '#FFFFFF', fontSize: 12, fontWeight: '700' },
  documentSecondaryButton: { minHeight: 40, flex: 1, alignItems: 'center', justifyContent: 'center', borderRadius: 11, backgroundColor: C.primaryLight },
  documentSecondaryText: { color: C.primary, fontSize: 12, fontWeight: '700' },
  documentDisabled: { opacity: 0.6 },
  documentFileList: { flexGrow: 0, minHeight: 100 },
  documentFileListContent: { gap: 9, paddingBottom: 4 },
  documentFileCard: { flexDirection: 'row', alignItems: 'center', gap: 8, padding: 8, borderRadius: 13, borderWidth: 1, borderColor: '#E7ECF5', backgroundColor: '#FCFCFE' },
  documentFilePreview: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 10 },
  documentFileImage: { width: 62, height: 62, borderRadius: 9, backgroundColor: '#F1F3F8' },
  documentFileIcon: { width: 62, height: 62, alignItems: 'center', justifyContent: 'center', borderRadius: 9, backgroundColor: '#F1F3F8' },
  documentFileIconText: { fontSize: 25 },
  documentFileInfo: { flex: 1, minWidth: 0 },
  documentFileName: { color: C.text, fontSize: 11, fontWeight: '700' },
  documentFileMeta: { color: C.faint, fontSize: 9, marginTop: 4 },
  documentPreviewLink: { color: C.primary, fontSize: 9, fontWeight: '600', marginTop: 4 },
  documentRemove: { padding: 6 },
  documentRemoveText: { color: C.red, fontSize: 10, fontWeight: '700' },
  documentEmpty: { minHeight: 180, alignItems: 'center', justifyContent: 'center', padding: 20 },
  documentEmptyIcon: { fontSize: 34, marginBottom: 7 },
  documentEmptyTitle: { color: C.text, fontSize: 14, fontWeight: '700' },
  documentEmptyCopy: { color: C.muted, fontSize: 11, textAlign: 'center', marginTop: 4 },
  screen: { flex: 1, backgroundColor: C.bg },
  content: { padding: 28 },
  contentMobile: { padding: 16 },

  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 24 },
  headerMobile: { marginBottom: 16 },
  title: { fontSize: 26, fontWeight: '700', color: C.text },
  titleMobile: { fontSize: 20 },
  sub: { fontSize: 14, color: C.muted, marginTop: 4 },

  editBtn: { backgroundColor: C.primaryLight, paddingHorizontal: 14, paddingVertical: 8, borderRadius: 10 },
  editBtnTxt: { fontSize: 13, fontWeight: '600', color: C.primary },

  card: {
    backgroundColor: C.card,
    borderRadius: 18,
    padding: 20,
    flexDirection: 'row',
    gap: 20,
    marginBottom: 16,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.06,
    shadowRadius: 10,
    elevation: 2,
  },
  cardMobile: { flexDirection: 'column' },

  badge: {
    width: 120,
    backgroundColor: C.primary,
    borderRadius: 14,
    padding: 16,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
  },
  badgeIcon: { fontSize: 28 },
  badgeTitle: { fontSize: 22, fontWeight: '800', color: '#fff' },
  badgeSub: { fontSize: 14, fontWeight: '600', color: 'rgba(255,255,255,0.8)' },
  compactTag: {
    marginTop: 6,
    backgroundColor: 'rgba(255,255,255,0.25)',
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  compactTxt: { fontSize: 10, fontWeight: '700', color: '#fff' },

  details: { flex: 1, justifyContent: 'center', gap: 2 },

  ceCard: {
    backgroundColor: C.card,
    borderRadius: 16,
    padding: 18,
    marginBottom: 16,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.06,
    shadowRadius: 10,
    elevation: 2,
  },
  notesCard: {
    backgroundColor: C.card,
    borderRadius: 16,
    padding: 18,
    marginBottom: 16,
  },
  notesLabel: { fontSize: 13, fontWeight: '600', color: C.muted, marginBottom: 8 },
  notesText: { fontSize: 14, color: C.text, lineHeight: 20 },

  empty: { alignItems: 'center', paddingVertical: 48 },
  emptyIcon: { fontSize: 48, marginBottom: 12 },
  emptyTitle: { fontSize: 17, fontWeight: '600', color: C.text, marginBottom: 6 },
  emptySub: { fontSize: 14, color: C.muted, textAlign: 'center' },
});

const r = StyleSheet.create({
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: C.border },
  label: { fontSize: 13, color: C.muted, fontWeight: '500' },
  value: { fontSize: 14, fontWeight: '700', color: C.text },
});

const ce = StyleSheet.create({
  wrap: {},
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 },
  label: { fontSize: 14, fontWeight: '600', color: C.text },
  count: { fontSize: 15, fontWeight: '800' },
  track: { height: 10, backgroundColor: C.bg, borderRadius: 6, overflow: 'hidden' },
  fill: { height: 10, borderRadius: 6 },
});

const m = StyleSheet.create({
  overlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.4)', alignItems: 'center', justifyContent: 'center', padding: 24 },
  box: { backgroundColor: C.card, borderRadius: 20, padding: 24, width: '100%', maxWidth: 380 },
  title: { fontSize: 18, fontWeight: '700', color: C.text, marginBottom: 20 },
  label: { fontSize: 13, fontWeight: '600', color: C.muted, marginBottom: 6 },
  input: { borderWidth: 1.5, borderColor: C.border, borderRadius: 10, padding: 12, fontSize: 15, color: C.text, marginBottom: 14, backgroundColor: C.bg },
  textarea: { minHeight: 80, textAlignVertical: 'top' },
  switchRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 },
  switchLabel: { fontSize: 14, fontWeight: '600', color: C.text },
  actions: { flexDirection: 'row', gap: 10, marginTop: 8, justifyContent: 'flex-end' },
  cancelBtn: { paddingHorizontal: 14, paddingVertical: 10, borderRadius: 10, backgroundColor: C.bg },
  cancelTxt: { color: C.muted, fontWeight: '600', fontSize: 14 },
  saveBtn: { paddingHorizontal: 18, paddingVertical: 10, borderRadius: 10, backgroundColor: C.primary },
  saveTxt: { color: '#fff', fontWeight: '600', fontSize: 14 },
});
