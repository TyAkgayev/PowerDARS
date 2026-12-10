import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator, Alert, Image, KeyboardAvoidingView, Linking, Modal, Platform,
  ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View,
} from 'react-native';
import { addDoc, collection, deleteDoc, doc, onSnapshot, serverTimestamp, setDoc } from 'firebase/firestore';
import { useAuth } from '../context/AuthContext';
import { auth, db } from '../config/firebase';
import botTiming from '../../assets/swarm/prismatic-orb/timing.json';

const API_BASE = 'https://agent-swarm-api-4sau.onrender.com';
const POLL_MS = 2000;
const ACTIVE_ASSIGNMENT_STATUSES = ['planning', 'queued', 'running', 'awaiting_user_input', 'awaiting_user_control', 'stopping'];
const C = {
  blue: '#4361EE', bluePale: '#EEF2FF', ink: '#172033', muted: '#6B7280',
  faint: '#9CA3AF', border: '#E6EAF2', canvas: '#F7F8FC', white: '#FFFFFF',
  green: '#15803D', greenPale: '#F0FDF4', amber: '#A16207', amberPale: '#FFFBEB',
  red: '#B91C1C', redPale: '#FEF2F2',
};

const DEFAULT_BOT_AVATAR = 'prismatic-orb';
const BOT_AVATARS = [{
  id: DEFAULT_BOT_AVATAR,
  name: 'Prismatic',
  frames: [
    require('../../assets/swarm/prismatic-orb/frame-01.png'),
    require('../../assets/swarm/prismatic-orb/frame-02.png'),
    require('../../assets/swarm/prismatic-orb/frame-03.png'),
    require('../../assets/swarm/prismatic-orb/frame-04.png'),
    require('../../assets/swarm/prismatic-orb/frame-05.png'),
    require('../../assets/swarm/prismatic-orb/frame-06.png'),
    require('../../assets/swarm/prismatic-orb/frame-07.png'),
    require('../../assets/swarm/prismatic-orb/frame-08.png'),
    require('../../assets/swarm/prismatic-orb/frame-09.png'),
    require('../../assets/swarm/prismatic-orb/frame-10.png'),
    require('../../assets/swarm/prismatic-orb/frame-11.png'),
    require('../../assets/swarm/prismatic-orb/frame-12.png'),
    require('../../assets/swarm/prismatic-orb/frame-13.png'),
    require('../../assets/swarm/prismatic-orb/frame-14.png'),
    require('../../assets/swarm/prismatic-orb/frame-15.png'),
    require('../../assets/swarm/prismatic-orb/frame-16.png'),
    require('../../assets/swarm/prismatic-orb/frame-17.png'),
    require('../../assets/swarm/prismatic-orb/frame-18.png'),
    require('../../assets/swarm/prismatic-orb/frame-19.png'),
    require('../../assets/swarm/prismatic-orb/frame-20.png'),
    require('../../assets/swarm/prismatic-orb/frame-21.png'),
    require('../../assets/swarm/prismatic-orb/frame-22.png'),
    require('../../assets/swarm/prismatic-orb/frame-23.png'),
    require('../../assets/swarm/prismatic-orb/frame-24.png'),
  ],
}];

function AnimatedBotAvatar({ avatarId = DEFAULT_BOT_AVATAR, size = 42 }) {
  const [frameIndex, setFrameIndex] = useState(0);
  const [loadedFrames, setLoadedFrames] = useState({});
  const avatar = BOT_AVATARS.find(item => item.id === avatarId) || BOT_AVATARS[0];
  const ready = avatar.frames.every((_, index) => loadedFrames[index]);
  useEffect(() => {
    if (!ready) return undefined;
    let current = frameIndex;
    let timer;
    const advance = () => {
      const rawDuration = Number(botTiming?.frameDurationMs?.[current]);
      timer = setTimeout(() => {
        current = (current + 1) % avatar.frames.length;
        setFrameIndex(current);
        advance();
      }, Number.isFinite(rawDuration) && rawDuration > 0 ? rawDuration : 100);
    };
    advance();
    return () => clearTimeout(timer);
  }, [avatar, ready]);
  return <View style={[styles.animatedAvatar, { width: size, height: size }]}>
    {avatar.frames.map((frame, index) => <Image
      key={`${avatar.id}-frame-${index}`}
      source={frame}
      resizeMode="contain"
      fadeDuration={0}
      onLoad={() => setLoadedFrames(current => current[index] ? current : { ...current, [index]: true })}
      style={[styles.animatedAvatarImage, { opacity: frameIndex === index ? 1 : 0 }]}
      accessibilityIgnoresInvertColors
    />)}
  </View>;
}

function formatApiErrorValue(value) {
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) {
    return value.map(item => {
      if (typeof item === 'string') return item;
      if (!item || typeof item !== 'object') return '';
      if (typeof item.msg === 'string') {
        const location = Array.isArray(item.loc) ? item.loc.filter(part => !['body', 'query', 'path'].includes(String(part))).join('.') : '';
        return location ? `${location}: ${item.msg}` : item.msg;
      }
      return formatApiErrorValue(item);
    }).filter(Boolean).join('\n');
  }
  if (!value || typeof value !== 'object') return '';
  if (typeof value.provider === 'string' || typeof value.reason === 'string' || Array.isArray(value.scopes)) return formatMissingAccount(value);
  const messages = [];
  for (const key of ['message', 'error', 'detail']) {
    if (typeof value[key] === 'string' && value[key].trim()) messages.push(value[key].trim());
  }
  if (typeof value.msg === 'string' && value.msg.trim()) messages.push(value.msg.trim());
  if (Array.isArray(value.missing_accounts) && value.missing_accounts.length) {
    messages.push(`Required accounts: ${value.missing_accounts.map(formatMissingAccount).join('; ')}`);
  }
  if (messages.length) return [...new Set(messages)].join('\n');
  return '';
}

async function swarmApi(path, options = {}) {
  const token = await auth.currentUser?.getIdToken();
  if (!token) throw new Error('You must be signed in to use Swarm.');
  const response = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...(options.headers || {}) },
  });
  let data = {};
  try { data = await response.json(); } catch { /* Use the HTTP status below. */ }
  if (!response.ok) {
    const detail = formatApiErrorValue(data.detail) || formatApiErrorValue(data.error) || formatApiErrorValue(data.message);
    throw new Error(detail || `Request failed (${response.status})`);
  }
  return data;
}

function normalizeAssignment(value = {}) {
  const id = String(value.assignment_id || value.id || '');
  const bots = Array.isArray(value.bots) ? value.bots.filter(bot => bot && typeof bot === 'object').map(bot => ({ ...bot, id: bot.bot_id || bot.id, avatarId: bot.avatarId || DEFAULT_BOT_AVATAR })) : [];
  return { ...value, result: value.result ?? value.latest_result ?? null, id, assignment_id: id, title: value.name || value.title || 'Untitled assignment', bots };
}


function normalizeMessages(value) {
  const messages = Array.isArray(value) ? value : value?.messages || [];
  return messages.filter(message => message && typeof message.content === 'string')
    .map((message, index) => ({ ...message, id: message.id || `message-${index}`, role: message.role || 'assistant' }));
}

function hasAssistantReplyAfter(messages, messageId, timestamp) {
  const userIndex = messages.findIndex(message => message.id === messageId);
  if (userIndex >= 0) return messages.slice(userIndex + 1).some(message => message.role === 'assistant');
  const since = new Date(timestamp || 0).getTime();
  return messages.some(message => message.role === 'assistant' && new Date(message.created_at || 0).getTime() >= since);
}

function formatMissingAccount(requirement) {
  if (typeof requirement === 'string') return requirement;
  if (!requirement || typeof requirement !== 'object') return 'Required account';
  const provider = typeof requirement.provider === 'string' ? requirement.provider : 'Account';
  const reason = typeof requirement.reason === 'string' ? requirement.reason : '';
  const scopes = Array.isArray(requirement.scopes)
    ? requirement.scopes.map(scope => typeof scope === 'string' ? scope : scope?.name || scope?.scope || '').filter(Boolean).join(', ')
    : typeof requirement.scopes === 'string' ? requirement.scopes : '';
  return [provider, reason, scopes ? `Scopes: ${scopes}` : ''].filter(Boolean).join(' · ');
}

function getBotProgress(progress, bot) {
  const botProgress = progress?.bots;
  if (!botProgress || typeof botProgress !== 'object') return null;
  const entries = Object.entries(botProgress);
  return entries.find(([nodeId, item]) => item?.bot_id === bot.bot_id || nodeId === bot.bot_id)?.[1]
    || entries.find(([, item]) => item?.bot_name === bot.name)?.[1]
    || null;
}
function progressStatusLabel(status) {
  if (status === 'awaiting_user') return 'Waiting for you';
  if (status === 'running') return 'Running';
  if (status === 'completed') return 'Completed';
  if (status === 'failed') return 'Failed';
  return 'Queued';
}
function progressTime(value) {
  if (!value) return '';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

function staleActivityMinutes(value) {
  if (!value) return null;
  const updatedAt = new Date(value).getTime();
  const elapsed = Date.now() - updatedAt;
  return Number.isFinite(updatedAt) && elapsed >= 120000 ? Math.floor(elapsed / 60000) : null;
}

function formatAccountReview(value, indent = 0) {
  if (value == null) return '';
  if (Array.isArray(value)) return value.map(item => ' '.repeat(indent) + '• ' + formatAccountReview(item, indent + 2).trimStart()).join('\n');
  if (typeof value === 'object') {
    const entries = Object.entries(value);
    if (!entries.length) return 'No review details provided.';
    return entries.map(([key, item]) => {
      const label = key.replace(/_/g, ' ').replace(/\b\w/g, letter => letter.toUpperCase());
      const detail = formatAccountReview(item, indent + 2);
      return ' '.repeat(indent) + label + ': ' + detail;
    }).join('\n');
  }
  return String(value);
}
function Field({ label, value, onChangeText, placeholder, multiline = false, maxLength = 2000 }) {
  return <View style={styles.fieldWrap}>
    <Text style={styles.fieldLabel}>{label}</Text>
    <TextInput
      accessibilityLabel={label}
      value={value}
      onChangeText={onChangeText}
      placeholder={placeholder}
      placeholderTextColor={C.faint}
      maxLength={maxLength}
      multiline={multiline}
      textAlignVertical={multiline ? 'top' : 'center'}
      style={[styles.input, multiline && styles.multilineInput]}
    />
  </View>;
}

function Sheet({ visible, onClose, children }) {
  return <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
    <View style={styles.modalBackdrop}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={styles.modalKeyboard}>
        <View style={styles.modalCard}>{children}</View>
      </KeyboardAvoidingView>
    </View>
  </Modal>;
}

function AssignmentForm({ visible, onClose, onSave, saving, initial, editing = false }) {
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [interactionPlan, setInteractionPlan] = useState('');
  const [bots, setBots] = useState([{ name: 'Coordinator', bot_id: '' }]);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!visible) return;
    setTitle(initial?.title || '');
    const parts = (initial?.description || '').split(/\n\nHow the bots should work together: /);
    setDescription(parts[0] || '');
    setInteractionPlan(parts[1] || '');
    setBots(initial?.bots?.length ? initial.bots.map(bot => ({ name: bot.name || '', bot_id: bot.bot_id || bot.id })) : [{ name: 'Coordinator', bot_id: '' }]);
    setError('');
  }, [visible, initial]);
  const submit = () => {
    if (!title.trim()) { setError('Add a name for this assignment.'); return; }
    const cleanBots = bots.filter(bot => bot.name.trim());
    if (!cleanBots.length) { setError('Add at least one bot.'); return; }
    const nextBots = cleanBots.map((bot, index) => ({
      bot_id: bot.bot_id || `${bot.name.toLowerCase().replace(/[^a-z0-9_-]+/g, '_').replace(/^[^a-z]+/, 'bot_').slice(0, 48)}_${index + 1}`,
      name: bot.name.trim(),
    }));
    onSave({ name: title.trim(), description: [description.trim(), interactionPlan.trim() ? `How the bots should work together: ${interactionPlan.trim()}` : ''].filter(Boolean).join('\n\n'), bots: nextBots }, setError);
  };
  return <Sheet visible={visible} onClose={onClose}>
    <View style={styles.modalTop}>
      <View style={styles.modalIcon}><Text style={styles.modalIconText}>✦</Text></View>
      <TouchableOpacity accessibilityLabel="Close" onPress={onClose} style={styles.closeButton}><Text style={styles.closeText}>×</Text></TouchableOpacity>
    </View>
    <Text style={styles.modalTitle}>{initial ? 'Edit assignment' : 'Create an assignment'}</Text>
    <Text style={styles.modalCopy}>{editing ? 'Update the project, orchestration description, or specialist bot list. This replans the existing assignment.' : 'Describe the project and name 1–10 specialist bots. The Swarm API will generate their initial instructions.'}</Text>
    <Field label="Assignment name" value={title} onChangeText={setTitle} placeholder="e.g. Plan my move" maxLength={80} />
    <Field label="What should the swarm accomplish?" value={description} onChangeText={setDescription} placeholder="Describe the outcome you want." multiline />
    <Field label="How should the bots interact?" value={interactionPlan} onChangeText={setInteractionPlan} placeholder="e.g. Research first, have the planner compare options, then have the reviewer check the final recommendation." multiline />
    <Text style={styles.fieldLabel}>Bots · {bots.length} of 10</Text>
    {bots.map((bot, index) => <View key={index} style={styles.botNameInputRow}><AnimatedBotAvatar avatarId={DEFAULT_BOT_AVATAR} size={34} /><TextInput accessibilityLabel={`Bot ${index + 1} name`} value={bot.name} onChangeText={name => setBots(current => current.map((item, i) => i === index ? { ...item, name } : item))} placeholder={index === 0 ? 'e.g. Coordinator' : `Bot ${index + 1}`} placeholderTextColor={C.faint} style={[styles.input, { flex: 1 }]} maxLength={80} />{bots.length > 1 && <TouchableOpacity accessibilityLabel={`Remove bot ${index + 1}`} onPress={() => setBots(current => current.filter((_, i) => i !== index))} style={styles.smallRemove}><Text style={styles.smallRemoveText}>×</Text></TouchableOpacity>}</View>)}
    {bots.length < 10 && <TouchableOpacity onPress={() => setBots(current => [...current, { name: '', bot_id: '' }])} style={styles.localAddButton}><Text style={styles.localAddText}>＋ Add another bot</Text></TouchableOpacity>}
    {!!error && <Text accessibilityRole="alert" style={styles.errorText}>{error}</Text>}
    <View style={styles.modalActions}>
      <TouchableOpacity onPress={onClose} style={styles.secondaryButton}><Text style={styles.secondaryButtonText}>Cancel</Text></TouchableOpacity>
      <TouchableOpacity disabled={saving} onPress={submit} style={[styles.primaryButton, saving && styles.disabled]}>
        {saving ? <ActivityIndicator color={C.white} /> : <Text style={styles.primaryButtonText}>{initial ? 'Save assignment' : 'Create assignment'}</Text>}
      </TouchableOpacity>
    </View>
  </Sheet>;
}

function BotForm({ visible, onClose, onSave, saving, initial }) {
  const [instructions, setInstructions] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    if (!visible) return;
    setInstructions(initial?.instructions || ''); setError('');
  }, [visible, initial]);
  const submit = () => {
    if (!instructions.trim()) { setError('Add instructions for this bot.'); return; }
    onSave({ ...initial, instructions: instructions.trim() }, setError);
  };
  return <Sheet visible={visible} onClose={onClose}>
    <View style={styles.modalTop}>
      <View style={styles.modalIcon}><Text style={styles.modalIconText}>◈</Text></View>
      <TouchableOpacity accessibilityLabel="Close" onPress={onClose} style={styles.closeButton}><Text style={styles.closeText}>×</Text></TouchableOpacity>
    </View>
    <Text style={styles.modalTitle}>Edit {initial?.name || 'bot'} instructions</Text>
    <Text style={styles.modalCopy}>These instructions are sent to the Swarm API for this bot.</Text>
    <Field label="Bot instructions" value={instructions} onChangeText={setInstructions} placeholder="Guidance this specialist should follow." multiline />
    {!!error && <Text accessibilityRole="alert" style={styles.errorText}>{error}</Text>}
    <View style={styles.modalActions}>
      <TouchableOpacity onPress={onClose} style={styles.secondaryButton}><Text style={styles.secondaryButtonText}>Cancel</Text></TouchableOpacity>
      <TouchableOpacity disabled={saving} onPress={submit} style={[styles.primaryButton, saving && styles.disabled]}>
        {saving ? <ActivityIndicator color={C.white} /> : <Text style={styles.primaryButtonText}>Save instructions</Text>}
      </TouchableOpacity>
    </View>
  </Sheet>;
}

const PROVIDERS = ['GitHub', 'Google', 'Microsoft', 'Other'];
function AccountForm({ visible, onClose, onSave, saving, scope }) {
  const [provider, setProvider] = useState('GitHub');
  const [displayName, setDisplayName] = useState('');
  const [error, setError] = useState('');
  useEffect(() => { if (visible) { setProvider('GitHub'); setDisplayName(''); setError(''); } }, [visible]);
  const submit = () => {
    if (!displayName.trim()) { setError('Enter an account name or identifier.'); return; }
    onSave({ provider, displayName: displayName.trim(), connectionStatus: 'needs_connection' }, setError);
  };
  return <Sheet visible={visible} onClose={onClose}>
    <View style={styles.modalTop}>
      <View style={styles.modalIcon}><Text style={styles.modalIconText}>⌁</Text></View>
      <TouchableOpacity accessibilityLabel="Close" onPress={onClose} style={styles.closeButton}><Text style={styles.closeText}>×</Text></TouchableOpacity>
    </View>
    <Text style={styles.modalTitle}>Add {scope === 'global' ? 'global' : 'assignment-only'} account</Text>
    <Text style={styles.modalCopy}>Global accounts are available to every assignment. Assignment-only accounts are visible only to bots in this assignment.</Text>
    <Text style={styles.fieldLabel}>Provider</Text>
    <View style={styles.chipRow}>{PROVIDERS.map(item => <TouchableOpacity key={item} onPress={() => setProvider(item)} style={[styles.providerChip, provider === item && styles.providerChipActive]}><Text style={[styles.providerChipText, provider === item && styles.providerChipTextActive]}>{item}</Text></TouchableOpacity>)}</View>
    <Field label="Account name or identifier" value={displayName} onChangeText={setDisplayName} placeholder={provider === 'GitHub' ? 'e.g. personal GitHub' : `e.g. ${provider} work account`} maxLength={120} />
    <View style={styles.securityNote}><Text style={styles.securityNoteTitle}>Secure connection needed</Text><Text style={styles.securityNoteCopy}>This saves only an account reference. Don’t enter passwords, tokens, or recovery codes here. Secure OAuth/credential-vault linking is not yet exposed by the Swarm API.</Text></View>
    {!!error && <Text accessibilityRole="alert" style={styles.errorText}>{error}</Text>}
    <View style={styles.modalActions}>
      <TouchableOpacity onPress={onClose} style={styles.secondaryButton}><Text style={styles.secondaryButtonText}>Cancel</Text></TouchableOpacity>
      <TouchableOpacity disabled={saving} onPress={submit} style={[styles.primaryButton, saving && styles.disabled]}>{saving ? <ActivityIndicator color={C.white} /> : <Text style={styles.primaryButtonText}>Add account reference</Text>}</TouchableOpacity>
    </View>
  </Sheet>;
}

function AccountRow({ account, onRemove }) {
  return <View style={styles.accountRow}>
    <View style={styles.accountGlyph}><Text style={styles.accountGlyphText}>{account.provider === 'GitHub' ? '⌘' : account.provider === 'Google' ? 'G' : account.provider === 'Microsoft' ? 'M' : '↗'}</Text></View>
    <View style={styles.accountRowBody}><Text numberOfLines={1} style={styles.accountName}>{account.displayName}</Text><Text style={styles.accountSub}>{account.provider} · Secure connection needed</Text></View>
    {!!onRemove && <TouchableOpacity accessibilityRole="button" accessibilityLabel={`Remove ${account.displayName}`} onPress={onRemove} style={styles.removeAccount}><Text style={styles.removeAccountText}>Remove</Text></TouchableOpacity>}
  </View>;
}

export default function AgentWorkspace({ isMobile }) {
  const { uid } = useAuth();
  const [assignments, setAssignments] = useState([]);
  const [globalAccounts, setGlobalAccounts] = useState([]);
  const [selectedId, setSelectedId] = useState(null);
  const [control, setControl] = useState(null);
  const [resumeNote, setResumeNote] = useState('I finished the requested step.');
  const [resuming, setResuming] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [running, setRunning] = useState(false);
  const [replanning, setReplanning] = useState(false);
  const [showAssignmentForm, setShowAssignmentForm] = useState(false);
  const [editingAssignmentMode, setEditingAssignmentMode] = useState(false);
  const [showBotForm, setShowBotForm] = useState(false);
  const [editingBot, setEditingBot] = useState(null);
  const [showAccounts, setShowAccounts] = useState(false);
  const [accountScope, setAccountScope] = useState('global');
  const [showAccountForm, setShowAccountForm] = useState(false);
  const [localAccounts, setLocalAccounts] = useState([]);
  const [resumeRunId, setResumeRunId] = useState(null);
  const [messages, setMessages] = useState([]);
  const [messagesLoading, setMessagesLoading] = useState(false);
  const [messageDraft, setMessageDraft] = useState('');
  const [sendingMessage, setSendingMessage] = useState(false);
  const [waitingReply, setWaitingReply] = useState(null);
  const [messageStatusHint, setMessageStatusHint] = useState('');
  const [stopping, setStopping] = useState(false);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    if (!uid) { setAssignments([]); setGlobalAccounts([]); setLoading(false); return undefined; }
    setLoading(true); setLoadError('');
    const unsubAccounts = onSnapshot(collection(db, 'users', uid, 'swarmAccounts'), snapshot => {
      setGlobalAccounts(snapshot.docs.map(item => ({ id: item.id, ...item.data() }))
        .sort((a, b) => (a.displayName || '').localeCompare(b.displayName || '')));
    }, () => setError('Unable to load global accounts.'));
    let active = true;
    swarmApi('/assignments').then(data => {
      if (!active) return;
      const list = (Array.isArray(data) ? data : data.assignments || []).map(normalizeAssignment);
      setAssignments(list); setLoading(false);
      setSelectedId(current => current && list.some(item => item.id === current) ? current : list[0]?.id || null);
    }).catch(e => { if (active) { setLoadError(e.message || 'Unable to load assignments.'); setLoading(false); } });
    return () => { active = false; unsubAccounts(); };
  }, [uid]);

  const selected = assignments.find(item => item.id === selectedId) || null;
  const assignmentStatus = selected?.status || '';
  useEffect(() => { setControl(null); setResumeRunId(selected?.run_id || null); }, [selectedId]);
  useEffect(() => {
    setMessages([]); setMessageDraft(''); setWaitingReply(null); setMessageStatusHint('');
  }, [selectedId]);
  useEffect(() => {
    if (!uid || !selectedId) { setLocalAccounts([]); return undefined; }
    return onSnapshot(doc(db, 'users', uid, 'swarmAssignmentMeta', selectedId), snapshot => {
      setLocalAccounts(snapshot.exists() ? snapshot.data().localAccounts || [] : []);
    }, () => setLocalAccounts([]));
  }, [uid, selectedId]);
  useEffect(() => {
    if (!selectedId || !ACTIVE_ASSIGNMENT_STATUSES.includes(assignmentStatus)) return undefined;
    let active = true; let timer;
    const poll = async () => {
      try {
        const data = await swarmApi(`/assignments/${encodeURIComponent(selectedId)}`);
        if (!active) return;
        const latest = normalizeAssignment(data.assignment || data);
        setAssignments(current => current.map(item => item.id === latest.id ? { ...item, ...latest } : item));
        if (latest.status === 'awaiting_user_control' && latest.run_id && control?.runId !== latest.run_id) {
          const session = await swarmApi(`/runs/${encodeURIComponent(latest.run_id)}/control`);
          if (!active) return;
          const url = session.desktop_url || session.desktopUrl;
          if (!url || !/^https:\/\//i.test(url)) throw new Error('The agent returned an invalid desktop link.');
          setControl({ runId: latest.run_id, url }); setResumeRunId(latest.run_id);
        }
        if (latest.status === 'awaiting_user_input' && latest.run_id) setResumeRunId(latest.run_id);
        if (ACTIVE_ASSIGNMENT_STATUSES.includes(latest.status)) timer = setTimeout(poll, POLL_MS);
      } catch (e) { if (active) { setError(e.message || 'Unable to refresh assignment status.'); timer = setTimeout(poll, POLL_MS * 2); } }
    };
    timer = setTimeout(poll, POLL_MS);
    return () => { active = false; clearTimeout(timer); };
  }, [selectedId, assignmentStatus, control?.runId]);


  useEffect(() => {
    if (!selectedId) { setMessagesLoading(false); return undefined; }
    let active = true; let timer;
    const pollMessages = async () => {
      try {
        const data = await swarmApi(`/assignments/${encodeURIComponent(selectedId)}/messages`);
        if (!active) return;
        const latestMessages = normalizeMessages(data);
        setMessages(latestMessages); setMessagesLoading(false);
        if (waitingReply && hasAssistantReplyAfter(latestMessages, waitingReply.id, waitingReply.created_at)) {
          setWaitingReply(null); setMessageStatusHint('Swarm reply received.');
        } else if (ACTIVE_ASSIGNMENT_STATUSES.includes(assignmentStatus) || waitingReply) {
          timer = setTimeout(pollMessages, POLL_MS);
        }
      } catch (e) {
        if (active) {
          setMessagesLoading(false);
          if (ACTIVE_ASSIGNMENT_STATUSES.includes(assignmentStatus) || waitingReply) timer = setTimeout(pollMessages, POLL_MS * 2);
        }
      }
    };
    setMessagesLoading(true); pollMessages();
    return () => { active = false; clearTimeout(timer); };
  }, [selectedId, assignmentStatus, waitingReply]);

  const saveAssignmentEdits = async (values, reportError) => {
    if (!selected || !['ready', 'needs_accounts', 'failed', 'incomplete', 'completed', 'cancelled'].includes(selected.status)) {
      reportError('Stop the active run before editing this assignment.');
      return;
    }
    setBusy(true);
    try {
      const response = await swarmApi(`/assignments/${encodeURIComponent(selected.id)}/replan`, { method: 'POST', body: JSON.stringify(values) });
      const payload = { ...response, ...(response.assignment || {}) };
      const latest = normalizeAssignment({ ...selected, ...payload, ...values, assignment_id: selected.id });
      setAssignments(current => current.map(item => item.id === selected.id ? { ...item, ...latest, id: selected.id, status: payload.status || 'planning', error: payload.error ?? null, suggestions: payload.suggestions || [], missing_accounts: payload.missing_accounts || [], run_id: payload.run_id ?? null } : item));
      setShowAssignmentForm(false); setEditingAssignmentMode(false); setError('');
    } catch (e) { reportError(e.message || 'Unable to update this assignment.'); }
    finally { setBusy(false); }
  };

  const createAssignment = async (values, reportError) => {
    if (!uid) { reportError('Sign in before creating an assignment.'); return; }
    setBusy(true);
    try {
      const created = await swarmApi('/assignments', { method: 'POST', body: JSON.stringify(values) });
      const id = created.assignment_id;
      if (!id) throw new Error('The Swarm API did not return an assignment ID.');
      const initial = normalizeAssignment({ ...values, assignment_id: id, status: created.status || 'planning', planning_run_id: created.planning_run_id });
      setAssignments(current => [initial, ...current]); setSelectedId(id); setShowAssignmentForm(false);
    } catch (e) { reportError(e.message || 'Unable to create the assignment.'); }
    finally { setBusy(false); }
  };

  const saveBot = async (bot, reportError) => {
    if (!selected) return;
    setBusy(true);
    try {
      const updated = await swarmApi(`/assignments/${encodeURIComponent(selected.id)}/bots/${encodeURIComponent(bot.bot_id)}`, { method: 'PATCH', body: JSON.stringify({ instructions: bot.instructions }) });
      const latest = normalizeAssignment(updated.assignment || updated);
      setAssignments(current => current.map(item => item.id === selected.id ? { ...item, ...latest } : item));
      setShowBotForm(false); setEditingBot(null);
    } catch (e) { reportError(e.message || 'Unable to save the bot role.'); }
    finally { setBusy(false); }
  };

  const runAssignment = async () => {
    if (!selected || !['ready', 'completed', 'incomplete'].includes(selected.status) || running) return;
    const isRerun = ['completed', 'incomplete'].includes(selected.status);
    setRunning(true); setError('');
    try {
      const accepted = await swarmApi(`/assignments/${encodeURIComponent(selected.id)}/runs`, { method: 'POST' });
      setAssignments(current => current.map(item => item.id === selected.id ? { ...item, run_id: accepted.run_id, status: accepted.status || 'queued' } : item));
      const latest = await swarmApi(`/assignments/${encodeURIComponent(selected.id)}`);
      const fetched = normalizeAssignment(latest.assignment || latest);
      const activeStatuses = ['queued', 'planning', 'running', 'awaiting_user_input', 'awaiting_user_control'];
      const nextStatus = activeStatuses.includes(fetched.status) ? fetched.status : accepted.status || 'queued';
      setAssignments(current => current.map(item => item.id === selected.id ? { ...item, ...fetched, run_id: accepted.run_id || fetched.run_id, status: nextStatus } : item));
    } catch (e) {
      const message = e.message || 'Unable to run this assignment.';
      setError(isRerun && /409|ready|completed/i.test(message)
        ? 'The live Swarm API does not yet allow rerunning a completed assignment. Deploy the backend rerun update and set this stalled assignment to incomplete, or allow reruns from completed.'
        : message);
    }
    finally { setRunning(false); }
  };



  const stopAssignment = async ({ silent = false } = {}) => {
    if (!selected || stopping) return false;
    if (selected.status === 'stopping') return true;
    const previousStatus = selected.status;
    setStopping(true);
    setAssignments(current => current.map(item => item.id === selected.id ? { ...item, status: 'stopping' } : item));
    if (!silent) setError('');
    try {
      const response = await swarmApi(`/assignments/${encodeURIComponent(selected.id)}/stop`, { method: 'POST' });
      const payload = { ...response, ...(response.assignment || {}) };
      setAssignments(current => current.map(item => item.id === selected.id ? { ...item, ...normalizeAssignment({ ...item, ...payload }), status: payload.status || 'stopping' } : item));
      return true;
    } catch (e) {
      setAssignments(current => current.map(item => item.id === selected.id ? { ...item, status: previousStatus } : item));
      if (!silent) setError(e.message || 'Unable to stop this assignment.');
      return false;
    } finally { setStopping(false); }
  };

  const confirmDeleteAssignment = active => {
    const title = active ? 'Stop and delete assignment?' : 'Delete assignment?';
    const message = active ? 'The assignment is active. Stop it and wait for cancellation before deleting it?' : 'This permanently deletes the assignment and its conversation.';
    if (Platform.OS === 'web') return window.confirm(title + '\\n\\n' + message);
    return new Promise(resolve => Alert.alert(title, message, [
      { text: 'Cancel', style: 'cancel', onPress: () => resolve(false) },
      { text: active ? 'Stop & Delete' : 'Delete', style: 'destructive', onPress: () => resolve(true) },
    ]));
  };

  const deleteAssignment = async () => {
    if (!selected || deleting) return;
    const assignmentId = selected.id;
    const active = ACTIVE_ASSIGNMENT_STATUSES.includes(selected.status);
    if (!await confirmDeleteAssignment(active)) return;
    setDeleting(true); setError('');
    try {
      if (active) {
        if (selected.status !== 'stopping' && !await stopAssignment({ silent: true })) throw new Error('Unable to stop this assignment. Try stopping the run first.');
        let latestStatus = 'stopping';
        for (let attempt = 0; attempt < 30; attempt += 1) {
          const data = await swarmApi(`/assignments/${encodeURIComponent(assignmentId)}`);
          const latest = normalizeAssignment(data.assignment || data);
          latestStatus = latest.status || latestStatus;
          setAssignments(current => current.map(item => item.id === assignmentId ? { ...item, ...latest } : item));
          if (!ACTIVE_ASSIGNMENT_STATUSES.includes(latestStatus)) break;
          await new Promise(resolve => setTimeout(resolve, POLL_MS));
        }
        if (ACTIVE_ASSIGNMENT_STATUSES.includes(latestStatus)) throw new Error('The run is still stopping. Wait until it is cancelled, then delete the assignment.');
      }
      await swarmApi(`/assignments/${encodeURIComponent(assignmentId)}`, { method: 'DELETE' });
      const remaining = assignments.filter(item => item.id !== assignmentId);
      setAssignments(remaining); setSelectedId(remaining[0]?.id || null);
    } catch (e) {
      const message = e.message || 'Unable to delete this assignment.';
      setError(/409|active/i.test(message) ? 'Stop the active run and wait for it to be cancelled before deleting this assignment.' : message);
    } finally { setDeleting(false); }
  };

  const sendAssignmentMessage = async () => {
    if (!selected || sendingMessage || !messageDraft.trim()) return;
    const content = messageDraft.trim();
    const createdAt = new Date().toISOString();
    setSendingMessage(true); setError(''); setMessageDraft('');
    try {
      const response = await swarmApi(`/assignments/${encodeURIComponent(selected.id)}/messages`, { method: 'POST', body: JSON.stringify({ content }) });
      const responseMessages = normalizeMessages(Array.isArray(response) ? response : response.messages || (response.message ? [response.message] : []));
      const userMessage = responseMessages.find(item => item.role === 'user') || { id: response.message_id || `pending-${Date.now()}`, role: 'user', content, created_at: createdAt };
      setMessages(current => {
        const merged = new Map(current.map(item => [item.id, item]));
        responseMessages.forEach(item => merged.set(item.id, item));
        if (!merged.has(userMessage.id)) merged.set(userMessage.id, userMessage);
        return [...merged.values()].sort((a, b) => new Date(a.created_at || 0) - new Date(b.created_at || 0));
      });
      if (responseMessages.some(item => item.role === 'assistant')) {
        setWaitingReply(null); setMessageStatusHint('Swarm replied.');
      } else {
        setWaitingReply({ id: userMessage.id, created_at: userMessage.created_at });
        setMessageStatusHint(selected.status === 'awaiting_user_input'
          ? 'Message sent; the swarm is resuming.'
          : ['planning', 'queued', 'running', 'awaiting_user_control', 'stopping'].includes(selected.status)
            ? 'Message queued for the next bot handoff.'
            : response.status === 'queued' ? 'Message queued for the swarm.' : 'Message sent to the assignment swarm.');
      }
    } catch (e) {
      setMessageDraft(content);
      setError(e.message || 'Unable to send this message.');
    } finally { setSendingMessage(false); }
  };

  const replanAssignment = async () => {
    if (!selected || replanning) return;
    setReplanning(true); setError('');
    try {
      const response = await swarmApi(`/assignments/${encodeURIComponent(selected.id)}/replan`, { method: 'POST', body: JSON.stringify({}) });
      const payload = { ...response, ...(response.assignment || {}) };
      const latest = normalizeAssignment({ ...selected, ...payload });
      setAssignments(current => current.map(item => item.id === selected.id
        ? { ...item, ...latest, status: payload.status || 'planning', missing_accounts: payload.missing_accounts || [], result: payload.result ?? null, error: payload.error ?? null, run_id: payload.run_id ?? null }
        : item));
    } catch (e) { setError(e.message || 'Unable to replan this assignment.'); }
    finally { setReplanning(false); }
  };

  const addAccount = async (account, reportError) => {
    if (!uid) return;
    setBusy(true);
    try {
      if (accountScope === 'global') {
        await addDoc(collection(db, 'users', uid, 'swarmAccounts'), { ...account, createdAt: serverTimestamp(), updatedAt: serverTimestamp() });
      } else if (selected) {
        const next = [...localAccounts, { ...account, id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}` }];
        await setDoc(doc(db, 'users', uid, 'swarmAssignmentMeta', selected.id), { localAccounts: next }, { merge: true });
      }
      setShowAccountForm(false);
    } catch (e) { reportError(e.message || 'Unable to add this account reference.'); }
    finally { setBusy(false); }
  };

  const confirmRemove = message => {
    if (Platform.OS === 'web') return window.confirm(message);
    return new Promise(resolve => Alert.alert('Remove account', message, [
      { text: 'Cancel', style: 'cancel', onPress: () => resolve(false) },
      { text: 'Remove', style: 'destructive', onPress: () => resolve(true) },
    ]));
  };

  const removeGlobalAccount = async accountId => {
    if (!uid || !await confirmRemove('Remove this account reference from the global list?')) return;
    try { await deleteDoc(doc(db, 'users', uid, 'swarmAccounts', accountId)); }
    catch { setError('Unable to remove the account reference.'); }
  };

  const removeLocalAccount = async accountId => {
    if (!selected || !uid || !await confirmRemove('Remove this account reference from this assignment?')) return;
    try { await setDoc(doc(db, 'users', uid, 'swarmAssignmentMeta', selected.id), { localAccounts: localAccounts.filter(account => account.id !== accountId) }, { merge: true }); }
    catch { setError('Unable to remove the account reference.'); }
  };

  const resumeSwarm = async () => {
    if (!resumeRunId || !selected || !uid) return;
    setResuming(true); setError('');
    try {
      const interrupt = selected.result?.interrupt || {};
      const isQuestion = selected.status === 'awaiting_user_input';
      const body = isQuestion ? { answer: resumeNote.trim() } : { note: resumeNote.trim() || 'I finished the requested step.' };
      if (isQuestion && !body.answer) { setError('Enter an answer before resuming.'); return; }
      await swarmApi(`/runs/${encodeURIComponent(resumeRunId)}/resume`, {
        method: 'POST', body: JSON.stringify(body),
      });
      setControl(null);
      setAssignments(current => current.map(item => item.id === selected.id ? { ...item, status: 'running' } : item));
    } catch (e) { setError(e.message || 'Unable to resume the assignment swarm.'); }
    finally { setResuming(false); }
  };

  const openAssignmentForm = () => { setEditingAssignmentMode(false); setShowAssignmentForm(true); };
  const openEditAssignmentForm = () => {
    if (!selected) return;
    if (ACTIVE_ASSIGNMENT_STATUSES.includes(selected.status)) {
      setError('Stop the active run before editing this assignment.');
      return;
    }
    setEditingAssignmentMode(true); setShowAssignmentForm(true);
  };
  const openBotForm = bot => { setEditingBot(bot || null); setShowBotForm(true); };
  const openAccountForm = scope => { setAccountScope(scope); setShowAccountForm(true); };
  const showAssignmentDetail = !isMobile || !!selected;

  const accountManager = <Modal visible={showAccounts} animationType="slide" onRequestClose={() => setShowAccounts(false)}>
    <View style={styles.accountManager}>
      <View style={styles.accountManagerHeader}>
        <View><Text style={styles.screenTitle}>Account library</Text><Text style={styles.screenSubtitle}>Global references are visible to every assignment.</Text></View>
        <TouchableOpacity onPress={() => setShowAccounts(false)} style={styles.closeButton}><Text style={styles.closeText}>×</Text></TouchableOpacity>
      </View>
      <View style={styles.securityNote}><Text style={styles.securityNoteTitle}>Credentials stay out of this app</Text><Text style={styles.securityNoteCopy}>This library stores account names and visibility only. Secure provider connections require a credential-vault/OAuth endpoint in the Swarm backend.</Text></View>
      <TouchableOpacity onPress={() => openAccountForm('global')} style={styles.addRowButton}><Text style={styles.addRowButtonText}>＋ Add global account</Text></TouchableOpacity>
      <ScrollView contentContainerStyle={styles.accountList}>{globalAccounts.length ? globalAccounts.map(account => <AccountRow key={account.id} account={account} onRemove={() => removeGlobalAccount(account.id)} />) : <Text style={styles.emptyInline}>No global accounts added yet.</Text>}</ScrollView>
    </View>
  </Modal>;

  return <View style={[styles.workspace, isMobile && styles.workspaceMobile]}>
    {(!isMobile || !selected) && <View style={[styles.assignmentPane, isMobile && styles.assignmentPaneMobile]}>
      <View style={styles.assignmentPaneHeader}>
        <View><Text style={styles.paneTitle}>Assignments</Text><Text style={styles.paneSubtitle}>{assignments.length} {assignments.length === 1 ? 'project' : 'projects'}</Text></View>
        <TouchableOpacity accessibilityRole="button" accessibilityLabel="Create assignment" onPress={openAssignmentForm} style={styles.plusButton}><Text style={styles.plusText}>＋</Text></TouchableOpacity>
      </View>
      <TouchableOpacity onPress={() => setShowAccounts(true)} style={styles.accountLibraryButton}><Text style={styles.accountLibraryIcon}>⌁</Text><Text style={styles.accountLibraryText}>Global accounts</Text><Text style={styles.chevron}>›</Text></TouchableOpacity>
      {loading ? <View style={styles.loadingBox}><ActivityIndicator color={C.blue} /><Text style={styles.loadingText}>Loading assignments…</Text></View> : loadError ? <Text style={styles.errorText}>{loadError}</Text> : assignments.length ? <ScrollView style={styles.assignmentList} keyboardShouldPersistTaps="handled">
        {assignments.map(item => <TouchableOpacity key={item.id} onPress={() => { setSelectedId(item.id); setError(''); }} style={[styles.assignmentItem, selectedId === item.id && styles.assignmentItemSelected]}>
          <View style={[styles.assignmentGlyph, selectedId === item.id && styles.assignmentGlyphSelected]}><Text style={[styles.assignmentGlyphText, selectedId === item.id && styles.assignmentGlyphTextSelected]}>✦</Text></View>
          <View style={styles.assignmentItemBody}><Text numberOfLines={1} style={styles.assignmentItemTitle}>{item.title}</Text><Text numberOfLines={1} style={styles.assignmentItemDescription}>{item.description || `${(item.bots || []).length} specialist bots`}</Text></View>
          {selectedId === item.id && <View style={styles.selectedDot} />}
        </TouchableOpacity>)}
      </ScrollView> : <View style={styles.sideEmpty}><Text style={styles.sideEmptyTitle}>Start with an assignment</Text><Text style={styles.sideEmptyText}>Give your swarm a project and purpose.</Text></View>}
      <TouchableOpacity onPress={openAssignmentForm} style={styles.sideCreateButton}><Text style={styles.sideCreateText}>＋  New assignment</Text></TouchableOpacity>
    </View>}

    {showAssignmentDetail && <View style={[styles.detailPane, isMobile && styles.detailPaneMobile]}>
      {selected ? <>
        <View style={styles.detailHeader}>
          {isMobile && <TouchableOpacity accessibilityLabel="Back to assignments" onPress={() => setSelectedId(null)} style={styles.backButton}><Text style={styles.backButtonText}>‹</Text></TouchableOpacity>}
          <View style={styles.detailHeaderCopy}><Text style={styles.detailTitle}>{selected.title}</Text><Text style={styles.detailSubtitle}>{selected.status || 'Assignment'} · {(selected.bots || []).length} specialist {(selected.bots || []).length === 1 ? 'bot' : 'bots'}</Text></View>
          <TouchableOpacity accessibilityRole="button" accessibilityLabel={`Delete ${selected.title}`} disabled={deleting} onPress={deleteAssignment} style={styles.deleteAssignmentButton}><Text style={styles.deleteAssignmentText}>{deleting ? 'Deleting…' : 'Delete'}</Text></TouchableOpacity>
        </View>
        {!!error && <View accessibilityRole="alert" style={styles.errorBanner}><Text style={styles.errorText}>{error}</Text></View>}
        {isMobile ? <ScrollView style={styles.mobileDetailScroll} contentContainerStyle={styles.mobileDetailContent} keyboardShouldPersistTaps="handled">
          <AssignmentDetails assignment={{ ...selected, localAccounts }} globalAccounts={globalAccounts} onEditBot={openBotForm} onEditAssignment={openEditAssignmentForm} onAddLocal={() => openAccountForm('local')} onRemoveLocal={removeLocalAccount} onManageGlobal={() => setShowAccounts(true)} />
          <RunPanel assignment={selected} onRun={runAssignment} running={running} onStop={stopAssignment} stopping={stopping} onReplan={replanAssignment} onEditAssignment={openEditAssignmentForm} replanning={replanning} messages={messages} messagesLoading={messagesLoading} messageDraft={messageDraft} setMessageDraft={setMessageDraft} onSendMessage={sendAssignmentMessage} sendingMessage={sendingMessage} waitingReply={!!waitingReply} messageStatusHint={messageStatusHint} control={control} resumeNote={resumeNote} setResumeNote={setResumeNote} resumeSwarm={resumeSwarm} resuming={resuming} />
        </ScrollView> : <View style={styles.detailColumns}>
          <ScrollView style={styles.detailInfoScroll} contentContainerStyle={styles.detailInfoContent}>
            <AssignmentDetails assignment={{ ...selected, localAccounts }} globalAccounts={globalAccounts} onEditBot={openBotForm} onEditAssignment={openEditAssignmentForm} onAddLocal={() => openAccountForm('local')} onRemoveLocal={removeLocalAccount} onManageGlobal={() => setShowAccounts(true)} />
          </ScrollView>
          <RunPanel assignment={selected} onRun={runAssignment} running={running} onStop={stopAssignment} stopping={stopping} onReplan={replanAssignment} onEditAssignment={openEditAssignmentForm} replanning={replanning} messages={messages} messagesLoading={messagesLoading} messageDraft={messageDraft} setMessageDraft={setMessageDraft} onSendMessage={sendAssignmentMessage} sendingMessage={sendingMessage} waitingReply={!!waitingReply} messageStatusHint={messageStatusHint} control={control} resumeNote={resumeNote} setResumeNote={setResumeNote} resumeSwarm={resumeSwarm} resuming={resuming} />
        </View>}
      </> : <View style={styles.firstAssignment}>
        <View style={styles.firstAssignmentIcon}><Text style={styles.firstAssignmentSparkle}>✦</Text></View>
        <Text style={styles.firstAssignmentEyebrow}>YOUR SWARM WORKSPACE</Text>
        <Text style={styles.firstAssignmentTitle}>Create my first assignment</Text>
        <Text style={styles.firstAssignmentCopy}>Turn a project into a coordinated swarm. Describe the outcome, define specialist bots, and set how they work together.</Text>
        <TouchableOpacity onPress={openAssignmentForm} style={styles.primaryButton}><Text style={styles.primaryButtonText}>Create my first assignment</Text><Text style={styles.buttonArrow}>→</Text></TouchableOpacity>
        <View style={styles.foundationNote}><Text style={styles.foundationNoteTitle}>Built for coordinated work</Text><Text style={styles.foundationNoteCopy}>Each assignment keeps its generated bot plan, run status, and results together. Account connections are not yet supported by the Swarm API.</Text></View>
      </View>}
    </View>}

    <AssignmentForm visible={showAssignmentForm} onClose={() => { setShowAssignmentForm(false); setEditingAssignmentMode(false); }} onSave={editingAssignmentMode ? saveAssignmentEdits : createAssignment} saving={busy} initial={editingAssignmentMode ? selected : null} editing={editingAssignmentMode} />
    <BotForm visible={showBotForm} onClose={() => { setShowBotForm(false); setEditingBot(null); }} onSave={saveBot} saving={busy} initial={editingBot} />
    <AccountForm visible={showAccountForm} onClose={() => setShowAccountForm(false)} onSave={addAccount} saving={busy} scope={accountScope} />
    {accountManager}
  </View>;
}

function AssignmentDetails({ assignment, globalAccounts, onEditBot, onAddLocal, onRemoveLocal, onManageGlobal, onEditAssignment }) {
  const bots = assignment.bots || [];
  const localAccounts = assignment.localAccounts || [];
  const accountReview = assignment.plan?.account_review;
  return <View style={styles.detailsStack}>
    <View style={styles.summaryCard}>
      <SectionHeader title="Assignment brief" action="Edit assignment" onAction={onEditAssignment} />
      <Text style={styles.summaryCopy}>{assignment.description || 'Add a description so the bots know what this project should accomplish.'}</Text>
      <Text style={styles.planLabel}>SWARM STATUS</Text>
      <Text style={styles.planCopy}>{assignment.status || 'planning'}</Text>
      {!!assignment.missing_accounts?.length && <View style={styles.missingAccountsList}>
        {assignment.missing_accounts.map((requirement, index) => <Text key={`account-${index}`} style={styles.missingAccountItem}>• {formatMissingAccount(requirement)}</Text>)}
      </View>}
      {accountReview != null && <View style={styles.accountReview}>
        <Text style={styles.accountReviewTitle}>ACCOUNT REVIEW</Text>
        <Text selectable style={styles.accountReviewText}>{formatAccountReview(accountReview)}</Text>
      </View>}
    </View>
    {!!assignment.plan?.nodes?.length && <View style={styles.sectionCard}>
      <SectionHeader title="Swarm graph" />
      <Text style={styles.graphCaption}>Generated workflow · {assignment.plan.nodes.length} nodes</Text>
      <View style={styles.graphNodeList}>{assignment.plan.nodes.map((node, index) => {
        const nodeId = node.node_id || node.id || node.bot_id || `node-${index}`;
        const kind = node.type || node.node_type || node.kind || 'bot';
        const label = node.task || node.bot_name || node.bot_id || node.node_id || node.name || `Step ${index + 1}`;
        const edges = (Array.isArray(assignment.plan.edges) ? assignment.plan.edges : []).filter(edge => edge && (edge.source || edge.from) === nodeId);
        return <View key={nodeId} style={styles.graphNode}>
          <View style={styles.graphNodeHeader}><Text style={styles.graphNodeType}>{String(kind).replaceAll('_', ' ')}</Text><Text numberOfLines={2} style={styles.graphNodeLabel}>{label}</Text></View>
          {!!edges.length && <Text style={styles.graphEdgeText}>{edges.map(edge => {
            const targetId = edge.target || edge.to;
            const target = assignment.plan.nodes.find(item => (item.node_id || item.id || item.bot_id) === targetId);
            return `→ ${target?.task || target?.bot_name || target?.bot_id || targetId || 'next'}${edge.when ? ` · ${edge.when}` : ''}`;
          }).join('   ')}</Text>}
        </View>;
      })}</View>
    </View>}
    <View style={styles.sectionCard}>
      <SectionHeader title={`Specialist bots · ${bots.length}`} />
      {!bots.length ? <View style={styles.emptySection}><Text style={styles.emptySectionTitle}>No bots were returned</Text><Text style={styles.emptySectionCopy}>Refresh the assignment after planning completes.</Text></View> : bots.map((bot, index) => <View key={bot.id} style={styles.botCard}>
        <View style={styles.botCardTop}><View style={styles.botAvatarWrap}><AnimatedBotAvatar avatarId={bot.avatarId} size={44} /><View style={styles.botNumber}><Text style={styles.botNumberText}>{String(index + 1).padStart(2, '0')}</Text></View></View><View style={styles.botCardTitleWrap}><Text style={styles.botName}>{bot.name}</Text><Text style={styles.botRole}>{bot.bot_id}</Text></View><TouchableOpacity disabled={!['ready', 'needs_accounts', 'failed', 'incomplete', 'completed', 'cancelled'].includes(assignment.status)} onPress={() => onEditBot(bot)} style={[styles.smallAction, !['ready', 'needs_accounts', 'failed', 'incomplete', 'completed', 'cancelled'].includes(assignment.status) && styles.disabled]}><Text style={styles.smallActionText}>Instructions</Text></TouchableOpacity></View>
        {!!bot.instructions && <Text style={styles.botInstructions}>{bot.instructions}</Text>}
        {assignment.progress && (() => {
          const live = getBotProgress(assignment.progress, bot);
          const liveStatus = live?.status || 'queued';
          const tone = liveStatus === 'running' ? styles.progressRunning : liveStatus === 'completed' ? styles.progressCompleted : liveStatus === 'failed' ? styles.progressFailed : liveStatus === 'awaiting_user' ? styles.progressWaiting : styles.progressQueued;
          const textTone = liveStatus === 'running' ? styles.progressRunningText : liveStatus === 'completed' ? styles.progressCompletedText : liveStatus === 'failed' ? styles.progressFailedText : liveStatus === 'awaiting_user' ? styles.progressWaitingText : styles.progressQueuedText;
          return <View style={styles.botLiveRow}>
            <View style={[styles.botLiveBadge, tone]}><Text style={[styles.botLiveBadgeText, textTone]}>{progressStatusLabel(liveStatus)}</Text></View>
            <Text numberOfLines={2} style={styles.botLiveActivity}>{live?.activity || (live ? 'Waiting for activity.' : 'Waiting in queue.')}</Text>
            {!!live?.updated_at && !!progressTime(live.updated_at) && <Text style={styles.botLiveTime}>{progressTime(live.updated_at)}</Text>}
          </View>;
        })()}
        <Text style={styles.botNoChat}>Included in assignment swarm · no individual chat</Text>
      </View>)}
    </View>
    <View style={styles.sectionCard}>
      <SectionHeader title="Account access" action="＋ Add local" onAction={onAddLocal} />
      <Text style={styles.scopeLabel}>GLOBAL · SHARED WITH EVERY ASSIGNMENT</Text>
      {globalAccounts.length ? globalAccounts.slice(0, 3).map(account => <AccountRow key={account.id} account={account} />) : <Text style={styles.emptyInline}>No global accounts yet.</Text>}
      {globalAccounts.length > 3 && <TouchableOpacity onPress={onManageGlobal}><Text style={styles.moreAccounts}>View all {globalAccounts.length} global accounts</Text></TouchableOpacity>}
      <TouchableOpacity onPress={onManageGlobal} style={styles.manageGlobal}><Text style={styles.manageGlobalText}>Manage global accounts</Text></TouchableOpacity>
      <View style={styles.localAccountDivider} />
      <Text style={styles.scopeLabel}>THIS ASSIGNMENT ONLY</Text>
      {localAccounts.length ? localAccounts.map(account => <AccountRow key={account.id} account={account} onRemove={() => onRemoveLocal(account.id)} />) : <Text style={styles.emptyInline}>No assignment-only accounts added.</Text>}
      <TouchableOpacity onPress={onAddLocal} style={styles.localAddButton}><Text style={styles.localAddText}>＋ Add account for this assignment</Text></TouchableOpacity>
      <Text style={styles.connectionFootnote}>These account labels stay in this app and are not sent to the Swarm API. Credential access and account linking are not available yet.</Text>
    </View>
    <View style={styles.blueprintCard}><Text style={styles.blueprintTitle}>Swarm blueprint</Text><Text style={styles.blueprintCopy}>Your bot roles and interaction plan are saved with this assignment and included with chat requests. The current API handles one assignment conversation; true multi-bot LangGraph runs need a swarm-run endpoint.</Text></View>
  </View>;
}

function SectionHeader({ title, action, onAction }) {
  return <View style={styles.sectionHeader}><Text style={styles.sectionTitle}>{title}</Text>{!!action && <TouchableOpacity onPress={onAction} style={styles.sectionAction}><Text style={styles.sectionActionText}>{action}</Text></TouchableOpacity>}</View>;
}

function RunPanel({ assignment, onRun, running, onStop, stopping, onReplan, onEditAssignment, replanning, messages, messagesLoading, messageDraft, setMessageDraft, onSendMessage, sendingMessage, waitingReply, messageStatusHint, control, resumeNote, setResumeNote, resumeSwarm, resuming }) {
  const status = assignment.status || 'planning';
  const interrupt = assignment.result?.interrupt || {};
  const result = assignment.result;
  const showResume = ['awaiting_user_input', 'awaiting_user_control'].includes(status);
  const output = result ? (typeof result === 'string' ? result : result.summary || result.message || JSON.stringify(result, null, 2)) : '';
  const progress = assignment.progress;
  const recentEvents = Array.isArray(progress?.events) ? progress.events.slice(-5).reverse() : [];
  const staleMinutes = status === 'running' ? staleActivityMinutes(progress?.updated_at) : null;
  return <View style={styles.chatPane}>
    <View style={styles.chatHeader}><View style={styles.chatHeaderIcon}><Text style={styles.chatHeaderIconText}>✦</Text></View><View style={styles.chatHeaderCopy}><Text style={styles.chatTitle}>Assignment conversation</Text><Text style={styles.chatSubtitle}>Chat with this assignment’s swarm</Text></View></View>
    <View style={styles.runStatus}><Text style={styles.fieldLabel}>STATUS</Text><Text style={styles.chatTitle}>{status.replaceAll('_', ' ')}</Text>{assignment.run_id && <Text style={styles.chatSubtitle}>Run {assignment.run_id}</Text>}</View>
    {ACTIVE_ASSIGNMENT_STATUSES.includes(status) && status !== 'stopping' && <TouchableOpacity onPress={onStop} disabled={stopping} style={[styles.stopRunButton, stopping && styles.disabled]}>{stopping ? <ActivityIndicator color={C.red} /> : <Text style={styles.stopRunText}>Stop run</Text>}</TouchableOpacity>}
    {status === 'stopping' && <View style={styles.stoppingNotice}><ActivityIndicator color={C.amber} /><Text style={styles.stoppingText}>Stopping run…</Text></View>}
    {!progress && ['planning', 'queued', 'running', 'awaiting_user_input', 'awaiting_user_control'].includes(status) && <View style={styles.chatNotice}><Text style={styles.chatNoticeIcon}>◈</Text><Text style={styles.chatNoticeText}>Live activity is unavailable for this run. Its overall assignment status will keep refreshing.</Text></View>}
    {!!progress && <View style={styles.progressStrip}>
      <View style={styles.progressStripHeader}><Text style={styles.progressStripTitle}>RUN PROGRESS</Text><View style={styles.progressStripStatus}><Text style={styles.progressStripStatusText}>{status.replaceAll('_', ' ')}</Text></View></View>
      <Text style={styles.progressStripMeta}>{progress.run_id ? 'Run ' + progress.run_id : 'Bot activity'}{progressTime(progress.updated_at) ? ' · Updated ' + progressTime(progress.updated_at) : ''}</Text>
    </View>}
    {staleMinutes !== null && <View accessibilityRole="alert" style={styles.staleActivityNotice}><Text style={styles.staleActivityText}>No bot activity update for {staleMinutes}m; this run may be stuck.</Text></View>}
    {!!recentEvents.length && <View style={styles.progressEvents}>
      <Text style={styles.progressEventsTitle}>Recent activity</Text>
      {recentEvents.map((event, index) => <View key={'event-' + index} style={styles.progressEventRow}>
        <Text style={styles.progressEventBot}>{event.bot_name || event.node_id || 'Bot'}</Text>
        <Text style={styles.progressEventActivity}>{event.activity || progressStatusLabel(event.status)}</Text>
        {!!progressTime(event.timestamp) && <Text style={styles.progressEventTime}>{progressTime(event.timestamp)}</Text>}
      </View>)}
    </View>}
    {assignment.missing_accounts?.length > 0 && <View style={styles.chatNotice}><Text style={styles.chatNoticeIcon}>◈</Text><View style={styles.chatNoticeBody}><Text style={styles.chatNoticeText}>Required account access</Text>{assignment.missing_accounts.map((requirement, index) => <Text key={`missing-${index}`} style={styles.chatNoticeDetail}>• {formatMissingAccount(requirement)}</Text>)}</View></View>}
    {['needs_accounts', 'failed'].includes(status) && <View style={styles.planningFeedback}>
      {!!assignment.error && <View style={styles.errorBanner}><Text style={styles.errorText}>{assignment.error}</Text></View>}
      {!!assignment.suggestions?.length && <View style={styles.suggestionCard}><Text style={styles.suggestionTitle}>Suggestions</Text>{assignment.suggestions.map((suggestion, index) => <Text key={`suggestion-${index}`} style={styles.suggestionText}>• {suggestion}</Text>)}</View>}
      <View style={styles.planningActions}>
        <TouchableOpacity onPress={onReplan} disabled={replanning} style={[styles.secondaryButton, styles.replanButton, replanning && styles.disabled]}>{replanning ? <ActivityIndicator color={C.blue} /> : <Text style={styles.replanButtonText}>Retry planning</Text>}</TouchableOpacity>
        <TouchableOpacity onPress={onEditAssignment} style={styles.editPromptButton}><Text style={styles.editPromptText}>Edit prompt</Text></TouchableOpacity>
      </View>
    </View>}
    {status === 'ready' && <TouchableOpacity onPress={onRun} disabled={running} style={[styles.primaryButton, running && styles.disabled]}>{running ? <ActivityIndicator color={C.white} /> : <Text style={styles.primaryButtonText}>Run assignment</Text>}</TouchableOpacity>}
    {['completed', 'incomplete'].includes(status) && <TouchableOpacity onPress={onRun} disabled={running} style={[styles.primaryButton, running && styles.disabled]}>{running ? <ActivityIndicator color={C.white} /> : <Text style={styles.primaryButtonText}>Rerun assignment</Text>}</TouchableOpacity>}
    {['planning', 'queued', 'running'].includes(status) && <View style={styles.loadingBox}><ActivityIndicator color={C.blue} /><Text style={styles.loadingText}>{status === 'planning' ? 'Generating the swarm plan…' : 'The swarm is working…'}</Text></View>}

    {!!output && <ScrollView style={styles.resultScroll} contentContainerStyle={styles.resultContent}><Text style={styles.sectionTitle}>Latest result</Text><Text style={styles.resultText}>{output}</Text>{Array.isArray(result?.events) && result.events.map((event, i) => <Text key={`event-${i}`} style={styles.resultText}>{typeof event === 'string' ? event : JSON.stringify(event, null, 2)}</Text>)}{result?.node_outputs && <Text style={styles.resultText}>{JSON.stringify(result.node_outputs, null, 2)}</Text>}</ScrollView>}
    {showResume && <View style={styles.controlCard}><Text style={styles.controlTitle}>{status === 'awaiting_user_input' ? 'The swarm needs an answer' : 'The swarm needs you to take control'}</Text><Text style={styles.controlCopy}>{interrupt.question || interrupt.prompt || interrupt.message || (status === 'awaiting_user_input' ? 'Enter the requested information to continue.' : 'Finish the requested step, then resume the assignment.')}</Text>{!!control && <>{Platform.OS === 'web' ? <iframe title="Swarm desktop session" src={control.url} style={{ width: '100%', height: 250, border: '1px solid #E6EAF2', borderRadius: 9, background: '#fff' }} /> : null}<TouchableOpacity onPress={() => Linking.openURL(control.url)} style={styles.openDesktop}><Text style={styles.openDesktopText}>Open desktop in browser ↗</Text></TouchableOpacity></>}<TextInput accessibilityLabel={status === 'awaiting_user_input' ? 'Answer for swarm' : 'Resume note'} value={resumeNote} onChangeText={setResumeNote} style={styles.resumeInput} placeholder={status === 'awaiting_user_input' ? 'Your answer' : 'What did you finish?'} placeholderTextColor={C.faint} /><TouchableOpacity disabled={resuming} onPress={resumeSwarm} style={[styles.resumeButton, resuming && styles.disabled]}>{resuming ? <ActivityIndicator color={C.white} /> : <Text style={styles.resumeButtonText}>Resume assignment</Text>}</TouchableOpacity></View>}
    <ScrollView style={styles.messagesScroll} contentContainerStyle={styles.messagesContent} keyboardShouldPersistTaps="handled">
      {messagesLoading && !messages.length && <View style={styles.loadingBox}><ActivityIndicator color={C.blue} /><Text style={styles.loadingText}>Loading conversation…</Text></View>}
      {!messagesLoading && !messages.length && <View style={styles.chatEmpty}><Text style={styles.chatEmptyTitle}>Start the assignment conversation</Text><Text style={styles.chatEmptyCopy}>{status === 'awaiting_user_input' ? 'Send a message to answer and resume the swarm.' : status === 'running' || status === 'queued' ? 'Messages are delivered to the swarm at its next handoff.' : 'Send a message to work with this assignment’s swarm.'}</Text></View>}
      {messages.map((message, index) => {
        const isUser = message.role === 'user';
        return <View key={message.id || 'message-' + index} style={[styles.messageRow, isUser && styles.messageRowUser]}>
          {!isUser && <View style={styles.botAvatar}><Text style={styles.botAvatarText}>✦</Text></View>}
          <View style={[styles.messageColumn, isUser && styles.messageColumnUser]}>
            <Text style={[styles.messageSpeaker, isUser && styles.messageMetaUser]}>{isUser ? 'You' : 'Swarm'}</Text>
            <View style={[styles.messageBubble, isUser ? styles.userBubble : styles.assistantBubble]}><Text selectable style={[styles.messageText, isUser && styles.userMessageText]}>{message.content}</Text></View>
            {!!progressTime(message.created_at) && <Text style={[styles.messageMeta, isUser && styles.messageMetaUser]}>{progressTime(message.created_at)}</Text>}
          </View>
        </View>;
      })}
      {waitingReply && <View style={styles.replyPending}><ActivityIndicator color={C.blue} /><Text style={styles.replyPendingText}>{messageStatusHint || 'Waiting for the swarm…'}</Text></View>}
    </ScrollView>
    {!!messageStatusHint && !waitingReply && <Text style={styles.composerHint}>{messageStatusHint}</Text>}
    <View style={styles.composerWrap}>
      <View style={styles.composer}>
        <TextInput accessibilityLabel="Message assignment swarm" value={messageDraft} onChangeText={setMessageDraft} placeholder="Message this assignment…" placeholderTextColor={C.faint} multiline style={styles.composerInput} maxLength={4000} />
        <TouchableOpacity accessibilityRole="button" accessibilityLabel="Send message" disabled={sendingMessage || !messageDraft.trim()} onPress={onSendMessage} style={[styles.sendButton, (sendingMessage || !messageDraft.trim()) && styles.sendButtonDisabled]}>{sendingMessage ? <ActivityIndicator color={C.white} /> : <Text style={styles.sendButtonText}>↑</Text>}</TouchableOpacity>
      </View>
      {!messageStatusHint && <Text style={styles.composerHint}>{status === 'running' || status === 'queued' ? 'The swarm will receive this at its next bot handoff.' : 'Messages stay with this assignment.'}</Text>}
    </View>
  </View>;
}

const styles = StyleSheet.create({
  botNameInputRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 8 },
  runStatus: { padding: 14, borderBottomWidth: 1, borderBottomColor: '#F0F2F6' }, stopRunButton: { alignSelf: 'flex-start', marginHorizontal: 10, marginTop: 8, paddingHorizontal: 10, paddingVertical: 7, borderRadius: 8, backgroundColor: C.redPale }, stopRunText: { color: C.red, fontSize: 10, fontWeight: '700' }, stoppingNotice: { flexDirection: 'row', alignItems: 'center', gap: 7, marginHorizontal: 10, marginTop: 8, padding: 9, backgroundColor: C.amberPale, borderRadius: 9 }, stoppingText: { color: C.amber, fontSize: 10, fontWeight: '700' }, replyPending: { flexDirection: 'row', alignItems: 'center', gap: 8, alignSelf: 'flex-start', padding: 9, borderRadius: 9, backgroundColor: C.bluePale }, replyPendingText: { color: C.blue, fontSize: 10 }, progressStrip: { margin: 10, padding: 10, borderRadius: 10, borderWidth: 1, borderColor: '#DCE4FF', backgroundColor: '#FBFCFF' }, progressStripHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }, progressStripTitle: { color: C.muted, fontSize: 9, fontWeight: '800', letterSpacing: 0.8 }, progressStripStatus: { paddingHorizontal: 7, paddingVertical: 4, borderRadius: 7, backgroundColor: C.bluePale }, progressStripStatusText: { color: C.blue, fontSize: 9, fontWeight: '700', textTransform: 'capitalize' }, progressStripMeta: { color: C.faint, fontSize: 9, marginTop: 5 }, staleActivityNotice: { marginHorizontal: 10, marginBottom: 8, padding: 9, borderRadius: 9, borderWidth: 1, borderColor: '#FDE68A', backgroundColor: C.amberPale }, staleActivityText: { color: C.amber, fontSize: 10, lineHeight: 14, fontWeight: '600' }, progressEvents: { marginHorizontal: 10, marginBottom: 8, padding: 9, borderRadius: 9, backgroundColor: '#FBFCFE', borderWidth: 1, borderColor: C.border }, progressEventsTitle: { color: C.ink, fontSize: 10, fontWeight: '700', marginBottom: 5 }, progressEventRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 6, paddingVertical: 4, borderTopWidth: 1, borderTopColor: '#F0F2F6' }, progressEventBot: { maxWidth: 90, color: C.blue, fontSize: 9, fontWeight: '700' }, progressEventActivity: { flex: 1, color: C.muted, fontSize: 9, lineHeight: 13 }, progressEventTime: { color: C.faint, fontSize: 8 },
  resultScroll: { maxHeight: 150, minHeight: 0 },
  resultContent: { padding: 14, gap: 10 },
  resultText: { color: C.ink, fontSize: 11, lineHeight: 17, fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace' },
  workspace: { flex: 1, minHeight: 620, flexDirection: 'row', backgroundColor: C.white, borderWidth: 1, borderColor: C.border, borderRadius: 20, overflow: 'hidden', shadowColor: '#14213D', shadowOffset: { width: 0, height: 6 }, shadowOpacity: 0.04, shadowRadius: 20, elevation: 2 },
  workspaceMobile: { minHeight: 0 }, assignmentPane: { width: 290, backgroundColor: '#FBFCFE', borderRightWidth: 1, borderRightColor: C.border, padding: 16 }, assignmentPaneMobile: { width: '100%', borderRightWidth: 0 },
  assignmentPaneHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 6, paddingVertical: 7, marginBottom: 10 }, paneTitle: { color: C.ink, fontSize: 16, fontWeight: '800' }, paneSubtitle: { color: C.faint, fontSize: 12, marginTop: 3 },
  plusButton: { width: 38, height: 38, borderRadius: 12, backgroundColor: C.bluePale, alignItems: 'center', justifyContent: 'center' }, plusText: { color: C.blue, fontSize: 23, lineHeight: 26 },
  accountLibraryButton: { flexDirection: 'row', alignItems: 'center', gap: 9, paddingHorizontal: 12, minHeight: 44, borderRadius: 11, backgroundColor: C.white, borderWidth: 1, borderColor: C.border, marginBottom: 12 }, accountLibraryIcon: { color: C.blue, fontSize: 18 }, accountLibraryText: { flex: 1, color: C.ink, fontSize: 12, fontWeight: '700' }, chevron: { color: C.faint, fontSize: 22 },
  assignmentList: { flex: 1 }, assignmentItem: { minHeight: 64, flexDirection: 'row', alignItems: 'center', gap: 10, padding: 10, marginBottom: 5, borderRadius: 12, borderWidth: 1, borderColor: 'transparent' }, assignmentItemSelected: { backgroundColor: C.bluePale, borderColor: '#DCE4FF' }, assignmentGlyph: { width: 38, height: 38, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: '#EFF1F5' }, assignmentGlyphSelected: { backgroundColor: C.white }, assignmentGlyphText: { color: '#758092', fontSize: 16 }, assignmentGlyphTextSelected: { color: C.blue }, assignmentItemBody: { flex: 1, minWidth: 0 }, assignmentItemTitle: { color: C.ink, fontSize: 12, fontWeight: '700' }, assignmentItemDescription: { color: C.muted, fontSize: 10, marginTop: 4 }, selectedDot: { width: 5, height: 5, borderRadius: 3, backgroundColor: C.blue },
  sideEmpty: { flex: 1, justifyContent: 'center', padding: 15 }, sideEmptyTitle: { color: C.ink, fontSize: 13, fontWeight: '700' }, sideEmptyText: { color: C.muted, fontSize: 11, lineHeight: 16, marginTop: 5 }, sideCreateButton: { minHeight: 42, justifyContent: 'center', paddingHorizontal: 12, borderRadius: 10, backgroundColor: C.bluePale, marginTop: 10 }, sideCreateText: { color: C.blue, fontSize: 12, fontWeight: '700' }, loadingBox: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 9 }, loadingText: { color: C.muted, fontSize: 12 },
  detailPane: { flex: 1, minWidth: 0, backgroundColor: C.white }, detailPaneMobile: { width: '100%' }, detailHeader: { minHeight: 72, flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 18, borderBottomWidth: 1, borderBottomColor: '#F0F2F6' }, detailHeaderCopy: { flex: 1, minWidth: 0 }, detailTitle: { color: C.ink, fontSize: 17, fontWeight: '800' }, detailSubtitle: { color: C.muted, fontSize: 11, marginTop: 4 }, deleteAssignmentButton: { paddingHorizontal: 10, paddingVertical: 8, borderRadius: 9, backgroundColor: C.redPale }, deleteAssignmentText: { color: C.red, fontSize: 10, fontWeight: '700' }, headerAction: { paddingHorizontal: 12, paddingVertical: 8, borderRadius: 9, backgroundColor: '#F3F5FA' }, headerActionText: { color: C.muted, fontSize: 11, fontWeight: '700' }, backButton: { width: 30 }, backButtonText: { fontSize: 30, color: C.muted },
  detailColumns: { flex: 1, minHeight: 0, flexDirection: 'row' }, detailInfoScroll: { flex: 0.95, minWidth: 250, borderRightWidth: 1, borderRightColor: '#F0F2F6' }, detailInfoContent: { padding: 14, gap: 12 }, mobileDetailScroll: { flex: 1 }, mobileDetailContent: { padding: 12, gap: 12 }, detailsStack: { gap: 12 }, summaryCard: { borderWidth: 1, borderColor: C.border, backgroundColor: '#FBFCFE', borderRadius: 13, padding: 13 }, sectionCard: { borderWidth: 1, borderColor: C.border, backgroundColor: C.white, borderRadius: 13, padding: 13 }, sectionHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 10 }, sectionTitle: { color: C.ink, fontSize: 13, fontWeight: '800', flex: 1 }, sectionAction: { paddingHorizontal: 9, paddingVertical: 6, backgroundColor: C.bluePale, borderRadius: 8 }, sectionActionText: { color: C.blue, fontSize: 10, fontWeight: '700' }, summaryCopy: { color: C.muted, fontSize: 12, lineHeight: 18 }, planLabel: { color: C.faint, fontSize: 9, letterSpacing: 0.8, fontWeight: '800', marginTop: 13, marginBottom: 5 }, planCopy: { color: C.ink, fontSize: 11, lineHeight: 16 }, missingAccountsList: { gap: 4, marginTop: 7 }, missingAccountItem: { color: C.amber, fontSize: 10, lineHeight: 15 }, accountReview: { marginTop: 10, padding: 9, borderRadius: 9, backgroundColor: '#F7F8FC', borderWidth: 1, borderColor: C.border }, accountReviewTitle: { color: C.muted, fontSize: 9, fontWeight: '800', letterSpacing: 0.7, marginBottom: 5 }, accountReviewText: { color: C.ink, fontSize: 10, lineHeight: 15 },
  emptySection: { alignItems: 'flex-start', paddingVertical: 7 }, emptySectionTitle: { color: C.ink, fontSize: 11, fontWeight: '700' }, emptySectionCopy: { color: C.muted, fontSize: 10, lineHeight: 15, marginTop: 4 }, inlinePrimary: { marginTop: 10, backgroundColor: C.bluePale, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 8 }, inlinePrimaryText: { color: C.blue, fontSize: 10, fontWeight: '700' },
  botCard: { borderTopWidth: 1, borderTopColor: '#F0F2F6', paddingTop: 10, marginTop: 8 }, botCardTop: { flexDirection: 'row', alignItems: 'center', gap: 8 }, botAvatarWrap: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center', position: 'relative' }, botNumber: { position: 'absolute', right: -2, bottom: -1, minWidth: 17, height: 17, borderRadius: 9, paddingHorizontal: 3, backgroundColor: C.white, borderWidth: 1, borderColor: C.border, alignItems: 'center', justifyContent: 'center' }, botNumberText: { color: C.blue, fontSize: 7, fontWeight: '800' }, botCardTitleWrap: { flex: 1, minWidth: 0 }, botName: { color: C.ink, fontSize: 11, fontWeight: '800' }, botRole: { color: C.muted, fontSize: 10, marginTop: 2 }, smallAction: { paddingHorizontal: 7, paddingVertical: 5 }, smallActionText: { color: C.blue, fontSize: 10, fontWeight: '700' }, smallRemove: { width: 25, height: 25, alignItems: 'center', justifyContent: 'center' }, smallRemoveText: { color: C.faint, fontSize: 18 }, botInstructions: { color: C.muted, fontSize: 10, lineHeight: 15, marginTop: 8 }, botLiveRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 6, marginTop: 8, paddingTop: 8, borderTopWidth: 1, borderTopColor: '#F0F2F6' }, botLiveBadge: { paddingHorizontal: 6, paddingVertical: 4, borderRadius: 7 }, botLiveBadgeText: { fontSize: 9, fontWeight: '700' }, progressQueued: { backgroundColor: '#F3F4F6' }, progressQueuedText: { color: C.muted }, progressRunning: { backgroundColor: C.bluePale }, progressRunningText: { color: C.blue }, progressCompleted: { backgroundColor: C.greenPale }, progressCompletedText: { color: C.green }, progressWaiting: { backgroundColor: C.amberPale }, progressWaitingText: { color: C.amber }, progressFailed: { backgroundColor: C.redPale }, progressFailedText: { color: C.red }, botLiveActivity: { flex: 1, color: C.muted, fontSize: 10, lineHeight: 14 }, botLiveTime: { color: C.faint, fontSize: 9 }, botNoChat: { color: C.faint, fontSize: 9, marginTop: 7 },
  scopeLabel: { color: C.faint, fontSize: 9, letterSpacing: 0.65, fontWeight: '800', marginTop: 4, marginBottom: 5 }, accountRow: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 48, borderBottomWidth: 1, borderBottomColor: '#F3F4F6' }, accountGlyph: { width: 30, height: 30, borderRadius: 9, backgroundColor: '#F3F5FA', alignItems: 'center', justifyContent: 'center' }, accountGlyphText: { color: C.blue, fontSize: 13, fontWeight: '800' }, accountRowBody: { flex: 1, minWidth: 0 }, accountName: { color: C.ink, fontSize: 10, fontWeight: '700' }, accountSub: { color: C.faint, fontSize: 9, marginTop: 2 }, removeAccount: { padding: 6 }, removeAccountText: { color: C.red, fontSize: 9, fontWeight: '700' }, emptyInline: { color: C.faint, fontSize: 10, paddingVertical: 7 }, moreAccounts: { color: C.blue, fontSize: 10, marginTop: 8 }, manageGlobal: { alignSelf: 'flex-start', paddingVertical: 8 }, manageGlobalText: { color: C.blue, fontSize: 10, fontWeight: '700' }, localAccountDivider: { height: 1, backgroundColor: C.border, marginVertical: 7 }, localAddButton: { alignSelf: 'flex-start', marginTop: 5, paddingVertical: 8 }, localAddText: { color: C.blue, fontSize: 10, fontWeight: '700' }, connectionFootnote: { color: C.faint, fontSize: 9, lineHeight: 13, marginTop: 5 },
  graphCaption: { color: C.muted, fontSize: 10, marginTop: -4, marginBottom: 8 }, graphNodeList: { gap: 7 }, graphNode: { padding: 9, borderRadius: 10, borderWidth: 1, borderColor: C.border, backgroundColor: '#FBFCFF' }, graphNodeHeader: { flexDirection: 'row', alignItems: 'center', gap: 8 }, graphNodeType: { color: C.blue, fontSize: 8, fontWeight: '800', textTransform: 'uppercase', minWidth: 68 }, graphNodeLabel: { color: C.ink, fontSize: 10, fontWeight: '700', flex: 1 }, graphEdgeText: { color: C.muted, fontSize: 9, lineHeight: 14, marginTop: 6, paddingLeft: 76 },
  planningFeedback: { gap: 8 }, suggestionCard: { marginHorizontal: 12, padding: 10, borderRadius: 9, backgroundColor: C.amberPale, borderWidth: 1, borderColor: '#FDE68A' }, suggestionTitle: { color: C.amber, fontSize: 10, fontWeight: '800', marginBottom: 4 }, suggestionText: { color: '#854D0E', fontSize: 10, lineHeight: 15 }, planningActions: { flexDirection: 'row', alignItems: 'center', gap: 8, marginHorizontal: 10, marginBottom: 6 }, editPromptButton: { paddingHorizontal: 11, paddingVertical: 9, borderRadius: 9, backgroundColor: C.bluePale }, editPromptText: { color: C.blue, fontSize: 10, fontWeight: '700' },
  blueprintCard: { backgroundColor: C.amberPale, borderColor: '#FDE68A', borderWidth: 1, padding: 12, borderRadius: 12 }, blueprintTitle: { color: C.amber, fontSize: 11, fontWeight: '800' }, blueprintCopy: { color: '#854D0E', fontSize: 10, lineHeight: 15, marginTop: 4 },
  chatPane: { flex: 1.05, minWidth: 0, backgroundColor: C.white, minHeight: 0 }, chatHeader: { minHeight: 66, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 13, gap: 9, borderBottomWidth: 1, borderBottomColor: '#F0F2F6' }, chatHeaderIcon: { width: 36, height: 36, borderRadius: 11, backgroundColor: C.bluePale, alignItems: 'center', justifyContent: 'center' }, chatHeaderIconText: { color: C.blue, fontSize: 17 }, chatHeaderCopy: { flex: 1 }, chatTitle: { color: C.ink, fontSize: 13, fontWeight: '800' }, chatSubtitle: { color: C.muted, fontSize: 10, marginTop: 3 }, refreshButton: { width: 30, height: 30, alignItems: 'center', justifyContent: 'center', borderRadius: 9, backgroundColor: '#F3F5FA' }, refreshText: { color: C.muted, fontSize: 18 }, chatNotice: { flexDirection: 'row', gap: 7, alignItems: 'flex-start', margin: 10, padding: 9, borderRadius: 9, backgroundColor: C.bluePale }, chatNoticeIcon: { color: C.blue, fontSize: 13 }, chatNoticeBody: { flex: 1, gap: 3 }, chatNoticeText: { color: '#394A8C', fontSize: 9, lineHeight: 13, fontWeight: '700' }, chatNoticeDetail: { color: '#394A8C', fontSize: 9, lineHeight: 13 }, replanButton: { alignSelf: 'stretch', marginHorizontal: 10, marginBottom: 8 }, replanButtonText: { color: C.blue, fontSize: 11, fontWeight: '700' }, controlCard: { gap: 7, marginHorizontal: 10, marginBottom: 8, padding: 10, borderWidth: 1, borderColor: '#DCE4FF', backgroundColor: '#FBFCFF', borderRadius: 10 }, controlTitle: { color: C.ink, fontSize: 11, fontWeight: '800' }, controlCopy: { color: C.muted, fontSize: 9 }, openDesktop: { padding: 8, borderRadius: 8, backgroundColor: C.bluePale }, openDesktopText: { color: C.blue, fontSize: 10 }, resumeInput: { minHeight: 35, borderWidth: 1, borderColor: C.border, borderRadius: 8, paddingHorizontal: 9, fontSize: 10, color: C.ink }, resumeButton: { minHeight: 36, borderRadius: 8, alignItems: 'center', justifyContent: 'center', backgroundColor: C.blue }, resumeButtonText: { color: C.white, fontSize: 10, fontWeight: '700' }, messagesScroll: { flex: 1, minHeight: 170 }, messagesContent: { flexGrow: 1, padding: 13, gap: 13 }, messageRow: { flexDirection: 'row', alignItems: 'flex-end', gap: 7 }, messageRowUser: { justifyContent: 'flex-end' }, botAvatar: { width: 24, height: 24, borderRadius: 8, alignItems: 'center', justifyContent: 'center', backgroundColor: C.bluePale }, botAvatarText: { color: C.blue, fontSize: 12 }, messageColumn: { maxWidth: '86%', alignItems: 'flex-start' }, messageColumnUser: { alignItems: 'flex-end' }, messageSpeaker: { color: C.muted, fontSize: 9, fontWeight: '700', marginBottom: 4, marginLeft: 3 }, messageBubble: { borderRadius: 14, paddingHorizontal: 11, paddingVertical: 9 }, assistantBubble: { backgroundColor: '#F2F4F8', borderBottomLeftRadius: 4 }, userBubble: { backgroundColor: C.blue, borderBottomRightRadius: 4 }, messageText: { color: C.ink, fontSize: 11, lineHeight: 17 }, userMessageText: { color: C.white }, messageMeta: { color: C.faint, fontSize: 9, marginTop: 3, marginLeft: 3 }, messageMetaUser: { marginRight: 3 }, chatEmpty: { flex: 1, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 20, paddingVertical: 16 }, chatEmptyIcon: { width: 42, height: 42, borderRadius: 14, backgroundColor: C.bluePale, alignItems: 'center', justifyContent: 'center', marginBottom: 10 }, chatEmptySparkle: { color: C.blue, fontSize: 21 }, chatEmptyTitle: { color: C.ink, fontSize: 12, fontWeight: '800', textAlign: 'center' }, chatEmptyCopy: { maxWidth: 260, color: C.muted, fontSize: 10, lineHeight: 15, textAlign: 'center', marginTop: 5 }, composerWrap: { paddingHorizontal: 11, paddingTop: 9, paddingBottom: 11, borderTopWidth: 1, borderTopColor: '#F0F2F6' }, composer: { flexDirection: 'row', alignItems: 'flex-end', borderWidth: 1, borderColor: '#DDE2EB', borderRadius: 12, backgroundColor: C.white, padding: 6, gap: 6 }, composerInput: { flex: 1, minHeight: 36, maxHeight: 90, paddingHorizontal: 7, paddingVertical: 7, color: C.ink, fontSize: 11, lineHeight: 16 }, sendButton: { width: 32, height: 32, borderRadius: 9, backgroundColor: C.blue, alignItems: 'center', justifyContent: 'center' }, sendButtonDisabled: { backgroundColor: '#C7CFDF' }, sendButtonText: { color: C.white, fontSize: 21, fontWeight: '700' }, composerHint: { color: C.faint, fontSize: 9, textAlign: 'center', marginTop: 6 },
  firstAssignment: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 30 }, firstAssignmentIcon: { width: 70, height: 70, borderRadius: 24, alignItems: 'center', justifyContent: 'center', backgroundColor: C.bluePale, marginBottom: 18 }, firstAssignmentSparkle: { color: C.blue, fontSize: 31 }, firstAssignmentEyebrow: { color: C.blue, fontSize: 10, fontWeight: '800', letterSpacing: 1.5 }, firstAssignmentTitle: { color: C.ink, fontSize: 24, lineHeight: 31, fontWeight: '800', textAlign: 'center', marginTop: 8 }, firstAssignmentCopy: { maxWidth: 470, color: C.muted, fontSize: 13, lineHeight: 20, textAlign: 'center', marginTop: 10 }, foundationNote: { maxWidth: 490, backgroundColor: '#FBFCFE', borderWidth: 1, borderColor: C.border, padding: 13, borderRadius: 12, marginTop: 22 }, foundationNoteTitle: { color: C.ink, fontSize: 11, fontWeight: '800', textAlign: 'center' }, foundationNoteCopy: { color: C.muted, fontSize: 10, lineHeight: 15, textAlign: 'center', marginTop: 5 },
  primaryButton: { minHeight: 43, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 9, paddingHorizontal: 15, borderRadius: 10, backgroundColor: C.blue }, primaryButtonText: { color: C.white, fontSize: 11, fontWeight: '800' }, buttonArrow: { color: C.white, fontSize: 16 }, secondaryButton: { minHeight: 40, paddingHorizontal: 14, justifyContent: 'center', borderRadius: 9, backgroundColor: '#F3F4F6' }, secondaryButtonText: { color: C.muted, fontSize: 11, fontWeight: '700' }, disabled: { opacity: 0.65 },
  modalBackdrop: { flex: 1, backgroundColor: 'rgba(18,25,40,0.45)', justifyContent: 'center', alignItems: 'center', padding: 16 }, modalKeyboard: { width: '100%', maxWidth: 520 }, modalCard: { borderRadius: 18, backgroundColor: C.white, padding: 20, maxHeight: '92%', overflow: 'scroll' }, modalTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }, modalIcon: { width: 38, height: 38, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: C.bluePale }, modalIconText: { color: C.blue, fontSize: 20 }, closeButton: { width: 32, height: 32, borderRadius: 9, alignItems: 'center', justifyContent: 'center', backgroundColor: '#F3F4F6' }, closeText: { color: C.muted, fontSize: 22 }, modalTitle: { color: C.ink, fontSize: 20, fontWeight: '800' }, modalCopy: { color: C.muted, fontSize: 11, lineHeight: 16, marginTop: 4, marginBottom: 13 }, fieldWrap: { marginBottom: 10 }, fieldLabel: { color: C.ink, fontSize: 10, fontWeight: '700', marginBottom: 5 }, input: { minHeight: 40, borderWidth: 1, borderColor: C.border, borderRadius: 9, paddingHorizontal: 10, paddingVertical: 8, color: C.ink, fontSize: 11 }, multilineInput: { minHeight: 72, paddingTop: 9 }, avatarChoices: { flexDirection: 'row', flexWrap: 'wrap', gap: 9, marginTop: 2 }, avatarChoice: { width: 98, minHeight: 98, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: C.border, borderRadius: 12, backgroundColor: '#FBFCFE', padding: 8 }, avatarChoiceSelected: { borderColor: C.blue, backgroundColor: C.bluePale }, avatarChoiceName: { color: C.muted, fontSize: 9, fontWeight: '700', marginTop: 3 }, avatarChoiceNameSelected: { color: C.blue }, avatarChoiceCheck: { position: 'absolute', top: 5, right: 7, color: C.blue, fontSize: 10, fontWeight: '800' }, avatarPickerHint: { color: C.faint, fontSize: 9, marginTop: 5 }, animatedAvatar: { alignItems: 'center', justifyContent: 'center', overflow: 'hidden' }, animatedAvatarImage: { position: 'absolute', top: 0, left: 0, width: '100%', height: '100%' }, errorText: { color: C.red, fontSize: 10, lineHeight: 15, marginTop: 6 }, modalActions: { flexDirection: 'row', justifyContent: 'flex-end', gap: 8, marginTop: 10 }, chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 7, marginBottom: 12 }, providerChip: { paddingHorizontal: 11, paddingVertical: 7, borderRadius: 18, backgroundColor: '#F3F4F6' }, providerChipActive: { backgroundColor: C.bluePale }, providerChipText: { color: C.muted, fontSize: 10, fontWeight: '700' }, providerChipTextActive: { color: C.blue }, securityNote: { borderWidth: 1, borderColor: '#FDE68A', backgroundColor: C.amberPale, borderRadius: 10, padding: 10, marginTop: 4 }, securityNoteTitle: { color: C.amber, fontSize: 10, fontWeight: '800' }, securityNoteCopy: { color: '#854D0E', fontSize: 9, lineHeight: 14, marginTop: 4 },
  accountManager: { flex: 1, backgroundColor: C.canvas, padding: 22, paddingTop: Platform.OS === 'ios' ? 54 : 22 }, accountManagerHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 18 }, screenTitle: { color: C.ink, fontSize: 22, fontWeight: '800' }, screenSubtitle: { color: C.muted, fontSize: 11, marginTop: 4 }, addRowButton: { minHeight: 42, justifyContent: 'center', paddingHorizontal: 12, borderRadius: 9, backgroundColor: C.blue, alignSelf: 'flex-start', marginTop: 15 }, addRowButtonText: { color: C.white, fontSize: 11, fontWeight: '700' }, accountList: { paddingVertical: 12 },
  errorBanner: { margin: 12, padding: 9, borderWidth: 1, borderColor: '#FECACA', backgroundColor: C.redPale, borderRadius: 9 },
});
