import React, { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator, Alert, Image, KeyboardAvoidingView, Linking, Modal, Platform,
  ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View,
} from 'react-native';
import {
  addDoc, collection, deleteDoc, doc, onSnapshot, serverTimestamp, updateDoc,
} from 'firebase/firestore';
import { useAuth } from '../context/AuthContext';
import { auth, db } from '../config/firebase';
import botTiming from '../../assets/swarm/prismatic-orb/timing.json';

const API_BASE = 'https://agent-swarm-api-4sau.onrender.com';
const POLL_MS = 2000;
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
  ],
}];

function AnimatedBotAvatar({ avatarId = DEFAULT_BOT_AVATAR, size = 42 }) {
  const [frameIndex, setFrameIndex] = useState(0);
  const avatar = BOT_AVATARS.find(item => item.id === avatarId) || BOT_AVATARS[0];
  useEffect(() => {
    let current = 0;
    let timer;
    const advance = () => {
      timer = setTimeout(() => {
        current = (current + 1) % avatar.frames.length;
        setFrameIndex(current);
        advance();
      }, botTiming.frameDurationMs[current] || 100);
    };
    advance();
    return () => clearTimeout(timer);
  }, [avatar]);
  return <View style={[styles.animatedAvatar, { width: size, height: size }]}>
    <Image source={avatar.frames[frameIndex]} resizeMode="contain" style={styles.animatedAvatarImage} accessibilityIgnoresInvertColors />
  </View>;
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
  if (!response.ok) throw new Error(data.detail || data.error || data.message || `Request failed (${response.status})`);
  return data;
}

function normalizeMessage(message, index = 0) {
  return {
    id: String(message.message_id || message.id || `message-${index}`),
    role: message.role === 'assistant' ? 'assistant' : 'user',
    text: String(message.content || message.text || ''),
    status: message.status,
    runId: message.run_id || message.runId,
    createdAt: message.created_at || message.createdAt || new Date().toISOString(),
  };
}

function timestampValue(value) {
  return value?.toMillis?.() || (value ? new Date(value).getTime() || 0 : 0);
}

function shortTime(value) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

function makeContext(assignment, globalAccounts) {
  const bots = assignment.bots || [];
  const localAccounts = assignment.localAccounts || [];
  return [
    `ASSIGNMENT: ${assignment.title}`,
    `PURPOSE: ${assignment.description || 'Not provided.'}`,
    `SWARM INTERACTION PLAN: ${assignment.interactionPlan || 'Use the specialist roles below, coordinate findings, and return one clear synthesized response.'}`,
    `SPECIALIST BOTS:\n${bots.length ? bots.map((bot, i) => `${i + 1}. ${bot.name} — ${bot.role}\n   Instructions: ${bot.instructions || 'Use the assignment purpose to guide your work.'}`).join('\n') : 'No specialist bots have been added yet.'}`,
    `GLOBAL ACCOUNT REFERENCES (visible across assignments; secure connection may still be required):\n${globalAccounts.length ? globalAccounts.map(account => `- ${account.provider}: ${account.displayName} (${account.connectionStatus || 'connection needed'})`).join('\n') : 'None.'}`,
    `ASSIGNMENT-ONLY ACCOUNT REFERENCES (visible only within this assignment):\n${localAccounts.length ? localAccounts.map(account => `- ${account.provider}: ${account.displayName} (${account.connectionStatus || 'connection needed'})`).join('\n') : 'None.'}`,
    'Treat the specialist bots as a coordinated team: divide relevant parts of the request by role, reconcile their findings, and give the user a single synthesized answer. Do not claim an account was accessed unless an available tool actually accessed it.',
  ].join('\n\n').slice(0, 3500);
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

function AssignmentForm({ visible, onClose, onSave, saving, initial }) {
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [interactionPlan, setInteractionPlan] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    if (!visible) return;
    setTitle(initial?.title || '');
    setDescription(initial?.description || '');
    setInteractionPlan(initial?.interactionPlan || '');
    setError('');
  }, [visible, initial]);
  const submit = () => {
    if (!title.trim()) { setError('Add a name for this assignment.'); return; }
    onSave({ title: title.trim(), description: description.trim(), interactionPlan: interactionPlan.trim() }, setError);
  };
  return <Sheet visible={visible} onClose={onClose}>
    <View style={styles.modalTop}>
      <View style={styles.modalIcon}><Text style={styles.modalIconText}>✦</Text></View>
      <TouchableOpacity accessibilityLabel="Close" onPress={onClose} style={styles.closeButton}><Text style={styles.closeText}>×</Text></TouchableOpacity>
    </View>
    <Text style={styles.modalTitle}>{initial ? 'Edit assignment' : 'Create an assignment'}</Text>
    <Text style={styles.modalCopy}>Assignments are projects. Define the goal and how your specialist bots should work together.</Text>
    <Field label="Assignment name" value={title} onChangeText={setTitle} placeholder="e.g. Plan my move" maxLength={80} />
    <Field label="What should the swarm accomplish?" value={description} onChangeText={setDescription} placeholder="Describe the outcome you want." multiline />
    <Field label="How should the bots interact?" value={interactionPlan} onChangeText={setInteractionPlan} placeholder="e.g. Research first, have the planner compare options, then have the reviewer check the final recommendation." multiline />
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
  const [name, setName] = useState('');
  const [role, setRole] = useState('');
  const [instructions, setInstructions] = useState('');
  const [avatarId, setAvatarId] = useState(DEFAULT_BOT_AVATAR);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!visible) return;
    setName(initial?.name || ''); setRole(initial?.role || '');
    setInstructions(initial?.instructions || ''); setAvatarId(initial?.avatarId || DEFAULT_BOT_AVATAR); setError('');
  }, [visible, initial]);
  const submit = () => {
    if (!name.trim() || !role.trim()) { setError('Add a bot name and its responsibility.'); return; }
    onSave({ id: initial?.id || `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, name: name.trim(), role: role.trim(), instructions: instructions.trim(), avatarId }, setError);
  };
  return <Sheet visible={visible} onClose={onClose}>
    <View style={styles.modalTop}>
      <View style={styles.modalIcon}><Text style={styles.modalIconText}>◈</Text></View>
      <TouchableOpacity accessibilityLabel="Close" onPress={onClose} style={styles.closeButton}><Text style={styles.closeText}>×</Text></TouchableOpacity>
    </View>
    <Text style={styles.modalTitle}>{initial ? 'Edit bot role' : 'Add a bot to this assignment'}</Text>
    <Text style={styles.modalCopy}>Bots are specialist roles inside this assignment. Users chat with the assignment swarm, not with individual bots.</Text>
    <Field label="Bot name" value={name} onChangeText={setName} placeholder="e.g. Researcher" maxLength={80} />
    <Field label="Responsibility" value={role} onChangeText={setRole} placeholder="What part of the work does this bot own?" />
    <Field label="Bot instructions" value={instructions} onChangeText={setInstructions} placeholder="Guidance this specialist should follow." multiline />
    <Text style={styles.fieldLabel}>Bot look · 1 available</Text>
    <View style={styles.avatarChoices}>{BOT_AVATARS.map(avatar => <TouchableOpacity key={avatar.id} accessibilityRole="button" accessibilityState={{ selected: avatarId === avatar.id }} onPress={() => setAvatarId(avatar.id)} style={[styles.avatarChoice, avatarId === avatar.id && styles.avatarChoiceSelected]}><AnimatedBotAvatar avatarId={avatar.id} size={58} /><Text style={[styles.avatarChoiceName, avatarId === avatar.id && styles.avatarChoiceNameSelected]}>{avatar.name}</Text>{avatarId === avatar.id && <Text style={styles.avatarChoiceCheck}>✓</Text>}</TouchableOpacity>)}</View>
    <Text style={styles.avatarPickerHint}>More bot looks can be added from your other animation files.</Text>
    {!!error && <Text accessibilityRole="alert" style={styles.errorText}>{error}</Text>}
    <View style={styles.modalActions}>
      <TouchableOpacity onPress={onClose} style={styles.secondaryButton}><Text style={styles.secondaryButtonText}>Cancel</Text></TouchableOpacity>
      <TouchableOpacity disabled={saving} onPress={submit} style={[styles.primaryButton, saving && styles.disabled]}>
        {saving ? <ActivityIndicator color={C.white} /> : <Text style={styles.primaryButtonText}>{initial ? 'Save bot' : 'Add bot'}</Text>}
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

function MessageRow({ message }) {
  const user = message.role === 'user';
  return <View style={[styles.messageRow, user && styles.messageRowUser]}>
    {!user && <View style={styles.botAvatar}><Text style={styles.botAvatarText}>✦</Text></View>}
    <View style={[styles.messageColumn, user && styles.messageColumnUser]}>
      {!user && <Text style={styles.messageSpeaker}>Assignment swarm</Text>}
      <View style={[styles.messageBubble, user ? styles.userBubble : styles.assistantBubble]}><Text style={[styles.messageText, user && styles.userMessageText]}>{message.text}</Text></View>
      <Text style={[styles.messageMeta, user && styles.messageMetaUser]}>{message.status === 'queued' ? 'Queued' : message.status === 'running' ? 'Working…' : message.status === 'failed' ? 'Failed' : shortTime(message.createdAt)}</Text>
    </View>
  </View>;
}

export default function AgentWorkspace({ isMobile }) {
  const { uid } = useAuth();
  const [assignments, setAssignments] = useState([]);
  const [globalAccounts, setGlobalAccounts] = useState([]);
  const [selectedId, setSelectedId] = useState(null);
  const [messages, setMessages] = useState([]);
  const [control, setControl] = useState(null);
  const [resumeNote, setResumeNote] = useState('I finished the requested step.');
  const [resuming, setResuming] = useState(false);
  const [draft, setDraft] = useState('');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [sending, setSending] = useState(false);
  const [showAssignmentForm, setShowAssignmentForm] = useState(false);
  const [editingAssignment, setEditingAssignment] = useState(null);
  const [showBotForm, setShowBotForm] = useState(false);
  const [editingBot, setEditingBot] = useState(null);
  const [showAccounts, setShowAccounts] = useState(false);
  const [accountScope, setAccountScope] = useState('global');
  const [showAccountForm, setShowAccountForm] = useState(false);
  const [chatReload, setChatReload] = useState(0);

  useEffect(() => {
    if (!uid) { setAssignments([]); setGlobalAccounts([]); setLoading(false); return undefined; }
    setLoading(true); setLoadError('');
    const unsubAssignments = onSnapshot(collection(db, 'users', uid, 'swarmAssignments'), snapshot => {
      const list = snapshot.docs.map(item => ({ id: item.id, ...item.data() }))
        .sort((a, b) => timestampValue(b.updatedAt || b.createdAt) - timestampValue(a.updatedAt || a.createdAt));
      setAssignments(list); setLoading(false);
      setSelectedId(current => current && list.some(item => item.id === current) ? current : list[0]?.id || null);
    }, () => { setLoadError('Unable to load your assignments.'); setLoading(false); });
    const unsubAccounts = onSnapshot(collection(db, 'users', uid, 'swarmAccounts'), snapshot => {
      setGlobalAccounts(snapshot.docs.map(item => ({ id: item.id, ...item.data() }))
        .sort((a, b) => (a.displayName || '').localeCompare(b.displayName || '')));
    }, () => setError('Unable to load global accounts.'));
    return () => { unsubAssignments(); unsubAccounts(); };
  }, [uid]);

  const selected = assignments.find(item => item.id === selectedId) || null;
  const chatAgentId = selected?.swarmAgentId || '';

  useEffect(() => {
    let active = true;
    setMessages([]); setError(''); setControl(null);
    if (!uid || !selectedId || !chatAgentId) return undefined;
    swarmApi(`/agents/${encodeURIComponent(chatAgentId)}/messages?limit=200`).then(data => {
      if (!active) return;
      const rows = (Array.isArray(data) ? data : data.messages || []).map(normalizeMessage);
      setMessages(rows);
    }).catch(e => { if (active) setError(e.message || 'Unable to load this assignment chat.'); });
    return () => { active = false; };
  }, [uid, selectedId, chatAgentId, chatReload]);

  const pending = messages.findLast ? messages.findLast(message => message.role === 'user' && message.runId && ['queued', 'running', 'awaiting_user_control'].includes(message.status)) : [...messages].reverse().find(message => message.role === 'user' && message.runId && ['queued', 'running', 'awaiting_user_control'].includes(message.status));
  useEffect(() => {
    if (!selectedId || !chatAgentId || !pending?.runId) return undefined;
    if (pending.status === 'awaiting_user_control' && control?.runId === pending.runId) return undefined;
    let active = true; let timer;
    const poll = async () => {
      try {
        const data = await swarmApi(`/agents/${encodeURIComponent(chatAgentId)}/messages?limit=200`);
        if (!active) return;
        const rows = (Array.isArray(data) ? data : data.messages || []).map(normalizeMessage);
        setMessages(rows);
        const userRow = rows.find(row => row.id === pending.id || row.runId === pending.runId);
        if (userRow?.status === 'awaiting_user_control' && userRow.runId) {
          const session = await swarmApi(`/runs/${encodeURIComponent(userRow.runId)}/control`);
          if (!active) return;
          const url = session.desktop_url || session.desktopUrl;
          if (!url || !/^https:\/\//i.test(url)) throw new Error('The agent returned an invalid desktop link.');
          setControl({ runId: userRow.runId, url });
          return;
        }
        const hasReply = rows.some(row => row.role === 'assistant' && timestampValue(row.createdAt) >= timestampValue(pending.createdAt));
        if (!(userRow?.status === 'failed' || userRow?.status === 'completed' && hasReply)) timer = setTimeout(poll, POLL_MS);
      } catch (e) { if (active) { setError(e.message || 'Unable to refresh the swarm reply.'); timer = setTimeout(poll, POLL_MS * 2); } }
    };
    timer = setTimeout(poll, POLL_MS);
    return () => { active = false; clearTimeout(timer); };
  }, [selectedId, chatAgentId, pending?.id, pending?.runId, pending?.status, control?.runId]);

  const createAssignment = async (values, reportError) => {
    if (!uid) { reportError('Sign in before creating an assignment.'); return; }
    setBusy(true);
    try {
      const ref = await addDoc(collection(db, 'users', uid, 'swarmAssignments'), {
        ...values, bots: [], localAccounts: [], swarmAgentId: null,
        createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
      });
      setSelectedId(ref.id); setMessages([]); setShowAssignmentForm(false);
    } catch (e) { reportError(e.message || 'Unable to save the assignment.'); }
    finally { setBusy(false); }
  };

  const saveAssignment = async (values, reportError) => {
    if (!selected || !uid) return;
    setBusy(true);
    try {
      await updateDoc(doc(db, 'users', uid, 'swarmAssignments', selected.id), { ...values, updatedAt: serverTimestamp() });
      setShowAssignmentForm(false); setEditingAssignment(null);
    } catch (e) { reportError(e.message || 'Unable to update the assignment.'); }
    finally { setBusy(false); }
  };

  const saveBot = async (bot, reportError) => {
    if (!selected || !uid) return;
    setBusy(true);
    try {
      const bots = [...(selected.bots || [])];
      const index = bots.findIndex(item => item.id === bot.id);
      if (index >= 0) bots[index] = bot; else bots.push(bot);
      await updateDoc(doc(db, 'users', uid, 'swarmAssignments', selected.id), { bots, updatedAt: serverTimestamp() });
      setShowBotForm(false); setEditingBot(null);
    } catch (e) { reportError(e.message || 'Unable to save the bot role.'); }
    finally { setBusy(false); }
  };

  const removeBot = async botId => {
    if (!selected || !uid) return;
    try { await updateDoc(doc(db, 'users', uid, 'swarmAssignments', selected.id), { bots: selected.bots.filter(bot => bot.id !== botId), updatedAt: serverTimestamp() }); }
    catch { setError('Unable to remove this bot.'); }
  };

  const addAccount = async (account, reportError) => {
    if (!uid) return;
    setBusy(true);
    try {
      if (accountScope === 'global') {
        await addDoc(collection(db, 'users', uid, 'swarmAccounts'), { ...account, createdAt: serverTimestamp(), updatedAt: serverTimestamp() });
      } else if (selected) {
        const localAccounts = [...(selected.localAccounts || []), { ...account, id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}` }];
        await updateDoc(doc(db, 'users', uid, 'swarmAssignments', selected.id), { localAccounts, updatedAt: serverTimestamp() });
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
    try { await updateDoc(doc(db, 'users', uid, 'swarmAssignments', selected.id), { localAccounts: (selected.localAccounts || []).filter(account => account.id !== accountId), updatedAt: serverTimestamp() }); }
    catch { setError('Unable to remove the account reference.'); }
  };

  const sendMessage = async () => {
    const content = draft.trim();
    if (!content || !selected || sending || !uid) return;
    setSending(true); setError(''); setDraft('');
    const localId = `local-${Date.now()}`;
    setMessages(current => [...current, { id: localId, role: 'user', text: content, createdAt: new Date().toISOString(), status: 'queued', localPending: true }]);
    try {
      let agentId = selected.swarmAgentId;
      if (!agentId) {
        const created = await swarmApi('/agents', { method: 'POST', body: JSON.stringify({ name: `${selected.title} Swarm`, instructions: makeContext(selected, globalAccounts) }) });
        agentId = created.agent_id || created.id;
        if (!agentId) throw new Error('The Swarm API did not return an agent ID.');
        await updateDoc(doc(db, 'users', uid, 'swarmAssignments', selected.id), { swarmAgentId: agentId, updatedAt: serverTimestamp() });
        setAssignments(current => current.map(item => item.id === selected.id ? { ...item, swarmAgentId: agentId } : item));
      }
      const accepted = await swarmApi(`/agents/${encodeURIComponent(agentId)}/messages`, {
        method: 'POST',
        body: JSON.stringify({ content: `${makeContext(selected, globalAccounts)}\n\nUSER REQUEST:\n${content}` }),
      });
      setMessages(current => current.map(message => message.id === localId ? {
        ...message, id: accepted.message_id || localId, runId: accepted.run_id, status: accepted.status || 'queued', localPending: false,
      } : message));
      setChatReload(value => value + 1);
    } catch (e) {
      setMessages(current => current.map(message => message.id === localId ? { ...message, status: 'failed' } : message));
      setError(e.message || 'Unable to send this assignment request.');
    } finally { setSending(false); }
  };

  const resumeSwarm = async () => {
    if (!control || !selected || !uid) return;
    setResuming(true); setError('');
    try {
      await swarmApi(`/runs/${encodeURIComponent(control.runId)}/resume`, {
        method: 'POST', body: JSON.stringify({ note: resumeNote.trim() || 'I finished the requested step.' }),
      });
      setMessages(current => current.map(message => message.runId === control.runId ? { ...message, status: 'running' } : message));
      setControl(null); setChatReload(value => value + 1);
    } catch (e) { setError(e.message || 'Unable to resume the assignment swarm.'); }
    finally { setResuming(false); }
  };

  const openAssignmentForm = () => { setEditingAssignment(null); setShowAssignmentForm(true); };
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
          <View style={styles.detailHeaderCopy}><Text style={styles.detailTitle}>{selected.title}</Text><Text style={styles.detailSubtitle}>Assignment · {(selected.bots || []).length} specialist {(selected.bots || []).length === 1 ? 'bot' : 'bots'}</Text></View>
          <TouchableOpacity onPress={() => { setEditingAssignment(selected); setShowAssignmentForm(true); }} style={styles.headerAction}><Text style={styles.headerActionText}>Edit</Text></TouchableOpacity>
        </View>
        {!!error && <View accessibilityRole="alert" style={styles.errorBanner}><Text style={styles.errorText}>{error}</Text></View>}
        {isMobile ? <ScrollView style={styles.mobileDetailScroll} contentContainerStyle={styles.mobileDetailContent} keyboardShouldPersistTaps="handled">
          <AssignmentDetails assignment={selected} globalAccounts={globalAccounts} onAddBot={() => openBotForm()} onEditBot={openBotForm} onRemoveBot={removeBot} onAddLocal={() => openAccountForm('local')} onRemoveLocal={removeLocalAccount} onManageGlobal={() => setShowAccounts(true)} />
          <ChatPanel messages={messages} draft={draft} setDraft={setDraft} sendMessage={sendMessage} sending={sending} assignment={selected} onRefresh={() => setChatReload(v => v + 1)} control={control} resumeNote={resumeNote} setResumeNote={setResumeNote} resumeSwarm={resumeSwarm} resuming={resuming} />
        </ScrollView> : <View style={styles.detailColumns}>
          <ScrollView style={styles.detailInfoScroll} contentContainerStyle={styles.detailInfoContent}>
            <AssignmentDetails assignment={selected} globalAccounts={globalAccounts} onAddBot={() => openBotForm()} onEditBot={openBotForm} onRemoveBot={removeBot} onAddLocal={() => openAccountForm('local')} onRemoveLocal={removeLocalAccount} onManageGlobal={() => setShowAccounts(true)} />
          </ScrollView>
          <ChatPanel messages={messages} draft={draft} setDraft={setDraft} sendMessage={sendMessage} sending={sending} assignment={selected} onRefresh={() => setChatReload(v => v + 1)} control={control} resumeNote={resumeNote} setResumeNote={setResumeNote} resumeSwarm={resumeSwarm} resuming={resuming} />
        </View>}
      </> : <View style={styles.firstAssignment}>
        <View style={styles.firstAssignmentIcon}><Text style={styles.firstAssignmentSparkle}>✦</Text></View>
        <Text style={styles.firstAssignmentEyebrow}>YOUR SWARM WORKSPACE</Text>
        <Text style={styles.firstAssignmentTitle}>Create my first assignment</Text>
        <Text style={styles.firstAssignmentCopy}>Turn a project into a coordinated swarm. Describe the outcome, create specialist bots, and set how they work together. Then talk to the assignment to direct the whole team.</Text>
        <TouchableOpacity onPress={openAssignmentForm} style={styles.primaryButton}><Text style={styles.primaryButtonText}>Create my first assignment</Text><Text style={styles.buttonArrow}>→</Text></TouchableOpacity>
        <View style={styles.foundationNote}><Text style={styles.foundationNoteTitle}>Built for coordinated work</Text><Text style={styles.foundationNoteCopy}>Each assignment keeps its bot blueprint, swarm conversation, and private account references together. Global account references are shared across assignments.</Text></View>
      </View>}
    </View>}

    <AssignmentForm visible={showAssignmentForm} onClose={() => { setShowAssignmentForm(false); setEditingAssignment(null); }} onSave={editingAssignment ? saveAssignment : createAssignment} saving={busy} initial={editingAssignment} />
    <BotForm visible={showBotForm} onClose={() => { setShowBotForm(false); setEditingBot(null); }} onSave={saveBot} saving={busy} initial={editingBot} />
    <AccountForm visible={showAccountForm} onClose={() => setShowAccountForm(false)} onSave={addAccount} saving={busy} scope={accountScope} />
    {accountManager}
  </View>;
}

function AssignmentDetails({ assignment, globalAccounts, onAddBot, onEditBot, onRemoveBot, onAddLocal, onRemoveLocal, onManageGlobal }) {
  const bots = assignment.bots || [];
  const localAccounts = assignment.localAccounts || [];
  return <View style={styles.detailsStack}>
    <View style={styles.summaryCard}>
      <SectionHeader title="Assignment brief" />
      <Text style={styles.summaryCopy}>{assignment.description || 'Add a description so the bots know what this project should accomplish.'}</Text>
      <Text style={styles.planLabel}>BOT INTERACTION PLAN</Text>
      <Text style={styles.planCopy}>{assignment.interactionPlan || 'Describe how the specialist bots should divide the work and combine their findings.'}</Text>
    </View>
    <View style={styles.sectionCard}>
      <SectionHeader title={`Specialist bots · ${bots.length}`} action="＋ Add bot" onAction={onAddBot} />
      {!bots.length ? <View style={styles.emptySection}><Text style={styles.emptySectionTitle}>No bots in this assignment yet</Text><Text style={styles.emptySectionCopy}>Add specialist roles. You’ll direct them together through the assignment chat.</Text><TouchableOpacity onPress={onAddBot} style={styles.inlinePrimary}><Text style={styles.inlinePrimaryText}>Create the first bot</Text></TouchableOpacity></View> : bots.map((bot, index) => <View key={bot.id} style={styles.botCard}>
        <View style={styles.botCardTop}><View style={styles.botAvatarWrap}><AnimatedBotAvatar avatarId={bot.avatarId} size={44} /><View style={styles.botNumber}><Text style={styles.botNumberText}>{String(index + 1).padStart(2, '0')}</Text></View></View><View style={styles.botCardTitleWrap}><Text style={styles.botName}>{bot.name}</Text><Text style={styles.botRole}>{bot.role}</Text></View><TouchableOpacity onPress={() => onEditBot(bot)} style={styles.smallAction}><Text style={styles.smallActionText}>Edit</Text></TouchableOpacity><TouchableOpacity onPress={() => onRemoveBot(bot.id)} style={styles.smallRemove}><Text style={styles.smallRemoveText}>×</Text></TouchableOpacity></View>
        {!!bot.instructions && <Text style={styles.botInstructions}>{bot.instructions}</Text>}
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
      <Text style={styles.connectionFootnote}>Account references set visibility. Secure sign-in and credential access need a Swarm credential connection.</Text>
    </View>
    <View style={styles.blueprintCard}><Text style={styles.blueprintTitle}>Swarm blueprint</Text><Text style={styles.blueprintCopy}>Your bot roles and interaction plan are saved with this assignment and included with chat requests. The current API handles one assignment conversation; true multi-bot LangGraph runs need a swarm-run endpoint.</Text></View>
  </View>;
}

function SectionHeader({ title, action, onAction }) {
  return <View style={styles.sectionHeader}><Text style={styles.sectionTitle}>{title}</Text>{!!action && <TouchableOpacity onPress={onAction} style={styles.sectionAction}><Text style={styles.sectionActionText}>{action}</Text></TouchableOpacity>}</View>;
}

function ChatPanel({ messages, draft, setDraft, sendMessage, sending, assignment, onRefresh, control, resumeNote, setResumeNote, resumeSwarm, resuming }) {
  return <View style={styles.chatPane}>
    <View style={styles.chatHeader}><View style={styles.chatHeaderIcon}><Text style={styles.chatHeaderIconText}>✦</Text></View><View style={styles.chatHeaderCopy}><Text style={styles.chatTitle}>Assignment chat</Text><Text style={styles.chatSubtitle}>One conversation for the whole swarm</Text></View><TouchableOpacity onPress={onRefresh} style={styles.refreshButton}><Text style={styles.refreshText}>↻</Text></TouchableOpacity></View>
    <View style={styles.chatNotice}><Text style={styles.chatNoticeIcon}>◈</Text><Text style={styles.chatNoticeText}>{(assignment.bots || []).length ? `${assignment.bots.length} bot roles included in the assignment context.` : 'Add specialist bots to define the swarm roles for this assignment.'}</Text></View>
    {!!control && <View style={styles.controlCard}><Text style={styles.controlTitle}>The swarm needs you to take control</Text><Text style={styles.controlCopy}>Finish the requested step, then resume the assignment.</Text>{Platform.OS === 'web' ? <iframe title="Swarm desktop session" src={control.url} style={{ width: '100%', height: 250, border: '1px solid #E6EAF2', borderRadius: 9, background: '#fff' }} /> : null}<TouchableOpacity onPress={() => Linking.openURL(control.url)} style={styles.openDesktop}><Text style={styles.openDesktopText}>Open desktop in browser ↗</Text></TouchableOpacity><TextInput accessibilityLabel="Resume note" value={resumeNote} onChangeText={setResumeNote} style={styles.resumeInput} placeholder="What did you finish?" placeholderTextColor={C.faint} /><TouchableOpacity disabled={resuming} onPress={resumeSwarm} style={[styles.resumeButton, resuming && styles.disabled]}>{resuming ? <ActivityIndicator color={C.white} /> : <Text style={styles.resumeButtonText}>I’m finished — resume swarm</Text>}</TouchableOpacity></View>}
    <ScrollView style={styles.messagesScroll} contentContainerStyle={styles.messagesContent} keyboardShouldPersistTaps="handled">
      {messages.length ? messages.map(message => <MessageRow key={message.id} message={message} />) : <View style={styles.chatEmpty}><View style={styles.chatEmptyIcon}><Text style={styles.chatEmptySparkle}>✦</Text></View><Text style={styles.chatEmptyTitle}>Start the assignment</Text><Text style={styles.chatEmptyCopy}>Describe what you want done. The request includes this assignment’s goal, bot roles, interaction plan, and account references.</Text></View>}
    </ScrollView>
    <View style={styles.composerWrap}><View style={styles.composer}><TextInput accessibilityLabel={`Message assignment ${assignment.title}`} value={draft} onChangeText={setDraft} placeholder="Message this assignment…" placeholderTextColor={C.faint} style={styles.composerInput} multiline maxLength={4000} onSubmitEditing={sendMessage} blurOnSubmit={false} /><TouchableOpacity accessibilityRole="button" accessibilityLabel="Send assignment message" disabled={!draft.trim() || sending} onPress={sendMessage} style={[styles.sendButton, (!draft.trim() || sending) && styles.sendButtonDisabled]}>{sending ? <ActivityIndicator size="small" color={C.white} /> : <Text style={styles.sendButtonText}>↑</Text>}</TouchableOpacity></View><Text style={styles.composerHint}>Your message goes to the assignment swarm.</Text></View>
  </View>;
}

const styles = StyleSheet.create({
  workspace: { flex: 1, minHeight: 620, flexDirection: 'row', backgroundColor: C.white, borderWidth: 1, borderColor: C.border, borderRadius: 20, overflow: 'hidden', shadowColor: '#14213D', shadowOffset: { width: 0, height: 6 }, shadowOpacity: 0.04, shadowRadius: 20, elevation: 2 },
  workspaceMobile: { minHeight: 0 }, assignmentPane: { width: 290, backgroundColor: '#FBFCFE', borderRightWidth: 1, borderRightColor: C.border, padding: 16 }, assignmentPaneMobile: { width: '100%', borderRightWidth: 0 },
  assignmentPaneHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 6, paddingVertical: 7, marginBottom: 10 }, paneTitle: { color: C.ink, fontSize: 16, fontWeight: '800' }, paneSubtitle: { color: C.faint, fontSize: 12, marginTop: 3 },
  plusButton: { width: 38, height: 38, borderRadius: 12, backgroundColor: C.bluePale, alignItems: 'center', justifyContent: 'center' }, plusText: { color: C.blue, fontSize: 23, lineHeight: 26 },
  accountLibraryButton: { flexDirection: 'row', alignItems: 'center', gap: 9, paddingHorizontal: 12, minHeight: 44, borderRadius: 11, backgroundColor: C.white, borderWidth: 1, borderColor: C.border, marginBottom: 12 }, accountLibraryIcon: { color: C.blue, fontSize: 18 }, accountLibraryText: { flex: 1, color: C.ink, fontSize: 12, fontWeight: '700' }, chevron: { color: C.faint, fontSize: 22 },
  assignmentList: { flex: 1 }, assignmentItem: { minHeight: 64, flexDirection: 'row', alignItems: 'center', gap: 10, padding: 10, marginBottom: 5, borderRadius: 12, borderWidth: 1, borderColor: 'transparent' }, assignmentItemSelected: { backgroundColor: C.bluePale, borderColor: '#DCE4FF' }, assignmentGlyph: { width: 38, height: 38, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: '#EFF1F5' }, assignmentGlyphSelected: { backgroundColor: C.white }, assignmentGlyphText: { color: '#758092', fontSize: 16 }, assignmentGlyphTextSelected: { color: C.blue }, assignmentItemBody: { flex: 1, minWidth: 0 }, assignmentItemTitle: { color: C.ink, fontSize: 12, fontWeight: '700' }, assignmentItemDescription: { color: C.muted, fontSize: 10, marginTop: 4 }, selectedDot: { width: 5, height: 5, borderRadius: 3, backgroundColor: C.blue },
  sideEmpty: { flex: 1, justifyContent: 'center', padding: 15 }, sideEmptyTitle: { color: C.ink, fontSize: 13, fontWeight: '700' }, sideEmptyText: { color: C.muted, fontSize: 11, lineHeight: 16, marginTop: 5 }, sideCreateButton: { minHeight: 42, justifyContent: 'center', paddingHorizontal: 12, borderRadius: 10, backgroundColor: C.bluePale, marginTop: 10 }, sideCreateText: { color: C.blue, fontSize: 12, fontWeight: '700' }, loadingBox: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 9 }, loadingText: { color: C.muted, fontSize: 12 },
  detailPane: { flex: 1, minWidth: 0, backgroundColor: C.white }, detailPaneMobile: { width: '100%' }, detailHeader: { minHeight: 72, flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 18, borderBottomWidth: 1, borderBottomColor: '#F0F2F6' }, detailHeaderCopy: { flex: 1, minWidth: 0 }, detailTitle: { color: C.ink, fontSize: 17, fontWeight: '800' }, detailSubtitle: { color: C.muted, fontSize: 11, marginTop: 4 }, headerAction: { paddingHorizontal: 12, paddingVertical: 8, borderRadius: 9, backgroundColor: '#F3F5FA' }, headerActionText: { color: C.muted, fontSize: 11, fontWeight: '700' }, backButton: { width: 30 }, backButtonText: { fontSize: 30, color: C.muted },
  detailColumns: { flex: 1, minHeight: 0, flexDirection: 'row' }, detailInfoScroll: { flex: 0.95, minWidth: 250, borderRightWidth: 1, borderRightColor: '#F0F2F6' }, detailInfoContent: { padding: 14, gap: 12 }, mobileDetailScroll: { flex: 1 }, mobileDetailContent: { padding: 12, gap: 12 }, detailsStack: { gap: 12 }, summaryCard: { borderWidth: 1, borderColor: C.border, backgroundColor: '#FBFCFE', borderRadius: 13, padding: 13 }, sectionCard: { borderWidth: 1, borderColor: C.border, backgroundColor: C.white, borderRadius: 13, padding: 13 }, sectionHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 10 }, sectionTitle: { color: C.ink, fontSize: 13, fontWeight: '800', flex: 1 }, sectionAction: { paddingHorizontal: 9, paddingVertical: 6, backgroundColor: C.bluePale, borderRadius: 8 }, sectionActionText: { color: C.blue, fontSize: 10, fontWeight: '700' }, summaryCopy: { color: C.muted, fontSize: 12, lineHeight: 18 }, planLabel: { color: C.faint, fontSize: 9, letterSpacing: 0.8, fontWeight: '800', marginTop: 13, marginBottom: 5 }, planCopy: { color: C.ink, fontSize: 11, lineHeight: 16 },
  emptySection: { alignItems: 'flex-start', paddingVertical: 7 }, emptySectionTitle: { color: C.ink, fontSize: 11, fontWeight: '700' }, emptySectionCopy: { color: C.muted, fontSize: 10, lineHeight: 15, marginTop: 4 }, inlinePrimary: { marginTop: 10, backgroundColor: C.bluePale, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 8 }, inlinePrimaryText: { color: C.blue, fontSize: 10, fontWeight: '700' },
  botCard: { borderTopWidth: 1, borderTopColor: '#F0F2F6', paddingTop: 10, marginTop: 8 }, botCardTop: { flexDirection: 'row', alignItems: 'center', gap: 8 }, botAvatarWrap: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center', position: 'relative' }, botNumber: { position: 'absolute', right: -2, bottom: -1, minWidth: 17, height: 17, borderRadius: 9, paddingHorizontal: 3, backgroundColor: C.white, borderWidth: 1, borderColor: C.border, alignItems: 'center', justifyContent: 'center' }, botNumberText: { color: C.blue, fontSize: 7, fontWeight: '800' }, botCardTitleWrap: { flex: 1, minWidth: 0 }, botName: { color: C.ink, fontSize: 11, fontWeight: '800' }, botRole: { color: C.muted, fontSize: 10, marginTop: 2 }, smallAction: { paddingHorizontal: 7, paddingVertical: 5 }, smallActionText: { color: C.blue, fontSize: 10, fontWeight: '700' }, smallRemove: { width: 25, height: 25, alignItems: 'center', justifyContent: 'center' }, smallRemoveText: { color: C.faint, fontSize: 18 }, botInstructions: { color: C.muted, fontSize: 10, lineHeight: 15, marginTop: 8 }, botNoChat: { color: C.faint, fontSize: 9, marginTop: 7 },
  scopeLabel: { color: C.faint, fontSize: 9, letterSpacing: 0.65, fontWeight: '800', marginTop: 4, marginBottom: 5 }, accountRow: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 48, borderBottomWidth: 1, borderBottomColor: '#F3F4F6' }, accountGlyph: { width: 30, height: 30, borderRadius: 9, backgroundColor: '#F3F5FA', alignItems: 'center', justifyContent: 'center' }, accountGlyphText: { color: C.blue, fontSize: 13, fontWeight: '800' }, accountRowBody: { flex: 1, minWidth: 0 }, accountName: { color: C.ink, fontSize: 10, fontWeight: '700' }, accountSub: { color: C.faint, fontSize: 9, marginTop: 2 }, removeAccount: { padding: 6 }, removeAccountText: { color: C.red, fontSize: 9, fontWeight: '700' }, emptyInline: { color: C.faint, fontSize: 10, paddingVertical: 7 }, moreAccounts: { color: C.blue, fontSize: 10, marginTop: 8 }, manageGlobal: { alignSelf: 'flex-start', paddingVertical: 8 }, manageGlobalText: { color: C.blue, fontSize: 10, fontWeight: '700' }, localAccountDivider: { height: 1, backgroundColor: C.border, marginVertical: 7 }, localAddButton: { alignSelf: 'flex-start', marginTop: 5, paddingVertical: 8 }, localAddText: { color: C.blue, fontSize: 10, fontWeight: '700' }, connectionFootnote: { color: C.faint, fontSize: 9, lineHeight: 13, marginTop: 5 },
  blueprintCard: { backgroundColor: C.amberPale, borderColor: '#FDE68A', borderWidth: 1, padding: 12, borderRadius: 12 }, blueprintTitle: { color: C.amber, fontSize: 11, fontWeight: '800' }, blueprintCopy: { color: '#854D0E', fontSize: 10, lineHeight: 15, marginTop: 4 },
  chatPane: { flex: 1.05, minWidth: 0, backgroundColor: C.white, minHeight: 0 }, chatHeader: { minHeight: 66, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 13, gap: 9, borderBottomWidth: 1, borderBottomColor: '#F0F2F6' }, chatHeaderIcon: { width: 36, height: 36, borderRadius: 11, backgroundColor: C.bluePale, alignItems: 'center', justifyContent: 'center' }, chatHeaderIconText: { color: C.blue, fontSize: 17 }, chatHeaderCopy: { flex: 1 }, chatTitle: { color: C.ink, fontSize: 13, fontWeight: '800' }, chatSubtitle: { color: C.muted, fontSize: 10, marginTop: 3 }, refreshButton: { width: 30, height: 30, alignItems: 'center', justifyContent: 'center', borderRadius: 9, backgroundColor: '#F3F5FA' }, refreshText: { color: C.muted, fontSize: 18 }, chatNotice: { flexDirection: 'row', gap: 7, alignItems: 'center', margin: 10, padding: 9, borderRadius: 9, backgroundColor: C.bluePale }, chatNoticeIcon: { color: C.blue, fontSize: 13 }, chatNoticeText: { flex: 1, color: '#394A8C', fontSize: 9, lineHeight: 13 }, controlCard: { gap: 7, marginHorizontal: 10, marginBottom: 8, padding: 10, borderWidth: 1, borderColor: '#DCE4FF', backgroundColor: '#FBFCFF', borderRadius: 10 }, controlTitle: { color: C.ink, fontSize: 11, fontWeight: '800' }, controlCopy: { color: C.muted, fontSize: 9 }, openDesktop: { padding: 8, borderRadius: 8, backgroundColor: C.bluePale }, openDesktopText: { color: C.blue, fontSize: 10 }, resumeInput: { minHeight: 35, borderWidth: 1, borderColor: C.border, borderRadius: 8, paddingHorizontal: 9, fontSize: 10, color: C.ink }, resumeButton: { minHeight: 36, borderRadius: 8, alignItems: 'center', justifyContent: 'center', backgroundColor: C.blue }, resumeButtonText: { color: C.white, fontSize: 10, fontWeight: '700' }, messagesScroll: { flex: 1, minHeight: 170 }, messagesContent: { flexGrow: 1, padding: 13, gap: 13 }, messageRow: { flexDirection: 'row', alignItems: 'flex-end', gap: 7 }, messageRowUser: { justifyContent: 'flex-end' }, botAvatar: { width: 24, height: 24, borderRadius: 8, alignItems: 'center', justifyContent: 'center', backgroundColor: C.bluePale }, botAvatarText: { color: C.blue, fontSize: 12 }, messageColumn: { maxWidth: '86%', alignItems: 'flex-start' }, messageColumnUser: { alignItems: 'flex-end' }, messageSpeaker: { color: C.muted, fontSize: 9, fontWeight: '700', marginBottom: 4, marginLeft: 3 }, messageBubble: { borderRadius: 14, paddingHorizontal: 11, paddingVertical: 9 }, assistantBubble: { backgroundColor: '#F2F4F8', borderBottomLeftRadius: 4 }, userBubble: { backgroundColor: C.blue, borderBottomRightRadius: 4 }, messageText: { color: C.ink, fontSize: 11, lineHeight: 17 }, userMessageText: { color: C.white }, messageMeta: { color: C.faint, fontSize: 9, marginTop: 3, marginLeft: 3 }, messageMetaUser: { marginRight: 3 }, chatEmpty: { flex: 1, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 20, paddingVertical: 16 }, chatEmptyIcon: { width: 42, height: 42, borderRadius: 14, backgroundColor: C.bluePale, alignItems: 'center', justifyContent: 'center', marginBottom: 10 }, chatEmptySparkle: { color: C.blue, fontSize: 21 }, chatEmptyTitle: { color: C.ink, fontSize: 12, fontWeight: '800', textAlign: 'center' }, chatEmptyCopy: { maxWidth: 260, color: C.muted, fontSize: 10, lineHeight: 15, textAlign: 'center', marginTop: 5 }, composerWrap: { paddingHorizontal: 11, paddingTop: 9, paddingBottom: 11, borderTopWidth: 1, borderTopColor: '#F0F2F6' }, composer: { flexDirection: 'row', alignItems: 'flex-end', borderWidth: 1, borderColor: '#DDE2EB', borderRadius: 12, backgroundColor: C.white, padding: 6, gap: 6 }, composerInput: { flex: 1, minHeight: 36, maxHeight: 90, paddingHorizontal: 7, paddingVertical: 7, color: C.ink, fontSize: 11, lineHeight: 16 }, sendButton: { width: 32, height: 32, borderRadius: 9, backgroundColor: C.blue, alignItems: 'center', justifyContent: 'center' }, sendButtonDisabled: { backgroundColor: '#C7CFDF' }, sendButtonText: { color: C.white, fontSize: 21, fontWeight: '700' }, composerHint: { color: C.faint, fontSize: 9, textAlign: 'center', marginTop: 6 },
  firstAssignment: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 30 }, firstAssignmentIcon: { width: 70, height: 70, borderRadius: 24, alignItems: 'center', justifyContent: 'center', backgroundColor: C.bluePale, marginBottom: 18 }, firstAssignmentSparkle: { color: C.blue, fontSize: 31 }, firstAssignmentEyebrow: { color: C.blue, fontSize: 10, fontWeight: '800', letterSpacing: 1.5 }, firstAssignmentTitle: { color: C.ink, fontSize: 24, lineHeight: 31, fontWeight: '800', textAlign: 'center', marginTop: 8 }, firstAssignmentCopy: { maxWidth: 470, color: C.muted, fontSize: 13, lineHeight: 20, textAlign: 'center', marginTop: 10 }, foundationNote: { maxWidth: 490, backgroundColor: '#FBFCFE', borderWidth: 1, borderColor: C.border, padding: 13, borderRadius: 12, marginTop: 22 }, foundationNoteTitle: { color: C.ink, fontSize: 11, fontWeight: '800', textAlign: 'center' }, foundationNoteCopy: { color: C.muted, fontSize: 10, lineHeight: 15, textAlign: 'center', marginTop: 5 },
  primaryButton: { minHeight: 43, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 9, paddingHorizontal: 15, borderRadius: 10, backgroundColor: C.blue }, primaryButtonText: { color: C.white, fontSize: 11, fontWeight: '800' }, buttonArrow: { color: C.white, fontSize: 16 }, secondaryButton: { minHeight: 40, paddingHorizontal: 14, justifyContent: 'center', borderRadius: 9, backgroundColor: '#F3F4F6' }, secondaryButtonText: { color: C.muted, fontSize: 11, fontWeight: '700' }, disabled: { opacity: 0.65 },
  modalBackdrop: { flex: 1, backgroundColor: 'rgba(18,25,40,0.45)', justifyContent: 'center', alignItems: 'center', padding: 16 }, modalKeyboard: { width: '100%', maxWidth: 520 }, modalCard: { borderRadius: 18, backgroundColor: C.white, padding: 20, maxHeight: '92%', overflow: 'scroll' }, modalTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }, modalIcon: { width: 38, height: 38, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: C.bluePale }, modalIconText: { color: C.blue, fontSize: 20 }, closeButton: { width: 32, height: 32, borderRadius: 9, alignItems: 'center', justifyContent: 'center', backgroundColor: '#F3F4F6' }, closeText: { color: C.muted, fontSize: 22 }, modalTitle: { color: C.ink, fontSize: 20, fontWeight: '800' }, modalCopy: { color: C.muted, fontSize: 11, lineHeight: 16, marginTop: 4, marginBottom: 13 }, fieldWrap: { marginBottom: 10 }, fieldLabel: { color: C.ink, fontSize: 10, fontWeight: '700', marginBottom: 5 }, input: { minHeight: 40, borderWidth: 1, borderColor: C.border, borderRadius: 9, paddingHorizontal: 10, paddingVertical: 8, color: C.ink, fontSize: 11 }, multilineInput: { minHeight: 72, paddingTop: 9 }, avatarChoices: { flexDirection: 'row', flexWrap: 'wrap', gap: 9, marginTop: 2 }, avatarChoice: { width: 98, minHeight: 98, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: C.border, borderRadius: 12, backgroundColor: '#FBFCFE', padding: 8 }, avatarChoiceSelected: { borderColor: C.blue, backgroundColor: C.bluePale }, avatarChoiceName: { color: C.muted, fontSize: 9, fontWeight: '700', marginTop: 3 }, avatarChoiceNameSelected: { color: C.blue }, avatarChoiceCheck: { position: 'absolute', top: 5, right: 7, color: C.blue, fontSize: 10, fontWeight: '800' }, avatarPickerHint: { color: C.faint, fontSize: 9, marginTop: 5 }, animatedAvatar: { alignItems: 'center', justifyContent: 'center', overflow: 'hidden' }, animatedAvatarImage: { width: '100%', height: '100%' }, errorText: { color: C.red, fontSize: 10, lineHeight: 15, marginTop: 6 }, modalActions: { flexDirection: 'row', justifyContent: 'flex-end', gap: 8, marginTop: 10 }, chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 7, marginBottom: 12 }, providerChip: { paddingHorizontal: 11, paddingVertical: 7, borderRadius: 18, backgroundColor: '#F3F4F6' }, providerChipActive: { backgroundColor: C.bluePale }, providerChipText: { color: C.muted, fontSize: 10, fontWeight: '700' }, providerChipTextActive: { color: C.blue }, securityNote: { borderWidth: 1, borderColor: '#FDE68A', backgroundColor: C.amberPale, borderRadius: 10, padding: 10, marginTop: 4 }, securityNoteTitle: { color: C.amber, fontSize: 10, fontWeight: '800' }, securityNoteCopy: { color: '#854D0E', fontSize: 9, lineHeight: 14, marginTop: 4 },
  accountManager: { flex: 1, backgroundColor: C.canvas, padding: 22, paddingTop: Platform.OS === 'ios' ? 54 : 22 }, accountManagerHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 18 }, screenTitle: { color: C.ink, fontSize: 22, fontWeight: '800' }, screenSubtitle: { color: C.muted, fontSize: 11, marginTop: 4 }, addRowButton: { minHeight: 42, justifyContent: 'center', paddingHorizontal: 12, borderRadius: 9, backgroundColor: C.blue, alignSelf: 'flex-start', marginTop: 15 }, addRowButtonText: { color: C.white, fontSize: 11, fontWeight: '700' }, accountList: { paddingVertical: 12 },
  errorBanner: { margin: 12, padding: 9, borderWidth: 1, borderColor: '#FECACA', backgroundColor: C.redPale, borderRadius: 9 },
});
