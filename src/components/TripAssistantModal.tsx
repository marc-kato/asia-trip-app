import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type FormEvent,
  type KeyboardEvent,
  type SetStateAction
} from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Bus,
  Calendar,
  Check,
  CheckCircle2,
  CheckSquare,
  Clock,
  CloudOff,
  Compass,
  ExternalLink,
  Globe,
  Layers,
  LayoutGrid,
  Loader2,
  MapPin,
  Mic,
  Pencil,
  Plus,
  PlusCircle,
  RotateCcw,
  Search,
  Send,
  ShoppingBag,
  Sparkles,
  Square,
  Trash2,
  Undo2,
  Volume2,
  VolumeX,
  X
} from 'lucide-react';
import { getItemLocations } from '../lib/itineraryLocations';
import { safeHttpUrl } from '../lib/url';
import type { TripData } from '../data/fallbackSeed';
import type { City, TransportKind, Traveler } from '../data/types';
import { TRANSPORT_KIND_META } from '../lib/transportBookings';
import {
  canCombinePendingPlanCards,
  combinePendingPlanCards,
  formatIsoDateShort,
  getActionCardCityWarnings,
  isEditableAssistantAction,
  rebuildActionSummary,
  removeLocationFromActionCard,
  restoreLocationToActionCard,
  splitGroupedPlanCard,
  type ActionCityWarningSuggestion
} from '../lib/assistantCardUtils';
import {
  buildCompactTripContext,
  extractLocationInputs,
  getActionLocationInputs,
  resolveLocationForAssistant,
  sendAssistantMessage,
  transcribeVoiceClip,
  type ActionCardState,
  type AssistantAction,
  type AssistantChatMessage,
  type AssistantHistoryTurn
} from '../lib/assistantService';
import { formatBusinessStatusWarning } from '../lib/placeDetails';
import type { PlaceResult } from '../lib/placeSearch';
import {
  isSpeechSynthesisSupported,
  isVoiceCaptureSupported,
  joinTranscriptParts,
  MAX_VOICE_SECONDS,
  speakAssistantReply,
  startVoiceCapture,
  stopAssistantSpeech,
  type ActiveVoiceCapture,
  type CapturedVoiceClip
} from '../lib/voiceInput';
import { AssistantActionEditor } from './AssistantActionEditor';
import { AssistantMarkdown } from './AssistantMarkdown';
import { ModalShell } from './ModalShell';

export interface AssistantActionExecutionResult {
  error: string | null;
  detailText?: string;
  undoLabel?: string;
  undoFn?: () => Promise<string | null>;
  savedItemId?: number;
  savedTravelDayId?: number;
  savedTransportBookingId?: number;
}

interface TripAssistantModalProps {
  tripData: TripData;
  currentTraveler: Traveler;
  activeCity: City;
  activeTab: 'itinerary' | 'map' | 'stays' | 'docs';
  todayIso: string;
  isOnline: boolean;
  previewMode: boolean;
  messages: AssistantChatMessage[];
  setMessages: Dispatch<SetStateAction<AssistantChatMessage[]>>;
  onExecuteAction: (
    action: AssistantAction,
    preResolvedPlace?: PlaceResult | null,
    preResolvedPlaces?: Record<string, PlaceResult>
  ) => Promise<AssistantActionExecutionResult>;
  onEditSavedItem?: (itemId: number) => void;
  onEditSavedTravelDay?: (travelDayId: number) => void;
  onOpenSavedTransportBooking?: (bookingId: number) => void;
  onClose: () => void;
}

function makeMsgId(): string {
  return `msg-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

function formatSeconds(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

function getActionIcon(tool: string) {
  switch (tool) {
    case 'add_plan':
      return PlusCircle;
    case 'update_plan':
      return Pencil;
    case 'delete_plan':
    case 'delete_shopping_item':
    case 'delete_transport_booking':
      return Trash2;
    case 'vote_location':
      return CheckCircle2;
    case 'toggle_doc_check':
      return CheckSquare;
    case 'add_shopping_item':
      return ShoppingBag;
    case 'save_travel_day':
      return Calendar;
    case 'save_transport_booking':
      return Bus;
    case 'navigate_app':
      return Compass;
    default:
      return Sparkles;
  }
}

export function TripAssistantModal({
  tripData,
  currentTraveler,
  activeCity,
  activeTab,
  todayIso,
  isOnline,
  previewMode,
  messages,
  setMessages,
  onExecuteAction,
  onEditSavedItem,
  onEditSavedTravelDay,
  onOpenSavedTransportBooking,
  onClose
}: TripAssistantModalProps) {
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [isListening, setIsListening] = useState(false);
  const [listeningSec, setListeningSec] = useState(0);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [readAloud, setReadAloud] = useState(false);
  const [editingCardKeys, setEditingCardKeys] = useState<Record<string, boolean>>({});

  const voiceCaptureRef = useRef<ActiveVoiceCapture | null>(null);
  const voiceStartingRef = useRef(false);
  const voiceTimerRef = useRef<number | null>(null);
  const transcribeAbortRef = useRef<AbortController | null>(null);
  const resolveSeqRef = useRef<Record<string, number>>({});
  const mountedRef = useRef(true);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const scrollEndRef = useRef<HTMLDivElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const readAloudRef = useRef(readAloud);
  readAloudRef.current = readAloud;

  const canUseVoiceToText = useMemo(() => isVoiceCaptureSupported(), []);
  const canSpeak = useMemo(() => isSpeechSynthesisSupported(), []);
  const canEditShared = currentTraveler.role === 'admin' || currentTraveler.role === 'editor';

  const starterPrompts = useMemo(() => {
    const prompts = [
      `What's our schedule in ${activeCity.name}?`,
      `What's left on my checklist?`,
      `What flight do we take next?`
    ];
    if (canEditShared) {
      prompts.push(`Add a dinner plan in ${activeCity.name} at 7pm`);
    } else {
      prompts.push(`Add sunscreen to my shopping list`);
    }
    return prompts;
  }, [activeCity.name, canEditShared]);

  useEffect(() => {
    scrollEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, sending]);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    if (!input) {
      el.style.height = '40px';
      el.style.overflowY = 'hidden';
      return;
    }
    el.style.height = 'auto';
    const nextHeight = Math.min(el.scrollHeight, 112);
    el.style.height = `${Math.max(40, nextHeight)}px`;
    el.style.overflowY = el.scrollHeight > 112 ? 'auto' : 'hidden';
  }, [input]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      voiceCaptureRef.current?.cancel();
      voiceCaptureRef.current = null;
      if (voiceTimerRef.current !== null) {
        window.clearInterval(voiceTimerRef.current);
        voiceTimerRef.current = null;
      }
      transcribeAbortRef.current?.abort();
      transcribeAbortRef.current = null;
      abortRef.current?.abort();
      stopAssistantSpeech();
    };
  }, []);

  function cardEditKey(messageId: string, actionId: string): string {
    return `${messageId}::${actionId}`;
  }

  function setCardEditing(messageId: string, actionId: string, editing: boolean) {
    const key = cardEditKey(messageId, actionId);
    setEditingCardKeys((prev) => {
      if (editing) {
        if (prev[key]) return prev;
        return { ...prev, [key]: true };
      }
      if (!prev[key]) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
  }

  function updateActionState(
    messageId: string,
    actionId: string,
    updater: (prev: ActionCardState) => ActionCardState
  ) {
    setMessages((prev) =>
      prev.map((m) => {
        if (m.id !== messageId || !m.actions) return m;
        return {
          ...m,
          actions: m.actions.map((card) => (card.action.id === actionId ? updater(card) : card))
        };
      })
    );
  }

  function resolveCardLocations(messageId: string, action: AssistantAction) {
    if (action.tool !== 'add_plan' && action.tool !== 'update_plan') return;
    const locInputs = getActionLocationInputs(action).filter(
      (loc) => loc.name.trim().length >= 2
    );
    const seqKey = cardEditKey(messageId, action.id);
    const seq = (resolveSeqRef.current[seqKey] ?? 0) + 1;
    resolveSeqRef.current[seqKey] = seq;

    if (locInputs.length === 0) return;

    const existingItem =
      action.tool === 'update_plan' && typeof action.args.item_id === 'number'
        ? tripData.itineraryItems.find((it) => it.id === action.args.item_id)
        : null;
    const targetCityId =
      action.args.city_id === null
        ? null
        : typeof action.args.city_id === 'number'
          ? action.args.city_id
          : (existingItem ? existingItem.city_id : activeCity.id);
    const targetCity =
      targetCityId !== null
        ? (tripData.cities.find((c) => c.id === targetCityId) ?? activeCity)
        : null;

    for (const locInput of locInputs) {
      const key = locInput.name.trim().toLowerCase();
      void resolveLocationForAssistant(locInput.name, targetCity, tripData).then(
        ({ matchedPlace }) => {
          if (!mountedRef.current || resolveSeqRef.current[seqKey] !== seq) return;
          if (matchedPlace) {
            updateActionState(messageId, action.id, (prev) => ({
              ...prev,
              ...(locInputs.length === 1 ? { resolvedPlace: matchedPlace } : {}),
              resolvedPlaces: {
                ...(prev.resolvedPlaces ?? {}),
                [key]: matchedPlace
              }
            }));
          }
        }
      );
    }
  }

  async function runActionCard(messageId: string, card: ActionCardState) {
    setCardEditing(messageId, card.action.id, false);
    updateActionState(messageId, card.action.id, (prev) => ({
      ...prev,
      status: 'applying',
      errorMessage: undefined
    }));

    try {
      const result = await onExecuteAction(
        card.action,
        card.resolvedPlace ?? null,
        card.resolvedPlaces
      );
      if (!mountedRef.current) return;
      if (result.error) {
        updateActionState(messageId, card.action.id, (prev) => ({
          ...prev,
          status: 'error',
          errorMessage: result.error ?? 'Could not apply this action.'
        }));
        return;
      }

      updateActionState(messageId, card.action.id, (prev) => ({
        ...prev,
        status: 'applied',
        detailText: result.detailText ?? prev.detailText,
        undoLabel: result.undoLabel,
        undoFn: result.undoFn,
        savedItemId: result.savedItemId,
        savedTravelDayId: result.savedTravelDayId,
        savedTransportBookingId: result.savedTransportBookingId
      }));
    } catch (err) {
      if (!mountedRef.current) return;
      updateActionState(messageId, card.action.id, (prev) => ({
        ...prev,
        status: 'error',
        errorMessage:
          err instanceof Error && err.message
            ? err.message
            : 'Could not apply this action. Please try again.'
      }));
    }
  }

  function handleApplyCardEdit(
    messageId: string,
    card: ActionCardState,
    nextAction: AssistantAction,
    resetResolved: boolean,
    confirmImmediately: boolean
  ) {
    const nextCard: ActionCardState = {
      ...card,
      action: nextAction,
      status: 'pending',
      errorMessage: undefined,
      dismissedLocations: undefined,
      ...(resetResolved ? { resolvedPlace: null, resolvedPlaces: undefined } : {})
    };

    setCardEditing(messageId, card.action.id, false);
    updateActionState(messageId, card.action.id, () => nextCard);

    if (confirmImmediately) {
      void runActionCard(messageId, nextCard);
    } else if (resetResolved) {
      resolveCardLocations(messageId, nextAction);
    }
  }

  function handlePreviewWarningSuggestion(
    messageId: string,
    card: ActionCardState,
    suggestion: ActionCityWarningSuggestion
  ) {
    const nextArgs: Record<string, unknown> = { ...card.action.args };
    let resetResolved = false;

    if (suggestion.type === 'switch_city' && suggestion.cityId !== undefined) {
      nextArgs.city_id = suggestion.cityId;
      resetResolved = true;
    } else if (suggestion.type === 'set_date' && suggestion.date) {
      nextArgs.item_date = suggestion.date;
    } else {
      return;
    }

    const nextAction: AssistantAction = { ...card.action, args: nextArgs };
    nextAction.summary = rebuildActionSummary(nextAction, tripData);

    updateActionState(messageId, card.action.id, (prev) => ({
      ...prev,
      action: nextAction,
      ...(resetResolved ? { resolvedPlace: null, resolvedPlaces: undefined } : {})
    }));

    if (resetResolved) {
      resolveCardLocations(messageId, nextAction);
    }
  }

  async function handleUndoAction(messageId: string, card: ActionCardState) {
    if (!card.undoFn) return;
    updateActionState(messageId, card.action.id, (prev) => ({
      ...prev,
      status: 'applying',
      errorMessage: undefined
    }));

    try {
      const err = await card.undoFn();
      if (!mountedRef.current) return;
      if (err) {
        updateActionState(messageId, card.action.id, (prev) => ({
          ...prev,
          status: 'applied',
          errorMessage: `Undo failed: ${err}`
        }));
        return;
      }

      updateActionState(messageId, card.action.id, (prev) => ({
        ...prev,
        status: 'undone',
        undoFn: undefined
      }));
    } catch (err) {
      if (!mountedRef.current) return;
      updateActionState(messageId, card.action.id, (prev) => ({
        ...prev,
        status: 'applied',
        errorMessage: `Undo failed: ${
          err instanceof Error && err.message ? err.message : 'Unexpected error.'
        }`
      }));
    }
  }

  function handleCancelAction(messageId: string, actionId: string) {
    setCardEditing(messageId, actionId, false);
    updateActionState(messageId, actionId, (prev) => ({
      ...prev,
      status: 'cancelled'
    }));
  }

  function handleRestoreCancelledAction(messageId: string, actionId: string) {
    updateActionState(messageId, actionId, (prev) =>
      prev.status === 'cancelled' ? { ...prev, status: 'pending', errorMessage: undefined } : prev
    );
  }

  function handleRemoveCardLocation(
    messageId: string,
    actionId: string,
    locationName: string
  ) {
    updateActionState(messageId, actionId, (prev) => {
      const next = removeLocationFromActionCard(prev, locationName, tripData);
      return next ?? prev;
    });
  }

  function handleRestoreCardLocation(
    messageId: string,
    actionId: string,
    locationName: string
  ) {
    updateActionState(messageId, actionId, (prev) => {
      const next = restoreLocationToActionCard(prev, locationName, tripData);
      return next ?? prev;
    });
  }

  function handleSplitPlanCard(messageId: string, actionId: string) {
    setCardEditing(messageId, actionId, false);
    setMessages((prev) =>
      prev.map((m) => {
        if (m.id !== messageId || !m.actions) return m;
        const idx = m.actions.findIndex((c) => c.action.id === actionId);
        if (idx === -1) return m;
        const splitCards = splitGroupedPlanCard(m.actions[idx], tripData);
        if (!splitCards) return m;
        const nextActions = [
          ...m.actions.slice(0, idx),
          ...splitCards,
          ...m.actions.slice(idx + 1)
        ];
        return { ...m, actions: nextActions };
      })
    );
  }

  function handleCombinePlanCards(messageId: string) {
    setMessages((prev) =>
      prev.map((m) => {
        if (m.id !== messageId || !m.actions) return m;
        const combined = combinePendingPlanCards(m.actions, tripData);
        if (!combined) return m;
        return { ...m, actions: combined };
      })
    );
  }

  async function handleConfirmAllPlans(messageId: string, pendingCards: ActionCardState[]) {
    for (const card of pendingCards) {
      if (!mountedRef.current) break;
      await runActionCard(messageId, card);
    }
  }

  function handleCancelAllPlans(messageId: string) {
    setMessages((prev) =>
      prev.map((m) => {
        if (m.id !== messageId || !m.actions) return m;
        return {
          ...m,
          actions: m.actions.map((card) =>
            card.action.tool === 'add_plan' &&
            card.action.tier === 'confirm' &&
            card.status === 'pending'
              ? { ...card, status: 'cancelled' }
              : card
          )
        };
      })
    );
  }

  function clearVoiceTimer() {
    if (voiceTimerRef.current !== null) {
      window.clearInterval(voiceTimerRef.current);
      voiceTimerRef.current = null;
    }
  }

  function cancelActiveVoice() {
    voiceCaptureRef.current?.cancel();
    voiceCaptureRef.current = null;
    clearVoiceTimer();
    transcribeAbortRef.current?.abort();
    transcribeAbortRef.current = null;
    setIsListening(false);
    setListeningSec(0);
    setIsTranscribing(false);
  }

  async function transcribeClipIntoInput(clip: CapturedVoiceClip) {
    if (!mountedRef.current) return;
    const controller = new AbortController();
    transcribeAbortRef.current = controller;
    setIsTranscribing(true);
    setVoiceError(null);

    try {
      const res = await transcribeVoiceClip({
        clip,
        cityNames: tripData.cities.map((c) => c.name),
        signal: controller.signal
      });
      if (!mountedRef.current) return;
      if (res.error) {
        setVoiceError(res.error);
        return;
      }
      if (res.transcript) {
        setInput((prev) => joinTranscriptParts(prev, res.transcript));
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      if (mountedRef.current) {
        setVoiceError('Could not convert speech to text. Please try again.');
      }
    } finally {
      if (transcribeAbortRef.current === controller) {
        transcribeAbortRef.current = null;
      }
      if (mountedRef.current) {
        setIsTranscribing(false);
      }
    }
  }

  async function submitTurn(text: string) {
    const cleanText = text.trim();
    if (!cleanText || sending || isListening || isTranscribing) return;

    setVoiceError(null);
    stopAssistantSpeech();

    const userMessage: AssistantChatMessage = {
      id: makeMsgId(),
      role: 'user',
      text: cleanText,
      createdAt: new Date().toISOString()
    };

    const history: AssistantHistoryTurn[] = messages
      .filter((m) => !m.error && !m.setupHint)
      .slice(-10)
      .map((m) => ({
        role: m.role === 'user' ? 'user' : 'model',
        text: m.text
      }));

    setMessages((prev) => [...prev, userMessage]);
    setInput('');
    setSending(true);

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const context = buildCompactTripContext(tripData, {
        todayIso,
        activeCityId: activeCity.id,
        activeTab,
        currentTravelerId: currentTraveler.id
      });

      const res = await sendAssistantMessage({
        message: cleanText,
        history,
        context,
        signal: controller.signal
      });
      if (!mountedRef.current) return;

      const assistantMsgId = makeMsgId();
      const actionCards: ActionCardState[] = res.actions.map((action) => ({
        action,
        status: action.tier === 'auto' ? 'applying' : 'pending'
      }));

      const assistantMessage: AssistantChatMessage = {
        id: assistantMsgId,
        role: 'assistant',
        text: res.reply,
        createdAt: new Date().toISOString(),
        actions: actionCards.length > 0 ? actionCards : undefined,
        verification: res.verification,
        error: Boolean(res.error) && res.configured,
        setupHint: !res.configured
      };

      setMessages((prev) => [...prev, assistantMessage]);

      if (readAloudRef.current && res.configured && !res.error) {
        speakAssistantReply(res.reply);
      }

      // Auto-execute tier="auto" actions sequentially, and enrich place previews for tier="confirm" plans
      for (const card of actionCards) {
        if (!mountedRef.current) break;
        if (card.action.tier === 'auto') {
          await runActionCard(assistantMsgId, card);
        } else if (card.action.tool === 'add_plan' || card.action.tool === 'update_plan') {
          resolveCardLocations(assistantMsgId, card.action);
        }
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      if (!mountedRef.current) return;
      setMessages((prev) => [
        ...prev,
        {
          id: makeMsgId(),
          role: 'assistant',
          text: 'Something went wrong talking to Trip Assistant. Please try again.',
          createdAt: new Date().toISOString(),
          error: true
        }
      ]);
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
      }
      if (mountedRef.current) {
        setSending(false);
      }
    }
  }

  function handleFormSubmit(e: FormEvent) {
    e.preventDefault();
    void submitTurn(input);
  }

  function handleTextareaKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void submitTurn(input);
    }
  }

  async function handleFinishVoiceInput() {
    const active = voiceCaptureRef.current;
    if (!active) return;
    voiceCaptureRef.current = null;
    clearVoiceTimer();
    setIsListening(false);
    setListeningSec(0);

    try {
      const clip = await active.stop();
      await transcribeClipIntoInput(clip);
    } catch (err) {
      if (mountedRef.current) {
        setVoiceError(err instanceof Error ? err.message : 'Could not capture microphone audio.');
      }
    }
  }

  async function handleToggleVoiceInput() {
    if (sending || isTranscribing || voiceStartingRef.current) return;

    if (isListening) {
      await handleFinishVoiceInput();
      return;
    }

    setVoiceError(null);
    stopAssistantSpeech();
    voiceStartingRef.current = true;

    try {
      const active = await startVoiceCapture({
        maxSeconds: MAX_VOICE_SECONDS,
        onAutoStop: (clip) => {
          voiceCaptureRef.current = null;
          clearVoiceTimer();
          if (!mountedRef.current) return;
          setIsListening(false);
          setListeningSec(0);
          void transcribeClipIntoInput(clip);
        },
        onError: (msg) => {
          voiceCaptureRef.current = null;
          clearVoiceTimer();
          if (!mountedRef.current) return;
          setIsListening(false);
          setListeningSec(0);
          setVoiceError(msg);
        }
      });

      if (!mountedRef.current) {
        active.cancel();
        return;
      }

      voiceCaptureRef.current = active;
      setIsListening(true);
      setListeningSec(0);
      voiceTimerRef.current = window.setInterval(() => {
        setListeningSec((s) => Math.min(MAX_VOICE_SECONDS, s + 1));
      }, 1000);
    } catch (err) {
      if (mountedRef.current) {
        setIsListening(false);
        setListeningSec(0);
        setVoiceError(err instanceof Error ? err.message : 'Could not start microphone.');
      }
    } finally {
      voiceStartingRef.current = false;
    }
  }

  function handleCancelVoiceInput() {
    cancelActiveVoice();
    setVoiceError(null);
  }

  function renderActionPreviewDetails(
    card: ActionCardState,
    messageId: string,
    options?: { allowQuickEdit?: boolean; allowSplit?: boolean }
  ) {
    const { action, resolvedPlace, resolvedPlaces } = card;
    const args = action.args;
    const allowQuickEdit = Boolean(options?.allowQuickEdit);
    const allowSplit = Boolean(options?.allowSplit);

    if (action.tool === 'add_plan' || action.tool === 'update_plan') {
      const existingItem =
        action.tool === 'update_plan' && typeof args.item_id === 'number'
          ? tripData.itineraryItems.find((it) => it.id === args.item_id)
          : null;
      const cityId =
        args.city_id === null
          ? null
          : typeof args.city_id === 'number'
            ? args.city_id
            : existingItem?.city_id ?? null;
      const cityName =
        cityId !== null
          ? (tripData.cities.find((c) => c.id === cityId)?.name ?? null)
          : args.city_id === null || (existingItem && existingItem.city_id === null)
            ? 'Trip-wide'
            : null;

      const prevDateIso = existingItem?.item_date ?? null;
      const nextDateIso =
        args.item_date === null
          ? null
          : typeof args.item_date === 'string'
            ? args.item_date
            : prevDateIso;
      const dateChanged = Boolean(
        existingItem &&
          (args.item_date === null || typeof args.item_date === 'string') &&
          nextDateIso !== prevDateIso
      );
      const formatDateLabel = (iso: string | null) => (iso ? formatIsoDateShort(iso) : 'Anytime');
      const dateStr = dateChanged
        ? `${formatDateLabel(prevDateIso)} → ${formatDateLabel(nextDateIso)}`
        : formatDateLabel(nextDateIso);

      const prevTime = existingItem?.time_label?.trim() || null;
      const nextTime =
        args.time_label === null
          ? null
          : typeof args.time_label === 'string'
            ? args.time_label.trim() || null
            : prevTime;
      const timeChanged = Boolean(
        existingItem &&
          (args.time_label === null || typeof args.time_label === 'string') &&
          nextTime !== prevTime
      );
      const timeStr = timeChanged
        ? `${prevTime ?? 'No time'} → ${nextTime ?? 'No time'}`
        : nextTime;

      const categoryStr = typeof args.category === 'string' ? args.category : null;
      const statusStr =
        typeof args.status === 'string'
          ? args.status === 'tentative'
            ? 'idea'
            : args.status
          : null;
      const notesStr = typeof args.notes === 'string' ? args.notes : null;

      const addLocs =
        action.tool === 'update_plan' ? extractLocationInputs(args.add_locations) : [];
      const removeLocs =
        action.tool === 'update_plan' && Array.isArray(args.remove_locations)
          ? args.remove_locations.filter((r): r is string => typeof r === 'string' && r.trim().length > 0)
          : [];
      const planLocs = addLocs.length > 0 ? [] : getActionLocationInputs(action);
      const dismissedLocs = allowQuickEdit ? (card.dismissedLocations ?? []) : [];

      const renderLocList = (
        locs: Array<{ name: string; note?: string }>,
        heading?: string,
        canSplitList = false
      ) => {
        const showRemoveBtn = allowQuickEdit && locs.length > 1;
        const showSplitBtn = canSplitList && allowSplit && locs.length > 1;

        return (
          <div className="space-y-1.5 pt-0.5">
            {(heading || showSplitBtn) && (
              <div className="flex items-center justify-between gap-2">
                {heading ? (
                  <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                    {heading}
                  </div>
                ) : (
                  <span />
                )}
                {showSplitBtn && (
                  <button
                    type="button"
                    onClick={() => handleSplitPlanCard(messageId, action.id)}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-slate-100 hover:bg-teal-50 text-[10px] font-semibold text-slate-600 hover:text-teal-700 transition"
                    title="Split into separate plan cards"
                  >
                    <LayoutGrid className="w-3 h-3 shrink-0" />
                    Split into {locs.length} cards
                  </button>
                )}
              </div>
            )}
            <div className="space-y-1.5">
              {locs.map((loc, idx) => {
                const key = loc.name.trim().toLowerCase();
                const matched =
                  resolvedPlaces?.[key] ?? (locs.length === 1 ? (resolvedPlace ?? null) : null);
                const closedLabel = formatBusinessStatusWarning(matched?.businessStatus);
                return (
                  <div
                    key={`${key}-${idx}`}
                    className={`flex items-start justify-between gap-1.5 text-slate-700 ${
                      locs.length > 1
                        ? 'rounded-xl bg-slate-50/80 border border-slate-100 px-2 py-1.5'
                        : ''
                    }`}
                  >
                    <div className="flex items-start gap-1.5 min-w-0">
                      <MapPin
                        className={`w-3.5 h-3.5 shrink-0 mt-0.5 ${
                          closedLabel ? 'text-red-600' : 'text-teal-700'
                        }`}
                      />
                      <span className="min-w-0">
                        <span className="font-medium text-slate-900">
                          {matched?.name || loc.name}
                        </span>
                        {closedLabel && (
                          <span className="ml-1.5 inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full bg-red-100 text-red-700 text-[10px] font-semibold align-middle">
                            <AlertTriangle className="w-2.5 h-2.5 shrink-0" />
                            {closedLabel}
                          </span>
                        )}
                        {loc.note && (
                          <span className="block text-[11px] text-slate-600 leading-snug mt-0.5">
                            {loc.note}
                          </span>
                        )}
                        {matched && (
                          <span
                            className={`block text-[10px] mt-0.5 ${
                              closedLabel ? 'text-red-700' : 'text-emerald-700'
                            }`}
                          >
                            {closedLabel ? 'Google Maps status' : 'Matched on map'}
                            {matched.rating ? ` · ★ ${matched.rating.toFixed(1)}` : ''}
                            {matched.address ? ` · ${matched.address}` : ''}
                          </span>
                        )}
                      </span>
                    </div>
                    {showRemoveBtn && (
                      <button
                        type="button"
                        onClick={() => handleRemoveCardLocation(messageId, action.id, loc.name)}
                        aria-label={`Remove ${matched?.name || loc.name}`}
                        title="Remove from plan"
                        className="p-1 -mr-0.5 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 transition shrink-0"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
            {dismissedLocs.length > 0 && (
              <div className="flex flex-wrap items-center gap-1 pt-0.5">
                <span className="text-[10px] font-medium text-slate-400">Removed:</span>
                {dismissedLocs.map((loc) => (
                  <button
                    key={loc.name.toLowerCase()}
                    type="button"
                    onClick={() => handleRestoreCardLocation(messageId, action.id, loc.name)}
                    className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded-full bg-slate-100 hover:bg-teal-50 border border-slate-200 hover:border-teal-300 text-[10px] font-medium text-slate-600 hover:text-teal-800 transition"
                    title={`Restore ${loc.name}`}
                  >
                    <Plus className="w-2.5 h-2.5 shrink-0" />
                    {loc.name}
                  </button>
                ))}
              </div>
            )}
          </div>
        );
      };

      return (
        <div className="space-y-1.5 text-[11px] text-slate-600">
          {existingItem && (
            <div className="font-semibold text-slate-800">
              Plan: {existingItem.title}
              {typeof args.title === 'string' && args.title !== existingItem.title
                ? ` → ${args.title}`
                : ''}
            </div>
          )}
          <div className="flex flex-wrap gap-1.5">
            {cityName && (
              <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 font-medium">
                {cityName}
              </span>
            )}
            <span
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full font-medium ${
                dateChanged
                  ? 'bg-teal-50 text-teal-800 border border-teal-200'
                  : 'bg-slate-100 text-slate-700'
              }`}
            >
              <Calendar className="w-3 h-3 shrink-0 opacity-75" />
              {dateStr}
            </span>
            {timeStr && (
              <span
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full font-medium ${
                  timeChanged
                    ? 'bg-teal-50 text-teal-800 border border-teal-200'
                    : 'bg-slate-100 text-slate-700'
                }`}
              >
                <Clock className="w-3 h-3 shrink-0 opacity-75" />
                {timeStr}
              </span>
            )}
            {categoryStr && (
              <span className="px-2 py-0.5 rounded-full bg-teal-50 text-teal-800 font-medium capitalize">
                {categoryStr}
              </span>
            )}
            {statusStr && (
              <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 font-medium capitalize">
                {statusStr}
              </span>
            )}
          </div>
          {addLocs.length > 0 &&
            renderLocList(
              addLocs,
              addLocs.length === 1 ? 'Add location' : `Add ${addLocs.length} locations`,
              false
            )}
          {planLocs.length > 0 &&
            renderLocList(
              planLocs,
              planLocs.length > 1 ? `${planLocs.length} locations` : undefined,
              action.tool === 'add_plan'
            )}
          {removeLocs.length > 0 && (
            <div className="space-y-0.5 pt-0.5">
              <div className="text-[10px] font-semibold uppercase tracking-wide text-red-500">
                {removeLocs.length === 1 ? 'Remove location' : `Remove ${removeLocs.length} locations`}
              </div>
              <div className="flex flex-wrap gap-1">
                {removeLocs.map((name, idx) => (
                  <span
                    key={`${name}-${idx}`}
                    className="px-2 py-0.5 rounded-full bg-red-50 border border-red-200 text-red-700 font-medium"
                  >
                    {name}
                  </span>
                ))}
              </div>
            </div>
          )}
          {notesStr && <p className="text-slate-600 italic line-clamp-3">“{notesStr}”</p>}
        </div>
      );
    }

    if (action.tool === 'delete_plan') {
      const target =
        typeof args.item_id === 'number'
          ? tripData.itineraryItems.find((it) => it.id === args.item_id)
          : null;
      if (!target) return null;
      const cityName =
        target.city_id !== null
          ? tripData.cities.find((c) => c.id === target.city_id)?.name
          : 'Trip-wide';
      return (
        <div className="space-y-1 text-[11px] text-red-800">
          <div className="font-semibold">{target.title}</div>
          <div className="flex flex-wrap gap-1.5">
            {cityName && (
              <span className="px-2 py-0.5 rounded-full bg-red-100/70 text-red-800 font-medium">
                {cityName}
              </span>
            )}
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-red-100/70 text-red-800 font-medium">
              <Calendar className="w-3 h-3 shrink-0 opacity-75" />
              {target.item_date ? formatIsoDateShort(target.item_date) : 'Anytime'}
            </span>
            {target.time_label && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-red-100/70 text-red-800 font-medium">
                <Clock className="w-3 h-3 shrink-0 opacity-75" />
                {target.time_label}
              </span>
            )}
          </div>
        </div>
      );
    }

    if (action.tool === 'vote_location') {
      const item =
        typeof args.item_id === 'number'
          ? tripData.itineraryItems.find((it) => it.id === args.item_id)
          : null;
      if (!item) return null;
      const locs = getItemLocations(item);
      const locIdx =
        typeof args.location_index === 'number' && Number.isInteger(args.location_index)
          ? args.location_index
          : 0;
      const spot = locs[locIdx] ?? null;
      const cityName =
        item.city_id !== null
          ? tripData.cities.find((c) => c.id === item.city_id)?.name
          : 'Trip-wide';
      return (
        <div className="space-y-1 text-[11px] text-slate-600">
          <div className="font-semibold text-slate-800">
            {spot?.name ? `${spot.name} (${item.title})` : item.title}
          </div>
          <div className="flex flex-wrap gap-1.5">
            {cityName && (
              <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 font-medium">
                {cityName}
              </span>
            )}
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 font-medium">
              <Calendar className="w-3 h-3 shrink-0 opacity-75" />
              {item.item_date ? formatIsoDateShort(item.item_date) : 'Anytime'}
            </span>
            {item.time_label && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 font-medium">
                <Clock className="w-3 h-3 shrink-0 opacity-75" />
                {item.time_label}
              </span>
            )}
          </div>
        </div>
      );
    }

    if (action.tool === 'delete_shopping_item') {
      const target =
        typeof args.doc_id === 'number'
          ? tripData.docs.find((d) => d.id === args.doc_id)
          : null;
      if (!target) return null;
      return (
        <div className="text-[11px] text-red-800">
          Remove <strong>{target.title}</strong> from shopping list
        </div>
      );
    }

    if (action.tool === 'save_travel_day') {
      const existingDay =
        typeof args.travel_day_id === 'number'
          ? (tripData.travelDays ?? []).find((td) => td.id === args.travel_day_id)
          : null;
      const nextDate =
        typeof args.day_date === 'string' ? args.day_date : (existingDay?.day_date ?? null);
      const dateChanged = Boolean(existingDay && nextDate && nextDate !== existingDay.day_date);
      const nextTime =
        args.time_label === null
          ? null
          : typeof args.time_label === 'string'
            ? args.time_label.trim() || null
            : (existingDay?.time_label ?? null);
      const timeChanged = Boolean(
        existingDay &&
          (args.time_label === null || typeof args.time_label === 'string') &&
          nextTime !== (existingDay.time_label ?? null)
      );
      const notesStr = typeof args.notes === 'string' ? args.notes : null;

      return (
        <div className="flex flex-wrap gap-1.5 text-[11px] text-slate-700">
          {nextDate && (
            <span
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full font-medium ${
                dateChanged
                  ? 'bg-teal-50 text-teal-800 border border-teal-200'
                  : 'bg-slate-100 text-slate-700'
              }`}
            >
              <Calendar className="w-3 h-3 shrink-0 opacity-75" />
              {dateChanged && existingDay
                ? `${formatIsoDateShort(existingDay.day_date)} → ${formatIsoDateShort(nextDate)}`
                : formatIsoDateShort(nextDate)}
            </span>
          )}
          {(nextTime || timeChanged) && (
            <span
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full font-medium ${
                timeChanged
                  ? 'bg-teal-50 text-teal-800 border border-teal-200'
                  : 'bg-slate-100 text-slate-700'
              }`}
            >
              <Clock className="w-3 h-3 shrink-0 opacity-75" />
              {timeChanged
                ? `${existingDay?.time_label ?? 'No time'} → ${nextTime ?? 'No time'}`
                : nextTime}
            </span>
          )}
          {notesStr && <span className="w-full text-slate-600">{notesStr}</span>}
        </div>
      );
    }

    if (action.tool === 'save_transport_booking') {
      const existing =
        typeof args.booking_id === 'number'
          ? (tripData.transportBookings ?? []).find((tb) => tb.id === args.booking_id) ?? null
          : null;
      const resolvedKind: TransportKind | null =
        args.kind === 'bus' ||
        args.kind === 'boat' ||
        args.kind === 'car_rental' ||
        args.kind === 'train'
          ? args.kind
          : (existing?.kind ?? null);
      const kindMeta = resolvedKind ? TRANSPORT_KIND_META[resolvedKind] : null;
      const resolvedCityId =
        typeof args.city_id === 'number' ? args.city_id : (existing?.city_id ?? null);
      const cityName =
        resolvedCityId !== null
          ? (tripData.cities.find((c) => c.id === resolvedCityId)?.name ?? null)
          : null;
      const startDate =
        typeof args.start_date === 'string' ? args.start_date : (existing?.start_date ?? null);
      const endDate =
        typeof args.end_date === 'string' ? args.end_date : (existing?.end_date ?? null);
      const startTime =
        typeof args.start_time_label === 'string'
          ? args.start_time_label
          : (existing?.start_time_label ?? null);
      const endTime =
        typeof args.end_time_label === 'string'
          ? args.end_time_label
          : (existing?.end_time_label ?? null);
      const provider =
        typeof args.provider === 'string' ? args.provider : (existing?.provider ?? null);
      const referenceNo =
        typeof args.reference_no === 'string'
          ? args.reference_no
          : (existing?.reference_no ?? null);
      const originLabel =
        typeof args.origin_label === 'string'
          ? args.origin_label
          : (existing?.origin_label ?? null);
      const destinationLabel =
        typeof args.destination_label === 'string'
          ? args.destination_label
          : (existing?.destination_label ?? null);
      const seatOrVehicle =
        typeof args.seat_or_vehicle === 'string'
          ? args.seat_or_vehicle
          : (existing?.seat_or_vehicle ?? null);
      const notesStr = typeof args.notes === 'string' ? args.notes : (existing?.notes ?? null);

      return (
        <div className="space-y-1.5 text-[11px] text-slate-700">
          <div className="flex flex-wrap gap-1.5">
            {kindMeta && (
              <span
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border font-semibold ${kindMeta.badgeClass}`}
              >
                {kindMeta.label}
              </span>
            )}
            <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 font-medium">
              {cityName ?? 'Trip-wide'}
            </span>
            {startDate && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 font-medium">
                <Calendar className="w-3 h-3 shrink-0 opacity-75" />
                {formatIsoDateShort(startDate)}
                {endDate && endDate !== startDate ? ` → ${formatIsoDateShort(endDate)}` : ''}
              </span>
            )}
            {(startTime || endTime) && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 font-medium">
                <Clock className="w-3 h-3 shrink-0 opacity-75" />
                {startTime ?? ''}
                {startTime && endTime ? ' – ' : ''}
                {endTime ?? ''}
              </span>
            )}
            {referenceNo && (
              <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 font-mono font-semibold">
                {referenceNo}
              </span>
            )}
          </div>
          {provider && (
            <div className="text-slate-600 font-medium">{provider}</div>
          )}
          {(originLabel || destinationLabel) && (
            <div className="flex items-start gap-1 text-slate-600">
              <MapPin className="w-3 h-3 shrink-0 mt-0.5 opacity-75" />
              <span>
                {originLabel && destinationLabel
                  ? `${originLabel} → ${destinationLabel}`
                  : originLabel || destinationLabel}
              </span>
            </div>
          )}
          {seatOrVehicle && <div className="text-slate-600">{seatOrVehicle}</div>}
          {notesStr && <div className="text-slate-600">{notesStr}</div>}
        </div>
      );
    }

    if (action.tool === 'delete_transport_booking') {
      const target =
        typeof args.booking_id === 'number'
          ? (tripData.transportBookings ?? []).find((tb) => tb.id === args.booking_id) ?? null
          : null;
      if (!target) return null;
      const kindMeta = TRANSPORT_KIND_META[target.kind];
      return (
        <div className="space-y-1 text-[11px] text-red-800">
          <div>
            Delete <strong>{target.title}</strong> ({kindMeta.label}) from Travel → Transit
          </div>
          <div className="flex flex-wrap gap-1.5">
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 font-medium">
              <Calendar className="w-3 h-3 shrink-0 opacity-75" />
              {formatIsoDateShort(target.start_date)}
            </span>
            {target.provider && (
              <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 font-medium">
                {target.provider}
              </span>
            )}
          </div>
        </div>
      );
    }

    if (action.tool === 'toggle_doc_check') {
      const doc =
        typeof args.doc_id === 'number' ? tripData.docs.find((d) => d.id === args.doc_id) : null;
      const targetTraveler =
        typeof args.target_traveler_id === 'number'
          ? tripData.travelers.find((t) => t.id === args.target_traveler_id)
          : null;
      if (!doc) return null;
      return (
        <div className="space-y-1 text-[11px] text-slate-600">
          <div>
            <strong>{doc.title}</strong>
            {targetTraveler && targetTraveler.id !== currentTraveler.id
              ? ` (for ${targetTraveler.display_name})`
              : ''}
          </div>
          {doc.due_date && (
            <div className="flex flex-wrap gap-1.5">
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 font-medium">
                <Calendar className="w-3 h-3 shrink-0 opacity-75" />
                Due {formatIsoDateShort(doc.due_date)}
              </span>
            </div>
          )}
        </div>
      );
    }

    return null;
  }

  return (
    <ModalShell
      onClose={onClose}
      ariaLabel="Trip Assistant"
      maxWidthClass="sm:max-w-lg"
      maxHeightClass="max-h-[88%]"
      heightClass="h-[min(600px,88%)]"
    >
      {/* Header */}
      <div className="flex items-center justify-between gap-2 px-4 py-3 border-b border-slate-200 bg-white shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-2xl bg-teal-700 text-white flex items-center justify-center shrink-0 shadow-xs">
            <Sparkles className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <h2 className="text-sm font-bold text-slate-900 leading-tight truncate">
              Trip Assistant
            </h2>
            <p className="text-[11px] text-slate-500 truncate">
              Gemini · Voice &amp; Text · {activeCity.name}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {canSpeak && (
            <button
              type="button"
              onClick={() => {
                setReadAloud((v) => {
                  const next = !v;
                  if (!next) stopAssistantSpeech();
                  return next;
                });
              }}
              aria-label={readAloud ? 'Mute spoken replies' : 'Read replies aloud'}
              title={readAloud ? 'Read aloud: ON' : 'Read aloud: OFF'}
              className={`p-1.5 rounded-xl transition ${
                readAloud
                  ? 'bg-teal-50 text-teal-700'
                  : 'text-slate-400 hover:text-slate-700 hover:bg-slate-100'
              }`}
            >
              {readAloud ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
            </button>
          )}
          {messages.length > 0 && (
            <button
              type="button"
              onClick={() => {
                cancelActiveVoice();
                stopAssistantSpeech();
                setMessages([]);
                setEditingCardKeys({});
                setVoiceError(null);
              }}
              aria-label="Clear conversation"
              title="New conversation"
              className="p-1.5 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition"
            >
              <RotateCcw className="w-4 h-4" />
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="Close assistant"
            className="p-1.5 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Status banners (Offline / Preview mode) */}
      {!isOnline && (
        <div className="px-4 py-2 bg-amber-50 border-b border-amber-200 flex items-center gap-2 text-xs text-amber-900 shrink-0">
          <CloudOff className="w-3.5 h-3.5 shrink-0" />
          <span>You&apos;re offline. Trip Assistant needs internet to talk to Gemini.</span>
        </div>
      )}
      {isOnline && previewMode && (
        <div className="px-4 py-2 bg-indigo-50 border-b border-indigo-200 flex items-center gap-2 text-xs text-indigo-900 shrink-0">
          <AlertCircle className="w-3.5 h-3.5 shrink-0" />
          <span>Local Preview Mode: sign in with Supabase to connect the live Gemini Edge Function.</span>
        </div>
      )}

      {/* Messages area */}
      <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-4 py-3 space-y-3 bg-slate-50">
        {messages.length === 0 ? (
          <div className="py-4 space-y-4">
            <div className="rounded-2xl bg-white border border-slate-200 p-4 space-y-2 shadow-2xs">
              <p className="text-xs font-semibold text-slate-900">
                Hi {currentTraveler.display_name}! Ask me anything about the trip or tell me what to update.
              </p>
              <p className="text-[11px] text-slate-500 leading-relaxed">
                {canUseVoiceToText
                  ? 'Tap the mic for voice-to-text or type below. '
                  : 'Type your question or request below. '}
                Personal toggles (location votes, checklists, shopping) apply right away with Undo; shared plan edits always ask you to confirm first, and you can edit any detail before saving.
              </p>
            </div>

            <div className="space-y-1.5">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400 px-1">
                Try asking
              </p>
              <div className="flex flex-wrap gap-1.5">
                {starterPrompts.map((prompt) => (
                  <button
                    key={prompt}
                    type="button"
                    disabled={!isOnline || sending}
                    onClick={() => void submitTurn(prompt)}
                    className="text-left text-xs px-3 py-2 rounded-2xl bg-white border border-slate-200 text-slate-700 hover:border-teal-600 hover:text-teal-700 transition disabled:opacity-50"
                  >
                    {prompt}
                  </button>
                ))}
              </div>
            </div>
          </div>
        ) : (
          messages.map((msg) => (
            <div
              key={msg.id}
              className={`flex flex-col gap-2 ${msg.role === 'user' ? 'items-end' : 'items-start'}`}
            >
              <div
                className={`max-w-[88%] rounded-2xl px-3.5 py-2.5 text-xs leading-relaxed break-words ${
                  msg.role === 'user'
                    ? 'bg-teal-700 text-white rounded-br-md whitespace-pre-wrap'
                    : msg.error
                      ? 'bg-red-50 border border-red-200 text-red-800 rounded-bl-md'
                      : msg.setupHint
                        ? 'bg-amber-50 border border-amber-200 text-amber-950 rounded-bl-md'
                        : 'bg-white border border-slate-200 text-slate-800 rounded-bl-md shadow-2xs'
                }`}
              >
                {msg.role === 'user' ? (
                  <div>{msg.text}</div>
                ) : (
                  <AssistantMarkdown text={msg.text} />
                )}

                {msg.role === 'assistant' &&
                  !msg.error &&
                  !msg.setupHint &&
                  msg.verification &&
                  (msg.verification.usedPlacesSearch ||
                    msg.verification.usedGoogleSearch ||
                    (msg.verification.sources && msg.verification.sources.length > 0) ||
                    (msg.verification.searchSuggestions &&
                      msg.verification.searchSuggestions.length > 0)) && (
                    <div className="mt-2 pt-2 border-t border-slate-100 space-y-1.5 whitespace-normal">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {msg.verification.usedPlacesSearch && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-[10px] font-semibold text-emerald-800">
                            <MapPin className="w-2.5 h-2.5 shrink-0" />
                            Verified via Google Places
                          </span>
                        )}
                        {msg.verification.usedGoogleSearch && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-sky-50 border border-sky-200 text-[10px] font-semibold text-sky-800">
                            <Globe className="w-2.5 h-2.5 shrink-0" />
                            Google Search
                          </span>
                        )}
                      </div>

                      {msg.verification.sources && msg.verification.sources.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1">
                          <span className="text-[10px] font-semibold text-slate-400 mr-0.5">
                            Sources:
                          </span>
                          {msg.verification.sources.map((src) => {
                            const safeHref = safeHttpUrl(src.uri);
                            if (!safeHref) return null;
                            return (
                              <a
                                key={safeHref}
                                href={safeHref}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 max-w-[180px] px-2 py-0.5 rounded-full bg-slate-50 border border-slate-200 text-[10px] font-medium text-slate-700 hover:border-teal-400 hover:text-teal-800 transition"
                                title={src.title}
                              >
                                <span className="truncate">{src.title}</span>
                                <ExternalLink className="w-2.5 h-2.5 shrink-0 opacity-70" />
                              </a>
                            );
                          })}
                        </div>
                      )}

                      {msg.verification.searchSuggestions &&
                        msg.verification.searchSuggestions.length > 0 && (
                          <div className="flex flex-wrap items-center gap-1">
                            {msg.verification.searchSuggestions.map((chip) => {
                              const safeHref = safeHttpUrl(chip.uri);
                              if (!safeHref) return null;
                              return (
                                <a
                                  key={`${chip.label}-${safeHref}`}
                                  href={safeHref}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1 max-w-[210px] px-2 py-0.5 rounded-full bg-white border border-slate-200 text-[10px] font-medium text-slate-600 hover:border-sky-400 hover:text-sky-800 transition"
                                  title={`Search Google: ${chip.label}`}
                                >
                                  <Search className="w-2.5 h-2.5 shrink-0 text-sky-600" />
                                  <span className="truncate">{chip.label}</span>
                                </a>
                              );
                            })}
                          </div>
                        )}
                    </div>
                  )}
              </div>

              {msg.actions && msg.actions.length > 0 && (() => {
                const pendingAddPlans = msg.actions.filter(
                  (c) =>
                    c.action.tool === 'add_plan' &&
                    c.action.tier === 'confirm' &&
                    c.status === 'pending'
                );
                const anyApplying = msg.actions.some((c) => c.status === 'applying');
                const anyPendingAddEditing = pendingAddPlans.some((c) =>
                  Boolean(editingCardKeys[cardEditKey(msg.id, c.action.id)])
                );
                const showBatchAddBar =
                  pendingAddPlans.length >= 2 && !anyPendingAddEditing && !anyApplying;
                const canCombine = showBatchAddBar && canCombinePendingPlanCards(msg.actions);

                return (
                  <div className="w-full max-w-[95%] space-y-2">
                    {showBatchAddBar && (
                      <div className="flex flex-wrap items-center gap-1.5 rounded-2xl bg-white/90 border border-slate-200 px-2.5 py-2 shadow-2xs">
                        <button
                          type="button"
                          onClick={() => void handleConfirmAllPlans(msg.id, pendingAddPlans)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-teal-700 hover:bg-teal-800 text-[11px] font-semibold text-white transition"
                        >
                          <Check className="w-3 h-3 shrink-0" />
                          Confirm all ({pendingAddPlans.length})
                        </button>
                        {canCombine && (
                          <button
                            type="button"
                            onClick={() => handleCombinePlanCards(msg.id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-slate-50 hover:bg-teal-50 border border-slate-200 hover:border-teal-300 text-[11px] font-semibold text-slate-700 hover:text-teal-800 transition"
                            title="Merge remaining suggestions into one grouped plan"
                          >
                            <Layers className="w-3 h-3 shrink-0" />
                            Combine into 1
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => handleCancelAllPlans(msg.id)}
                          className="ml-auto px-2.5 py-1.5 rounded-xl border border-slate-200 text-[11px] font-semibold text-slate-500 hover:text-slate-700 hover:bg-slate-50 transition"
                        >
                          Cancel all
                        </button>
                      </div>
                    )}

                    {msg.actions.map((card) => {
                      const Icon = getActionIcon(card.action.tool);
                      const isDelete =
                        card.action.tool === 'delete_plan' ||
                        card.action.tool === 'delete_shopping_item';
                      const isPendingConfirm =
                        card.action.tier === 'confirm' && card.status === 'pending';
                      const isEditableCard =
                        card.action.tier === 'confirm' &&
                        (card.status === 'pending' || card.status === 'error') &&
                        isEditableAssistantAction(card.action);
                      const isEditing =
                        isEditableCard &&
                        Boolean(editingCardKeys[cardEditKey(msg.id, card.action.id)]);
                      const previewWarnings =
                        isPendingConfirm && !isEditing
                          ? getActionCardCityWarnings(card, tripData)
                          : [];

                      if (card.status === 'cancelled') {
                        return (
                          <div
                            key={card.action.id}
                            className="rounded-2xl border border-slate-200/80 bg-slate-50/80 px-3 py-2 flex items-center justify-between gap-2"
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              <Icon className="w-3.5 h-3.5 shrink-0 text-slate-400" />
                              <span className="text-[11px] font-medium text-slate-500 line-through truncate">
                                {card.action.summary}
                              </span>
                            </div>
                            <div className="flex items-center gap-1.5 shrink-0">
                              <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-500 text-[10px] font-semibold">
                                Cancelled
                              </span>
                              {card.action.tier === 'confirm' && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleRestoreCancelledAction(msg.id, card.action.id)
                                  }
                                  className="px-2 py-0.5 rounded-lg text-[10px] font-semibold text-teal-700 hover:bg-teal-50 transition"
                                >
                                  Restore
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      }

                      return (
                        <div
                          key={card.action.id}
                          className={`rounded-2xl border p-3 space-y-2.5 bg-white shadow-2xs ${
                            isDelete && card.status === 'pending'
                              ? 'border-red-200 bg-red-50/40'
                              : isEditing
                                ? 'border-teal-300 ring-1 ring-teal-100'
                                : card.status === 'applied'
                                  ? 'border-emerald-200'
                                  : card.status === 'error'
                                    ? 'border-red-200'
                                    : 'border-slate-200'
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="flex items-start gap-2 min-w-0">
                              <Icon
                                className={`w-4 h-4 shrink-0 mt-0.5 ${
                                  isDelete
                                    ? 'text-red-600'
                                    : card.status === 'applied'
                                      ? 'text-emerald-600'
                                      : 'text-teal-700'
                                }`}
                              />
                              <div className="min-w-0">
                                <p className="text-xs font-semibold text-slate-900 leading-snug">
                                  {card.action.summary}
                                </p>
                                {card.detailText &&
                                  card.status !== 'applied' &&
                                  card.status !== 'undone' && (
                                    <p className="text-[11px] text-slate-500 mt-0.5">
                                      {card.detailText}
                                    </p>
                                  )}
                              </div>
                            </div>

                            {/* Status pill */}
                            {isEditing && (
                              <span className="px-2 py-0.5 rounded-full bg-teal-50 text-teal-700 text-[10px] font-semibold shrink-0">
                                Editing
                              </span>
                            )}
                            {card.status === 'applying' && (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 text-[10px] font-semibold shrink-0">
                                <Loader2 className="w-3 h-3 animate-spin" />
                                Saving
                              </span>
                            )}
                            {card.status === 'applied' && (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 text-[10px] font-semibold shrink-0">
                                <Check className="w-3 h-3" />
                                Applied
                              </span>
                            )}
                            {card.status === 'undone' && (
                              <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-500 text-[10px] font-semibold shrink-0">
                                Undone
                              </span>
                            )}
                          </div>

                          {isEditing ? (
                            <AssistantActionEditor
                              card={card}
                              tripData={tripData}
                              activeCity={activeCity}
                              onSaveOnly={(nextAction, resetResolved) =>
                                handleApplyCardEdit(msg.id, card, nextAction, resetResolved, false)
                              }
                              onSaveAndConfirm={(nextAction, resetResolved) =>
                                handleApplyCardEdit(msg.id, card, nextAction, resetResolved, true)
                              }
                              onCancelEdit={() => setCardEditing(msg.id, card.action.id, false)}
                            />
                          ) : (
                            <>
                              {renderActionPreviewDetails(card, msg.id, {
                                allowQuickEdit: isEditableCard,
                                allowSplit: isPendingConfirm
                              })}

                            {previewWarnings.length > 0 && (
                              <div className="space-y-1.5">
                                {previewWarnings.map((warning) => {
                                  const isError = warning.severity === 'error';
                                  return (
                                    <div
                                      key={warning.id}
                                      className={`rounded-xl border px-2.5 py-2 text-[11px] space-y-1.5 ${
                                        isError
                                          ? 'bg-red-50 border-red-200 text-red-900'
                                          : 'bg-amber-50 border-amber-200 text-amber-900'
                                      }`}
                                    >
                                      <div className="flex items-start gap-1.5">
                                        <AlertTriangle
                                          className={`w-3.5 h-3.5 shrink-0 mt-0.5 ${
                                            isError ? 'text-red-600' : 'text-amber-600'
                                          }`}
                                        />
                                        <span className="leading-snug">{warning.message}</span>
                                      </div>
                                      {warning.suggestions.length > 0 && (
                                        <div className="flex flex-wrap gap-1.5 pl-5">
                                          {warning.suggestions.map((suggestion) => (
                                            <button
                                              key={suggestion.label}
                                              type="button"
                                              onClick={() =>
                                                handlePreviewWarningSuggestion(
                                                  msg.id,
                                                  card,
                                                  suggestion
                                                )
                                              }
                                              className="px-2 py-0.5 rounded-lg bg-white border border-amber-300 text-[10px] font-semibold text-amber-900 hover:bg-amber-100 transition"
                                            >
                                              {suggestion.label}
                                            </button>
                                          ))}
                                        </div>
                                      )}
                                    </div>
                                  );
                                })}
                              </div>
                            )}

                            {card.errorMessage && (
                              <div className="rounded-xl bg-red-50 border border-red-200 px-2.5 py-1.5 text-[11px] text-red-700 flex items-start gap-1.5">
                                <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                                <span>{card.errorMessage}</span>
                              </div>
                            )}

                            {isPendingConfirm && (
                              <div className="flex items-center gap-2 pt-0.5">
                                <button
                                  type="button"
                                  onClick={() => handleCancelAction(msg.id, card.action.id)}
                                  className="py-2 px-3 rounded-xl text-xs font-semibold border border-slate-200 text-slate-600 hover:bg-slate-50 transition"
                                >
                                  Cancel
                                </button>
                                {isEditableCard && (
                                  <button
                                    type="button"
                                    onClick={() => setCardEditing(msg.id, card.action.id, true)}
                                    className="py-2 px-3 rounded-xl text-xs font-semibold border border-slate-200 text-slate-700 hover:border-teal-500 hover:text-teal-700 hover:bg-teal-50/50 transition inline-flex items-center gap-1"
                                  >
                                    <Pencil className="w-3.5 h-3.5" />
                                    Edit
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => void runActionCard(msg.id, card)}
                                  className={`flex-1 py-2 px-3 rounded-xl text-xs font-semibold text-white transition inline-flex items-center justify-center gap-1.5 ${
                                    isDelete
                                      ? 'bg-red-600 hover:bg-red-700'
                                      : 'bg-teal-700 hover:bg-teal-800'
                                  }`}
                                >
                                  <Check className="w-3.5 h-3.5" />
                                  {isDelete ? 'Confirm Delete' : 'Confirm'}
                                </button>
                              </div>
                            )}

                            {card.status === 'applying' && (
                              <div
                                role="status"
                                className="flex items-center gap-1.5 rounded-xl bg-slate-50 border border-slate-200 px-2.5 py-2 text-[11px] text-slate-600 font-medium"
                              >
                                <Loader2 className="w-3.5 h-3.5 animate-spin text-teal-700 shrink-0" />
                                <span>Applying update…</span>
                              </div>
                            )}

                            {card.status === 'error' && card.action.tier === 'confirm' && (
                              <div className="flex items-center gap-2 pt-0.5">
                                <button
                                  type="button"
                                  onClick={() => handleCancelAction(msg.id, card.action.id)}
                                  className="py-1.5 px-3 rounded-xl text-xs font-semibold border border-slate-200 text-slate-600 hover:bg-slate-50 transition"
                                >
                                  Dismiss
                                </button>
                                {isEditableCard && (
                                  <button
                                    type="button"
                                    onClick={() => setCardEditing(msg.id, card.action.id, true)}
                                    className="py-1.5 px-3 rounded-xl text-xs font-semibold border border-slate-200 text-slate-700 hover:border-teal-500 hover:text-teal-700 transition inline-flex items-center gap-1"
                                  >
                                    <Pencil className="w-3 h-3" />
                                    Edit
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => void runActionCard(msg.id, card)}
                                  className="ml-auto py-1.5 px-3 rounded-xl text-xs font-semibold bg-teal-700 text-white hover:bg-teal-800 transition"
                                >
                                  Retry
                                </button>
                              </div>
                            )}
                          </>
                        )}

                        {card.status === 'applied' && (() => {
                          const canEditSavedItem = Boolean(
                            canEditShared &&
                              card.savedItemId &&
                              onEditSavedItem &&
                              tripData.itineraryItems.some((it) => it.id === card.savedItemId)
                          );
                          const canEditSavedTravelDay = Boolean(
                            canEditShared &&
                              card.savedTravelDayId &&
                              onEditSavedTravelDay &&
                              (tripData.travelDays ?? []).some(
                                (td) => td.id === card.savedTravelDayId
                              )
                          );
                          const canOpenSavedTransport = Boolean(
                            card.savedTransportBookingId &&
                              onOpenSavedTransportBooking &&
                              (tripData.transportBookings ?? []).some(
                                (tb) => tb.id === card.savedTransportBookingId
                              )
                          );

                          return (
                            <div
                              role="status"
                              className="flex items-center justify-between gap-2 rounded-xl bg-emerald-50 border border-emerald-200 px-2.5 py-2 text-[11px] text-emerald-800"
                            >
                              <span className="flex items-start gap-1.5 min-w-0 font-medium leading-snug">
                                <CheckCircle2 className="w-3.5 h-3.5 shrink-0 mt-0.5 text-emerald-600" />
                                <span className="break-words">
                                  {card.detailText || 'Update saved to trip.'}
                                </span>
                              </span>
                              {(canEditSavedItem ||
                                canEditSavedTravelDay ||
                                canOpenSavedTransport ||
                                card.undoFn) && (
                                <div className="flex items-center gap-1.5 shrink-0">
                                  {canEditSavedItem && card.savedItemId && onEditSavedItem && (
                                    <button
                                      type="button"
                                      onClick={() => onEditSavedItem(card.savedItemId!)}
                                      className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-800 hover:text-emerald-900 px-2 py-1 rounded-lg bg-white/80 hover:bg-white border border-emerald-200/80 shrink-0 transition"
                                    >
                                      <Pencil className="w-3 h-3" />
                                      Edit
                                    </button>
                                  )}
                                  {canEditSavedTravelDay &&
                                    card.savedTravelDayId &&
                                    onEditSavedTravelDay && (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          onEditSavedTravelDay(card.savedTravelDayId!)
                                        }
                                        className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-800 hover:text-emerald-900 px-2 py-1 rounded-lg bg-white/80 hover:bg-white border border-emerald-200/80 shrink-0 transition"
                                      >
                                        <Pencil className="w-3 h-3" />
                                        Edit
                                      </button>
                                    )}
                                  {canOpenSavedTransport &&
                                    card.savedTransportBookingId &&
                                    onOpenSavedTransportBooking && (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          onOpenSavedTransportBooking(card.savedTransportBookingId!)
                                        }
                                        className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-800 hover:text-emerald-900 px-2 py-1 rounded-lg bg-white/80 hover:bg-white border border-emerald-200/80 shrink-0 transition"
                                      >
                                        <ExternalLink className="w-3 h-3" />
                                        View
                                      </button>
                                    )}
                                  {card.undoFn && (
                                    <button
                                      type="button"
                                      onClick={() => void handleUndoAction(msg.id, card)}
                                      className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-800 hover:text-emerald-900 px-2 py-1 rounded-lg bg-white/80 hover:bg-white border border-emerald-200/80 shrink-0 transition"
                                    >
                                      <Undo2 className="w-3 h-3" />
                                      {card.undoLabel || 'Undo'}
                                    </button>
                                  )}
                                </div>
                              )}
                            </div>
                          );
                        })()}

                        {card.status === 'undone' && (
                          <div
                            role="status"
                            className="flex items-center gap-1.5 rounded-xl bg-slate-50 border border-slate-200 px-2.5 py-1.5 text-[11px] text-slate-500 font-medium"
                          >
                            <Undo2 className="w-3.5 h-3.5 shrink-0 text-slate-400" />
                            <span>Change undone.</span>
                          </div>
                        )}
                        </div>
                      );
                    })}
                  </div>
                );
              })()}
            </div>
          ))
        )}

        {sending && (
          <div className="flex items-start">
            <div className="rounded-2xl rounded-bl-md bg-white border border-slate-200 px-3.5 py-2 text-xs text-slate-500 inline-flex items-center gap-2.5 shadow-2xs">
              <Loader2 className="w-3.5 h-3.5 animate-spin text-teal-700" />
              <span>Thinking…</span>
              <button
                type="button"
                onClick={() => {
                  abortRef.current?.abort();
                  abortRef.current = null;
                  setSending(false);
                }}
                className="text-[11px] font-semibold text-slate-400 hover:text-red-600 transition"
              >
                Cancel
              </button>
            </div>
          </div>
        )}

        <div ref={scrollEndRef} />
      </div>

      {/* Voice error toast */}
      {voiceError && (
        <div className="px-4 py-2 bg-red-50 border-t border-red-200 flex items-center justify-between gap-2 text-xs text-red-700 shrink-0">
          <span className="flex items-start gap-1.5 min-w-0">
            <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
            <span className="leading-snug">{voiceError}</span>
          </span>
          <button
            type="button"
            onClick={() => setVoiceError(null)}
            aria-label="Dismiss voice error"
            className="p-0.5 rounded hover:bg-red-100 shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Input & Voice-to-Text Composer */}
      <div className="px-3 py-2.5 border-t border-slate-200 bg-white shrink-0">
        {isListening && (
          <div className="mb-2 flex items-center justify-between gap-2 rounded-xl bg-teal-50 border border-teal-200 px-3 py-1.5">
            <div className="flex items-center gap-2 min-w-0">
              <span className="w-2 h-2 rounded-full bg-teal-600 animate-pulse shrink-0" />
              <span className="text-[11px] font-semibold text-teal-900 truncate">
                Listening… {formatSeconds(listeningSec)}
              </span>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={handleCancelVoiceInput}
                className="text-[11px] font-semibold text-teal-700 hover:text-teal-900 px-2 py-1 rounded-lg hover:bg-teal-100 transition"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleFinishVoiceInput()}
                className="text-[11px] font-semibold text-white bg-teal-700 hover:bg-teal-800 px-2.5 py-1 rounded-lg transition inline-flex items-center gap-1"
              >
                <Check className="w-3 h-3" />
                Done
              </button>
            </div>
          </div>
        )}
        {isTranscribing && (
          <div className="mb-2 flex items-center justify-between gap-2 rounded-xl bg-teal-50 border border-teal-200 px-3 py-1.5">
            <div className="flex items-center gap-2 min-w-0">
              <Loader2 className="w-3.5 h-3.5 animate-spin text-teal-700 shrink-0" />
              <span className="text-[11px] font-semibold text-teal-900 truncate">
                Converting speech to text…
              </span>
            </div>
            <button
              type="button"
              onClick={handleCancelVoiceInput}
              className="text-[11px] font-semibold text-teal-700 hover:text-teal-900 px-2 py-1 rounded-lg hover:bg-teal-100 transition shrink-0"
            >
              Cancel
            </button>
          </div>
        )}
        <form onSubmit={handleFormSubmit} className="flex items-end gap-2 w-full min-w-0">
          {canUseVoiceToText && (
            <button
              type="button"
              onClick={() => void handleToggleVoiceInput()}
              disabled={!isOnline || sending || isTranscribing}
              aria-label={
                isTranscribing
                  ? 'Converting speech to text'
                  : isListening
                    ? 'Done speaking'
                    : 'Start voice-to-text'
              }
              aria-pressed={isListening}
              title={isListening ? 'Tap when done speaking' : 'Voice to text'}
              className={`w-10 h-10 rounded-2xl border flex items-center justify-center shrink-0 transition disabled:opacity-45 ${
                isListening
                  ? 'border-teal-700 bg-teal-700 text-white hover:bg-teal-800 ring-2 ring-teal-200 shadow-xs'
                  : isTranscribing
                    ? 'border-teal-300 bg-teal-50 text-teal-700'
                    : 'border-slate-200 bg-slate-50 text-slate-700 hover:border-teal-600 hover:text-teal-700 hover:bg-teal-50'
              }`}
            >
              {isTranscribing ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : isListening ? (
                <Square className="w-3.5 h-3.5 fill-current" />
              ) : (
                <Mic className="w-4 h-4" />
              )}
            </button>
          )}
          <textarea
            ref={textareaRef}
            rows={1}
            enterKeyHint="send"
            value={input}
            onChange={(e) => {
              if (voiceError) {
                setVoiceError(null);
              }
              setInput(e.target.value);
            }}
            onKeyDown={handleTextareaKeyDown}
            onFocus={() => {
              window.requestAnimationFrame(() => {
                scrollEndRef.current?.scrollIntoView({ block: 'end' });
              });
            }}
            disabled={!isOnline || sending || isListening || isTranscribing}
            placeholder={
              !isOnline
                ? 'Offline — connect to chat'
                : isListening
                  ? 'Speak now, then tap Done…'
                  : isTranscribing
                    ? 'Converting speech to text…'
                    : canUseVoiceToText
                      ? 'Ask or tap mic to dictate…'
                      : 'Ask about the trip…'
            }
            className={`flex-1 w-full min-w-0 min-h-10 max-h-28 resize-none overflow-hidden px-3.5 py-[9px] rounded-2xl border text-base leading-5 text-slate-900 placeholder:text-slate-400 focus:outline-none focus:bg-white transition disabled:opacity-70 ${
              isListening || isTranscribing
                ? 'border-teal-400 bg-teal-50/30 focus:border-teal-600'
                : 'border-slate-200 bg-slate-50 focus:border-teal-600'
            }`}
          />
          <button
            type="submit"
            disabled={!isOnline || sending || isListening || isTranscribing || !input.trim()}
            aria-label="Send message"
            className="w-10 h-10 rounded-2xl bg-teal-700 text-white hover:bg-teal-800 flex items-center justify-center shrink-0 transition disabled:opacity-40"
          >
            <Send className="w-4 h-4" />
          </button>
        </form>
      </div>
    </ModalShell>
  );
}
