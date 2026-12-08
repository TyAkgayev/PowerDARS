import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  KeyboardAvoidingView, Modal, Platform, ScrollView, StyleSheet,
  Text, TextInput, TouchableOpacity, View, ActivityIndicator, Linking,
} from 'react-native';
import { useAuth } from '../context/AuthContext';
import { auth } from '../config/firebase';

const API_BASE = 'https://agent-swarm-api-4sau.onrender.com';
const POLL_INTERVAL_MS = 2000;
const MAX_POLL_ATTEMPTS = 180;

const COLORS = {
  blue: '#4361EE', paleBlue: '#EEF2FF', ink: '#172033', muted: '#6B7280',
  faint: '#9CA3AF', border: '#E6EAF2', canvas: '#F7F8FC', white: '#FFFFFF',
};

async function agentApi(path, options = {}) {
  const token = await auth.currentUser?.getIdToken();
  if (!token) throw new Error('You must be signed in to use agents.');
  const response = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
  });
  let data = {};
  try { data = await response.json(); } catch { /* Keep a useful HTTP error below. */ }
  if (!response.ok) throw new Error(data.error || data.message || `Request failed (${response.status})`);
  return data;
}

function arrayFrom(data, key) {
  if (Array.isArray(data)) return data;
  if (Array.isArray(data?.[key])) return data[key];
  if (Array.isArray(data?.data?.[key])) return data.data[key];
  return [];
}

function normalizeAgent(agent) {
  const id = agent.agent_id || agent.id;
  return {
    ...agent,
    id: String(id),
    name: agent.name || 'Untitled agent',
    instructions: agent.instructions || '',
    messages: Array.isArray(agent.messages) ? agent.messages.map(normalizeMessage) : [],
  };
}

function normalizeMessage(message, index = 0) {
  const createdAt = message.created_at || message.createdAt || message.timestamp || new Date().toISOString();
  return {
    ...message,
    id: String(message.message_id || message.id || `server-${index}-${createdAt}`),
    role: message.role === 'assistant' ? 'assistant' : message.role === 'system' ? 'note' : 'user',
    text: String(message.content ?? message.text ?? message.message ?? ''),
    createdAt,
    status: message.status,
    runId: message.run_id || message.runId,
  };
}

function responseMessages(data) {
  return arrayFrom(data, 'messages').map(normalizeMessage);
}

function initials(name) {
  return name.trim().split(/\s+/).slice(0, 2).map(part => part[0]?.toUpperCase()).join('') || 'A';
}

function timeLabel(value) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

function CreateAgentModal({ visible, onClose, onCreate, creating }) {
  const [name, setName] = useState('');
  const [instructions, setInstructions] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (visible) {
      setName('');
      setInstructions('');
      setError('');
    }
  }, [visible]);

  const create = () => {
    if (!name.trim()) {
      setError('Give your agent a name to continue.');
      return;
    }
    onCreate(name.trim(), instructions.trim(), setError);
  };

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.modalBackdrop}>
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <View style={styles.modalCard}>
            <View style={styles.modalTop}>
              <View style={styles.modalIcon}><Text style={styles.modalIconText}>✦</Text></View>
              <TouchableOpacity accessibilityRole="button" accessibilityLabel="Close" onPress={onClose} style={styles.closeButton}>
                <Text style={styles.closeButtonText}>×</Text>
              </TouchableOpacity>
            </View>
            <Text style={styles.modalTitle}>Create an agent</Text>
            <Text style={styles.modalDescription}>Give it a name and describe what you want it to help with.</Text>

            <Text style={styles.fieldLabel}>Agent name</Text>
            <TextInput
              autoFocus
              value={name}
              onChangeText={setName}
              placeholder="e.g. Travel planner"
              placeholderTextColor={COLORS.faint}
              style={styles.input}
              maxLength={60}
              returnKeyType="next"
            />
            <Text style={styles.fieldLabel}>Instructions <Text style={styles.optional}>(optional)</Text></Text>
            <TextInput
              value={instructions}
              onChangeText={setInstructions}
              placeholder="What should this agent do?"
              placeholderTextColor={COLORS.faint}
              style={[styles.input, styles.instructionsInput]}
              maxLength={2000}
              multiline
              textAlignVertical="top"
            />
            {!!error && <Text accessibilityRole="alert" style={styles.error}>{error}</Text>}
            <View style={styles.modalActions}>
              <TouchableOpacity accessibilityRole="button" onPress={onClose} style={styles.cancelButton}>
                <Text style={styles.cancelText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity accessibilityRole="button" disabled={creating} onPress={create} style={[styles.createButton, creating && styles.disabledButton]}>
                {creating ? <ActivityIndicator size="small" color={COLORS.white} /> : <><Text style={styles.createButtonText}>Create agent</Text><Text style={styles.createButtonArrow}>→</Text></>}
              </TouchableOpacity>
            </View>
          </View>
        </KeyboardAvoidingView>
      </View>
    </Modal>
  );
}

function AgentListItem({ agent, selected, onPress }) {
  const lastMessage = agent.messages?.[agent.messages.length - 1];
  return (
    <TouchableOpacity
      accessibilityRole="button"
      accessibilityState={{ selected }}
      onPress={onPress}
      style={[styles.agentItem, selected && styles.agentItemSelected]}
    >
      <View style={[styles.avatar, selected && styles.avatarSelected]}>
        <Text style={[styles.avatarText, selected && styles.avatarTextSelected]}>{initials(agent.name)}</Text>
      </View>
      <View style={styles.agentItemBody}>
        <View style={styles.agentItemHeading}>
          <Text numberOfLines={1} style={styles.agentItemName}>{agent.name}</Text>
          {!!lastMessage && <Text style={styles.agentItemTime}>{timeLabel(lastMessage.createdAt)}</Text>}
        </View>
        <Text numberOfLines={1} style={styles.agentItemPreview}>
          {lastMessage?.text || agent.instructions || 'Start a conversation'}
        </Text>
      </View>
      {selected && <View style={styles.selectedMark} />}
    </TouchableOpacity>
  );
}

function MessageBubble({ message }) {
  const isUser = message.role === 'user';
  const isNote = message.role === 'note';
  if (isNote) {
    return (
      <View style={styles.noteBubble}>
        <Text style={styles.noteIcon}>ⓘ</Text>
        <Text style={styles.noteText}>{message.text}</Text>
      </View>
    );
  }
  return (
    <View style={[styles.messageRow, isUser && styles.messageRowUser]}>
      {!isUser && <View style={styles.messageAvatar}><Text style={styles.messageAvatarText}>✦</Text></View>}
      <View style={[styles.messageColumn, isUser && styles.messageColumnUser]}>
        {!isUser && <Text style={styles.messageAuthor}>Agent</Text>}
        <View style={[styles.messageBubble, isUser ? styles.userBubble : styles.agentBubble]}>
          <Text style={[styles.messageText, isUser && styles.userMessageText]}>{message.text}</Text>
        </View>
        <Text style={[styles.messageTime, isUser && styles.messageTimeUser]}>{message.status === 'queued' ? 'Queued' : message.status === 'running' ? 'Working…' : message.status === 'failed' ? 'Failed' : message.status === 'awaiting_user_control' ? 'Needs your attention' : timeLabel(message.createdAt)}</Text>
      </View>
    </View>
  );
}

export default function AgentWorkspace({ isMobile }) {
  const { uid } = useAuth();
  const [agents, setAgents] = useState([]);
  const [selectedAgentId, setSelectedAgentId] = useState(null);
  const [showCreate, setShowCreate] = useState(false);
  const [draftMessage, setDraftMessage] = useState('');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(false);
  const [creating, setCreating] = useState(false);
  const [sending, setSending] = useState(false);
  const [pageError, setPageError] = useState('');
  const [control, setControl] = useState(null);
  const [resumeNote, setResumeNote] = useState('I finished signing in.');
  const [resuming, setResuming] = useState(false);
  const [pollKey, setPollKey] = useState(0);
  const messagesRef = useRef(null);

  useEffect(() => {
    let active = true;
    setAgents([]);
    setSelectedAgentId(null);
    setPageError('');
    if (!uid) return undefined;
    setLoading(true);
    agentApi('/agents').then(data => {
      if (!active) return;
      const list = arrayFrom(data, 'agents').map(normalizeAgent);
      setAgents(list);
      setSelectedAgentId(list[0]?.id || null);
    }).catch(error => {
      if (active) setPageError(error.message || 'Unable to load agents.');
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [uid]);

  const selectedAgent = agents.find(agent => agent.id === selectedAgentId) || null;
  const filteredAgents = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query) return agents;
    return agents.filter(agent => `${agent.name} ${agent.instructions || ''}`.toLowerCase().includes(query));
  }, [agents, search]);

  useEffect(() => {
    if (!uid || !selectedAgentId) return undefined;
    let active = true;
    agentApi(`/agents/${encodeURIComponent(selectedAgentId)}/messages`).then(data => {
      if (!active) return;
      const incoming = responseMessages(data);
      setAgents(current => current.map(agent => {
        if (agent.id !== selectedAgentId) return agent;
        const byId = new Map((agent.messages || []).map(message => [message.id, message]));
        incoming.forEach(message => byId.set(message.id, { ...byId.get(message.id), ...message, localPending: false }));
        return { ...agent, messages: [...byId.values()].sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt)) };
      }));
    }).catch(error => { if (active) setPageError(error.message || 'Unable to load this conversation.'); });
    return () => { active = false; };
  }, [uid, selectedAgentId, pollKey]);

  const createAgent = async (name, instructions, reportError) => {
    setCreating(true);
    setPageError('');
    try {
      const data = await agentApi('/agents', { method: 'POST', body: JSON.stringify({ name, instructions }) });
      const created = normalizeAgent(data.agent || data.data?.agent || data);
      if (!created.id || created.id === 'undefined') throw new Error('The server did not return an agent ID.');
      setAgents(current => [created, ...current.filter(agent => agent.id !== created.id)]);
      setSelectedAgentId(created.id);
      setDraftMessage('');
      setShowCreate(false);
    } catch (error) {
      reportError(error.message || 'Unable to create agent.');
    } finally { setCreating(false); }
  };

  const sendMessage = async () => {
    const text = draftMessage.trim();
    if (!text || !selectedAgent || sending) return;
    const now = new Date().toISOString();
    const localId = `local-${Date.now()}`;
    const userMessage = { id: localId, role: 'user', text, createdAt: now, status: 'queued', localPending: true };
    setAgents(current => current.map(agent => agent.id === selectedAgent.id
      ? { ...agent, messages: [...(agent.messages || []), userMessage], updatedAt: now }
      : agent));
    setDraftMessage('');
    setSending(true);
    setPageError('');
    requestAnimationFrame(() => messagesRef.current?.scrollToEnd({ animated: true }));
    try {
      const data = await agentApi(`/agents/${encodeURIComponent(selectedAgent.id)}/messages`, {
        method: 'POST', body: JSON.stringify({ content: text }),
      });
      const sent = normalizeMessage({ ...data, message_id: data.message_id, content: text, role: 'user', created_at: now });
      setAgents(current => current.map(agent => agent.id !== selectedAgent.id ? agent : {
        ...agent,
        messages: (agent.messages || []).map(message => message.id === localId ? { ...sent, localPending: false } : message),
      }));
      setPollKey(key => key + 1);
    } catch (error) {
      setAgents(current => current.map(agent => agent.id !== selectedAgent.id ? agent : {
        ...agent, messages: (agent.messages || []).map(message => message.id === localId ? { ...message, status: 'failed', error: error.message } : message),
      }));
      setPageError(error.message || 'Unable to send your message.');
    } finally { setSending(false); }
  };

  const pending = (selectedAgent?.messages || []).find(message => message.role === 'user' && message.runId && ['queued', 'running', 'awaiting_user_control'].includes(message.status));
  useEffect(() => {
    if (!uid || !selectedAgentId || !pending?.runId) return undefined;
    if (pending.status === 'awaiting_user_control' && control?.runId === pending.runId) return undefined;
    let active = true;
    let attempts = 0;
    let timer;
    const poll = async () => {
      if (!active) return;
      attempts += 1;
      try {
        const data = await agentApi(`/agents/${encodeURIComponent(selectedAgentId)}/messages`);
        if (!active) return;
        const incoming = responseMessages(data);
        const target = incoming.find(message => message.id === pending.id || message.runId === pending.runId);
        setAgents(current => current.map(agent => {
          if (agent.id !== selectedAgentId) return agent;
          const byId = new Map((agent.messages || []).map(message => [message.id, message]));
          if (target) {
            const existing = byId.get(target.id) || byId.get(pending.id);
            if (existing && existing.id !== target.id) byId.delete(existing.id);
            byId.set(target.id, { ...existing, ...target, localPending: false });
          }
          incoming.forEach(message => byId.set(message.id, { ...byId.get(message.id), ...message, localPending: false }));
          return { ...agent, messages: [...byId.values()].sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt)) };
        }));
        if (target?.status === 'awaiting_user_control' && target.runId) {
          const data = await agentApi(`/runs/${encodeURIComponent(target.runId)}/control`);
          if (!active) return;
          const url = data.desktop_url || data.desktopUrl;
          if (!url || !/^https:\/\//i.test(url)) throw new Error('The agent returned an invalid desktop link.');
          setControl({ runId: target.runId, url });
          return;
        }
        const complete = ['completed', 'failed'].includes(target?.status) && (target?.status === 'failed' || incoming.some(message => message.role === 'assistant'));
        if (!complete && attempts < MAX_POLL_ATTEMPTS) timer = setTimeout(poll, POLL_INTERVAL_MS);
        else if (!complete && attempts >= MAX_POLL_ATTEMPTS) setPageError('This reply is taking longer than expected. Select the agent again to resume checking.');
      } catch (error) {
        if (active) {
          setPageError(error.message || 'Unable to check the agent reply.');
          if (attempts < MAX_POLL_ATTEMPTS) timer = setTimeout(poll, POLL_INTERVAL_MS * 2);
        }
      }
    };
    timer = setTimeout(poll, POLL_INTERVAL_MS);
    return () => { active = false; clearTimeout(timer); };
  }, [uid, selectedAgentId, pending?.id, pending?.runId, pending?.status, pollKey, control?.runId]);

  const resumeControl = async () => {
    if (!control) return;
    setResuming(true);
    setPageError('');
    try {
      await agentApi(`/runs/${encodeURIComponent(control.runId)}/resume`, {
        method: 'POST', body: JSON.stringify({ note: resumeNote.trim() || 'I finished signing in.' }),
      });
      setAgents(current => current.map(agent => agent.id !== selectedAgentId ? agent : {
        ...agent,
        messages: agent.messages.map(message => message.runId === control.runId ? { ...message, status: 'running' } : message),
      }));
      setControl(null);
      setPollKey(key => key + 1);
    } catch (error) { setPageError(error.message || 'Unable to resume the agent.'); }
    finally { setResuming(false); }
  };

  const showChat = !isMobile || !!selectedAgent;

  return (
    <View style={[styles.workspace, isMobile && styles.workspaceMobile]}>
      {(!isMobile || !selectedAgent) && (
        <View style={[styles.listPane, isMobile && styles.listPaneMobile]}>
          <View style={styles.listHeader}>
            <View>
              <Text style={styles.listTitle}>Your agents</Text>
              <Text style={styles.listSubtitle}>{agents.length} {agents.length === 1 ? 'agent' : 'agents'}</Text>
            </View>
            <TouchableOpacity accessibilityRole="button" accessibilityLabel="Create an agent" onPress={() => setShowCreate(true)} style={styles.addAgentButton}>
              <Text style={styles.addAgentPlus}>＋</Text>
            </TouchableOpacity>
          </View>

          {agents.length > 0 && (
            <TextInput
              value={search}
              onChangeText={setSearch}
              placeholder="Find an agent"
              placeholderTextColor={COLORS.faint}
              style={styles.searchInput}
              accessibilityLabel="Find an agent"
            />
          )}

          {loading ? (
            <View style={styles.listState}><ActivityIndicator color={COLORS.blue} /><Text style={styles.stateText}>Connecting to your agents…</Text><Text style={styles.stateHint}>The service may take a minute to wake up.</Text></View>
          ) : filteredAgents.length ? (
            <ScrollView style={styles.agentList} keyboardShouldPersistTaps="handled">
              {filteredAgents.map(agent => (
                <AgentListItem
                  key={agent.id}
                  agent={agent}
                  selected={selectedAgentId === agent.id}
                  onPress={() => { setSelectedAgentId(agent.id); setDraftMessage(''); }}
                />
              ))}
            </ScrollView>
          ) : (
            <View style={styles.listEmpty}>
              <View style={styles.emptyIllustration}><Text style={styles.emptySparkle}>✦</Text></View>
              <Text style={styles.emptyTitle}>{search ? 'No matches' : pageError ? 'Could not load your agents' : 'Your workspace starts here'}</Text>
              <Text style={styles.emptyCopy}>{search ? 'Try a different search.' : pageError || 'Create an agent for the things you want help with.'}</Text>
              {!search && !pageError && (
                <TouchableOpacity onPress={() => setShowCreate(true)} style={styles.emptyCreateButton}>
                  <Text style={styles.emptyCreateText}>Create your first agent</Text>
                </TouchableOpacity>
              )}
            </View>
          )}
        </View>
      )}

      {showChat && (
        <View style={[styles.chatPane, isMobile && styles.chatPaneMobile]}>
          {selectedAgent ? (
            <>
              <View style={styles.chatHeader}>
                {isMobile && (
                  <TouchableOpacity accessibilityRole="button" accessibilityLabel="Back to agents" onPress={() => setSelectedAgentId(null)} style={styles.backButton}>
                    <Text style={styles.backButtonText}>‹</Text>
                  </TouchableOpacity>
                )}
                <View style={styles.chatHeaderAvatar}><Text style={styles.chatHeaderAvatarText}>{initials(selectedAgent.name)}</Text></View>
                <View style={styles.chatHeaderInfo}>
                  <Text style={styles.chatAgentName}>{selectedAgent.name}</Text>
                  <View style={styles.connectionRow}><View style={[styles.pendingDot, styles.connectedDot]} /><Text style={styles.connectionText}>Connected</Text></View>
                </View>
                <TouchableOpacity accessibilityRole="button" onPress={() => setPollKey(key => key + 1)} style={styles.refreshButton}><Text style={styles.refreshText}>Refresh</Text></TouchableOpacity>
              </View>

              {!!selectedAgent.instructions && (
                <View style={styles.instructionsBar}>
                  <Text numberOfLines={2} style={styles.instructionsBarText}>{selectedAgent.instructions}</Text>
                </View>
              )}

              {!!pending && <View style={styles.statusBanner}><ActivityIndicator size="small" color={COLORS.blue} /><Text style={styles.statusBannerText}>Waiting for your agent… This can take a minute if it’s waking up.</Text></View>}
              {!!pageError && <View accessibilityRole="alert" style={styles.errorBanner}><Text style={styles.errorBannerText}>{pageError}</Text></View>}
              {!!control && <View style={styles.controlPanel}>
                <Text style={styles.controlTitle}>The agent needs you to take control</Text>
                <Text style={styles.controlCopy}>Finish the requested step in the browser, then resume the agent.</Text>
                {Platform.OS === 'web' ? <iframe title="Agent desktop" src={control.url} style={{ width: '100%', height: 360, border: '1px solid #E6EAF2', borderRadius: 10, background: '#fff' }} /> : null}
                <TouchableOpacity onPress={() => Linking.openURL(control.url)} style={styles.openDesktop}><Text style={styles.openDesktopText}>Open desktop in browser ↗</Text></TouchableOpacity>
                <TextInput value={resumeNote} onChangeText={setResumeNote} placeholder="What did you finish?" placeholderTextColor={COLORS.faint} style={styles.resumeInput} />
                <TouchableOpacity disabled={resuming} onPress={resumeControl} style={[styles.resumeButton, resuming && styles.disabledButton]}>{resuming ? <ActivityIndicator color={COLORS.white} /> : <Text style={styles.resumeButtonText}>I’m finished — resume agent</Text>}</TouchableOpacity>
              </View>}

              <ScrollView
                ref={messagesRef}
                style={styles.messagesScroll}
                contentContainerStyle={styles.messagesContent}
                keyboardShouldPersistTaps="handled"
              >
                {(selectedAgent.messages || []).map(message => <MessageBubble key={message.id} message={message} />)}
              </ScrollView>

              <View style={styles.composerWrap}>
                <View style={styles.composer}>
                  <TextInput
                    accessibilityLabel={`Message ${selectedAgent.name}`}
                    value={draftMessage}
                    onChangeText={setDraftMessage}
                    placeholder="Write a message…"
                    placeholderTextColor={COLORS.faint}
                    style={styles.composerInput}
                    multiline
                    maxLength={4000}
                    onSubmitEditing={sendMessage}
                    blurOnSubmit={false}
                  />
                  <TouchableOpacity
                    accessibilityRole="button"
                    accessibilityLabel="Send message"
                    accessibilityState={{ disabled: !draftMessage.trim() }}
                    disabled={!draftMessage.trim() || sending}
                    onPress={sendMessage}
                    style={[styles.sendButton, (!draftMessage.trim() || sending) && styles.sendButtonDisabled]}
                  >
                    {sending ? <ActivityIndicator size="small" color={COLORS.white} /> : <Text style={styles.sendButtonText}>↑</Text>}
                  </TouchableOpacity>
                </View>
                <Text style={styles.composerHint}>Messages are sent securely with your signed-in account.</Text>
              </View>
            </>
          ) : (
            <View style={styles.noSelection}>
              <View style={styles.emptyIllustration}><Text style={styles.emptySparkle}>✦</Text></View>
              <Text style={styles.emptyTitle}>Choose an agent to begin</Text>
              <Text style={styles.emptyCopy}>Your conversations will show up here.</Text>
              <TouchableOpacity onPress={() => setShowCreate(true)} style={styles.emptyCreateButton}>
                <Text style={styles.emptyCreateText}>Create an agent</Text>
              </TouchableOpacity>
            </View>
          )}
        </View>
      )}

      <CreateAgentModal visible={showCreate} onClose={() => setShowCreate(false)} onCreate={createAgent} creating={creating} />
    </View>
  );
}

const styles = StyleSheet.create({
  workspace: { flex: 1, minHeight: 560, flexDirection: 'row', backgroundColor: COLORS.white, borderWidth: 1, borderColor: COLORS.border, borderRadius: 20, overflow: 'hidden', shadowColor: '#14213D', shadowOffset: { width: 0, height: 6 }, shadowOpacity: 0.04, shadowRadius: 20, elevation: 2 },
  workspaceMobile: { minHeight: 0 },
  listPane: { width: 300, backgroundColor: '#FBFCFE', borderRightWidth: 1, borderRightColor: COLORS.border, padding: 16 },
  listPaneMobile: { width: '100%', borderRightWidth: 0 },
  listHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 6, paddingVertical: 6, marginBottom: 12 },
  listTitle: { color: COLORS.ink, fontSize: 16, fontWeight: '800' },
  listSubtitle: { color: COLORS.faint, fontSize: 12, marginTop: 3 },
  addAgentButton: { width: 38, height: 38, borderRadius: 12, backgroundColor: COLORS.paleBlue, alignItems: 'center', justifyContent: 'center' },
  addAgentPlus: { color: COLORS.blue, fontSize: 23, lineHeight: 26, fontWeight: '500' },
  searchInput: { height: 40, borderWidth: 1, borderColor: COLORS.border, backgroundColor: COLORS.white, borderRadius: 10, paddingHorizontal: 12, color: COLORS.ink, fontSize: 13, marginBottom: 12 },
  agentList: { flex: 1 },
  agentItem: { flexDirection: 'row', alignItems: 'center', padding: 11, marginBottom: 5, borderRadius: 12, gap: 10, borderWidth: 1, borderColor: 'transparent' },
  agentItemSelected: { backgroundColor: COLORS.paleBlue, borderColor: '#DCE4FF' },
  avatar: { width: 40, height: 40, borderRadius: 13, backgroundColor: '#EFF1F5', alignItems: 'center', justifyContent: 'center' },
  avatarSelected: { backgroundColor: COLORS.white },
  avatarText: { fontSize: 13, fontWeight: '800', color: '#5F6B7A' },
  avatarTextSelected: { color: COLORS.blue },
  agentItemBody: { flex: 1, minWidth: 0 },
  agentItemHeading: { flexDirection: 'row', justifyContent: 'space-between', gap: 5, alignItems: 'center' },
  agentItemName: { color: COLORS.ink, fontSize: 13, fontWeight: '700', flex: 1 },
  agentItemTime: { fontSize: 10, color: COLORS.faint },
  agentItemPreview: { fontSize: 11, color: COLORS.muted, marginTop: 4 },
  selectedMark: { width: 5, height: 5, borderRadius: 3, backgroundColor: COLORS.blue },
  listEmpty: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 18 },
  listState: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 20, gap: 8 },
  stateText: { color: COLORS.ink, fontSize: 13, fontWeight: '700', textAlign: 'center' },
  stateHint: { color: COLORS.muted, fontSize: 11, textAlign: 'center' },
  emptyIllustration: { width: 58, height: 58, borderRadius: 20, backgroundColor: COLORS.paleBlue, alignItems: 'center', justifyContent: 'center', marginBottom: 14 },
  emptySparkle: { fontSize: 27, color: COLORS.blue },
  emptyTitle: { color: COLORS.ink, fontSize: 15, fontWeight: '700', textAlign: 'center' },
  emptyCopy: { color: COLORS.muted, fontSize: 12, lineHeight: 18, textAlign: 'center', marginTop: 6, maxWidth: 240 },
  emptyCreateButton: { backgroundColor: COLORS.blue, borderRadius: 10, paddingHorizontal: 15, paddingVertical: 10, marginTop: 15 },
  emptyCreateText: { color: COLORS.white, fontSize: 12, fontWeight: '700' },
  chatPane: { flex: 1, minWidth: 0, backgroundColor: COLORS.white },
  chatPaneMobile: { width: '100%' },
  chatHeader: { minHeight: 70, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 18, borderBottomWidth: 1, borderBottomColor: '#F0F2F6', gap: 10 },
  backButton: { width: 32, height: 36, justifyContent: 'center', marginRight: 2 },
  backButtonText: { fontSize: 32, lineHeight: 34, color: COLORS.muted },
  chatHeaderAvatar: { width: 42, height: 42, borderRadius: 14, backgroundColor: COLORS.paleBlue, alignItems: 'center', justifyContent: 'center' },
  chatHeaderAvatarText: { color: COLORS.blue, fontSize: 13, fontWeight: '800' },
  chatHeaderInfo: { flex: 1 },
  chatAgentName: { color: COLORS.ink, fontSize: 15, fontWeight: '700' },
  connectionRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 3 },
  pendingDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: '#F2B544' },
  connectedDot: { backgroundColor: '#22C55E' },
  connectionText: { color: COLORS.muted, fontSize: 11 },
  pendingBadge: { backgroundColor: '#FFF6DF', borderRadius: 20, paddingHorizontal: 9, paddingVertical: 5 },
  pendingBadgeText: { color: '#9A701D', fontSize: 10, fontWeight: '700' },
  refreshButton: { paddingHorizontal: 11, paddingVertical: 7, borderRadius: 9, backgroundColor: '#F3F5FA' },
  refreshText: { color: COLORS.muted, fontSize: 11, fontWeight: '700' },
  instructionsBar: { backgroundColor: '#FBFCFE', borderBottomWidth: 1, borderBottomColor: '#F0F2F6', paddingHorizontal: 20, paddingVertical: 10 },
  instructionsBarText: { color: COLORS.muted, fontSize: 12, lineHeight: 17 },
  previewBanner: { flexDirection: 'row', alignItems: 'center', gap: 8, marginHorizontal: 18, marginTop: 14, backgroundColor: '#FFF9E9', borderColor: '#F8E6B2', borderWidth: 1, borderRadius: 10, paddingHorizontal: 11, paddingVertical: 9 },
  previewIcon: { color: '#B78113', fontSize: 14 },
  previewText: { flex: 1, fontSize: 11, lineHeight: 16, color: '#795B1D' },
  statusBanner: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, marginHorizontal: 18, marginTop: 10, backgroundColor: COLORS.paleBlue, borderRadius: 9, padding: 9 },
  statusBannerText: { color: '#394A8C', fontSize: 11, flexShrink: 1 },
  errorBanner: { marginHorizontal: 18, marginTop: 10, backgroundColor: '#FEF2F2', borderWidth: 1, borderColor: '#FECACA', borderRadius: 9, padding: 9 },
  errorBannerText: { color: '#B91C1C', fontSize: 11 },
  controlPanel: { marginHorizontal: 18, marginTop: 12, padding: 12, gap: 9, borderWidth: 1, borderColor: '#DCE4FF', borderRadius: 12, backgroundColor: '#FBFCFF' },
  controlTitle: { color: COLORS.ink, fontSize: 13, fontWeight: '800' },
  controlCopy: { color: COLORS.muted, fontSize: 11, lineHeight: 16 },
  resumeInput: { minHeight: 38, borderWidth: 1, borderColor: COLORS.border, borderRadius: 9, paddingHorizontal: 10, color: COLORS.ink, fontSize: 12 },
  resumeButton: { minHeight: 40, alignItems: 'center', justifyContent: 'center', borderRadius: 9, backgroundColor: COLORS.blue },
  resumeButtonText: { color: COLORS.white, fontSize: 12, fontWeight: '700' },
  openDesktop: { padding: 12, borderRadius: 9, backgroundColor: COLORS.paleBlue },
  openDesktopText: { color: COLORS.blue, fontSize: 12 },
  messagesScroll: { flex: 1 },
  messagesContent: { flexGrow: 1, padding: 20, paddingBottom: 25, gap: 17 },
  messageRow: { flexDirection: 'row', alignItems: 'flex-end', gap: 8 },
  messageRowUser: { justifyContent: 'flex-end' },
  messageAvatar: { width: 27, height: 27, borderRadius: 9, backgroundColor: COLORS.paleBlue, alignItems: 'center', justifyContent: 'center', marginBottom: 17 },
  messageAvatarText: { color: COLORS.blue, fontSize: 14 },
  messageColumn: { maxWidth: '82%', alignItems: 'flex-start' },
  messageColumnUser: { alignItems: 'flex-end' },
  messageAuthor: { color: COLORS.muted, fontSize: 10, fontWeight: '700', marginBottom: 5, marginLeft: 3 },
  messageBubble: { borderRadius: 16, paddingHorizontal: 14, paddingVertical: 11 },
  agentBubble: { backgroundColor: '#F2F4F8', borderBottomLeftRadius: 5 },
  userBubble: { backgroundColor: COLORS.blue, borderBottomRightRadius: 5 },
  messageText: { color: COLORS.ink, fontSize: 13, lineHeight: 20 },
  userMessageText: { color: COLORS.white },
  messageTime: { color: COLORS.faint, fontSize: 10, marginTop: 4, marginLeft: 3 },
  messageTimeUser: { marginRight: 3 },
  noteBubble: { alignSelf: 'center', flexDirection: 'row', alignItems: 'flex-start', gap: 6, padding: 10, maxWidth: '92%' },
  noteIcon: { color: '#B78113', fontSize: 13, marginTop: 1 },
  noteText: { color: COLORS.muted, fontSize: 11, lineHeight: 16, flex: 1, textAlign: 'center' },
  composerWrap: { paddingHorizontal: 18, paddingTop: 10, paddingBottom: 14, borderTopWidth: 1, borderTopColor: '#F0F2F6' },
  composer: { flexDirection: 'row', alignItems: 'flex-end', borderWidth: 1, borderColor: '#DDE2EB', borderRadius: 14, backgroundColor: COLORS.white, padding: 7, gap: 8 },
  composerInput: { flex: 1, minHeight: 42, maxHeight: 120, paddingHorizontal: 8, paddingTop: 10, paddingBottom: 8, color: COLORS.ink, fontSize: 13, lineHeight: 19 },
  sendButton: { width: 36, height: 36, borderRadius: 11, backgroundColor: COLORS.blue, alignItems: 'center', justifyContent: 'center' },
  sendButtonDisabled: { backgroundColor: '#C7CFDF' },
  sendButtonText: { color: COLORS.white, fontSize: 23, fontWeight: '700', lineHeight: 27 },
  composerHint: { color: COLORS.faint, fontSize: 10, marginTop: 7, textAlign: 'center' },
  noSelection: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 20 },
  modalBackdrop: { flex: 1, backgroundColor: 'rgba(18, 25, 40, 0.46)', justifyContent: 'center', alignItems: 'center', padding: 18 },
  modalCard: { width: '100%', maxWidth: 480, borderRadius: 20, backgroundColor: COLORS.white, padding: 24, shadowColor: '#000', shadowOffset: { width: 0, height: 12 }, shadowOpacity: 0.18, shadowRadius: 30, elevation: 12 },
  modalTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 15 },
  modalIcon: { width: 42, height: 42, borderRadius: 14, backgroundColor: COLORS.paleBlue, alignItems: 'center', justifyContent: 'center' },
  modalIconText: { color: COLORS.blue, fontSize: 23 },
  closeButton: { width: 34, height: 34, borderRadius: 10, alignItems: 'center', justifyContent: 'center', backgroundColor: '#F5F6F8' },
  closeButtonText: { fontSize: 24, lineHeight: 28, color: COLORS.muted },
  modalTitle: { color: COLORS.ink, fontSize: 23, fontWeight: '800' },
  modalDescription: { color: COLORS.muted, fontSize: 13, lineHeight: 19, marginTop: 5, marginBottom: 19 },
  fieldLabel: { color: COLORS.ink, fontSize: 12, fontWeight: '700', marginBottom: 7, marginTop: 5 },
  optional: { color: COLORS.faint, fontWeight: '400' },
  input: { minHeight: 44, borderWidth: 1, borderColor: COLORS.border, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10, color: COLORS.ink, fontSize: 13, marginBottom: 12 },
  instructionsInput: { minHeight: 96, paddingTop: 11 },
  error: { color: '#B91C1C', fontSize: 12, marginBottom: 8 },
  modalActions: { flexDirection: 'row', justifyContent: 'flex-end', gap: 9, marginTop: 6 },
  cancelButton: { minHeight: 42, paddingHorizontal: 15, justifyContent: 'center', borderRadius: 10, backgroundColor: '#F3F4F6' },
  cancelText: { color: COLORS.muted, fontSize: 12, fontWeight: '700' },
  createButton: { minHeight: 42, paddingHorizontal: 15, flexDirection: 'row', alignItems: 'center', gap: 8, borderRadius: 10, backgroundColor: COLORS.blue },
  createButtonText: { color: COLORS.white, fontSize: 12, fontWeight: '700' },
  createButtonArrow: { color: COLORS.white, fontSize: 16, lineHeight: 18 },
  disabledButton: { opacity: 0.7 },
});
