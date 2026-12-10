import {ProtectedImage,ProtectedAudio,ProtectedVideo,ProtectedDownload} from '../components/ProtectedMedia';
import {attachmentMetadata,attachmentKind,attachmentSize,MAX_ATTACHMENT_BYTES,MAX_ATTACHMENT_PAYLOAD_BYTES} from '../lib/whatsapp/attachments';
import {settingsFetch} from '../lib/settings/client';
import { useState, useEffect, useLayoutEffect, useRef, useCallback, useMemo } from 'react';
import { MessageCircle, Phone, Send, RefreshCw, CheckCheck, Check, Clock, User, Search, ChevronDown, Wifi, WifiOff, AlertCircle, Smile, Database, CheckCircle2, XCircle, Loader2, Plus, X, FileText, Download, Volume2, Paperclip, Bell, BellOff, ExternalLink, Image, Share2, Copy, Archive, CornerUpLeft, Info, ChevronRight } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { supabase } from '../lib/supabase';
import { authHeaders, getAccessToken } from '../lib/auth';
import { unreadBadge, selectUnreadChats, validChatId } from '../lib/whatsapp/inbox';
import {usePhoneLabels} from '../lib/whatsapp/use-phone-labels';
import {WhatsAppLabelControls,PhoneLabelChips} from '../components/WhatsAppLabels';
import WhatsAppReconnect from '../components/WhatsAppReconnect';

// WhatsApp API is handled by backend /api/whatsapp (Evolution API / Baileys)
// This avoids CORS issues and keeps credentials secure

const formatChatTimestamp = (rawTimestamp: number | string): string => {
  if (!rawTimestamp) return '';
  // Accept unix seconds (number) OR ISO string
  const date = typeof rawTimestamp === 'string'
    ? new Date(rawTimestamp)
    : new Date(rawTimestamp * 1000);
  if (isNaN(date.getTime())) return '';
  const now = new Date();
  const isToday = date.toDateString() === now.toDateString();
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  const isYesterday = date.toDateString() === yesterday.toDateString();
  if (isToday) return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  if (isYesterday) return 'Yesterday';
  return date.toLocaleDateString([], { month: 'short', day: 'numeric' });
};

// Smart timestamp for call log — returns context-aware label + time
const formatCallTimestamp = (isoStr: string): { label: string; time: string; dateKey: string } => {
  if (!isoStr) return { label: '', time: '', dateKey: 'Earlier' };
  const date = new Date(isoStr);
  if (isNaN(date.getTime())) return { label: '', time: '', dateKey: 'Earlier' };
  const now = new Date();
  const time = date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const todayStr = now.toDateString();
  const yest = new Date(now); yest.setDate(now.getDate() - 1);
  const yesterdayStr = yest.toDateString();
  const thisWeekStart = new Date(now); thisWeekStart.setDate(now.getDate() - 6);
  if (date.toDateString() === todayStr) return { label: 'Today', time, dateKey: 'Today' };
  if (date.toDateString() === yesterdayStr) return { label: 'Yesterday', time, dateKey: 'Yesterday' };
  if (date >= thisWeekStart) {
    const day = date.toLocaleDateString([], { weekday: 'short' });
    return { label: day, time, dateKey: 'This Week' };
  }
  const dateLabel = date.toLocaleDateString([], { month: 'short', day: 'numeric' });
  return { label: dateLabel, time, dateKey: 'Earlier' };
};

const formatCallDuration = (secs: number | null | undefined): string => {
  if (!secs || secs <= 0) return '';
  if (secs < 60) return `${secs}s`;
  const m = Math.floor(secs / 60);
  const s = secs % 60;
  return s > 0 ? `${m}m ${s}s` : `${m}m`;
};

// Friendly label for message type previews in the chat list
const friendlyLastMessage = (text: string): string => {
  if (!text) return '';
  const map: Record<string, string> = {
    '[audioMessage]': '🎵 Voice note',
    '[pttMessage]': '🎤 Voice note',
    '[imageMessage]': '📷 Photo',
    '[videoMessage]': '🎥 Video',
    '[documentMessage]': '📄 Document',
    '[stickerMessage]': '🏷️ Sticker',
    '[reactionMessage]': '👍 Reaction',
    '[locationMessage]': '📍 Location',
    '[contactMessage]': '👤 Contact',
    '[conversation]': '',
    '[groupStatusMentionMessage]': '📢 Group update',
    '[secretEncryptedMessage]': '🔒 Encrypted message',
    '[pollCreationMessage]': '📊 Poll',
    '[pollCreationMessageV3]': '📊 Poll',
    '[buttonsMessage]': '🔘 Button message',
    '[listMessage]': '📋 List message',
    '[templateMessage]': '📝 Template',
    '[orderMessage]': '🛒 Order',
    '[productMessage]': '🛍️ Product',
    '[callLogMessage]': '📞 Call',
    '[protocolMessage]': '',
    '[senderKeyDistributionMessage]': '',
  };
  // If it matches [someType] pattern not in map, show generic label
  if (map[text] !== undefined) return map[text];
  if (/^\[.+\]$/.test(text)) return '📎 Attachment';
  return text;
};

// Format a message timestamp (unix seconds or ISO string) → "2:34 PM", "Yesterday 2:34 PM", "Jun 5, 2:34 PM"
const formatMessageTime = (ts: number | string): string => {
  if (!ts) return '';
  const date = typeof ts === 'number'
    ? new Date(ts > 1e10 ? ts : ts * 1000)
    : new Date(ts);
  if (isNaN(date.getTime())) return '';
  const now = new Date();
  const isToday = date.toDateString() === now.toDateString();
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  const isYesterday = date.toDateString() === yesterday.toDateString();
  const timeStr = date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  if (isToday) return timeStr;
  if (isYesterday) return `Yesterday ${timeStr}`;
  return `${date.toLocaleDateString([], { month: 'short', day: 'numeric' })} ${timeStr}`;
};

// Remote images are fetched only near the conversation viewport.
const MediaImage = ({ src, onClick }: { src: string; onClick?: () => void }) => (
  <div className="max-w-[240px] min-h-[80px] rounded-lg mb-1 overflow-hidden bg-gray-700/50 flex items-center justify-center cursor-pointer" onClick={onClick}>
    <ProtectedImage src={src} alt="Photo" className="max-w-full rounded-lg"/>
  </div>
);

const UNASSIGNED = { id: 'all', name: 'Unassigned' };

const MESSAGE_TEMPLATES = [
  { id: 1, name: 'Initial Response', text: 'Hi! Thanks for reaching out to Dirty Hand Designs. How can we help you today?' },
  { id: 2, name: 'Quote Follow-up', text: 'Hi! Just following up on the quote we sent. Do you have any questions about our branding services?' },
  { id: 3, name: 'Design Review', text: 'Hi! Your design mockup is ready for review. Please let us know your feedback and any changes needed.' },
  { id: 4, name: 'Payment Reminder', text: 'Hi! This is a friendly reminder that your invoice is due. Please let us know if you have any questions.' },
  { id: 5, name: 'Project Complete', text: 'Hi! Great news — your project is complete! Thank you for choosing Dirty Hand Designs.' },
];

interface Chat {
  id: string;
  name: string;
  lastMessage: string;
  timestamp: string;
  rawTimestamp: number;
  unread: number;
  unreadKnown?: boolean;
  assignedTo: string;
  assignedToUserId?: string;
  phone: string;
  status: 'active' | 'resolved' | 'pending';
  contactId?: string;
}

interface Message {
  id: string;
  text: string;
  timestamp: string;
  fromMe: boolean;
  status: 'sent' | 'delivered' | 'read' | 'unknown';
  storageId?: string;
  type: string;
  mediaUrl?: string;
  fileName?: string;
  mimeType?: string;
  fileSize?: number;
}

interface DBTestResult {
  success: boolean;
  connected: boolean;
  message: string;
  tableCounts?: Record<string, number>;
  tableErrors?: Record<string, string>;
  error?: string;
}

export default function WhatsApp() {
  const { state, addCall } = useApp();
  const [activeTab, setActiveTab] = useState<'inbox' | 'calls' | 'stats' | 'setup'>('inbox');
  const [chatFilter, setChatFilter] = useState<'all' | 'individual' | 'groups'>('all');
  const [assignmentFilter, setAssignmentFilter] = useState<'all' | 'mine' | 'unassigned'>(() =>
    (state.user?.role) === 'sales_rep' ? 'mine' : 'all'
  );
  const [allCalls, setAllCalls] = useState<any[]>([]);
  const [callFilter, setCallFilter] = useState<'all' | 'mine' | 'missed' | 'today'>('all');
  const [callSearch, setCallSearch] = useState('');
  const [callingChatId, setCallingChatId] = useState<string | null>(null);
  const [callTimer, setCallTimer] = useState(0);
  const callTimerRef = useRef<NodeJS.Timeout | null>(null);
  const [connected, setConnected] = useState<boolean | null>(null);
  const [showReconnect, setShowReconnect] = useState(false);
  const [relinkMode, setRelinkMode] = useState(false);
  // Same roles the backend allows for connection settings (settingsOwner): owner or manager.
  const canReconnect = state.user?.role === 'owner' || state.user?.role === 'manager';
  const [webhookStatus, setWebhookStatus] = useState<{ configured: boolean; url: string; lastMessageAt?: string | null } | null>(null);
  const [loading, setLoading] = useState(false);
  const [chats, setChats] = useState<Chat[]>([]);
  const phoneLabelControls=usePhoneLabels(chats);
  const [unreadError, setUnreadError] = useState('CRM unread tracking has not loaded.');
  const [unreadExcluded, setUnreadExcluded] = useState(0);
  const seenRequests = useRef(new Set<string>());
  const messageLoadSequence = useRef(0);
  const [pageVisible, setPageVisible] = useState(document.visibilityState === 'visible');
  useEffect(() => {
    const updateVisibility = () => setPageVisible(document.visibilityState === 'visible');
    document.addEventListener('visibilitychange', updateVisibility);
    return () => document.removeEventListener('visibilitychange', updateVisibility);
  }, []);
  const unreadLoadSequence = useRef(0);

  const refreshUnread = useCallback(async (chatIds: string[]) => {
    const sequence = ++unreadLoadSequence.current;
    const selection = selectUnreadChats(chatIds);
    setUnreadExcluded(selection.excluded);
    if (!selection.ids.length) {
      setChats(prev => prev.map(chat => ({ ...chat, unreadKnown: false })));
      setUnreadError('CRM unread tracking is unavailable for these conversations; their unread state is unknown.');
      return;
    }
    try {
      const response = await fetch('/api/whatsapp?action=inboxUnread', { method: 'POST', headers: { ...authHeaders(), 'Content-Type': 'application/json' }, body: JSON.stringify({ chatIds: selection.ids }) });
      const result = await response.json();
      if (!response.ok || !result.success) throw new Error(result.error || 'CRM unread tracking is unavailable.');
      if (sequence !== unreadLoadSequence.current) return;
      if (!Array.isArray(result.counts) || result.counts.some((row: any) => typeof row.chat_id !== 'string' || !Number.isSafeInteger(Number(row.unread_count)) || Number(row.unread_count) < 0)) throw new Error('CRM unread response could not be verified.');
      const counts = new Map<string, number>(result.counts.map((row: any) => [row.chat_id, Number(row.unread_count)]));
      setChats(prev => prev.map(chat => ({ ...chat, unread: counts.get(chat.id) ?? 0, unreadKnown: counts.has(chat.id) })));
      setUnreadError('');
    } catch (error) {
      if (sequence !== unreadLoadSequence.current) return;
      setChats(prev => prev.map(chat => ({ ...chat, unreadKnown: false })));
      setUnreadError(error instanceof Error ? error.message : 'CRM unread tracking is unavailable.');
    }
  }, []);
  const [selectedChat, setSelectedChat] = useState<Chat | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [messagesChatId, setMessagesChatId] = useState<string | null>(null);
  const [calls, setCalls] = useState<any[]>([]);
  const [replyText, setReplyText] = useState('');
  const [sending, setSending] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [showTemplates, setShowTemplates] = useState(false);
  const [assignDropdown, setAssignDropdown] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [hasRealData, setHasRealData] = useState(false);
  const [showNewMessage, setShowNewMessage] = useState(false);
  const [newMessagePhone, setNewMessagePhone] = useState('');
  const [newMessageText, setNewMessageText] = useState('');
  const [sendingNew, setSendingNew] = useState(false);
  const [messageHistoryEnabled] = useState(false); // kept for legacy loadChats branch, unused
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const messagesViewportRef=useRef<HTMLDivElement>(null);
  const initiallyPositionedChat=useRef<string|null>(null);
  const scrollMessagesToEnd=useCallback(()=>{const panel=messagesViewportRef.current;if(panel){if(typeof panel.scrollTo==='function')panel.scrollTo({top:panel.scrollHeight,behavior:'auto'});else panel.scrollTop=panel.scrollHeight;}},[]);
  // Position newly opened history before paint; animating across it would activate offscreen media.
  useLayoutEffect(()=>{if(!selectedChat){initiallyPositionedChat.current=null;return;}if(!loading&&messagesChatId===selectedChat.id&&initiallyPositionedChat.current!==selectedChat.id){initiallyPositionedChat.current=selectedChat.id;scrollMessagesToEnd();}},[loading,messagesChatId,selectedChat?.id,scrollMessagesToEnd]);
  const lastMessageCountRef = useRef<number>(0);
  const chatMessagesCache = useRef<Record<string, Message[]>>({});
  const selectedChatRef = useRef<Chat | null>(null);
  const prevChatsRef = useRef<Chat[]>([]);          // tracks unread counts between polls
  const initialChatLoadDoneRef = useRef(false);     // skip notifications on first load
  const [avatars, setAvatars] = useState<Record<string, string>>({});
  const fetchingAvatars = useRef<Set<string>>(new Set());
  const [notifPermission, setNotifPermission] = useState<NotificationPermission>('default');
  const [showSearchPanel, setShowSearchPanel] = useState(false);
  const [msgSearchQuery, setMsgSearchQuery] = useState('');
  const [msgSearchResults, setMsgSearchResults] = useState<any[]>([]);
  const [searchingMsgs, setSearchingMsgs] = useState(false);
  const [unifiedSearchActive, setUnifiedSearchActive] = useState(false);
  const [unifiedSearchQuery, setUnifiedSearchQuery] = useState('');
  const [unifiedSearchResults, setUnifiedSearchResults] = useState<any[]>([]);
  const [unifiedSearching, setUnifiedSearching] = useState(false);
  const unifiedSearchRef=useRef<HTMLDivElement>(null);
  const unifiedRequest=useRef<AbortController|null>(null);
  const unifiedSequence=useRef(0);
  const suppressUnifiedFocus=useRef(false);
  const messageSearchSequence=useRef(0);
  const [selectedChatIds, setSelectedChatIds] = useState<Set<string>>(new Set());
  const [selectionMode, setSelectionMode] = useState(false);
  const [bulkActionInProgress, setBulkActionInProgress] = useState(false);
  const selectAllRef = useRef<HTMLInputElement>(null);
  const longPressTimer = useRef<NodeJS.Timeout | null>(null);
  const [attachFile, setAttachFile] = useState<File | null>(null);
  const [attachCaption, setAttachCaption] = useState('');
  const [loadingMoreHistory, setLoadingMoreHistory] = useState(false);
  const [moreHistoryResult, setMoreHistoryResult] = useState<string | null>(null);
  const [sendingFile, setSendingFile] = useState(false);
  const [attachmentChatId,setAttachmentChatId]=useState<string|null>(null);
  const [attachmentError,setAttachmentError]=useState('');
  const [attachmentUncertain,setAttachmentUncertain]=useState(false);
  const attachmentRef=useRef<File|null>(null);
  const attachmentActor=useRef<string|null>(null);
  attachmentRef.current=attachFile;
  const attachmentReader=useRef<FileReader|null>(null);
  const attachmentRequest=useRef<AbortController|null>(null);
  const attachmentPreviewUrls=useRef<Set<string>>(new Set());
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null);
  useEffect(()=>{const used=new Set(messages.map(message=>message.mediaUrl));if(lightboxUrl)used.add(lightboxUrl);for(const url of attachmentPreviewUrls.current)if(!used.has(url)){URL.revokeObjectURL(url);attachmentPreviewUrls.current.delete(url);}},[messages,lightboxUrl]);
  const [showMediaGallery, setShowMediaGallery] = useState(false);
  const [forwardMsg, setForwardMsg] = useState<any>(null);
  const [forwardingTo, setForwardingTo] = useState<string | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const [replyingTo, setReplyingTo] = useState<any>(null);
  const [showContactInfo, setShowContactInfo] = useState(false);
  const [emojiPickerMsgId, setEmojiPickerMsgId] = useState<string | null>(null);
  const [msgReactions, setMsgReactions] = useState<Record<string, string>>({});
  const [configuringWebhook, setConfiguringWebhook] = useState(false);
  const [webhookConfigResult, setWebhookConfigResult] = useState<string | null>(null);
  const [evolutionApiUrl, setEvolutionApiUrl] = useState('');
  const [evolutionApiKey, setEvolutionApiKey] = useState('');
  const [evolutionConfigSource, setEvolutionConfigSource] = useState<'env' | 'database' | ''>('');
  const [savingEvolutionConfig, setSavingEvolutionConfig] = useState(false);
  const [evolutionConfigResult, setEvolutionConfigResult] = useState<string | null>(null);
  const settingsActor=state.user?.id+':'+state.user?.role;
  const settingsActorRef=useRef(settingsActor);settingsActorRef.current=settingsActor;
  useEffect(()=>{setEvolutionApiKey('');setEvolutionApiUrl('');setEvolutionConfigSource('');setEvolutionConfigResult(null);setWebhookConfigResult(null);setSavingEvolutionConfig(false);setConfiguringWebhook(false);},[settingsActor]);
  const [teamMembers, setTeamMembers] = useState<{ id: string; name: string }[]>([UNASSIGNED]);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const pendingWATarget = useRef<{ phone: string; name: string } | null>(null);

  const user = state.user;

  // Load team members from DB (replaces hardcoded array)
  useEffect(() => {
    fetch('/api/users?action=teamDirectory', { headers: authHeaders() })
      .then(r => r.json())
      .then(d => {
        if (d.success && d.users?.length) {
          setTeamMembers([UNASSIGNED, ...d.users.map((u: any) => ({ id: u.id, name: u.name }))]);
        }
      })
      .catch(() => {});
  }, []);

  // Read navigation target written by WooCommerce (or any other page)
  useEffect(() => {
    const stored = localStorage.getItem('wa_open_contact');
    if (stored) {
      try { pendingWATarget.current = JSON.parse(stored); } catch {}
      localStorage.removeItem('wa_open_contact');
    }
  }, []);

  // After chats load: resolve pending navigation target
  useEffect(() => {
    const target = pendingWATarget.current;
    if (!target || chats.length === 0) return;
    pendingWATarget.current = null;

    const targetDigits = target.phone.replace(/\D/g, '');
    const match = chats.find(c => {
      const chatDigits = c.phone.replace(/\D/g, '');
      return chatDigits.endsWith(targetDigits) || targetDigits.endsWith(chatDigits);
    });

    if (match) {
      setSelectedChat(match);
      selectedChatRef.current = match;

    } else {
      // No existing chat — open new message dialog pre-filled
      setNewMessagePhone(target.phone);
      setShowNewMessage(true);
    }
  }, [chats]);

  const [syncing2, setSyncing2] = useState(false);
  const [syncResult, setSyncResult] = useState<string | null>(null);

  // Check connection status via backend API
  const checkStatus = useCallback(async () => {
    try {
      const r = await settingsFetch('/api/whatsapp?action=status');
      const data = await r.json();
      if (data.success) {
        // null = unknown state (e.g. fresh DB wipe, can't reach Evolution API)
        // Don't show red banner for unknown — only for definite false
        if (data.connected === true) setConnected(true);
        else if (data.connected === false) setConnected(false);
        else setConnected(null); // unknown → keep checking spinner, no red banner
      } else {
        setConnected(false);
      }
    } catch {
      setConnected(null); // network error → unknown, not disconnected
    }
  }, []);

  // Check webhook status - call backend API which has access to env vars
  const checkWebhookStatus = useCallback(async () => {
    const actor=settingsActorRef.current;
    try {
      const r = await settingsFetch('/api/whatsapp?action=webhookInfo');
      const data = await r.json();
      if(actor!==settingsActorRef.current)return;
      if (data.success) {
        setWebhookStatus({
          configured: data.configured || false,
          url: data.url || '',
          lastMessageAt: data.lastMessageAt || null
        });
      } else {
        setWebhookStatus({ configured: false, url: '', lastMessageAt: null });
      }
    } catch {
      setWebhookStatus({ configured: false, url: '', lastMessageAt: null });
    }
  }, []);

  // Load current Evolution API config (URL + key) from backend
  const loadEvolutionConfig = useCallback(async () => {
    const actor=settingsActorRef.current;
    try {
      const r = await settingsFetch('/api/whatsapp?action=getEvolutionConfig');
      const data = await r.json();
      if(actor!==settingsActorRef.current)return;
      if (data.success) {
        setEvolutionApiUrl(data.apiUrl || '');
        setEvolutionApiKey('');  // start blank — user fills in new key if needed
        setEvolutionConfigSource(data.source || '');
      }
    } catch { /* silent */ }
  }, []);

  // Save updated Evolution API config to DB
  const saveEvolutionConfig = useCallback(async () => {
    const actor=settingsActorRef.current;
    if (!evolutionApiUrl.trim()) return;
    setSavingEvolutionConfig(true);
    setEvolutionConfigResult(null);
    try {
      const res = await settingsFetch('/api/whatsapp?action=saveEvolutionConfig', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          apiUrl: evolutionApiUrl.trim(),
          ...(evolutionApiKey.trim() && { apiKey: evolutionApiKey.trim() })
        })
      });
      const data = await res.json();
      if(actor!==settingsActorRef.current)return;
      if (data.success) {
        setEvolutionApiKey('');
        setEvolutionConfigResult('✓ Saved. Click Auto-Configure Webhook to reconnect.');
        setEvolutionConfigSource('database');
      } else {
        setEvolutionConfigResult(`✗ ${data.error}`);
      }
    } catch (err: any) {
      if(actor!==settingsActorRef.current)return;
      setEvolutionConfigResult('✗ Configuration save was not confirmed.');
    }
    setSavingEvolutionConfig(false);
    setTimeout(() => {if(actor===settingsActorRef.current)setEvolutionConfigResult(null);}, 8000);
  }, [evolutionApiUrl, evolutionApiKey]);

  // Load chats from backend API (database-backed, Evolution API)
  const loadChats = useCallback(async () => {
    setSyncing(true);
    try {
      // Use syncHistory if enabled to get full chat history with last messages
      const action = messageHistoryEnabled ? 'syncHistory' : 'chats';
      // Prefer DB-backed chats endpoint
      const r = await fetch(`/api/whatsapp?action=chatsFromDb`);
      let data = await r.json();

      // Fallback to provider if DB not available or empty
      if (!data?.success || !data?.chats || data.chats.length === 0) {
        const rp = await fetch(`/api/whatsapp?action=${action}`);
        data = await rp.json();
      }

      if (data.success && data.chats && Array.isArray(data.chats) && data.chats.length > 0) {
        // STRICT check: Real data must have chats with actual names or phone numbers
        const MOCK_NAMES = ['Production Office', 'Sun Island CUG', 'Cindy-lue Miller', 'Aakeem Jones', 'Mr. Charles Williams'];
        const hasRealStructure = data.chats.some((chat: any) => {
          const name = chat.name || '';
          const id = chat.id || '';
          const isMockName = MOCK_NAMES.includes(name);
          // Real data: either has a proper name OR is a phone number with @c.us/@s.whatsapp.net/@g.us format
          const hasProperName = name.length > 0 && !isMockName && (
            !name.includes('@') ||
            name.includes('@c.us') ||
            name.includes('@s.whatsapp.net') ||
            name.includes('@g.us')
          );
          return id && hasProperName;
        });

        if (hasRealStructure || data.synced) {
          // Store messages cache if synced
          if (data.messages && typeof data.messages === 'object') {
            chatMessagesCache.current = data.messages;
          }

          const formatted: Chat[] = data.chats.slice(0, 500).map((chat: any) => {
            const rawId: string = chat.id || '';
            const isLid = rawId.includes('@lid');
            const isGroup = rawId.includes('@g.us');
            const rawName: string = chat.name || '';
            const isNumericOnly = /^\d+$/.test(rawName.trim());
            // Extract phone from chat ID (before @suffix) for fallback
            const phoneFromId = rawId.includes('@') ? rawId.split('@')[0] : rawId;
            const displayName = rawName && !isNumericOnly
              ? rawName
              : isGroup ? 'Group Chat' : phoneFromId; // show phone instead of "Unknown contact"
            return ({
            id: rawId,
            name: displayName,
            lastMessage: friendlyLastMessage(chat.lastMessage || ''),
            // Format timestamp from either unix seconds or ISO string
            timestamp: chat.rawTimestamp
              ? formatChatTimestamp(chat.rawTimestamp)
              : chat.timestamp
                ? formatChatTimestamp(chat.timestamp)  // handles ISO string now
                : '',
            rawTimestamp: chat.rawTimestamp || 0,
            unread: chat.unread || 0,
            assignedTo: chat.assignedTo || 'Unassigned',
          assignedToUserId: chat.assignedToUserId,
            // @lid = WhatsApp linked device ID (not a phone number) — show blank
            // @s.whatsapp.net = real phone number — extract digits before @
            phone: chat.id?.includes('@lid') ? '' : (chat.phone || chat.id?.split('@')[0] || ''),
            status: (chat.status || 'active') as 'active' | 'resolved' | 'pending'
          });});
          setChats(formatted.map(chat => ({ ...chat, unreadKnown: false })));
          void refreshUnread(formatted.map(chat => chat.id));
          setHasRealData(true);

          if (data.synced) {
            // history synced marker
          }
        } else {
          console.log('No real chat structure, showing empty');
          setChats([]);
          setHasRealData(false);
        }
      } else {
        setChats([]);
        setHasRealData(false);
      }
    } catch (error) {
      console.error('Error loading chats:', error);
      setChats([]);
      setHasRealData(false);
    }
    setSyncing(false);
  }, [messageHistoryEnabled, refreshUnread]);

  // Load messages for a chat via backend API
  const loadMessages = useCallback(async (chatId: string, fresh=false) => {
    const sequence = ++messageLoadSequence.current;
    const shouldScroll=!fresh||!messagesViewportRef.current||messagesViewportRef.current.scrollHeight-messagesViewportRef.current.clientHeight-messagesViewportRef.current.scrollTop<80;
    if(!fresh){setLoading(true);setMessagesChatId(null);}
    try {
      if (!fresh && chatMessagesCache.current[chatId]) {
        setMessages(chatMessagesCache.current[chatId]);
        setMessagesChatId(chatId);
        lastMessageCountRef.current = chatMessagesCache.current[chatId].length;
        setLoading(false);
      if(shouldScroll)setTimeout(() => scrollMessagesToEnd(), 100);
        return;
      }

      const r = await fetch(`/api/whatsapp?action=messages&chatId=${encodeURIComponent(chatId)}`);
      const data = await r.json();

      if (sequence !== messageLoadSequence.current || selectedChatRef.current?.id !== chatId) return;
      if (data.success && data.messages && Array.isArray(data.messages) && data.messages.length > 0) {
        // API returns normalized DB records: { id, text, timestamp (unix secs), fromMe, type, mediaUrl }
        const formatted: Message[] = data.messages.map((msg: any) => ({
          id: msg.id,
          text: msg.text || '',
          timestamp: msg.timestamp || 0,
          fromMe: msg.fromMe === true,
          status: msg.status === 'read' || msg.status === 'delivered' || msg.status === 'sent' ? msg.status : 'unknown',
          storageId: msg.storageId,
          type: msg.type || 'text',
          mediaUrl: msg.mediaUrl || undefined,
          ...attachmentMetadata({...msg,body:msg.text})
        }));

        setMessages(formatted);
        setMessagesChatId(chatId);
        lastMessageCountRef.current = formatted.length;
        chatMessagesCache.current[chatId] = formatted;
      } else {
        setMessages([]);
      }
    } catch (error) {
      if (sequence !== messageLoadSequence.current) return;
      console.error('Error loading messages:', error);
      setMessages([]);
    }
    if (sequence !== messageLoadSequence.current) return;
    setLoading(false);
    if(shouldScroll)setTimeout(() => scrollMessagesToEnd(), 100);

    // Also load calls for this chat
    const loadCallsForChat = async () => {
      try {
        const callRes = await fetch(`/api/whatsapp?action=getCalls&chatId=${encodeURIComponent(chatId)}&limit=20`);
        const callData = await callRes.json();
        if (callData.success && callData.calls) {
          setCalls(callData.calls);
        }
      } catch (err) {
        console.error('Error loading calls:', err);
      }
    };
    loadCallsForChat();
  }, []);

  useEffect(() => {
    if (!selectedChat || !validChatId(selectedChat.id) || messagesChatId !== selectedChat.id || loading || !pageVisible || unreadError) return;
    const ids = messages.filter(message => !message.fromMe && message.storageId).map(message => message.storageId!).slice(-1000);
    if (!ids.length) return;
    const chatId = selectedChat.id;
    const requestKey = chatId + ':' + ids.join(',');
    if (seenRequests.current.has(requestKey)) return;
    if (seenRequests.current.size >= 500) seenRequests.current.clear();
    seenRequests.current.add(requestKey);
    let cancelled = false;
    void (async () => {
      try {
        const response = await fetch('/api/whatsapp?action=inboxSeen', { method: 'POST', headers: { ...authHeaders(), 'Content-Type': 'application/json' }, body: JSON.stringify({ chatId, messageIds: ids }) });
        const result = await response.json();
        if (!response.ok || !result.success) throw new Error(result.error || 'Could not save CRM read state.');
        if (!cancelled) void refreshUnread(chats.map(chat => chat.id));
      } catch (error) {
        seenRequests.current.delete(requestKey);
        setUnreadError(error instanceof Error ? error.message : 'Could not save CRM read state.');
      }
    })();
    return () => { cancelled = true; };
  }, [selectedChat?.id, messagesChatId, messages, loading, pageVisible, unreadError, refreshUnread]);

  // Sync missed messages from Evolution API (catches webhooks that were missed)
  // Defined AFTER loadChats and loadMessages to avoid temporal dead zone (TDZ) error
  const syncNow = useCallback(async () => {
    setSyncing2(true);
    setSyncResult(null);
    try {
      const r = await fetch('/api/whatsapp?action=syncEvolutionMessages', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ limit: 30 }) // sync top 30 most recent chats
      });
      const data = await r.json();
      if (data.success) {
        setSyncResult(`✓ Synced ${data.count ?? 0} messages from ${data.chatsProcessed ?? 0} chats`);
        // Clear message cache and reload
        chatMessagesCache.current = {};
        await loadChats();
        if (selectedChatRef.current) {
          await loadMessages(selectedChatRef.current.id,true);
        }
      } else {
        // Provider unreachable or not configured — inbox is already current from DB, don't alarm user
        const isProviderUnavailable = !data.error ||
          data.error.includes('fetch failed') ||
          data.error.includes('not configured') ||
          data.error.includes('Evolution API') ||
          data.error.includes('ECONNREFUSED') ||
          data.error.includes('timeout');
        if (!isProviderUnavailable) {
          setSyncResult(`✗ Sync error: ${data.error}`);
        }
        // Always refresh from DB even when provider is down
        await loadChats();
      }
    } catch (err: any) {
      // Network error reaching our own API — log but don't alarm user
      console.warn('[syncNow] provider sync failed:', err.message);
      await loadChats();
    }
    setSyncing2(false);
    setTimeout(() => setSyncResult(null), 5000);
  }, [loadChats, loadMessages]);

  // Load all calls from all chats
  const loadAllCalls = useCallback(async () => {
    try {
      const res = await fetch('/api/whatsapp?action=getAllCalls&limit=500');
      const data = await res.json();
      if (data.success && data.calls) {
        setAllCalls(data.calls);
      }
    } catch (err) {
      console.error('Error loading all calls:', err);
    }
  }, []);

  // Auto-configure Evolution API webhook with all required events (including CALL)
  const autoConfigureWebhook = useCallback(async () => {
    const actor=settingsActorRef.current;
    setConfiguringWebhook(true);
    setWebhookConfigResult(null);
    try {
      const webhookUrl = `${window.location.origin}/api/whatsapp`;
      const res = await settingsFetch('/api/whatsapp?action=setWebhook', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ webhookUrl })
      });
      const data = await res.json();
      if(actor!==settingsActorRef.current)return;
      if (data.success) {
        setWebhookConfigResult('✓ Webhook configured! MESSAGES_UPSERT, CONNECTION_UPDATE, and CALL events are now enabled.');
        // Update webhookStatus so gap banner disappears
        setWebhookStatus(prev => ({ ...prev, configured: true, url: webhookUrl, lastMessageAt: new Date().toISOString() }));
        // Trigger a sync to pull any messages missed while webhook was down
        fetch('/api/whatsapp?action=syncEvolutionMessages', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ limit: 200 })
        }).catch(() => {});
      } else {
        setWebhookConfigResult(`✗ ${data.error || 'Failed to configure webhook'}`);
      }
    } catch (err: any) {
      if(actor!==settingsActorRef.current)return;
      setWebhookConfigResult('✗ Webhook configuration was not confirmed.');
    }
    setConfiguringWebhook(false);
    setTimeout(() => {if(actor===settingsActorRef.current)setWebhookConfigResult(null);}, 8000);
  }, []);

  // Pull more message history for the current chat from Evolution API
  const loadMoreHistory = useCallback(async (chatId: string) => {
    if (!chatId || loadingMoreHistory) return;
    setLoadingMoreHistory(true);
    setMoreHistoryResult(null);
    try {
      const r = await fetch('/api/whatsapp?action=syncEvolutionMessages', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chatId, limit: 500 })
      });
      const data = await r.json();
      if (data.success) {
        const msg = data.count > 0
          ? `✓ Pulled ${data.count} messages for this chat`
          : `✓ Already up to date — no new messages found`;
        setMoreHistoryResult(msg);
        setSyncResult(msg); // also show in the always-visible sidebar toast
        // Bust the cache and reload messages
        delete chatMessagesCache.current[chatId];
        await loadMessages(chatId);
      } else {
        // Provider unavailable — show a clear, non-technical message
        const isProviderDown = !data.error ||
          data.error.includes('fetch failed') ||
          data.error.includes('not configured') ||
          data.error.includes('Evolution API') ||
          data.error.includes('ECONNREFUSED');
        const msg = isProviderDown
          ? `✗ Provider unreachable — showing messages saved in database`
          : `✗ ${data.error || 'Failed to pull history'}`;
        setMoreHistoryResult(msg);
        setSyncResult(msg);
      }
    } catch (err) {
      const msg = '✗ Unable to reach provider — showing saved messages';
      setMoreHistoryResult(msg);
      setSyncResult(msg);
    }
    setLoadingMoreHistory(false);
    // Clear the result label after 5 seconds
    setTimeout(() => { setMoreHistoryResult(null); setSyncResult(null); }, 5000);
  }, [loadingMoreHistory, loadMessages]);

  // Send message via backend API
  const sendMessage = async () => {
    if (!replyText.trim() || !selectedChat) return;
    setSending(true);
    const text = replyText;
    const quotedMsg = replyingTo;
    setReplyText('');
    setReplyingTo(null);

    const newMsg: Message = {
      id: Date.now().toString(),
      text,
      timestamp: Math.floor(Date.now() / 1000),
      fromMe: true,
      status: 'sent',
      type: 'text',
      ...(quotedMsg ? { quotedText: quotedMsg.text || '[media]', quotedAuthor: quotedMsg.fromMe ? 'You' : selectedChat.name } : {})
    } as any;
    setMessages(prev => [...prev, newMsg]);

    try {
      const r = await fetch('/api/whatsapp?action=send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chatId: selectedChat.id,
          message: text,
          userId: state.user?.id,
          contactId: selectedChat.contactId || null,
          ...(quotedMsg ? { quotedMessageId: quotedMsg.id, quotedText: quotedMsg.text } : {})
        })
      });
      const data = await r.json();

      if (data.success) {
        setMessages(prev => prev.map(m => m.id === newMsg.id ? { ...m, status: 'delivered' } : m));

        // Update chat's last message in the list
        setChats(prev => prev.map(c =>
          c.id === selectedChat.id
            ? { ...c, lastMessage: text.slice(0, 50), timestamp: newMsg.timestamp }
            : c
        ));

        // Log as WhatsApp activity (NOT a call)
        addCall({
          repId: user?.id || 'rep1',
          contactId: '',
          contactName: selectedChat.name,
          contactPhone: selectedChat.phone,
          type: 'WhatsApp',
          duration: 0,
          notes: `Sent: ${text.slice(0, 100)}`,
          source: 'WhatsApp',
          outcome: 'Message Sent'
        } as any);
      }
    } catch {
      // Message still shows locally
    }
    setSending(false);
    setTimeout(() => scrollMessagesToEnd(), 100);
  };

  // Send new message to a new contact
  const sendNewMessage = async () => {
    console.log('[sendNewMessage] START - phone:', newMessagePhone, 'text:', newMessageText);

    if (!newMessagePhone.trim() || !newMessageText.trim()) {
      console.log('[sendNewMessage] VALIDATION FAILED - phone empty or text empty');
      return;
    }

    console.log('[sendNewMessage] Validation passed, formatting phone...');

    // Format phone number — strip non-digits, add Jamaica country code if needed
    let phone = newMessagePhone.replace(/\D/g, '');
    console.log('[sendNewMessage] After strip non-digits:', phone);

    // Jamaica numbers are 10 digits starting with 876 — prepend country code 1
    if (phone.length === 10 && phone.startsWith('876')) {
      phone = `1${phone}`;
      console.log('[sendNewMessage] Applied 10-digit rule:', phone);
    }
    // 7-digit local number — prepend 1876
    if (phone.length === 7) {
      phone = `1876${phone}`;
      console.log('[sendNewMessage] Applied 7-digit rule:', phone);
    }
    phone = `${phone}@c.us`;
    console.log('[sendNewMessage] Final formatted phone:', phone);

    setSendingNew(true);
    console.log('[sendNewMessage] Set sending state to true');

    try {
      console.log('[sendNewMessage] About to fetch /api/whatsapp?action=send');
      const r = await fetch('/api/whatsapp?action=send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chatId: phone, message: newMessageText })
      });
      console.log('[sendNewMessage] Fetch completed, status:', r.status);

      const data = await r.json();
      console.log('[sendNewMessage] Response data:', data);

      if (data.success) {
        console.log('[sendNewMessage] SUCCESS - closing dialog and refreshing chats');
        setShowNewMessage(false);
        setNewMessagePhone('');
        setNewMessageText('');
        // Refresh chat list from Green API so the new conversation appears correctly
        await loadChats();

        // Log as WhatsApp activity (NOT a call)
        addCall({
          repId: user?.id || 'rep1',
          contactId: '',
          contactName: newMessagePhone,
          contactPhone: newMessagePhone.replace(/\D/g, ''),
          type: 'WhatsApp',
          duration: 0,
          notes: `Sent: ${newMessageText.slice(0, 100)}`,
          source: 'WhatsApp',
          outcome: 'Message Sent'
        } as any);
      } else {
        console.log('[sendNewMessage] FAILURE - data.error:', data.error);
        alert('Failed to send message: ' + (data.error || 'Unknown error'));
      }
    } catch (error) {
      console.error('[sendNewMessage] CATCH ERROR:', error);
      alert('Failed to send message: ' + String(error));
    }
    setSendingNew(false);
    console.log('[sendNewMessage] END - set sending state to false');
  };

  // Persist chat status change to DB so it survives refresh
  const updateChatStatus = async (chatId: string, status: 'active' | 'resolved' | 'pending', assignedTo?: string, assignedToUserId?: string) => {
    try {
      await fetch('/api/whatsapp?action=updateChatStatus', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chatId, status, assignedTo, assignedToUserId })
      });
    } catch (err) {
      console.error('[updateChatStatus] failed:', err);
    }
  };

  // Initiate a call — opens native phone dialer since WhatsApp API doesn't support outbound calls
  const initiateCall = async (chatId: string, isVideo?: boolean) => {
    // Extract phone number from chatId (e.g. "18765551234@s.whatsapp.net" → "18765551234")
    const phone = chatId.replace(/@[a-z.]+$/, '');

    // Show calling overlay for UX, then open phone dialer
    setCallingChatId(chatId);
    setCallTimer(0);

    // Start timer
    if (callTimerRef.current) clearInterval(callTimerRef.current);
    callTimerRef.current = setInterval(() => {
      setCallTimer(prev => prev + 1);
    }, 1000);

    // Open phone dialer — works on mobile and some desktop setups
    if (phone) {
      window.open(`tel:+${phone}`, '_self');
    }
  };

  // End the current call
  const endCall = () => {
    if (callTimerRef.current) {
      clearInterval(callTimerRef.current);
      callTimerRef.current = null;
    }
    setCallingChatId(null);
    setCallTimer(0);
  };

  // Mock helpers removed to reduce unused-symbol noise

  // Keep ref in sync so real-time callback can read it without stale closure
  useEffect(() => {
    selectedChatRef.current = selectedChat;
  }, [selectedChat]);

  // Supabase real-time subscription — receive new messages instantly without polling
  useEffect(() => {
    if (!supabase || typeof (supabase as any).channel !== 'function') return;

    const channel = (supabase as any)
      .channel('whatsapp-live')
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'whatsapp_messages' }, (payload: any) => {
        const msg = payload.new;
        if (!msg) return;

        const ts = msg.created_at ? new Date(msg.created_at) : new Date();
        const rawTs = Math.floor(ts.getTime() / 1000);
        const formattedMsg: Message = {
          id: msg.provider_message_id || msg.id,
          text: msg.body || '',
          timestamp: String(rawTs),
          fromMe: msg.direction === 'outbound',
          status: 'unknown',
          storageId: msg.provider === 'evolution' ? msg.id : undefined,
          type: msg.message_type || msg.type || 'text',
          mediaUrl: msg.media_url || undefined
        };

        const isOpenChat = selectedChatRef.current?.id === msg.chat_id;

        // Append to visible conversation
        // - Skip if same provider_message_id already exists (exact dup)
        // - Replace optimistic message (Date.now() id) if body+direction match
        if (isOpenChat) {
          setMessages(prev => {
            if (prev.some(m => m.id === formattedMsg.id)) return prev;
            // Replace matching optimistic message (sent from this session)
            const optimisticIdx = formattedMsg.fromMe
              ? prev.findIndex(m => m.text === formattedMsg.text && m.fromMe && m.status === 'sent')
              : -1;
            if (optimisticIdx !== -1) {
              const next = [...prev];
              next[optimisticIdx] = formattedMsg;
              return next;
            }
            return [...prev, formattedMsg];
          });
          setTimeout(() => scrollMessagesToEnd(), 100);
        }

        // Browser notification for inbound messages in background chats
        if (!isOpenChat && msg.direction === 'inbound' && 'Notification' in window && Notification.permission === 'granted') {
          const senderName = msg.sender_name || (msg.chat_id || '').replace('@c.us', '');
          new Notification(`WhatsApp: ${senderName}`, {
            body: (msg.body || '').slice(0, 100) || 'New message',
            icon: '/favicon.ico',
            tag: msg.chat_id
          });
        }

        // Update (or create) chat entry in the sidebar list, move it to top
        setChats(prev => {
          const existing = prev.find(c => c.id === msg.chat_id);
          const rawSnippet = (msg.body || '').slice(0, 80);
          const snippet = friendlyLastMessage(rawSnippet);
          const updatedChat: Chat = existing
            ? {
                ...existing,
                lastMessage: snippet,
                timestamp: formatChatTimestamp(rawTs),
                rawTimestamp: rawTs,
                unreadKnown: false
              }
            : {
                id: msg.chat_id,
                name: msg.sender_name || (msg.chat_id || '').replace('@c.us', '').replace('@s.whatsapp.net', ''),
                lastMessage: snippet,
                timestamp: formatChatTimestamp(rawTs),
                rawTimestamp: rawTs,
                unread: 0, unreadKnown: false,
                assignedTo: 'Unassigned',
                phone: (msg.chat_id || '').replace('@c.us', '').replace('@s.whatsapp.net', '').replace('@g.us', ''),
                status: 'active'
              };
          return [updatedChat, ...prev.filter(c => c.id !== msg.chat_id)];
        });
      })
      .subscribe();

    return () => { (supabase as any).removeChannel(channel); };
  }, []); // subscribe once on mount

  // Initial load
  useEffect(() => {
    checkStatus();
    checkWebhookStatus();
    loadChats();
    loadEvolutionConfig();
    // Silently sync contact names from Evolution API once on mount
    // so @lid JIDs resolve to real names on next chat load
    fetch('/api/whatsapp?action=syncContactNames', { method: 'POST',
      headers: { 'Content-Type': 'application/json' }, body: '{}' })
      .catch(() => {}); // fire-and-forget, non-blocking
  }, [checkStatus, checkWebhookStatus, loadChats, loadEvolutionConfig]);

  // Poll chat LIST every 30 seconds to surface new conversations (quiet — no cache clear)
  // New messages inside open chats arrive via Supabase real-time subscription, not polling
  useEffect(() => {
    const interval = setInterval(() => {
      loadChats(); // updates unread counts & new chat entries without clearing message cache
    }, 30000);
    return () => clearInterval(interval);
  }, [loadChats]);

  // Fire browser notifications when polling detects new unread messages.
  // Skips the initial load so the first render doesn't flood notifications.
  useEffect(() => {
    if (!initialChatLoadDoneRef.current) {
      if (chats.length > 0) {
        initialChatLoadDoneRef.current = true;
        prevChatsRef.current = chats;
      }
      return;
    }
    if (!('Notification' in window) || Notification.permission !== 'granted') {
      prevChatsRef.current = chats;
      return;
    }
    chats.forEach(chat => {
      const prev = prevChatsRef.current.find(c => c.id === chat.id);
      const isOpen = selectedChatRef.current?.id === chat.id;
      if (!isOpen && chat.unread > 0 && (!prev || chat.unread > prev.unread)) {
        new Notification(`WhatsApp: ${chat.name}`, {
          body: (chat.lastMessage || 'New message').slice(0, 100),
          icon: '/favicon.ico',
          tag: chat.id,
          requireInteraction: false,
        });
      }
    });
    prevChatsRef.current = chats;
  }, [chats]);

  useEffect(() => {
    if (selectedChat) loadMessages(selectedChat.id);
  }, [selectedChat, loadMessages]);

  // Load a single avatar (cached, no duplicate fetches)
  const loadAvatar = useCallback(async (chatId: string) => {
    if (fetchingAvatars.current.has(chatId)) return;
    fetchingAvatars.current.add(chatId);
    try {
      const r = await fetch(`/api/whatsapp?action=avatar&chatId=${encodeURIComponent(chatId)}`);
      const data = await r.json();
      if (data.available && data.url) {
        setAvatars(prev => ({ ...prev, [chatId]: data.url }));
      }
    } catch {}
  }, []);

  // Avatar loading disabled — Evolution API avatar endpoint not supported (returns 400)
  // Chats fall back to initials display which is already implemented

  // Request browser notification permission on mount
  useEffect(() => {
    if ('Notification' in window) {
      setNotifPermission(Notification.permission);
    }
  }, []);

  const requestNotifPermission = async () => {
    if (!('Notification' in window)) return;
    const perm = await Notification.requestPermission();
    setNotifPermission(perm);
  };

  const closeUnifiedSearch=useCallback((clear=false)=>{unifiedSequence.current++;unifiedRequest.current?.abort();setUnifiedSearchActive(false);setUnifiedSearchResults([]);setUnifiedSearching(false);if(clear){setUnifiedSearchQuery('');setSearchQuery('');}},[]);
  useEffect(()=>{const outside=(event:PointerEvent)=>{if(unifiedSearchRef.current&&!unifiedSearchRef.current.contains(event.target as Node))closeUnifiedSearch();};document.addEventListener('pointerdown',outside);return()=>document.removeEventListener('pointerdown',outside);},[closeUnifiedSearch]);
  useEffect(()=>{
    const sequence=++messageSearchSequence.current,abort=new AbortController(),query=msgSearchQuery.trim();
    setMsgSearchResults([]);setSearchingMsgs(false);
    if(!showSearchPanel||query.length<2)return()=>abort.abort();
    const timer=setTimeout(async()=>{setSearchingMsgs(true);try{const response=await fetch(`/api/whatsapp?action=searchMessages&q=${encodeURIComponent(query)}`,{signal:abort.signal});const data=await response.json();if(!abort.signal.aborted&&sequence===messageSearchSequence.current&&response.ok&&data.success)setMsgSearchResults(data.results||[]);}catch{}finally{if(!abort.signal.aborted&&sequence===messageSearchSequence.current)setSearchingMsgs(false);}},350);
    return()=>{clearTimeout(timer);abort.abort();messageSearchSequence.current++;};
  },[msgSearchQuery,showSearchPanel]);
  useEffect(()=>{
    const sequence=++unifiedSequence.current,abort=new AbortController(),query=unifiedSearchQuery.trim();unifiedRequest.current=abort;
    setUnifiedSearchResults([]);setUnifiedSearching(unifiedSearchActive&&activeTab==='inbox'&&query.length>=2);
    if(!unifiedSearchActive||activeTab!=='inbox'||query.length<2)return()=>abort.abort();
    const timer=setTimeout(async()=>{setUnifiedSearching(true);try{const response=await fetch(`/api/whatsapp?action=searchUnified&q=${encodeURIComponent(query)}&limit=30`,{signal:abort.signal});const data=await response.json();if(!abort.signal.aborted&&sequence===unifiedSequence.current&&response.ok&&data.success)setUnifiedSearchResults(Array.isArray(data.results)?data.results.slice(0,30):[]);}catch{}finally{if(!abort.signal.aborted&&sequence===unifiedSequence.current)setUnifiedSearching(false);}},300);
    return()=>{clearTimeout(timer);abort.abort();unifiedSequence.current++;};
  },[unifiedSearchQuery,unifiedSearchActive,activeTab]);
  // Toggle chat selection for bulk actions — entering selection mode automatically
  const toggleChatSelection = (chatId: string, e: React.MouseEvent) => {
    e.stopPropagation();
    if (!selectionMode) setSelectionMode(true);
    const newSelection = new Set(selectedChatIds);
    if (newSelection.has(chatId)) {
      newSelection.delete(chatId);
    } else {
      newSelection.add(chatId);
    }
    setSelectedChatIds(newSelection);
  };

  // Select all visible chats
  const selectAllChats = () => {
    if (selectedChatIds.size === filteredChats.length) {
      setSelectedChatIds(new Set());
    } else {
      setSelectedChatIds(new Set(filteredChats.map(c => c.id)));
    }
  };

  // Exit selection mode and clear selection
  const exitSelectionMode = () => {
    setSelectionMode(false);
    setSelectedChatIds(new Set());
  };

  // Long-press to enter selection mode
  const handleLongPressStart = (chatId: string) => {
    longPressTimer.current = setTimeout(() => {
      setSelectionMode(true);
      setSelectedChatIds(new Set([chatId]));
    }, 500);
  };
  const handleLongPressEnd = () => {
    if (longPressTimer.current) clearTimeout(longPressTimer.current);
  };

  // Bulk update chats (resolve, assign, etc.)
  const bulkUpdateChats = async (updates: { status?: string; assignedTo?: string }) => {
    if (selectedChatIds.size === 0) return;
    setBulkActionInProgress(true);

    try {
      const res = await fetch('/api/whatsapp?action=bulkUpdateChats', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chatIds: Array.from(selectedChatIds),
          ...updates
        })
      });

      const data = await res.json();
      if (data.success) {
        // Update local state
        setChats(prev => prev.map(chat => {
          if (selectedChatIds.has(chat.id)) {
            return {
              ...chat,
              ...(updates.status && { status: updates.status as 'active' | 'resolved' | 'pending' }),
              ...(updates.assignedTo && { assignedTo: updates.assignedTo })
            };
          }
          return chat;
        }));
        setSelectedChatIds(new Set());
        alert(`✅ Updated ${selectedChatIds.size} chats`);
      } else {
        alert(`❌ Error: ${data.error}`);
      }
    } catch (err) {
      console.error('Bulk update error:', err);
      alert('❌ Network error');
    }

    setBulkActionInProgress(false);
  };

  // Handle unified search result selection
  const selectUnifiedResult = (result: any) => {
    closeUnifiedSearch(true);
    if (result.type === 'chat') {
      const chat = chats.find(c => c.id === result.id);
      if (chat) {
        setSelectedChat(chat);
      } else {
        // Fallback: construct chat from search result when IDs don't match in memory
        setSelectedChat({
          id: result.id,
          name: result.name || result.id,
          lastMessage: '',
          timestamp: '',
          rawTimestamp: 0,
          unread: 0,
          assignedTo: result.assignedTo || 'Unassigned',
          phone: result.phone || result.id.replace(/@[a-z.]+$/, ''),
          status: (result.status || 'active') as 'active' | 'resolved' | 'pending'
        });
      }
    } else if (result.type === 'message') {
      const chat = chats.find(c => c.id === result.chatId);
      if (chat) {
        setSelectedChat(chat);
      } else {
        setSelectedChat({
          id: result.chatId,
          name: result.chatName || result.chatId,
          lastMessage: result.text || '',
          timestamp: '',
          rawTimestamp: 0,
          unread: 0,
          assignedTo: 'Unassigned',
          phone: result.chatId.replace(/@[a-z.]+$/, ''),
          status: 'active' as 'active' | 'resolved' | 'pending'
        });
      }
    }
  };

  // Forward a message to a chosen chat
  const forwardMessage = async (targetChatId: string) => {
    if (!forwardMsg) return;
    setForwardingTo(targetChatId);
    try {
      await fetch('/api/whatsapp?action=send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chatId: targetChatId, message: forwardMsg.text || '' })
      });
      setForwardMsg(null);
    } catch {}
    setForwardingTo(null);
  };

  // Send emoji reaction to a message
  const sendReaction = async (msgId: string, fromMe: boolean, emoji: string) => {
    if (!selectedChat) return;
    setEmojiPickerMsgId(null);
    setMsgReactions(prev => ({ ...prev, [msgId]: emoji }));
    try {
      await fetch('/api/whatsapp?action=sendReaction', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chatId: selectedChat.id, messageId: msgId, fromMe, reaction: emoji })
      });
    } catch {}
  };

  const chooseAttachment=(file:File|null)=>{if(sendingFile)return;attachmentActor.current=file?getAccessToken():null;attachmentRef.current=file;setAttachFile(file);setAttachmentChatId(selectedChatRef.current?.id||null);setAttachCaption('');setAttachmentError('');setAttachmentUncertain(false);};
  const revokeAttachmentPreviews=useCallback(()=>{for(const url of attachmentPreviewUrls.current)URL.revokeObjectURL(url);attachmentPreviewUrls.current.clear();},[]);
  const mediaActor=getAccessToken();
  useEffect(()=>{
    if(attachmentActor.current===null||attachmentActor.current===mediaActor)return;
    attachmentActor.current=null;attachmentRef.current=null;
    if(attachmentReader.current?.readyState===1)attachmentReader.current.abort();
    if(attachmentRequest.current)setAttachmentUncertain(true);
    setAttachFile(null);setAttachCaption('');setAttachmentChatId(null);setAttachmentError('');
    // An in-flight request is never reissued; its late response cannot paint another actor's chat.
  },[mediaActor]);
  useEffect(()=>()=>{revokeAttachmentPreviews();},[mediaActor,revokeAttachmentPreviews]);
  useEffect(()=>{const priorChat=selectedChat?.id;return()=>{if(attachmentReader.current?.readyState===1)attachmentReader.current.abort();revokeAttachmentPreviews();if(priorChat&&chatMessagesCache.current[priorChat])chatMessagesCache.current[priorChat]=chatMessagesCache.current[priorChat].map(message=>message.mediaUrl?.startsWith('blob:')?{...message,mediaUrl:undefined}:message);};},[selectedChat?.id,revokeAttachmentPreviews]);
  useEffect(()=>()=>{if(attachmentReader.current?.readyState===1)attachmentReader.current.abort();attachmentRequest.current?.abort();revokeAttachmentPreviews();},[revokeAttachmentPreviews]);
  const sendAttachment=async()=>{
    const file=attachFile,chat=selectedChat,caption=attachCaption,actorToken=getAccessToken();
    if(!file||!chat||attachmentChatId!==chat.id||sendingFile||attachmentUncertain)return;
    // Bind the private draft at selection time, not at dispatch: a new session cannot adopt it.
    if(!actorToken||attachmentActor.current!==actorToken){attachmentActor.current=null;attachmentRef.current=null;setAttachFile(null);setAttachCaption('');setAttachmentChatId(null);return;}
    if(file.size>MAX_ATTACHMENT_BYTES){setAttachmentError('File too large. Maximum attachment size is 3 MB (3 MiB).');return;}
    if(file.name.length>254||caption.length>500){setAttachmentError('Use a filename under 255 characters and a caption up to 500 characters.');return;}
    setSendingFile(true);setAttachmentError('');let httpStarted=false,knownRejected=false;const abort=new AbortController();attachmentRequest.current=abort;
    try{
      const dataUrl=await new Promise<string>((resolve,reject)=>{const reader=new FileReader();attachmentReader.current=reader;reader.onload=()=>typeof reader.result==='string'?resolve(reader.result):reject(new Error('Unable to read file'));reader.onerror=()=>reject(new Error('Unable to read file'));reader.onabort=()=>reject(new Error('File reading cancelled'));reader.readAsDataURL(file);});
      if(selectedChatRef.current?.id!==chat.id||attachmentRef.current!==file||abort.signal.aborted||getAccessToken()!==actorToken)return;
      const base64=dataUrl.split(',')[1];if(!base64)throw new Error('Unable to read file');
      const payload=JSON.stringify({chatId:chat.id,fileBase64:base64,fileName:file.name,mimeType:file.type||'application/octet-stream',caption});
      if(new TextEncoder().encode(payload).byteLength>MAX_ATTACHMENT_PAYLOAD_BYTES)throw new Error('Encoded attachment exceeds the supported request size');
      httpStarted=true;const response=await fetch('/api/whatsapp?action=sendFile',{method:'POST',headers:{'Content-Type':'application/json',...authHeaders()},body:payload,signal:abort.signal});knownRejected=[400,401,403,413,415].includes(response.status);const result=await response.json();
      if(abort.signal.aborted)return;if(getAccessToken()!==actorToken){if(httpStarted&&selectedChatRef.current?.id===chat.id&&attachmentRef.current===file){setAttachmentUncertain(true);setAttachmentError('Upload outcome is unknown. Check this conversation before choosing the file again; do not resend automatically.');}return;}
      if(!response.ok||!result.success)throw new Error('Upload not confirmed');
      if(attachmentRef.current!==file)return;
      if(selectedChatRef.current?.id===chat.id){const preview=URL.createObjectURL(file);attachmentPreviewUrls.current.add(preview);const message:Message={id:result.messageId||String(Date.now()),text:caption||'',timestamp:String(Math.floor(Date.now()/1000)),fromMe:true,status:'sent',type:['image/png','image/jpeg','image/webp','image/gif'].includes(file.type)?'imageMessage':'documentMessage',mediaUrl:preview,fileName:file.name,mimeType:file.type||'application/octet-stream',fileSize:file.size};setMessages(current=>[...current,message]);chatMessagesCache.current[chat.id]=[...(chatMessagesCache.current[chat.id]||[]),message];setTimeout(scrollMessagesToEnd,100);}
      setAttachFile(null);attachmentRef.current=null;setAttachCaption('');setAttachmentError('');
    }catch{
      if(abort.signal.aborted)return;if(getAccessToken()!==actorToken){if(httpStarted&&selectedChatRef.current?.id===chat.id&&attachmentRef.current===file){setAttachmentUncertain(true);setAttachmentError('Upload outcome is unknown. Check this conversation before choosing the file again; do not resend automatically.');}return;}
      if(httpStarted&&!knownRejected){setAttachmentUncertain(true);setAttachmentError('Upload outcome is unknown. Check this conversation before choosing the file again; do not resend automatically.');}
      else if(selectedChatRef.current?.id===chat.id)setAttachmentError(httpStarted?'File was not accepted. Your attachment and caption are preserved.':'File could not be read or is too large to send. Your attachment and caption are preserved.');
    }finally{if(attachmentRequest.current===abort){attachmentRequest.current=null;setSendingFile(false);}}
  };
  // (messageCount/loadingCount removed — Green API quota tracking no longer needed)

  const timeline=useMemo(()=>{
    const time=(value:any)=>{const n=Number(value);return Number.isFinite(n)&&n>0?(n<1e12?n*1000:n):(Date.parse(value)||0);};
    return [...messages.map(message=>({...message,_type:'message'})),...calls.map(call=>({...call,_type:'call'}))].sort((a,b)=>time(a.timestamp)-time(b.timestamp));
  },[messages,calls]);
  const filteredChats = chats.filter(c => {
    if(!phoneLabelControls.matches(c.id))return false;
    const isGroup = c.id.includes('@g.us');
    if (chatFilter === 'groups' && !isGroup) return false;
    if (chatFilter === 'individual' && isGroup) return false;
    // Show archived chats only in archive view; hide them in main inbox
    if (showArchived && (c as any).status !== 'archived') return false;
    if (!showArchived && (c as any).status === 'archived') return false;
    // Assignment filter
    if (assignmentFilter === 'mine' && c.assignedToUserId !== state.user?.id) return false;
    if (assignmentFilter === 'unassigned' && c.assignedToUserId != null) return false;
    if (!searchQuery) return true;
    const q = searchQuery.toLowerCase().replace(/\D/g, '');
    const nameMatch = c.name.toLowerCase().includes(searchQuery.toLowerCase());
    const phoneMatch = q.length > 0 && (c.phone || '').replace(/\D/g, '').includes(q);
    return nameMatch || phoneMatch;
  });

  // Sync indeterminate state on the select-all checkbox (must be after filteredChats)
  useEffect(() => {
    if (selectAllRef.current) {
      const all = filteredChats.length > 0 && selectedChatIds.size === filteredChats.length;
      const some = selectedChatIds.size > 0 && selectedChatIds.size < filteredChats.length;
      selectAllRef.current.checked = all;
      selectAllRef.current.indeterminate = some;
    }
  }, [selectedChatIds, filteredChats]);

  const selectedUnread = chats.find(chat => chat.id === selectedChat?.id);
  const totalUnread = chats.reduce((sum, c) => sum + (c.unreadKnown ? c.unread : 0), 0);
  const totalChats = chats.length;
  const activeChats = chats.filter(c => c.status === 'active').length;
  const resolvedChats = chats.filter(c => c.status === 'resolved').length;

  // Filter calls by selected filter + search
  const filteredCalls = allCalls.filter(call => {
    const today = new Date().toDateString();
    const callDate = new Date(call.timestamp).toDateString();
    const isToday = callDate === today;
    const isMine = call.assignedTo === state.user?.name || call.assignedTo === (state.user?.email?.split('@')[0]);

    if (callFilter === 'mine' && !isMine) return false;
    if (callFilter === 'missed' && call.status !== 'missed') return false;
    if (callFilter === 'today' && !isToday) return false;

    if (callSearch.trim()) {
      const q = callSearch.trim().toLowerCase();
      return (call.contactName || '').toLowerCase().includes(q) ||
             (call.company || '').toLowerCase().includes(q) ||
             (call.chatId || '').includes(q);
    }
    return true;
  });

  // Calculate call metrics (from filtered calls)
  const totalCalls = filteredCalls.length;
  const missedCalls = filteredCalls.filter(c => c.status === 'missed').length;
  const missedCallRate = totalCalls > 0 ? Math.round((missedCalls / totalCalls) * 100) : 0;
  const totalDuration = filteredCalls.reduce((sum, c) => sum + (c.duration || 0), 0);
  const avgCallDuration = totalCalls > 0 ? Math.round(totalDuration / totalCalls) : 0;
  const todaysCalls = filteredCalls.filter(c => new Date(c.timestamp).toDateString() === new Date().toDateString());
  const todaysMissedCalls = todaysCalls.filter(c => c.status === 'missed').length;

  // Determine if using real or mock data
  const isUsingRealData = hasRealData && connected === true;

  return (
    <div data-testid="whatsapp-page" className="[color-scheme:dark] flex-1 min-h-0 flex flex-col gap-3 p-2 sm:p-4">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 shrink-0">
        <div>
          <h1 className="text-2xl font-bold text-white flex items-center gap-2">
            <MessageCircle className="w-7 h-7 text-green-400" />
            WhatsApp Business
          </h1>
          <p className="text-gray-400 text-sm mt-1">
            DHD Sales Inbox — Shared team number
            {isUsingRealData && <span className="ml-2 text-green-400">(Live Data)</span>}
            {!isUsingRealData && connected && <span className="ml-2 text-amber-400">(Using Mock Data - Check Setup)</span>}
          </p>
        </div>
        <div className="flex items-center gap-3">
          <div className={`flex items-center gap-2 px-3 py-1.5 rounded-full text-sm font-medium ${
            connected === true ? 'bg-green-500/20 text-green-400' :
            connected === false ? 'bg-red-500/20 text-red-400' :
            'bg-gray-500/20 text-gray-400'
          }`}>
            {connected === true ? <Wifi className="w-4 h-4" /> :
             connected === false ? <WifiOff className="w-4 h-4" /> :
             <AlertCircle className="w-4 h-4" />}
            {connected === true ? 'Connected' : connected === false ? 'Disconnected' : 'Checking...'}
          </div>
          <button
            onClick={() => { checkStatus(); checkWebhookStatus(); loadChats(); syncNow(); }}
            disabled={syncing || syncing2}
            className="flex items-center gap-2 px-4 py-2 bg-green-600 hover:bg-green-700 disabled:opacity-60 text-white rounded-lg text-sm font-medium transition-colors"
            title="Refresh from database + pull latest from Evolution API"
          >
            <RefreshCw className={`w-4 h-4 ${(syncing || syncing2) ? 'animate-spin' : ''}`} />
            {syncing2 ? 'Syncing...' : 'Refresh'}
          </button>
          <button
            onClick={() => setShowNewMessage(true)}
            className="flex items-center gap-2 px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-sm font-medium transition-colors"
          >
            <Plus className="w-4 h-4" />
            New Message
          </button>
        </div>
      </div>

      {/* New Message Modal */}
      {showNewMessage && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50">
          <div className="bg-gray-800 rounded-xl p-6 w-full max-w-md border border-gray-700">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-white font-semibold text-lg">New WhatsApp Message</h3>
              <button onClick={() => setShowNewMessage(false)} className="text-gray-400 hover:text-white">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="space-y-4">
              <div>
                <label className="text-gray-400 text-sm mb-1 block">Phone Number</label>
                <input
                  type="text"
                  value={newMessagePhone}
                  onChange={(e) => setNewMessagePhone(e.target.value)}
                  placeholder="8761234567 or 18761234567"
                  className="w-full px-4 py-2 bg-gray-700 border border-gray-600 rounded-lg text-white placeholder-gray-500 focus:outline-none focus:border-green-500"
                />
              </div>
              <div>
                <label className="text-gray-400 text-sm mb-1 block">Message</label>
                <textarea
                  value={newMessageText}
                  onChange={(e) => setNewMessageText(e.target.value)}
                  placeholder="Type your message..."
                  rows={4}
                  className="w-full px-4 py-2 bg-gray-700 border border-gray-600 rounded-lg text-white placeholder-gray-500 focus:outline-none focus:border-green-500 resize-none"
                />
              </div>
              <div className="flex gap-3">
                <button
                  onClick={() => setShowNewMessage(false)}
                  className="flex-1 px-4 py-2 bg-gray-700 hover:bg-gray-600 text-white rounded-lg text-sm font-medium transition-colors"
                >
                  Cancel
                </button>
                <button
                  onClick={sendNewMessage}
                  disabled={!newMessagePhone.trim() || !newMessageText.trim() || sendingNew}
                  className="flex-1 px-4 py-2 bg-green-600 hover:bg-green-700 disabled:opacity-50 text-white rounded-lg text-sm font-medium transition-colors flex items-center justify-center gap-2"
                >
                  {sendingNew ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                  Send
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Tabs */}
      <div className="flex gap-1 shrink-0 bg-gray-800/40 rounded-xl p-1">
        {(['inbox', 'calls', 'stats', 'setup'] as const).map(tab => (
          <button
            key={tab}
            onClick={() => {
              setActiveTab(tab);
              if (tab === 'calls' || tab === 'stats') loadAllCalls();
            }}
            className={`flex-1 py-2 px-4 rounded-lg text-sm font-medium transition-all capitalize ${
              activeTab === tab ? 'bg-green-600 text-white' : 'text-gray-400 hover:text-white'
            }`}
          >
            {tab === 'inbox' && `Inbox${totalUnread > 0 ? ` (${unreadBadge(totalUnread)})` : ''}`}
            {tab === 'calls' && 'Calls'}
            {tab === 'stats' && 'Stats'}
            {tab === 'setup' && 'Setup'}
          </button>
        ))}
      </div>

      {/* Sync result toast */}
      {syncResult && (
        <div className={`mx-2 flex items-center gap-2 px-4 py-2 rounded-lg text-sm ${
          syncResult.startsWith('✓') ? 'bg-green-500/20 text-green-300 border border-green-500/30' : 'bg-red-500/20 text-red-300 border border-red-500/30'
        }`}>
          {syncResult}
        </div>
      )}

      {/* INBOX TAB */}
      {activeTab === 'inbox' && (
        <div className="flex-1 flex flex-col gap-3 min-h-0">
          {/* Disconnect banner */}
          {connected === false && (
            <div className="flex items-center gap-3 px-4 py-3 bg-red-500/20 border border-red-500/40 rounded-xl text-red-300 text-sm">
              <WifiOff className="w-4 h-4 flex-shrink-0" />
              <span className="flex-1"><strong>WhatsApp disconnected</strong> — check that your Evolution API instance is running and the business phone is linked. Messages sent to your number are not being received.{!canReconnect && ' Ask an owner or manager to reconnect it.'}</span>
              {canReconnect && (
                <button
                  type="button"
                  onClick={() => setShowReconnect(true)}
                  className="flex-shrink-0 min-h-[44px] px-4 bg-red-500 hover:bg-red-400 text-white text-sm font-semibold rounded-lg transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-red-200"
                >
                  Reconnect
                </button>
              )}
            </div>
          )}
          {/* Webhook gap banner — shown when no messages received in >2 hours */}
          {(() => {
            const last = webhookStatus?.lastMessageAt;
            if (!last) return null;
            const gapMs = Date.now() - new Date(last).getTime();
            if (gapMs < 2 * 60 * 60 * 1000) return null;
            const hours = Math.floor(gapMs / 3600000);
            return (
              <div className="flex items-center gap-3 px-4 py-3 bg-amber-500/20 border border-amber-500/40 rounded-xl text-amber-300 text-sm">
                <WifiOff className="w-4 h-4 flex-shrink-0 text-amber-400" />
                <span className="flex-1">
                  <strong>No messages received in {hours}h</strong> — the webhook may have disconnected when the server restarted, or WhatsApp is linked but no longer passing messages on.{!canReconnect && ' Ask an owner or manager to re-link it.'}
                </span>
                {canReconnect && (
                  <button
                    type="button"
                    onClick={() => { setRelinkMode(true); setShowReconnect(true); }}
                    className="flex-shrink-0 min-h-[44px] px-3 bg-amber-100 hover:bg-white text-black text-xs font-semibold rounded-lg transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-200"
                  >
                    Re-link phone
                  </button>
                )}
                <button
                  onClick={autoConfigureWebhook}
                  disabled={configuringWebhook}
                  className="flex-shrink-0 px-3 py-1.5 bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-black text-xs font-semibold rounded-lg transition-colors"
                >
                  {configuringWebhook ? '⟳ Refreshing…' : '⚡ Refresh webhook'}
                </button>
              </div>
            );
          })()}
          <div data-testid="whatsapp-workspace" className="flex-1 flex gap-3 min-h-0 min-w-0">
          {/* Chat List */}
          <div aria-label="Conversations" className={`${selectedChat?'hidden md:flex':'flex'} w-full md:w-80 shrink-0 min-h-0 flex-col bg-gray-800/40 rounded-xl border border-gray-700/50 overflow-hidden`}>
            <div ref={unifiedSearchRef} className="relative shrink-0 p-3 border-b border-gray-700/50 space-y-2" onBlur={event=>{if(!event.currentTarget.contains(event.relatedTarget as Node))closeUnifiedSearch();}} onKeyDown={event=>{if(event.key==='Escape'){event.preventDefault();closeUnifiedSearch();const input=event.currentTarget.querySelector('input');if(input&&document.activeElement!==input){suppressUnifiedFocus.current=true;input.focus();}}if(event.key==='ArrowDown'||event.key==='ArrowUp'){const items=Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[data-search-result]'));if(items.length){event.preventDefault();const index=items.indexOf(document.activeElement as HTMLButtonElement);items[index===-1?(event.key==='ArrowDown'?0:items.length-1):(index+(event.key==='ArrowDown'?1:-1)+items.length)%items.length]?.focus();}}}}>
              <div className="relative">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-500" />
                <input
                  type="text"
                  placeholder="Search chats, messages, contacts..."
                  aria-label="Search WhatsApp conversations"
                  aria-expanded={unifiedSearchActive&&unifiedSearchQuery.length>=2}
                  aria-controls="whatsapp-search-results"
                  maxLength={200}
                  value={unifiedSearchQuery}
                  onChange={e => {
                    unifiedSequence.current++;unifiedRequest.current?.abort();setUnifiedSearchResults([]);setUnifiedSearchActive(true);
                    setUnifiedSearchQuery(e.target.value);setSearchQuery(e.target.value);
                  }}
                  onFocus={() => {if(suppressUnifiedFocus.current){suppressUnifiedFocus.current=false;return;}setUnifiedSearchActive(true);}} onClick={()=>setUnifiedSearchActive(true)}
                  className="w-full pl-9 pr-3 py-2 bg-gray-700/50 border border-gray-600/50 rounded-lg text-sm text-white placeholder-gray-500 focus:outline-none focus:border-green-500"
                />
              </div>
              {/* Unified search results dropdown */}
              {unifiedSearchActive && unifiedSearchQuery.length >= 2 && (
                <div id="whatsapp-search-results" role="region" aria-label="WhatsApp search results" aria-busy={unifiedSearching} className="absolute left-3 right-3 top-14 bg-gray-800 border border-gray-700 rounded-lg shadow-lg z-20 max-h-[min(24rem,55dvh)] overflow-y-auto overflow-x-hidden overscroll-contain">
                  {unifiedSearching && (
                    <div className="p-3 text-gray-400 text-xs text-center">Searching...</div>
                  )}
                  {!unifiedSearching && unifiedSearchResults.length === 0 && (
                    <div className="p-3 text-gray-500 text-xs text-center">No results found</div>
                  )}
                  {!unifiedSearching && unifiedSearchResults.length > 0 && (
                    <div className="space-y-0">
                      {/* Helper: avatar initials circle */}
                      {(() => {
                        const avatarColors = [
                          'from-green-500 to-emerald-600',
                          'from-blue-500 to-cyan-600',
                          'from-purple-500 to-violet-600',
                          'from-orange-500 to-amber-600',
                          'from-pink-500 to-rose-600',
                          'from-teal-500 to-cyan-600',
                        ];
                        const getColor = (name: string) => avatarColors[(name?.charCodeAt(0) || 0) % avatarColors.length];
                        const fmtTime = (ts: string | number | null) => {
                          if (!ts) return '';
                          const d = new Date(typeof ts === 'number' && ts < 1e12 ? ts * 1000 : ts);
                          const now = new Date();
                          const isToday = d.toDateString() === now.toDateString();
                          return isToday
                            ? d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
                            : d.toLocaleDateString([], { month: 'short', day: 'numeric' });
                        };

                        return (
                          <>
                            {/* ── Chats ── */}
                            {unifiedSearchResults.filter((r: any) => r.type === 'chat').length > 0 && (
                              <>
                                <div className="px-3 py-1.5 text-[10px] font-semibold text-gray-500 uppercase tracking-wider bg-gray-850/80 border-b border-gray-700/30">Chats</div>
                                {unifiedSearchResults.filter((r: any) => r.type === 'chat').map((r: any) => (
                                  <button
                                    key={r.id}
                                    data-search-result onClick={() => selectUnifiedResult(r)}
                                    className="w-full text-left px-3 py-2.5 hover:bg-gray-700/60 border-b border-gray-700/20 transition-colors flex items-center gap-3"
                                  >
                                    <div className={`w-10 h-10 rounded-full flex-shrink-0 bg-gradient-to-br ${getColor(r.name)} flex items-center justify-center text-white font-bold text-sm`}>
                                      {r.name?.charAt(0)?.toUpperCase() || '#'}
                                    </div>
                                    <div className="flex-1 min-w-0">
                                      <div className="flex items-center justify-between mb-0.5">
                                        <span className="text-white text-sm font-medium truncate">{r.name}</span>
                                        <span className="text-gray-500 text-[10px] flex-shrink-0 ml-2">{fmtTime(r.lastMessageAt)}</span>
                                      </div>
                                      <div className="flex items-center justify-between gap-1">
                                        <p className="text-gray-400 text-xs truncate">
                                          {r.lastMessageFromMe && <span className="text-gray-500">You: </span>}
                                          {r.lastMessage || r.phone}
                                        </p>
                                        <span className={`flex-shrink-0 text-[9px] px-1.5 py-0.5 rounded-full font-medium ${
                                          r.status === 'active' ? 'bg-green-500/20 text-green-400' :
                                          r.status === 'resolved' ? 'bg-gray-500/20 text-gray-400' :
                                          'bg-yellow-500/20 text-yellow-400'
                                        }`}>{r.status}</span>
                                      </div>
                                    </div>
                                  </button>
                                ))}
                              </>
                            )}

                            {/* ── Messages ── */}
                            {unifiedSearchResults.filter((r: any) => r.type === 'message').length > 0 && (
                              <>
                                <div className="px-3 py-1.5 text-[10px] font-semibold text-gray-500 uppercase tracking-wider bg-gray-850/80 border-b border-gray-700/30">Messages</div>
                                {unifiedSearchResults.filter((r: any) => r.type === 'message').slice(0, 5).map((r: any) => (
                                  <button
                                    key={r.id}
                                    data-search-result onClick={() => selectUnifiedResult(r)}
                                    className="w-full text-left px-3 py-2.5 hover:bg-gray-700/60 border-b border-gray-700/20 transition-colors flex items-center gap-3"
                                  >
                                    <div className={`w-10 h-10 rounded-full flex-shrink-0 bg-gradient-to-br ${getColor(r.chatName)} flex items-center justify-center text-white font-bold text-sm`}>
                                      {r.chatName?.charAt(0)?.toUpperCase() || '#'}
                                    </div>
                                    <div className="flex-1 min-w-0">
                                      <div className="flex items-center justify-between mb-0.5">
                                        <span className="text-gray-300 text-xs font-semibold truncate">{r.chatName}</span>
                                        <span className="text-gray-500 text-[10px] flex-shrink-0 ml-2">{fmtTime(r.timestamp)}</span>
                                      </div>
                                      <p className="text-gray-400 text-xs truncate">{r.text}</p>
                                    </div>
                                    {r.direction === 'inbound' && (
                                      <span className="flex-shrink-0 w-1.5 h-1.5 rounded-full bg-green-500 self-start mt-2" />
                                    )}
                                  </button>
                                ))}
                              </>
                            )}

                            {/* ── Contacts ── */}
                            {unifiedSearchResults.filter((r: any) => r.type === 'contact').length > 0 && (
                              <>
                                <div className="px-3 py-1.5 text-[10px] font-semibold text-gray-500 uppercase tracking-wider bg-gray-850/80 border-b border-gray-700/30">Contacts</div>
                                {unifiedSearchResults.filter((r: any) => r.type === 'contact').slice(0, 3).map((r: any) => (
                                  <button
                                    key={r.id}
                                    data-search-result onClick={() => selectUnifiedResult(r)}
                                    className="w-full text-left px-3 py-2.5 hover:bg-gray-700/60 border-b border-gray-700/20 transition-colors flex items-center gap-3"
                                  >
                                    <div className={`w-10 h-10 rounded-full flex-shrink-0 bg-gradient-to-br ${getColor(r.name)} flex items-center justify-center text-white font-bold text-sm`}>
                                      {r.name?.charAt(0)?.toUpperCase() || '?'}
                                    </div>
                                    <div className="flex-1 min-w-0">
                                      <p className="text-white text-sm font-medium truncate">{r.name}</p>
                                      <p className="text-gray-400 text-xs truncate">{r.company ? `${r.company} · ` : ''}{r.phone}</p>
                                    </div>
                                  </button>
                                ))}
                              </>
                            )}
                          </>
                        );
                      })()}
                    </div>
                  )}
                </div>
              )}
              {/* Click outside to close search */}
              {unifiedSearchActive && (
                <button
                  onClick={() => {
                    closeUnifiedSearch(true);
                  }}
                  className="w-full text-xs text-gray-500 hover:text-gray-300 py-1 transition-colors"
                >
                  Close search
                </button>
              )}
            </div>

            {selectionMode ? (
              /* Selection mode header — replaces both filter rows */
              <div className="border-b border-green-700/40">
                <div className="flex items-center gap-2 px-3 py-2 bg-green-900/20">
                  <button onClick={exitSelectionMode} className="text-gray-400 hover:text-white transition-colors flex-shrink-0">
                    <X size={15} />
                  </button>
                  <span className="text-sm text-green-400 font-medium flex-1">
                    {selectedChatIds.size > 0 ? `${selectedChatIds.size} selected` : 'Select chats'}
                  </span>
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input
                      ref={selectAllRef}
                      type="checkbox"
                      onChange={selectAllChats}
                      className="w-4 h-4 cursor-pointer rounded accent-green-500"
                    />
                    <span className="text-xs text-gray-400">All</span>
                  </label>
                </div>
                {selectedChatIds.size > 0 && (
                  <div className="flex gap-1 p-2 bg-gray-800/60">
                    <button
                      onClick={() => bulkUpdateChats({ status: 'resolved' })}
                      disabled={bulkActionInProgress}
                      className="flex-1 text-xs px-2 py-1.5 bg-green-600/50 hover:bg-green-600 text-green-100 rounded transition-colors disabled:opacity-50"
                    >
                      ✓ Resolved
                    </button>
                    <button
                      onClick={() => bulkUpdateChats({ status: 'pending' })}
                      disabled={bulkActionInProgress}
                      className="flex-1 text-xs px-2 py-1.5 bg-yellow-600/50 hover:bg-yellow-600 text-yellow-100 rounded transition-colors disabled:opacity-50"
                    >
                      ⚠ Pending
                    </button>
                    <button
                      onClick={() => {
                        const assignTo = prompt('Assign to (team member name):', 'Sarah');
                        if (assignTo) bulkUpdateChats({ assignedTo: assignTo });
                      }}
                      disabled={bulkActionInProgress}
                      className="flex-1 text-xs px-2 py-1.5 bg-blue-600/50 hover:bg-blue-600 text-blue-100 rounded transition-colors disabled:opacity-50"
                    >
                      👤 Assign
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <div className="flex items-center gap-1.5 px-3 py-2 border-b border-gray-700/50 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                <button
                  onClick={() => { setChatFilter('all'); setAssignmentFilter('all'); }}
                  className={`flex-shrink-0 px-3 py-1 rounded-full text-xs font-medium transition-all ${
                    chatFilter === 'all' && assignmentFilter === 'all'
                      ? 'bg-gray-600 text-white'
                      : 'bg-gray-800 text-gray-400 hover:bg-gray-700 hover:text-gray-200'
                  }`}
                >
                  All
                </button>

                {(state.user?.role) !== 'sales_rep' && (
                  <button
                    onClick={() => setAssignmentFilter(assignmentFilter === 'mine' ? 'all' : 'mine')}
                    className={`flex-shrink-0 px-3 py-1 rounded-full text-xs font-medium transition-all ${
                      assignmentFilter === 'mine'
                        ? 'bg-amber-500/20 text-amber-400 ring-1 ring-amber-500/40'
                        : 'bg-gray-800 text-gray-400 hover:bg-gray-700 hover:text-gray-200'
                    }`}
                  >
                    Mine
                  </button>
                )}

                {(state.user?.role) !== 'sales_rep' && (
                  <button
                    onClick={() => setAssignmentFilter(assignmentFilter === 'unassigned' ? 'all' : 'unassigned')}
                    className={`flex-shrink-0 px-3 py-1 rounded-full text-xs font-medium transition-all ${
                      assignmentFilter === 'unassigned'
                        ? 'bg-amber-500/20 text-amber-400 ring-1 ring-amber-500/40'
                        : 'bg-gray-800 text-gray-400 hover:bg-gray-700 hover:text-gray-200'
                    }`}
                  >
                    Unassigned
                  </button>
                )}

                <button
                  onClick={() => setChatFilter(chatFilter === 'groups' ? 'all' : 'groups')}
                  className={`flex-shrink-0 px-3 py-1 rounded-full text-xs font-medium transition-all ${
                    chatFilter === 'groups'
                      ? 'bg-green-500/20 text-green-400 ring-1 ring-green-500/40'
                      : 'bg-gray-800 text-gray-400 hover:bg-gray-700 hover:text-gray-200'
                  }`}
                >
                  Groups
                </button>

                <button
                  onClick={() => setChatFilter(chatFilter === 'individual' ? 'all' : 'individual')}
                  className={`flex-shrink-0 px-3 py-1 rounded-full text-xs font-medium transition-all ${
                    chatFilter === 'individual'
                      ? 'bg-green-500/20 text-green-400 ring-1 ring-green-500/40'
                      : 'bg-gray-800 text-gray-400 hover:bg-gray-700 hover:text-gray-200'
                  }`}
                >
                  People
                </button>
              </div>
            )}

            <WhatsAppLabelControls controls={phoneLabelControls} selected={selectedChat}/>
            <div className="px-3 py-2 border-b border-gray-700/50 text-xs text-gray-400">
              {unreadError ? <p role="status">{unreadError}</p> : <details><summary className="cursor-pointer">Unread is personal to you in CRM</summary><p className="mt-1">Stored history starts unread. Opening a chat marks its loaded messages read for you; no phone read receipts are sent. Counts cover up to 500 supported loaded conversations.</p></details>}
              {!unreadError && unreadExcluded > 0 && <p className="mt-1" role="status">Unread tracking is unavailable for {unreadExcluded} conversation{unreadExcluded === 1 ? '' : 's'}; their unread state is unknown.</p>}
            </div>
            <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain">

              {filteredChats.length === 0 ? (
                <div className="p-4 text-center text-gray-500 text-sm">
                  {syncing ? 'Loading chats...' : 'No chats found'}
                </div>
              ) : (
                filteredChats.map(chat => (
                  <button
                    key={chat.id}
                    onMouseDown={() => handleLongPressStart(chat.id)}
                    onMouseUp={handleLongPressEnd}
                    onMouseLeave={handleLongPressEnd}
                    onTouchStart={() => handleLongPressStart(chat.id)}
                    onTouchEnd={handleLongPressEnd}
                    onClick={() => {
                      if (selectionMode) {
                        const newSel = new Set(selectedChatIds);
                        if (newSel.has(chat.id)) newSel.delete(chat.id); else newSel.add(chat.id);
                        setSelectedChatIds(newSel);
                        return;
                      }
                      setSelectedChat(chat);

                    }}
                    className={`w-full p-3 text-left hover:bg-gray-700/40 transition-colors border-b border-gray-700/30 ${
                      selectedChat?.id === chat.id && !selectionMode ? 'bg-green-600/20 border-l-2 border-l-green-500' : ''
                    } ${selectionMode && selectedChatIds.has(chat.id) ? 'bg-green-900/20 border-l-2 border-l-green-500' : ''}`}
                  >
                    <div className="flex items-start gap-3">
                      {/* Checkbox — only visible in selection mode */}
                      {selectionMode && (
                        <input
                          type="checkbox"
                          checked={selectedChatIds.has(chat.id)}
                          onChange={(e) => toggleChatSelection(chat.id, e as any)}
                          onClick={(e) => e.stopPropagation()}
                          className="w-4 h-4 rounded cursor-pointer mt-1 flex-shrink-0 accent-green-500"
                        />
                      )}
                      <div className="w-10 h-10 rounded-full flex-shrink-0 overflow-hidden bg-gradient-to-br from-green-500 to-emerald-600 flex items-center justify-center text-white font-bold text-sm">
                        {avatars[chat.id]
                          ? <ProtectedImage src={`/api/whatsapp?action=mediaProxy&url=${encodeURIComponent(avatars[chat.id])}`} alt="" className="w-full h-full object-cover" />
                          : chat.name.charAt(0).toUpperCase()}
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center justify-between mb-0.5">
                          <span className={`text-white text-sm truncate ${chat.unreadKnown && chat.unread > 0 ? 'font-bold' : 'font-medium'}`}>{chat.name}</span>
                          {chat.id.includes('@g.us') && (
                            <span className="text-[9px] bg-blue-500/20 text-blue-400 border border-blue-500/30 rounded px-1 flex-shrink-0">GROUP</span>
                          )}
                          <span className="text-gray-500 text-[10px] flex-shrink-0 ml-2">{chat.timestamp}</span>
                        </div>
                        <div className="flex items-center justify-between">
                          <p className="text-gray-400 text-xs truncate">{friendlyLastMessage(chat.lastMessage)}</p>
                          {!validChatId(chat.id) && <span className="text-gray-500 text-xs" title="Unread state unavailable" aria-label="Unread state unavailable">?</span>}
                          {chat.unreadKnown && chat.unread > 0 && (
                            <span className="ml-2 flex-shrink-0 bg-green-500 text-white text-[10px] rounded-full w-5 h-5 flex items-center justify-center font-bold">
                              {unreadBadge(chat.unread)}
                            </span>
                          )}
                        </div>
                        <PhoneLabelChips labels={phoneLabelControls.display(chat.id)}/>
                        <div className="flex items-center gap-2 mt-1.5">
                          <span className={`inline-flex items-center gap-1 text-[9px] px-2 py-0.5 rounded-full font-semibold ${
                            chat.status === 'active' ? 'bg-green-500/20 text-green-400' :
                            chat.status === 'resolved' ? 'bg-gray-500/20 text-gray-400' :
                            'bg-yellow-500/20 text-yellow-400'
                          }`}>
                            <span>{chat.status === 'active' ? '🟢' : chat.status === 'resolved' ? '⏸' : '⚠️'}</span>
                            <span>{chat.status}</span>
                          </span>
                          {chat.assignedTo && chat.assignedTo !== 'Unassigned' && (
                            <span className="inline-flex items-center text-[9px] px-2 py-0.5 rounded-full bg-blue-500/20 text-blue-400 font-medium">
                              👤 {chat.assignedTo}
                            </span>
                          )}
                          {(!chat.assignedTo || chat.assignedTo === 'Unassigned') && (
                            <span className="text-[9px] px-2 py-0.5 rounded-full bg-gray-600/20 text-gray-500">
                              Unassigned
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                  </button>
                ))
              )}
            </div>

            {/* Archived toggle */}
            <button
              onClick={() => { setShowArchived(v => !v); setSelectedChat(null); }}
              className="flex items-center gap-2 px-4 py-2.5 text-xs text-gray-500 hover:text-gray-300 border-t border-gray-700/40 transition-colors w-full"
            >
              <Archive className="w-3.5 h-3.5" />
              {showArchived ? 'Back to Inbox' : `Archived (${chats.filter(c => (c as any).status === 'archived').length})`}
            </button>
          </div> {/* end chat list */}

          {/* Message Area */}
          <div aria-label="Conversation" className={`${selectedChat?'flex':'hidden md:flex'} flex-1 min-h-0 min-w-0 flex-col bg-gray-800/40 rounded-xl border border-gray-700/50 overflow-hidden`}>
            {selectedChat ? (
              <>
                {/* Chat Header */}
                <div className="shrink-0 p-3 border-b border-gray-700/50 flex flex-wrap items-center justify-between gap-2">
                  <button type="button" aria-label="Back to conversations" className="md:hidden shrink-0 p-2 rounded-lg hover:bg-gray-700" onClick={()=>setSelectedChat(null)}><ChevronRight className="w-5 h-5 rotate-180"/></button>
                  <button className="flex items-center gap-3 hover:bg-gray-700/30 rounded-lg px-2 py-1 -ml-2 transition-colors" onClick={() => setShowContactInfo(v => !v)} title="View contact info">
                    <div className="w-10 h-10 rounded-full overflow-hidden bg-gradient-to-br from-green-500 to-emerald-600 flex items-center justify-center text-white font-bold flex-shrink-0">
                      {avatars[selectedChat.id]
                        ? <ProtectedImage src={`/api/whatsapp?action=mediaProxy&url=${encodeURIComponent(avatars[selectedChat.id])}`} alt="" className="w-full h-full object-cover" />
                        : selectedChat.name.charAt(0).toUpperCase()}
                    </div>
                    <div className="text-left">
                      <p className="text-white font-medium flex items-center gap-1">{selectedChat.name}<ChevronRight className="w-3 h-3 text-gray-500" /></p>
                      <p className="text-gray-400 text-xs">{selectedChat.phone ? `+${selectedChat.phone}` : selectedChat.id?.split('@')[0] || ''}</p>
                    </div>
                  </button>
                  <div className="flex items-center gap-2">
                    <div className="relative">
                      <button
                        onClick={() => setAssignDropdown(!assignDropdown)}
                        className="flex items-center gap-2 px-3 py-1.5 bg-gray-700/50 hover:bg-gray-700 rounded-lg text-sm text-gray-300 transition-colors"
                      >
                        <User className="w-3.5 h-3.5" />
                        {selectedChat.assignedTo}
                        <ChevronDown className="w-3.5 h-3.5" />
                      </button>
                      {assignDropdown && (
                        <div className="absolute right-0 top-full mt-1 bg-gray-800 border border-gray-700 rounded-lg shadow-xl z-10 min-w-[160px]">
                          {teamMembers.map(member => (
                            <button
                              key={member.id}
                              onClick={() => {
                                const userId = member.id === 'all' ? undefined : member.id;
                                setChats(prev => prev.map(c =>
                                  c.id === selectedChat.id
                                    ? { ...c, assignedTo: member.name, assignedToUserId: userId }
                                    : c
                                ));
                                setSelectedChat(prev => prev
                                  ? { ...prev, assignedTo: member.name, assignedToUserId: userId }
                                  : null
                                );
                                updateChatStatus(selectedChat.id, selectedChat.status, member.name, userId);
                                setAssignDropdown(false);
                              }}
                              className="w-full px-3 py-2 text-left text-sm text-gray-300 hover:bg-gray-700 hover:text-white transition-colors"
                            >
                              {member.name}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                    <button
                      onClick={() => initiateCall(selectedChat.id, false)}
                      disabled={callingChatId !== null}
                      className="flex items-center gap-1 px-3 py-1.5 bg-green-600/30 hover:bg-green-600/50 disabled:opacity-50 disabled:cursor-not-allowed rounded-lg text-xs text-green-400 hover:text-green-300 transition-colors"
                      title="Make WhatsApp call"
                    >
                      <Phone className="w-3.5 h-3.5" />
                      Call
                    </button>
                    <button
                      onClick={() => setShowMediaGallery(v => !v)}
                      className={`flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs transition-colors ${showMediaGallery ? 'bg-purple-600/50 text-purple-300' : 'bg-purple-600/20 hover:bg-purple-600/40 text-purple-400 hover:text-purple-300'}`}
                      title="Media gallery"
                    >
                      <Image className="w-3.5 h-3.5" />
                      Media
                    </button>
                    <button
                      onClick={() => {
                        const phone = (selectedChat.phone || selectedChat.id?.split('@')[0] || '').replace(/\D/g, '');
                        if (phone) localStorage.setItem('contacts_search', phone);
                        window.location.hash = '#/contacts';
                      }}
                      className="flex items-center gap-1 px-3 py-1.5 bg-blue-600/30 hover:bg-blue-600/50 rounded-lg text-xs text-blue-400 hover:text-blue-300 transition-colors"
                      title="Find in CRM contacts"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      Contact
                    </button>
                    <button
                      onClick={() => {
                        const nextStatus = selectedChat.status === 'resolved' ? 'active' : 'resolved';
                        setChats(prev => prev.map(c =>
                          c.id === selectedChat.id ? { ...c, status: nextStatus } : c
                        ));
                        setSelectedChat(prev => prev ? { ...prev, status: nextStatus } : null);
                        updateChatStatus(selectedChat.id, nextStatus);
                        if (nextStatus === 'resolved') setSelectedChat(null);
                      }}
                      className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                        selectedChat.status === 'resolved'
                          ? 'bg-gray-600 text-gray-300 hover:bg-gray-500'
                          : 'bg-green-600/30 text-green-400 hover:bg-green-600/50'
                      }`}
                      title={selectedChat.status === 'resolved' ? 'Move back to active inbox' : 'Mark done — removes from active inbox, keeps full history'}
                    >
                      {selectedChat.status === 'resolved' ? 'Reopen' : 'Resolve'}
                    </button>
                    <button
                      onClick={() => {
                        updateChatStatus(selectedChat.id, 'archived' as any);
                        setChats(prev => prev.map(c => c.id === selectedChat.id ? { ...c, status: 'archived' as any } : c));
                        setSelectedChat(null);
                      }}
                      className="p-1.5 bg-gray-700/50 hover:bg-gray-600 text-gray-400 hover:text-white rounded-lg transition-colors"
                      title="Archive — hides from inbox, accessible via Archived link"
                    >
                      <Archive className="w-3.5 h-3.5" />
                    </button>
                    <a
                      href={`https://wa.me/${(selectedChat.phone || '').replace(/\D/g,'')}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="p-2 bg-gray-700/50 hover:bg-gray-600 text-gray-400 hover:text-white rounded-lg transition-colors"
                      title="Open on phone — launches WhatsApp app directly to this contact"
                    >
                      <Phone className="w-3.5 h-3.5" />
                    </a>
                  </div>
                </div>

                {/* Media Gallery Panel */}
                {showMediaGallery && (
                  <div className="border-b border-gray-700/50 bg-gray-900/60">
                    <div className="flex items-center justify-between px-4 py-2.5 border-b border-gray-700/30">
                      <p className="text-xs font-semibold text-purple-300 uppercase tracking-wider">Shared Media</p>
                      <button onClick={() => setShowMediaGallery(false)} className="text-gray-500 hover:text-white text-xs">Close</button>
                    </div>
                    {(() => {
                      const mediaMessages = messages.filter((m: any) =>
                        m.type === 'imageMessage' || m.type === 'videoMessage'
                      );
                      if (mediaMessages.length === 0) {
                        return <p className="text-gray-500 text-xs text-center py-6">No shared images or videos yet</p>;
                      }
                      return (
                        <div className="grid grid-cols-4 gap-1 p-2 max-h-48 overflow-y-auto">
                          {mediaMessages.map((m: any) => {
                            // Evolution API media URLs are encrypted CDN links — always use msgId path
                            // which calls Evolution API's getBase64FromMediaMessage for proper decryption
                            const proxyUrl = m.mediaUrl?.startsWith('blob:')
                              ? m.mediaUrl
                              : m.id
                                ? `/api/whatsapp?action=mediaProxy&msgId=${encodeURIComponent(m.id)}`
                                : m.mediaUrl
                                  ? `/api/whatsapp?action=mediaProxy&url=${encodeURIComponent(m.mediaUrl)}`
                                  : null;
                            if (!proxyUrl) return null;
                            return (
                              <button
                                key={m.id}
                                onClick={() => { setLightboxUrl(proxyUrl); }}
                                className="aspect-square rounded overflow-hidden bg-gray-800 hover:ring-2 hover:ring-purple-500 transition-all relative group"
                              >
                                {m.type === 'videoMessage' ? (
                                  <div className="w-full h-full flex items-center justify-center bg-gray-700">
                                    <span className="text-2xl">▶</span>
                                  </div>
                                ) : (
                                  <ProtectedImage src={proxyUrl} alt="" className="w-full h-full object-cover" />
                                )}
                              </button>
                            );
                          })}
                        </div>
                      );
                    })()}
                  </div>
                )}

                <div aria-label="Conversation phone labels" className="md:hidden shrink-0 max-h-[40dvh] overflow-y-auto overscroll-contain">
                  <WhatsAppLabelControls controls={phoneLabelControls} selected={selectedChat} conversationOnly />
                </div>

                {/* Messages */}
                <div
                  ref={messagesViewportRef}
                  aria-label="Message history"
                  className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-3 sm:p-4 space-y-3"
                  style={{ backgroundImage: 'radial-gradient(circle at 1px 1px, rgba(255,255,255,0.03) 1px, transparent 0)', backgroundSize: '20px 20px' }}
                >
                  {/* Load More History button — always at top of message thread */}
                  {!loading && selectedChat && (
                    <div className="flex flex-col items-center gap-1 pb-2">
                      <button
                        onClick={() => loadMoreHistory(selectedChat.id)}
                        disabled={loadingMoreHistory}
                        className="flex items-center gap-2 px-3 py-1.5 text-xs text-gray-400 hover:text-white bg-gray-700/50 hover:bg-gray-600/70 rounded-full border border-gray-600/40 hover:border-gray-500 transition-all disabled:opacity-50 disabled:cursor-not-allowed"
                      >
                        {loadingMoreHistory
                          ? <><RefreshCw className="w-3 h-3 animate-spin" /> Pulling history…</>
                          : <><RefreshCw className="w-3 h-3" /> Load more history</>
                        }
                      </button>
                      {moreHistoryResult && (
                        <span className="text-xs text-gray-400">{moreHistoryResult}</span>
                      )}
                    </div>
                  )}
                  {loading ? (
                    <div className="flex items-center justify-center h-full">
                      <RefreshCw className="w-6 h-6 text-green-400 animate-spin" />
                    </div>
                  ) : (
                    (() => {
                      return timeline.map(item => {
                        if (item._type === 'message') {
                          const msg = item as any;
                          return (
                            <div key={msg.id} className={`flex items-end gap-1 group ${msg.fromMe ? 'justify-end' : 'justify-start'}`}>
                              {/* Hover actions — left side for incoming */}
                              {!msg.fromMe && (
                                <div className="flex flex-col gap-0.5 opacity-0 group-hover:opacity-100 transition-opacity mb-1 flex-shrink-0">
                                  <button onClick={() => setReplyingTo(msg)} className="p-1.5 text-gray-500 hover:text-white hover:bg-gray-600 rounded-lg" title="Reply"><CornerUpLeft className="w-3 h-3" /></button>
                                  <button onClick={() => setEmojiPickerMsgId(emojiPickerMsgId === msg.id ? null : msg.id)} className="p-1.5 text-gray-500 hover:text-white hover:bg-gray-600 rounded-lg" title="React"><Smile className="w-3 h-3" /></button>
                                  {msg.text && <button onClick={() => navigator.clipboard?.writeText(msg.text)} className="p-1.5 text-gray-500 hover:text-white hover:bg-gray-600 rounded-lg" title="Copy"><Copy className="w-3 h-3" /></button>}
                                  <button onClick={() => setForwardMsg(msg)} className="p-1.5 text-gray-500 hover:text-white hover:bg-gray-600 rounded-lg" title="Forward"><Share2 className="w-3 h-3" /></button>
                                </div>
                              )}
                        <div className={`min-w-0 max-w-[85%] lg:max-w-md break-words rounded-2xl ${
                          msg.fromMe
                            ? 'bg-green-600 text-white rounded-br-sm'
                            : 'bg-gray-700 text-gray-100 rounded-bl-sm'
                        }`}>
                          {/* Quoted reply preview */}
                          {msg.quotedText && (
                            <div className={`mx-3 mt-2.5 px-2 py-1.5 rounded-lg border-l-2 text-xs opacity-80 ${msg.fromMe ? 'bg-green-700/50 border-white/40' : 'bg-gray-600/50 border-green-400'}`}>
                              <p className="font-medium mb-0.5">{msg.quotedAuthor || (msg.fromMe ? 'You' : selectedChat?.name)}</p>
                              <p className="truncate">{msg.quotedText}</p>
                            </div>
                          )}
                          <div className="px-4 py-2.5">
                          {/* ── Media rendering ─────────────────────────────────────
                               WhatsApp CDN URLs are encrypted and can't be shown directly.
                               We use Evolution API's /chat/getBase64FromMediaMessage endpoint
                               (via mediaProxy?msgId=) to decode them server-side.
                               Falls back to direct URL proxy if the message ID looks like a UUID. */}
                          {(() => {
                            const isMediaType = (t: string) =>
                              ['imageMessage','videoMessage','audioMessage','pttMessage','documentMessage','stickerMessage']
                                .some(m => t === m || t?.includes(m.replace('Message','')));
                            if (!isMediaType(msg.type || '')) return null;
                            // Evolution API media URLs are encrypted WhatsApp CDN links.
                            // Always use msgId route so Evolution API can decrypt via getBase64FromMediaMessage.
                            // Only fall back to direct url proxy for blob: (local file preview).
                            const proxyUrl = msg.mediaUrl?.startsWith('blob:')
                              ? msg.mediaUrl
                              : `/api/whatsapp?action=mediaProxy&msgId=${encodeURIComponent(msg.id)}`;
                            const isImage = msg.type === 'imageMessage' || msg.type?.includes('image');
                            const isAudio = msg.type === 'audioMessage' || msg.type === 'pttMessage' || msg.type?.includes('audio');
                            const isVideo = msg.type === 'videoMessage' || msg.type?.includes('video');
                            const isDoc   = msg.type === 'documentMessage' || msg.type?.includes('document');
                            return (
                              <>
                                {isImage && (
                                  <MediaImage
                                    src={proxyUrl}
                                    onClick={() => setLightboxUrl(proxyUrl)}
                                  />
                                )}
                                {isAudio && (
                                  <div className="flex items-center gap-2 mb-1">
                                    <Volume2 className="w-4 h-4 flex-shrink-0 opacity-70" />
                                    <ProtectedAudio controls className="w-48 h-8" src={proxyUrl} />
                                  </div>
                                )}
                                {isVideo && (
                                  <ProtectedVideo controls className="max-w-full rounded-lg mb-1 max-h-48" src={proxyUrl} />
                                )}
                                {isDoc && (
                                  <div className="rounded-lg border border-white/20 bg-black/10 p-3 mb-1 min-w-0" aria-label="Document attachment">
                                    <div className="flex gap-2 min-w-0"><FileText className="w-7 h-7 shrink-0 opacity-80"/><div className="min-w-0"><p className="text-sm font-semibold break-all">{msg.fileName||'Document'}</p><p className="text-xs opacity-70">{attachmentKind(msg.type,msg.mimeType)}{msg.fileSize!==undefined?' · '+attachmentSize(msg.fileSize):''}</p></div></div>
                                    <ProtectedDownload href={proxyUrl} download={msg.fileName||true} className="inline-flex items-center gap-1 mt-2 text-xs underline"><Download className="w-3 h-3"/>Download</ProtectedDownload>
                                  </div>
                                )}
                              </>
                            );
                          })()}
                          {/* Text / caption — hide raw type placeholders when media widget handles display */}
                          {(() => {
                            const MEDIA_TYPES = ['imageMessage','videoMessage','audioMessage','pttMessage','documentMessage','stickerMessage'];
                            const hasMediaType = MEDIA_TYPES.some(t => msg.type === t || msg.type?.includes(t.replace('Message','')));
                            const isPlaceholder = !msg.text || msg.text.match(/^\[.+Message\]$|^\[conversation\]$|^\[File:.+\]$|^\[.+\]$/);
                            // If type is a media type, the MediaImage/audio/video widget is already rendered above
                            if (isPlaceholder && hasMediaType) return null;
                            if (isPlaceholder) return (
                              <p className="text-sm leading-relaxed italic opacity-60">
                                {friendlyLastMessage(msg.text || '') || 'Media message'}
                              </p>
                            );
                            return <p className="text-sm leading-relaxed">{msg.text}</p>;
                          })()}
                          <div className={`flex items-center gap-1 mt-1 ${msg.fromMe ? 'justify-end' : 'justify-start'}`}>
                            <span className="text-[10px] opacity-70" title={msg.timestamp ? new Date(msg.timestamp).toLocaleString() : ''}>{formatMessageTime(msg.timestamp)}</span>
                            {msg.fromMe && (
                              msg.status === 'read' ? <CheckCheck className="w-3 h-3 text-blue-300" /> :
                              msg.status === 'delivered' ? <CheckCheck className="w-3 h-3 opacity-70" /> :
                              msg.status === 'unknown' ? <span title="Delivery status unavailable"><Clock className="w-3 h-3 opacity-50" /></span> :
                              <Check className="w-3 h-3 opacity-70" />
                            )}
                          </div>
                          </div>{/* end inner padding */}
                          {/* Reactions display */}
                          {msgReactions[msg.id] && (
                            <div className={`flex px-3 pb-2 ${msg.fromMe ? 'justify-end' : 'justify-start'}`}>
                              <span className="text-base bg-gray-800/60 rounded-full px-1.5 py-0.5 border border-gray-600/40">{msgReactions[msg.id]}</span>
                            </div>
                          )}
                          {/* Emoji picker */}
                          {emojiPickerMsgId === msg.id && (
                            <div className={`flex gap-1 px-3 pb-2 ${msg.fromMe ? 'justify-end' : 'justify-start'}`}>
                              {['👍','❤️','😂','😮','😢','🙏','🔥','✅'].map(e => (
                                <button key={e} onClick={() => sendReaction(msg.id, msg.fromMe, e)} className="text-lg hover:scale-125 transition-transform">{e}</button>
                              ))}
                            </div>
                          )}
                        </div>
                              {/* Hover actions — right side for outgoing */}
                              {msg.fromMe && (
                                <div className="flex flex-col gap-0.5 opacity-0 group-hover:opacity-100 transition-opacity mb-1 flex-shrink-0">
                                  <button onClick={() => setReplyingTo(msg)} className="p-1.5 text-gray-500 hover:text-white hover:bg-gray-600 rounded-lg" title="Reply"><CornerUpLeft className="w-3 h-3" /></button>
                                  <button onClick={() => setEmojiPickerMsgId(emojiPickerMsgId === msg.id ? null : msg.id)} className="p-1.5 text-gray-500 hover:text-white hover:bg-gray-600 rounded-lg" title="React"><Smile className="w-3 h-3" /></button>
                                  {msg.text && <button onClick={() => navigator.clipboard?.writeText(msg.text)} className="p-1.5 text-gray-500 hover:text-white hover:bg-gray-600 rounded-lg" title="Copy"><Copy className="w-3 h-3" /></button>}
                                  <button onClick={() => setForwardMsg(msg)} className="p-1.5 text-gray-500 hover:text-white hover:bg-gray-600 rounded-lg" title="Forward"><Share2 className="w-3 h-3" /></button>
                                </div>
                              )}
                            </div>
                            );
                        } else if (item._type === 'call') {
                          const call = item as any;
                          const callStatusColor = call.status === 'answered' ? 'green' : call.status === 'missed' ? 'red' : 'gray';
                          const callStatusEmoji = call.status === 'answered' ? '☎️' : call.status === 'missed' ? '📞' : '🚫';
                          const callTypeText = call.callType === 'video' ? 'Video call' : 'Voice call';
                          const durationText = call.duration ? `${call.duration}s` : 'no duration';

                          return (
                            <div key={call.id} className="flex justify-center my-2">
                              <div className={`text-xs px-3 py-2 rounded-full bg-${callStatusColor}-500/20 text-${callStatusColor}-400 border border-${callStatusColor}-500/30 flex items-center gap-2`}>
                                <span>{callStatusEmoji}</span>
                                <span>{call.status === 'answered' ? 'Received' : 'Missed'} {callTypeText} - {durationText}</span>
                                <span className="text-[10px] opacity-70">{formatMessageTime(call.timestamp)}</span>
                              </div>
                            </div>
                          );
                        }
                      });
                    })()
                  )}
                  <div ref={messagesEndRef} />
                </div>

                {/* Reply Box */}
                <div data-testid="whatsapp-composer" className="shrink-0 p-3 border-t border-gray-700/50 bg-gray-900/70">
                  {showTemplates && (
                    <div className="mb-3 bg-gray-700/50 rounded-xl p-3 border border-gray-600/50">
                      <p className="text-gray-400 text-xs mb-2 font-medium">Quick Templates:</p>
                      <div className="space-y-1">
                        {MESSAGE_TEMPLATES.map(t => (
                          <button
                            key={t.id}
                            onClick={() => { setReplyText(t.text); setShowTemplates(false); }}
                            className="w-full text-left px-3 py-2 bg-gray-800/50 hover:bg-gray-700 rounded-lg transition-colors"
                          >
                            <p className="text-amber-400 text-xs font-medium">{t.name}</p>
                            <p className="text-gray-300 text-xs truncate">{t.text}</p>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                  {/* File attachment preview */}
                  {attachFile && attachmentActor.current===mediaActor && attachmentChatId===selectedChat?.id && (
                    <div className="mb-2 flex flex-wrap items-center gap-2 p-3 bg-gray-700/60 rounded-xl border border-gray-600/50" aria-label="Attachment draft">
                      <FileText className="w-5 h-5 text-blue-400 flex-shrink-0" />
                      <div className="flex-1 min-w-0">
                        <p className="text-white text-xs font-medium truncate">{attachFile.name}</p>
                        <p className="text-gray-500 text-[10px]">{(attachFile.size / 1024).toFixed(0)} KB</p>
                      </div>
                      <input
                        type="text"
                        value={attachCaption}
                        onChange={e => setAttachCaption(e.target.value)}
                        placeholder="Caption (optional)" maxLength={500} disabled={sendingFile||attachmentUncertain}
                        className="flex-1 px-2 py-1 bg-gray-800 border border-gray-600 rounded-lg text-white text-xs placeholder-gray-500 focus:outline-none focus:border-green-500"
                      />
                      <button disabled={sendingFile} aria-label="Remove attachment" onClick={() => chooseAttachment(null)} className="text-gray-500 hover:text-red-400">
                        <X className="w-4 h-4" />
                      </button>
                      <button
                        onClick={sendAttachment}
                        disabled={sendingFile||attachmentUncertain}
                        className="px-3 py-1.5 bg-green-600 hover:bg-green-700 disabled:opacity-50 text-white rounded-lg text-xs font-medium flex items-center gap-1"
                      >
                        {sendingFile ? <Loader2 className="w-3 h-3 animate-spin" /> : <Send className="w-3 h-3" />}
                        Send
                      </button>
                    </div>
                  )}
                  {attachmentError&&attachmentChatId===selectedChat?.id&&<p role="alert" className="text-xs text-red-300 mb-2">{attachmentError}</p>}
                  {attachmentUncertain&&!attachFile&&<p role="alert" className="text-xs text-red-300 mb-2">Upload outcome is unknown. Check the conversation before sending again; no automatic resend occurred.</p>}
                  {/* Reply preview bar */}
                  {replyingTo && (
                    <div className="mb-2 flex items-center gap-2 px-3 py-2 bg-gray-700/60 rounded-xl border-l-2 border-green-500">
                      <CornerUpLeft className="w-3.5 h-3.5 text-green-400 flex-shrink-0" />
                      <div className="flex-1 min-w-0">
                        <p className="text-green-400 text-[10px] font-semibold mb-0.5">{replyingTo.fromMe ? 'You' : selectedChat?.name}</p>
                        <p className="text-gray-300 text-xs truncate">{replyingTo.text || '[media]'}</p>
                      </div>
                      <button onClick={() => setReplyingTo(null)} className="text-gray-500 hover:text-white flex-shrink-0"><X className="w-3.5 h-3.5" /></button>
                    </div>
                  )}
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/*,application/pdf,.doc,.docx,.xls,.xlsx,.txt,.eps,.cdr,.dst"
                    className="hidden"
                    onChange={e => { if (e.target.files?.[0]) chooseAttachment(e.target.files[0]); e.target.value = ''; }}
                  />
                  <div className="flex items-end gap-2">
                    <button
                      onClick={() => setShowTemplates(!showTemplates)}
                      className="p-2 text-gray-400 hover:text-amber-400 transition-colors"
                      title="Message templates"
                    >
                      <FileText className="w-5 h-5" />
                    </button>
                    <button
                      disabled={sendingFile} onClick={() => fileInputRef.current?.click()}
                      className="p-2 text-gray-400 hover:text-blue-400 transition-colors"
                      title="Attach file"
                    >
                      <Paperclip className="w-5 h-5" />
                    </button>
                    <button className="p-2 text-gray-400 hover:text-yellow-400 transition-colors">
                      <Smile className="w-5 h-5" />
                    </button>
                    <textarea
                      value={replyText}
                      onChange={e => setReplyText(e.target.value)}
                      onKeyDown={e => {
                        if (e.key === 'Enter' && !e.shiftKey) {
                          e.preventDefault();
                          sendMessage();
                        }
                      }}
                      onPaste={e => { const img = Array.from(e.clipboardData?.items||[]).find((i:any)=>i.type.startsWith("image/")); if(img){e.preventDefault();const f=(img as any).getAsFile();if(f)chooseAttachment(f);} }}
                      placeholder="Type a message or paste an image... (Enter to send)"
                      rows={1}
                      className="flex-1 px-4 py-2.5 bg-gray-700/50 border border-gray-600/50 rounded-xl text-white text-sm placeholder-gray-500 focus:outline-none focus:border-green-500 resize-none"
                      style={{ minHeight: '42px', maxHeight: '120px' }}
                    />
                    <button
                      onClick={sendMessage}
                      disabled={!replyText.trim() || sending}
                      className="p-2.5 bg-green-600 hover:bg-green-700 disabled:opacity-50 text-white rounded-xl transition-colors"
                    >
                      {sending ? <RefreshCw className="w-5 h-5 animate-spin" /> : <Send className="w-5 h-5" />}
                    </button>
                  </div>
                </div>
              </>
            ) : (
              <div className="flex-1 flex items-center justify-center flex-col gap-4">
                <div className="w-20 h-20 bg-green-500/20 rounded-full flex items-center justify-center">
                  <MessageCircle className="w-10 h-10 text-green-400" />
                </div>
                <div className="text-center">
                  <p className="text-white font-medium text-lg">Select a conversation</p>
                  <p className="text-gray-400 text-sm mt-1">Choose a chat from the left to start messaging</p>
                </div>
              </div>
            )}
          </div>
          </div> {/* end inner flex row */}
        </div>
      )}

      {/* CALLS TAB */}
      {activeTab === 'calls' && (
        <div className="flex-1 flex flex-col gap-3 min-h-0 overflow-y-auto">

          {allCalls.length > 0 && (
            <div className="sticky top-0 bg-gray-950/90 backdrop-blur z-10 pb-2 space-y-2">
              {/* Search */}
              <div className="relative">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-500" />
                <input
                  type="text"
                  value={callSearch}
                  onChange={e => setCallSearch(e.target.value)}
                  placeholder="Search by name or number…"
                  className="w-full pl-9 pr-3 py-2 bg-gray-800/60 border border-gray-700/50 rounded-lg text-sm text-white placeholder:text-gray-500 focus:outline-none focus:border-green-500/50"
                />
                {callSearch && (
                  <button onClick={() => setCallSearch('')} className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-500 hover:text-white">
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
              {/* Filters */}
              <div className="flex gap-2 flex-wrap">
                {([
                  { key: 'all', label: 'All' },
                  { key: 'missed', label: '📵 Missed' },
                  { key: 'today', label: '📅 Today' },
                  { key: 'mine', label: '👤 Mine' },
                ] as const).map(f => (
                  <button
                    key={f.key}
                    onClick={() => setCallFilter(f.key)}
                    className={`px-3 py-1 rounded-full text-xs font-medium transition-colors ${
                      callFilter === f.key ? 'bg-green-600 text-white' : 'bg-gray-800 text-gray-300 hover:bg-gray-700'
                    }`}
                  >
                    {f.label}
                    {f.key === 'missed' && allCalls.filter(c => c.status === 'missed').length > 0 && (
                      <span className="ml-1 bg-red-500 text-white rounded-full px-1 text-[10px]">
                        {allCalls.filter(c => c.status === 'missed').length}
                      </span>
                    )}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Empty states */}
          {allCalls.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-12 text-gray-400 text-center px-6">
              <Phone className="w-12 h-12 mb-3 opacity-30" />
              <p className="text-white font-medium mb-1">No call logs yet</p>
              <p className="text-sm text-gray-500 mb-4">
                Calls appear here when customers call your WhatsApp Business number.
              </p>
              <div className="bg-gray-800 rounded-lg p-4 text-left text-xs text-gray-400 space-y-2 w-full max-w-sm">
                <p className="text-gray-300 font-medium mb-2">To enable call logging:</p>
                <p>1. Go to the <strong className="text-white">Setup tab</strong> above</p>
                <p>2. Click <strong className="text-green-400">⚡ Auto-Configure Webhook</strong></p>
                <p>3. Make or receive a WhatsApp call</p>
              </div>
              <button onClick={() => setActiveTab('setup')} className="mt-3 px-4 py-2 bg-green-600 hover:bg-green-700 text-white rounded-lg text-sm font-medium transition-colors">
                Go to Setup →
              </button>
            </div>
          ) : filteredCalls.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-12 text-gray-400 text-center px-6">
              <Phone className="w-12 h-12 mb-3 opacity-30" />
              <p className="text-white font-medium mb-1">No calls match</p>
              <p className="text-sm text-gray-500">Try a different filter or clear the search</p>
            </div>
          ) : (() => {
            // Group calls by date bucket for section headers
            const GROUP_ORDER = ['Today', 'Yesterday', 'This Week', 'Earlier'];
            const groups: Record<string, typeof filteredCalls> = {};
            filteredCalls.forEach(call => {
              const { dateKey } = formatCallTimestamp(call.timestamp);
              if (!groups[dateKey]) groups[dateKey] = [];
              groups[dateKey].push(call);
            });

            return (
              <div className="space-y-1">
                {GROUP_ORDER.filter(g => groups[g]?.length).map(groupName => (
                  <div key={groupName}>
                    {/* Only show date headers when showing all / this week / earlier — skip for 'today' filter */}
                    {callFilter !== 'today' && (
                      <div className="flex items-center gap-3 py-2 px-1">
                        <span className="text-[11px] font-semibold uppercase tracking-widest text-gray-500">{groupName}</span>
                        <div className="flex-1 h-px bg-gray-800" />
                        <span className="text-[11px] text-gray-600">{groups[groupName].length}</span>
                      </div>
                    )}
                    {groups[groupName].map((call, idx) => {
                      const { label: dateLabel, time } = formatCallTimestamp(call.timestamp);
                      const isMissed = call.status === 'missed';
                      const isInbound = call.direction !== 'outbound';
                      const durText = formatCallDuration(call.duration);

                      return (
                        <div
                          key={call.id || idx}
                          className={`p-3.5 rounded-xl border transition-colors ${
                            isMissed
                              ? 'bg-red-500/5 border-red-500/20 hover:bg-red-500/10'
                              : 'bg-gray-900/60 border-gray-800/60 hover:bg-gray-800/60'
                          }`}
                        >
                          <div className="flex items-center gap-3">
                            {/* Direction + status icon */}
                            <div className={`w-10 h-10 rounded-full flex items-center justify-center flex-shrink-0 relative ${
                              isMissed ? 'bg-red-500/15' : isInbound ? 'bg-green-500/15' : 'bg-blue-500/15'
                            }`}>
                              <Phone className={`w-4.5 h-4.5 ${isMissed ? 'text-red-400' : isInbound ? 'text-green-400' : 'text-blue-400'}`} style={{ width: 18, height: 18 }} />
                              {/* Direction arrow badge */}
                              <span className={`absolute -bottom-0.5 -right-0.5 w-4 h-4 rounded-full flex items-center justify-center text-[9px] font-bold ${
                                isMissed ? 'bg-red-500 text-white' : isInbound ? 'bg-green-600 text-white' : 'bg-blue-600 text-white'
                              }`}>
                                {isMissed ? '✕' : isInbound ? '↙' : '↗'}
                              </span>
                            </div>

                            {/* Main info */}
                            <div className="flex-1 min-w-0">
                              <div className="flex items-center gap-2 mb-0.5 flex-wrap">
                                {/* Contact name — click goes to profile */}
                                <button
                                  onClick={e => {
                                    e.stopPropagation();
                                    if (call.contactId) {
                                      window.location.hash = `#/contacts/${call.contactId}`;
                                    } else {
                                      const phone = (call.chatId || '').replace(/@[^@]+$/, '');
                                      if (phone) localStorage.setItem('contacts_search', phone);
                                      window.location.hash = '#/contacts';
                                    }
                                  }}
                                  className={`font-medium text-sm truncate max-w-[140px] hover:underline text-left ${isMissed ? 'text-red-200' : 'text-white'}`}
                                >
                                  {call.contactName}
                                </button>
                                {call.company && (
                                  <span className="text-[10px] px-1.5 py-0.5 rounded bg-blue-500/20 text-blue-300 flex-shrink-0">{call.company}</span>
                                )}
                              </div>

                              <div className="flex items-center gap-2 flex-wrap">
                                {/* Call type */}
                                <span className="text-[11px] text-gray-500">
                                  {call.callType === 'video' ? '🎥 Video' : '📞 Voice'}
                                </span>
                                {/* Direction label */}
                                <span className={`text-[11px] ${isInbound ? 'text-green-500' : 'text-blue-400'}`}>
                                  {isInbound ? 'Inbound' : 'Outbound'}
                                </span>
                                {/* Status / duration */}
                                {isMissed ? (
                                  <span className="text-[11px] font-semibold text-red-400">Missed</span>
                                ) : durText ? (
                                  <span className="text-[11px] text-gray-400">{durText}</span>
                                ) : (
                                  <span className="text-[11px] text-gray-500">Answered</span>
                                )}
                                {/* Assigned to */}
                                {call.assignedTo && call.assignedTo !== 'Unassigned' && (
                                  <span className="text-[11px] text-gray-600">· {call.assignedTo}</span>
                                )}
                              </div>
                            </div>

                            {/* Right side: timestamp + action */}
                            <div className="flex flex-col items-end gap-1.5 flex-shrink-0">
                              <div className="text-right">
                                {callFilter !== 'today' && groupName !== 'Today' && (
                                  <p className="text-[10px] text-gray-600">{dateLabel}</p>
                                )}
                                <p className="text-xs text-gray-400">{time}</p>
                              </div>
                              {/* Open chat button */}
                              <button
                                onClick={() => {
                                  const chat = chats.find(c => c.id === call.chatId);
                                  if (chat) {
                                    setSelectedChat(chat);
                                    selectedChatRef.current = chat;
                                    setActiveTab('inbox');
                                  } else {
                                    setActiveTab('inbox');
                                  }
                                }}
                                className={`px-2 py-1 rounded-md text-[11px] font-medium transition-colors flex items-center gap-1 ${
                                  isMissed
                                    ? 'bg-red-500/20 hover:bg-red-500/40 text-red-300'
                                    : 'bg-gray-700/60 hover:bg-gray-700 text-gray-300'
                                }`}
                              >
                                {isMissed ? '↩ Reply' : '💬 Chat'}
                              </button>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ))}
              </div>
            );
          })()}
        </div>
      )}

      {/* STATS TAB */}
      {activeTab === 'stats' && (() => {
        const pendingChats = chats.filter(c => c.status === 'pending').length;
        const unassignedChats = chats.filter(c => c.assignedTo === 'Unassigned').length;
        const groupChats = chats.filter(c => c.id.includes('@g.us')).length;
        const individualChats = chats.filter(c => !c.id.includes('@g.us')).length;
        // Team workload
        const byAssignee = chats.reduce((acc: Record<string, number>, c) => {
          const key = c.assignedTo || 'Unassigned';
          acc[key] = (acc[key] || 0) + 1;
          return acc;
        }, {});
        const teamRows = Object.entries(byAssignee).sort((a, b) => b[1] - a[1]);

        const StatCard = ({ label, value, color = 'gray', sub }: { label: string; value: string | number; color?: string; sub?: string }) => (
          <div className="bg-gray-800/60 rounded-xl p-4 border border-gray-700/50">
            <p className="text-gray-400 text-xs mb-1">{label}</p>
            <p className={`text-2xl font-bold ${
              color === 'green' ? 'text-green-400' : color === 'red' ? 'text-red-400' :
              color === 'blue' ? 'text-blue-400' : color === 'amber' ? 'text-amber-400' :
              color === 'purple' ? 'text-purple-400' : 'text-gray-300'
            }`}>{value}</p>
            {sub && <p className="text-gray-500 text-[11px] mt-0.5">{sub}</p>}
          </div>
        );

        return (
          <div className="space-y-6 overflow-y-auto max-h-[calc(100vh-260px)] pr-1">
            {/* Conversations */}
            <div>
              <p className="text-xs uppercase tracking-widest text-gray-500 font-semibold mb-3">Conversations</p>
              <div className="grid grid-cols-4 gap-3">
                <StatCard label="Total Chats" value={totalChats} color="blue" />
                <StatCard label="Active" value={activeChats} color="green" sub={`${totalChats > 0 ? Math.round(activeChats/totalChats*100) : 0}% of total`} />
                <StatCard label="Resolved" value={resolvedChats} color="gray" sub={`${totalChats > 0 ? Math.round(resolvedChats/totalChats*100) : 0}% of total`} />
                <StatCard label="Pending" value={pendingChats} color="amber" />
              </div>
            </div>

            {/* Inbox health */}
            <div>
              <p className="text-xs uppercase tracking-widest text-gray-500 font-semibold mb-3">Inbox Health</p>
              <div className="grid grid-cols-4 gap-3">
                <StatCard label="Unread in CRM" value={unreadError ? 'Unavailable' : totalUnread} color={totalUnread > 10 ? 'red' : 'green'} />
                <StatCard label="Unassigned" value={unassignedChats} color={unassignedChats > 5 ? 'red' : 'gray'} sub="need attention" />
                <StatCard label="Individual Chats" value={individualChats} color="blue" />
                <StatCard label="Group Chats" value={groupChats} color="purple" />
              </div>
            </div>

            {/* Call metrics */}
            <div>
              <p className="text-xs uppercase tracking-widest text-gray-500 font-semibold mb-3">Calls</p>
              <div className="grid grid-cols-4 gap-3">
                <StatCard label="Total Calls" value={totalCalls} color="blue" />
                <StatCard label="Calls Today" value={todaysCalls.length} color="green" />
                <StatCard label="Missed Today" value={todaysMissedCalls} color={todaysMissedCalls > 0 ? 'red' : 'green'} />
                <StatCard label="Missed Rate" value={`${missedCallRate}%`} color={missedCallRate > 30 ? 'red' : missedCallRate > 15 ? 'amber' : 'green'} sub={`${missedCalls} of ${totalCalls} calls`} />
              </div>
              {avgCallDuration > 0 && (
                <div className="mt-3 grid grid-cols-2 gap-3">
                  <StatCard label="Avg Call Duration" value={avgCallDuration >= 60 ? `${Math.floor(avgCallDuration/60)}m ${avgCallDuration%60}s` : `${avgCallDuration}s`} color="purple" />
                  <StatCard label="Total Call Time" value={totalDuration >= 3600 ? `${Math.floor(totalDuration/3600)}h ${Math.floor((totalDuration%3600)/60)}m` : totalDuration >= 60 ? `${Math.floor(totalDuration/60)}m ${totalDuration%60}s` : `${totalDuration}s`} color="blue" />
                </div>
              )}
            </div>

            {/* Team workload */}
            {teamRows.length > 0 && (
              <div>
                <p className="text-xs uppercase tracking-widest text-gray-500 font-semibold mb-3">Team Workload</p>
                <div className="bg-gray-800/60 rounded-xl border border-gray-700/50 overflow-hidden">
                  {teamRows.map(([name, count], i) => (
                    <div key={name} className={`flex items-center justify-between px-4 py-3 ${i < teamRows.length - 1 ? 'border-b border-gray-700/30' : ''}`}>
                      <div className="flex items-center gap-3">
                        <div className="w-7 h-7 rounded-full bg-gradient-to-br from-green-500 to-emerald-600 flex items-center justify-center text-white text-xs font-bold">
                          {name[0]?.toUpperCase() || '?'}
                        </div>
                        <span className="text-sm text-gray-200">{name}</span>
                      </div>
                      <div className="flex items-center gap-3">
                        <div className="w-32 h-1.5 bg-gray-700 rounded-full overflow-hidden">
                          <div className="h-full bg-green-500 rounded-full" style={{ width: `${totalChats > 0 ? (count/totalChats*100) : 0}%` }} />
                        </div>
                        <span className="text-sm font-semibold text-white w-6 text-right">{count}</span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        );
      })()}

      {/* SETUP TAB */}
      {activeTab === 'setup' && (
        <div className="space-y-4 max-h-[calc(100vh-320px)] overflow-y-auto">
          {/* WhatsApp Configuration Status */}
          <div className={`rounded-xl p-4 border ${
            connected === true ? 'bg-green-500/10 border-green-500/30' :
            connected === false ? 'bg-red-500/10 border-red-500/30' :
            'bg-gray-700/30 border-gray-600/50'
          }`}>
            <div className="flex items-center gap-3">
              {connected === true ? <Wifi className="w-5 h-5 text-green-400" /> :
               connected === false ? <WifiOff className="w-5 h-5 text-red-400" /> :
               <AlertCircle className="w-5 h-5 text-gray-400" />}
              <div>
                <p className={`font-medium ${
                  connected === true ? 'text-green-400' :
                  connected === false ? 'text-red-400' : 'text-gray-400'
                }`}>
                  {connected === true ? 'WhatsApp Connected' :
                   connected === false ? 'WhatsApp Not Connected' : 'Checking Connection...'}
                </p>
                <p className="text-gray-400 text-sm">
                  {connected === null ? 'Checking...' : connected ? 'Instance is authorized and ready' : 'The business phone is not linked right now'}
                </p>
              </div>
              {canReconnect && connected !== true && (
                <button
                  type="button"
                  onClick={() => setShowReconnect(true)}
                  className="ml-auto min-h-[44px] px-4 bg-green-600 hover:bg-green-700 text-white text-sm font-medium rounded-lg transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-green-400"
                >
                  Reconnect
                </button>
              )}
            </div>
          </div>

          {/* Evolution API Server URL — editable so the URL can be updated when Railway restarts */}
          <div className="rounded-xl p-4 border bg-gray-800/40 border-gray-700/50 space-y-3">
            <div className="flex items-center justify-between">
              <p className="text-sm font-medium text-white">Evolution API Server</p>
              {evolutionConfigSource === 'database' && (
                <span className="text-xs text-blue-400 bg-blue-500/10 border border-blue-500/20 px-2 py-0.5 rounded">Saved in DB</span>
              )}
              {evolutionConfigSource === 'env' && (
                <span className="text-xs text-gray-400 bg-gray-700/50 border border-gray-600/30 px-2 py-0.5 rounded">From env vars</span>
              )}
            </div>
            <p className="text-xs text-gray-400">
              If Evolution API moved (e.g. Railway restart changed the URL/port), update it here — no Vercel dashboard needed.
            </p>
            <div className="space-y-2">
              <input
                type="url"
                value={evolutionApiUrl}
                onChange={e => setEvolutionApiUrl(e.target.value)}
                placeholder="http://your-server:port or https://..."
                className="w-full px-3 py-2 bg-gray-900/60 border border-gray-600/50 rounded-lg text-white text-sm placeholder:text-gray-500 focus:outline-none focus:border-green-500/50"
              />
              <input
                type="password"
                value={evolutionApiKey}
                onChange={e => setEvolutionApiKey(e.target.value)}
                placeholder="API Key (leave blank to keep existing)"
                className="w-full px-3 py-2 bg-gray-900/60 border border-gray-600/50 rounded-lg text-white text-sm placeholder:text-gray-500 focus:outline-none focus:border-green-500/50"
              />
              <button
                onClick={saveEvolutionConfig}
                disabled={savingEvolutionConfig || !evolutionApiUrl.trim()}
                className="w-full px-4 py-2 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white rounded-lg text-sm font-medium transition-colors"
              >
                {savingEvolutionConfig ? '⟳ Saving…' : 'Save Server URL'}
              </button>
              {evolutionConfigResult && (
                <p className={`text-xs px-1 ${evolutionConfigResult.startsWith('✓') ? 'text-green-400' : 'text-red-400'}`}>
                  {evolutionConfigResult}
                </p>
              )}
            </div>
          </div>

          {/* Webhook Status — always shown (not gated on connected) so user can reconnect */}
          {(
            <div className={`rounded-xl p-4 border ${
              webhookStatus?.configured ? 'bg-green-500/10 border-green-500/30' : 'bg-amber-500/10 border-amber-500/30'
            }`}>
              <div className="flex items-center gap-3 mb-2">
                {webhookStatus?.configured ? <CheckCircle2 className="w-5 h-5 text-green-400" /> : <AlertCircle className="w-5 h-5 text-amber-400" />}
                <p className={`font-medium ${webhookStatus?.configured ? 'text-green-400' : 'text-amber-400'}`}>
                  Webhook {webhookStatus?.configured ? 'Configured' : 'Not Configured'}
                </p>
              </div>
              {webhookStatus?.configured && (
                <p className="text-gray-400 text-xs">URL: {webhookStatus.url}</p>
              )}
              {/* Auto-configure button — shown always so you can re-run after code changes */}
              <div className="mt-3 space-y-2">
                <button
                  onClick={autoConfigureWebhook}
                  disabled={configuringWebhook}
                  className="w-full px-4 py-2 bg-green-600 hover:bg-green-700 disabled:opacity-50 text-white rounded-lg text-sm font-medium transition-colors flex items-center justify-center gap-2"
                >
                  {configuringWebhook ? (
                    <>
                      <span className="animate-spin">⟳</span>
                      Configuring…
                    </>
                  ) : (
                    <>⚡ Auto-Configure Webhook (includes CALL events)</>
                  )}
                </button>
                {webhookConfigResult && (
                  <p className={`text-xs px-1 ${webhookConfigResult.startsWith('✓') ? 'text-green-400' : 'text-red-400'}`}>
                    {webhookConfigResult}
                  </p>
                )}
                {!webhookStatus?.configured && (
                  <p className="text-gray-500 text-xs">
                    Or manually set webhook URL to <code className="bg-gray-800 px-1 rounded">{typeof window !== 'undefined' ? window.location.origin : ''}/api/whatsapp</code> and enable: MESSAGES_UPSERT, CONNECTION_UPDATE, CALL
                  </p>
                )}
              </div>
            </div>
          )}

          {/* Browser Notifications */}
          <div className={`rounded-xl border p-4 flex items-center justify-between gap-4 ${
            notifPermission === 'granted' ? 'bg-green-500/10 border-green-500/30' :
            notifPermission === 'denied' ? 'bg-red-500/10 border-red-500/30' :
            'bg-gray-800/40 border-gray-700/50'
          }`}>
            <div className="flex items-center gap-3">
              {notifPermission === 'granted' ? <Bell className="w-5 h-5 text-green-400" /> : <BellOff className="w-5 h-5 text-gray-400" />}
              <div>
                <p className="text-white text-sm font-medium">
                  {notifPermission === 'granted' ? 'Desktop notifications enabled' :
                   notifPermission === 'denied' ? 'Notifications blocked by browser' :
                   'Enable desktop notifications'}
                </p>
                <p className="text-gray-400 text-xs mt-0.5">
                  {notifPermission === 'granted' ? 'You will be alerted when new messages arrive in background tabs' :
                   notifPermission === 'denied' ? 'Allow in browser site settings, then refresh' :
                   'Get alerted instantly when customers message you'}
                </p>
              </div>
            </div>
            {notifPermission === 'default' && (
              <button
                onClick={requestNotifPermission}
                className="flex-shrink-0 px-4 py-2 bg-green-600 hover:bg-green-700 text-white rounded-lg text-sm font-medium transition-colors"
              >
                Enable
              </button>
            )}
          </div>

          {/* Setup Guide */}
          <div className="bg-gray-800/40 rounded-xl border border-gray-700/50 p-6">
            <h3 className="text-white font-semibold mb-4">Evolution API Setup Guide</h3>
            <div className="space-y-4">
              {[
                { step: '1', title: 'Evolution API Server Running', desc: 'Your Evolution API instance should be running (Railway, Docker, or VPS). Check EVOLUTION_API_URL in Vercel env vars.', done: connected !== null },
                { step: '2', title: 'Link WhatsApp Business', desc: 'In Settings → Integrations → Link WhatsApp. Scan the QR code with your WhatsApp Business phone.', done: connected === true },
                { step: '3', title: 'Configure Webhook', desc: 'Click "Auto-Configure Webhook" above — sets URL and enables MESSAGES_UPSERT, CONNECTION_UPDATE, and CALL events automatically.', done: webhookStatus?.configured || false },
                { step: '4', title: 'Environment Variables Set', desc: 'EVOLUTION_API_URL and EVOLUTION_API_KEY added to Vercel project settings.', done: connected !== null },
              ].map(item => (
                <div key={item.step} className={`flex items-start gap-4 p-4 rounded-xl ${
                  item.done ? 'bg-green-500/10 border border-green-500/20' : 'bg-gray-700/30'
                }`}>
                  <div className={`w-8 h-8 rounded-full flex items-center justify-center flex-shrink-0 font-bold text-sm ${
                    item.done ? 'bg-green-500 text-white' : 'bg-gray-600 text-gray-400'
                  }`}>
                    {item.done ? 'OK' : item.step}
                  </div>
                  <div>
                    <p className="text-white font-medium text-sm">{item.title}</p>
                    <p className="text-gray-400 text-xs mt-0.5">{item.desc}</p>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Environment Variables Info */}
          <div className="bg-gray-800/40 rounded-xl border border-gray-700/50 p-6">
            <h3 className="text-white font-semibold mb-4">Environment Variables</h3>
            <p className="text-gray-400 text-sm mb-4">
              Add these in Vercel Dashboard → Your Project → Settings → Environment Variables:
            </p>
            <div className="space-y-3">
              <div className="flex items-center justify-between p-3 bg-gray-700/40 rounded-lg">
                <span className="text-gray-400 text-sm">EVOLUTION_API_URL</span>
                <span className="text-blue-400 text-xs">Required</span>
              </div>
              <div className="flex items-center justify-between p-3 bg-gray-700/40 rounded-lg">
                <span className="text-gray-400 text-sm">EVOLUTION_API_KEY</span>
                <span className="text-blue-400 text-xs">Required</span>
              </div>
            </div>
          </div>

          {/* Important Note */}
          <div className="bg-amber-500/10 rounded-xl border border-amber-500/30 p-4">
            <p className="text-amber-400 font-medium flex items-center gap-2">
              <AlertCircle className="w-4 h-4" />
              Keep Evolution API Server Running
            </p>
            <p className="text-gray-400 text-sm mt-1">
              Your Evolution API server must stay online 24/7 to receive messages. If hosted on Railway, ensure it has sufficient credits and the service isn't sleeping.
            </p>
          </div>
        </div>
      )}

      {/* CALLING UI OVERLAY */}
      {callingChatId && (
        <div className="fixed inset-0 bg-black/80 flex items-center justify-center z-50">
          <div className="bg-gray-900 rounded-3xl p-8 text-center max-w-sm w-full mx-4 border border-gray-700">
            {/* Contact Avatar */}
            <div className="w-24 h-24 rounded-full overflow-hidden bg-gradient-to-br from-green-500 to-emerald-600 flex items-center justify-center text-white font-bold text-3xl mx-auto mb-6">
              {avatars[callingChatId]
                ? <ProtectedImage src={`/api/whatsapp?action=mediaProxy&url=${encodeURIComponent(avatars[callingChatId])}`} alt="" className="w-full h-full object-cover" />
                : selectedChat?.name.charAt(0).toUpperCase()}
            </div>

            {/* Contact Name */}
            <h2 className="text-white text-2xl font-bold mb-2">
              {selectedChat?.name}
            </h2>

            {/* Call Status */}
            <p className="text-gray-400 text-sm mb-6">
              Calling...
            </p>

            {/* Timer */}
            <div className="bg-gray-800/50 rounded-2xl py-4 px-6 mb-6">
              <p className="text-green-400 text-3xl font-bold font-mono">
                {`${Math.floor(callTimer / 60).toString().padStart(2, '0')}:${(callTimer % 60).toString().padStart(2, '0')}`}
              </p>
            </div>

            {/* End Call Button */}
            <button
              onClick={endCall}
              className="w-full flex items-center justify-center gap-3 px-6 py-4 bg-red-600 hover:bg-red-700 text-white rounded-full font-semibold transition-colors mb-4"
            >
              <Phone className="w-5 h-5 rotate-135" />
              End Call
            </button>

            {/* Speaker Toggle */}
            <button
              className="w-full px-6 py-3 bg-gray-800 hover:bg-gray-700 text-gray-300 rounded-full text-sm transition-colors"
            >
              Speaker Off
            </button>
          </div>
        </div>
      )}

      {/* Forward Message Modal */}
      {forwardMsg && (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4" onClick={() => setForwardMsg(null)}>
          <div className="bg-gray-900 border border-gray-700 rounded-2xl w-full max-w-sm shadow-2xl" onClick={e => e.stopPropagation()}>
            <div className="flex items-center justify-between px-5 py-4 border-b border-gray-800">
              <div className="flex items-center gap-2">
                <Share2 className="w-4 h-4 text-green-400" />
                <h3 className="text-white font-semibold">Forward to...</h3>
              </div>
              <button onClick={() => setForwardMsg(null)} className="text-gray-400 hover:text-white"><X className="w-4 h-4" /></button>
            </div>
            {forwardMsg.text && (
              <div className="mx-4 mt-3 px-3 py-2 bg-gray-800 rounded-lg border-l-2 border-green-500">
                <p className="text-gray-300 text-xs truncate">{forwardMsg.text}</p>
              </div>
            )}
            <div className="max-h-72 overflow-y-auto py-2">
              {chats.filter(c => (c as any).status !== 'archived' && c.id !== selectedChat?.id).map(chat => (
                <button
                  key={chat.id}
                  onClick={() => forwardMessage(chat.id)}
                  disabled={forwardingTo === chat.id}
                  className="w-full flex items-center gap-3 px-4 py-2.5 hover:bg-gray-800 transition-colors disabled:opacity-60"
                >
                  <div className="w-9 h-9 rounded-full bg-gradient-to-br from-green-500 to-emerald-600 flex items-center justify-center text-white font-bold text-sm flex-shrink-0">
                    {chat.name.charAt(0).toUpperCase()}
                  </div>
                  <div className="flex-1 text-left">
                    <p className="text-white text-sm font-medium truncate">{chat.name}</p>
                    <p className="text-gray-500 text-[11px] truncate">{chat.lastMessage}</p>
                  </div>
                  {forwardingTo === chat.id && <Loader2 className="w-4 h-4 text-green-400 animate-spin flex-shrink-0" />}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Contact Info Panel */}
      {showContactInfo && selectedChat && (
        <div className="fixed inset-0 z-50 flex justify-end" onClick={() => setShowContactInfo(false)}>
          <div className="w-80 h-full bg-gray-900 border-l border-gray-700 shadow-2xl flex flex-col overflow-y-auto" onClick={e => e.stopPropagation()}>
            <div className="flex items-center justify-between px-5 py-4 border-b border-gray-800">
              <h3 className="font-semibold text-white">Contact Info</h3>
              <button className="p-1.5 hover:bg-gray-800 rounded-lg transition-colors" onClick={() => setShowContactInfo(false)}>
                <X className="w-4 h-4 text-gray-400" />
              </button>
            </div>
            <div className="p-5 flex flex-col items-center gap-4 border-b border-gray-800">
              <div className="w-20 h-20 rounded-full overflow-hidden bg-gradient-to-br from-green-500 to-emerald-600 flex items-center justify-center text-white font-bold text-2xl flex-shrink-0">
                {avatars[selectedChat.id]
                  ? <ProtectedImage src={`/api/whatsapp?action=mediaProxy&url=${encodeURIComponent(avatars[selectedChat.id])}`} alt="" className="w-full h-full object-cover" />
                  : selectedChat.name.charAt(0).toUpperCase()}
              </div>
              <div className="text-center">
                <p className="text-lg font-bold text-white">{selectedChat.name}</p>
                <p className="text-sm text-gray-400 mt-0.5">{selectedChat.phone || selectedChat.id?.split('@')[0]}</p>
              </div>
            </div>
            <div className="p-5 space-y-4">
              <div className="space-y-2">
                <p className="text-xs uppercase tracking-widest text-gray-500 font-bold">Status</p>
                <div className="flex items-center gap-2">
                  <span className={`w-2 h-2 rounded-full ${selectedChat.status === 'resolved' ? 'bg-green-400' : selectedChat.status === 'pending' ? 'bg-amber-400' : 'bg-blue-400'}`} />
                  <span className="text-sm text-gray-300 capitalize">{selectedChat.status || 'open'}</span>
                </div>
              </div>
              {selectedChat.assignedTo && (
                <div className="space-y-2">
                  <p className="text-xs uppercase tracking-widest text-gray-500 font-bold">Assigned To</p>
                  <p className="text-sm text-gray-300">{selectedChat.assignedTo}</p>
                </div>
              )}
              <div className="space-y-2">
                <p className="text-xs uppercase tracking-widest text-gray-500 font-bold">WhatsApp ID</p>
                <p className="text-sm text-gray-400 font-mono break-all">{selectedChat.id}</p>
              </div>
              {selectedUnread?.unreadKnown && selectedUnread.unread > 0 && (
                <div className="space-y-2">
                  <p className="text-xs uppercase tracking-widest text-gray-500 font-bold">Unread Messages</p>
                  <span className="inline-flex items-center justify-center px-2.5 py-0.5 rounded-full bg-green-500/20 text-green-400 text-sm font-bold">{unreadBadge(selectedUnread?.unread || 0)}</span>
                </div>
              )}
            </div>
            <div className="p-5 mt-auto border-t border-gray-800 space-y-2">
              <button
                onClick={() => {
                  const phone = (selectedChat.phone || selectedChat.id?.split('@')[0] || '').replace(/\D/g, '');
                  localStorage.setItem('contacts_search', phone);
                  window.location.hash = '#/contacts';
                  setShowContactInfo(false);
                }}
                className="w-full flex items-center justify-center gap-2 bg-amber-600 hover:bg-amber-700 text-white text-sm font-medium py-2.5 rounded-xl transition-colors"
              >
                <User className="w-4 h-4" /> Open in CRM
              </button>
              <button
                onClick={() => { window.open(`https://wa.me/${(selectedChat.phone || selectedChat.id?.split('@')[0] || '').replace(/\D/g, '')}`, '_blank'); setShowContactInfo(false); }}
                className="w-full flex items-center justify-center gap-2 bg-green-700 hover:bg-green-600 text-white text-sm font-medium py-2.5 rounded-xl transition-colors"
              >
                <Phone className="w-4 h-4" /> Open in WhatsApp
              </button>
            </div>
          </div>
        </div>
      )}

      {showReconnect && canReconnect && (
        <WhatsAppReconnect
          relink={relinkMode}
          onClose={() => { setShowReconnect(false); setRelinkMode(false); }}
          onConnected={() => { void checkStatus(); void checkWebhookStatus(); }}
        />
      )}

      {/* Lightbox */}
      {lightboxUrl && (
        <div role="dialog" aria-modal="true" aria-label="Image preview" className="fixed inset-0 z-50 bg-black/90 flex items-center justify-center" onClick={() => setLightboxUrl(null)}>
          <button aria-label="Close image preview" className="absolute top-4 right-4 text-white/70 hover:text-white p-2 rounded-full bg-black/40" onClick={() => setLightboxUrl(null)}>
            <X className="w-6 h-6" />
          </button>
          <ProtectedImage src={lightboxUrl} alt="Media" className="max-w-[90vw] max-h-[90vh] object-contain rounded-xl shadow-2xl" onClick={e => e.stopPropagation()} />
          <ProtectedDownload href={lightboxUrl} download className="absolute bottom-4 right-4 flex items-center gap-2 px-4 py-2 bg-green-600 hover:bg-green-700 text-white rounded-lg text-sm font-medium" onClick={e => e.stopPropagation()}>
            <Download className="w-4 h-4" /> Download
          </ProtectedDownload>
        </div>
      )}
    </div>
  );
}
