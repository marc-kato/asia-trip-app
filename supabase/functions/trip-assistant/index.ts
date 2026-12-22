// Supabase Edge Function: trip-assistant
// Deploy via Supabase CLI (`supabase functions deploy trip-assistant --no-verify-jwt`)
// or Supabase Dashboard -> Edge Functions -> trip-assistant.
//
// Required secret:
//   GEMINI_API_KEY = Google AI Studio Gemini API key
//
// Optional secrets:
//   GEMINI_MODEL          = Gemini model ID (defaults to "gemini-3.5-flash-lite")
//   GEMINI_THINKING_LEVEL = "LOW" | "MEDIUM" | "HIGH" (defaults to "LOW" for snappy chat)
//   ALLOWED_ORIGINS       = comma-separated list of allowed web origins
//                           (e.g. "https://asia-trip-app.your-domain.workers.dev,http://localhost:5173")
//
// Security & Cost Controls:
// 1. Verifies the caller's JWT via Supabase Auth (`getUser`), checks `email_confirmed_at`,
//    and confirms the caller belongs to public.travelers (using the DB role, never client input).
// 2. Keeps GEMINI_API_KEY strictly server-side (never exposed in client JS).
// 3. Enforces per-traveler sliding-window rate limits and payload/audio size caps.
// 4. Exposes only role-appropriate function declarations and validates every returned tool call.

import { createClient } from 'npm:@supabase/supabase-js@2.49.4';

const DEFAULT_DEV_ORIGINS = new Set(['http://localhost:5173', 'http://127.0.0.1:5173']);
const DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash-lite';
const FALLBACK_GEMINI_MODELS = [
  'gemini-3.5-flash-lite',
  'gemini-3.1-flash-lite',
  'gemini-3.6-flash',
  'gemini-3.8-flash'
];
const VALID_THINKING_LEVELS = new Set(['LOW', 'MEDIUM', 'HIGH']);
const GEMINI_ATTEMPT_TIMEOUT_MS = 12_000;
const GEMINI_TOTAL_BUDGET_MS = 26_000;

const MAX_MESSAGE_CHARS = 2000;
const MAX_HISTORY_TURNS = 12;
const MAX_HISTORY_TEXT_CHARS = 1200;
const MAX_AUDIO_BASE64_CHARS = 5_500_000; // ~4 MB raw audio (~45s compressed voice note)
const MAX_CONTEXT_JSON_CHARS = 65_000;

const RATE_LIMIT_WINDOW_MS = 5 * 60 * 1000;
const RATE_LIMIT_MAX_REQUESTS = 25;
const rateLimitBuckets = new Map<number, number[]>();

const ALLOWED_AUDIO_MIME_TYPES = new Set([
  'audio/webm',
  'audio/mp4',
  'audio/m4a',
  'audio/x-m4a',
  'audio/ogg',
  'audio/wav',
  'audio/mpeg',
  'audio/mp3',
  'audio/aac'
]);

const VALID_CATEGORIES = new Set(['transit', 'food', 'bars', 'sight', 'special', 'activity']);
const VALID_TRANSIT_MODES = new Set(['plane', 'car', 'train', 'boat']);
const VALID_STATUSES = new Set(['confirmed', 'tentative', 'idea']);
const VALID_SCOPES = new Set(['all', 'individual']);
const VALID_TABS = new Set(['itinerary', 'map', 'stays', 'docs']);
const VALID_CHECKIN_STATUSES = new Set(['here', 'left']);
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

type TravelerRole = 'admin' | 'editor' | 'viewer';
type ActionTier = 'auto' | 'confirm';

interface AssistantAction {
  id: string;
  tool: string;
  tier: ActionTier;
  summary: string;
  args: Record<string, unknown>;
}

interface GeminiPart {
  text?: string;
  thought?: boolean;
  inlineData?: { mimeType: string; data: string };
  functionCall?: { name?: string; args?: Record<string, unknown> };
}

interface GeminiUsageMetadata {
  promptTokenCount?: number;
  cachedContentTokenCount?: number;
  candidatesTokenCount?: number;
  thoughtsTokenCount?: number;
  totalTokenCount?: number;
}

interface GeminiResponse {
  candidates?: Array<{
    content?: { parts?: GeminiPart[] };
    finishReason?: string;
  }>;
  usageMetadata?: GeminiUsageMetadata;
  error?: { message?: string; status?: string; code?: number };
}

function isOriginAllowed(origin: string | null): boolean {
  if (!origin) return false;
  const configured = (Deno.env.get('ALLOWED_ORIGINS') ?? '')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);

  if (configured.length > 0) {
    return configured.includes(origin);
  }

  console.warn('trip-assistant: ALLOWED_ORIGINS secret is not set; set it in Supabase Function secrets for strict CORS.');
  if (DEFAULT_DEV_ORIGINS.has(origin)) return true;
  try {
    const parsed = new URL(origin);
    if (parsed.protocol !== 'https:') return false;
    return (
      parsed.hostname.endsWith('.workers.dev') ||
      parsed.hostname.endsWith('.pages.dev') ||
      parsed.hostname.endsWith('.vercel.app')
    );
  } catch {
    return false;
  }
}

function buildCorsHeaders(origin: string | null): Record<string, string> {
  const headers: Record<string, string> = {
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    Vary: 'Origin'
  };
  if (origin && isOriginAllowed(origin)) {
    headers['Access-Control-Allow-Origin'] = origin;
  }
  return headers;
}

function jsonResponse(body: Record<string, unknown>, status = 200, origin: string | null = null) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...buildCorsHeaders(origin), 'Content-Type': 'application/json' }
  });
}

function checkRateLimit(travelerId: number): { allowed: boolean; retryAfterSeconds: number } {
  const now = Date.now();
  const cutoff = now - RATE_LIMIT_WINDOW_MS;
  const recent = (rateLimitBuckets.get(travelerId) ?? []).filter((ts) => ts > cutoff);

  if (recent.length >= RATE_LIMIT_MAX_REQUESTS) {
    const oldest = recent[0] ?? now;
    const retryAfterSeconds = Math.max(1, Math.ceil((oldest + RATE_LIMIT_WINDOW_MS - now) / 1000));
    rateLimitBuckets.set(travelerId, recent);
    return { allowed: false, retryAfterSeconds };
  }

  recent.push(now);
  rateLimitBuckets.set(travelerId, recent);
  return { allowed: true, retryAfterSeconds: 0 };
}

function normalizeMimeType(raw: string): string {
  const base = raw.split(';')[0]?.trim().toLowerCase() ?? '';
  if (base === 'audio/x-m4a' || base === 'audio/m4a') return 'audio/mp4';
  if (base === 'audio/mp3') return 'audio/mpeg';
  return base;
}

function cleanOptionalString(val: unknown, maxLen: number): string | undefined {
  if (typeof val !== 'string') return undefined;
  const trimmed = val.trim();
  if (!trimmed) return undefined;
  return trimmed.slice(0, maxLen);
}

function cleanOptionalInt(val: unknown): number | undefined {
  if (typeof val === 'number' && Number.isInteger(val) && Number.isFinite(val)) return val;
  if (typeof val === 'string' && /^-?\d+$/.test(val.trim())) {
    const n = Number(val.trim());
    if (Number.isInteger(n) && Number.isFinite(n)) return n;
  }
  return undefined;
}

function cleanIntArray(val: unknown): number[] | undefined {
  if (!Array.isArray(val)) return undefined;
  const ids = Array.from(
    new Set(
      val
        .map((v) => cleanOptionalInt(v))
        .filter((n): n is number => n !== undefined && n > 0)
    )
  ).slice(0, 30);
  return ids;
}

interface AssistantLocationInput {
  name: string;
  note?: string;
}

function cleanLocationInputs(val: unknown, maxItems = 15): AssistantLocationInput[] | undefined {
  if (!Array.isArray(val)) return undefined;
  const result: AssistantLocationInput[] = [];
  const seen = new Set<string>();

  for (const entry of val) {
    if (result.length >= maxItems) break;
    let name: string | undefined;
    let note: string | undefined;

    if (typeof entry === 'string') {
      name = cleanOptionalString(entry, 160);
    } else if (entry && typeof entry === 'object') {
      const obj = entry as Record<string, unknown>;
      name = cleanOptionalString(obj.name ?? obj.location_name ?? obj.place_name, 160);
      note = cleanOptionalString(obj.note ?? obj.notes, 240);
    }

    if (!name) continue;
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(note ? { name, note } : { name });
  }

  return result.length > 0 ? result : undefined;
}

function cleanStringArray(val: unknown, maxLen: number, maxItems = 15): string[] | undefined {
  if (!Array.isArray(val)) return undefined;
  const result: string[] = [];
  const seen = new Set<string>();
  for (const entry of val) {
    if (result.length >= maxItems) break;
    const cleaned = cleanOptionalString(entry, maxLen);
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(cleaned);
  }
  return result.length > 0 ? result : undefined;
}

function cleanSafeUrl(val: unknown): string | undefined {
  const s = cleanOptionalString(val, 500);
  if (!s) return undefined;
  try {
    const u = new URL(s);
    if (u.protocol === 'http:' || u.protocol === 'https:') {
      return u.toString();
    }
  } catch {
    // Ignore invalid URL
  }
  return undefined;
}

function buildFunctionDeclarations(canEditShared: boolean) {
  const declarations: Array<Record<string, unknown>> = [
    {
      name: 'toggle_rsvp',
      description:
        'Mark the current traveler as going (or not going) to an existing itinerary plan item.',
      parameters: {
        type: 'object',
        properties: {
          item_id: {
            type: 'integer',
            description: 'Exact integer id of the itinerary item from the trip snapshot.'
          },
          going: {
            type: 'boolean',
            description:
              'True to mark going, false to remove RSVP. Omit to toggle current state.'
          }
        },
        required: ['item_id']
      }
    },
    {
      name: 'toggle_doc_check',
      description:
        'Mark a visa, ticket, note, or personal shopping/packing checklist item as done or not done.',
      parameters: {
        type: 'object',
        properties: {
          doc_id: {
            type: 'integer',
            description: 'Exact integer id of the doc or checklist item from the trip snapshot.'
          },
          checked: {
            type: 'boolean',
            description: 'True to mark completed/checked, false to uncheck. Omit to toggle.'
          },
          target_traveler_id: {
            type: 'integer',
            description:
              'Optional traveler id for per-person items. Defaults to the current traveler.'
          }
        },
        required: ['doc_id']
      }
    },
    {
      name: 'add_shopping_item',
      description: 'Add a new item to the current traveler personal packing / shopping checklist.',
      parameters: {
        type: 'object',
        properties: {
          title: {
            type: 'string',
            description: 'Short, clear name of the item to pack or buy (e.g. "Power adapter").'
          }
        },
        required: ['title']
      }
    },
    {
      name: 'delete_shopping_item',
      description: 'Remove an item from the current traveler personal shopping/packing list.',
      parameters: {
        type: 'object',
        properties: {
          doc_id: {
            type: 'integer',
            description: 'Exact integer id of the shopping doc item to delete.'
          }
        },
        required: ['doc_id']
      }
    },
    {
      name: 'check_in',
      description:
        'Check the current traveler in at a place (or mark that they left their current spot) so the group can see where they are on the map.',
      parameters: {
        type: 'object',
        properties: {
          place_name: {
            type: 'string',
            description: 'Name of the restaurant, hotel, bar, or landmark.'
          },
          city_id: {
            type: 'integer',
            description: 'Optional city id from the trip snapshot.'
          },
          status: {
            type: 'string',
            enum: ['here', 'left'],
            description: '"here" when currently there (default), or "left" when leaving.'
          },
          note: {
            type: 'string',
            description: 'Optional short status note (e.g. "Grabbing coffee, come join!").'
          }
        },
        required: ['place_name']
      }
    },
    {
      name: 'clear_check_in',
      description: 'Clear / remove the current traveler active check-in pin from the map.',
      parameters: {
        type: 'object',
        properties: {}
      }
    },
    {
      name: 'navigate_app',
      description:
        'Open a specific tab, city, or itinerary item in the app when the user asks to view or jump to something.',
      parameters: {
        type: 'object',
        properties: {
          tab: {
            type: 'string',
            enum: ['itinerary', 'map', 'stays', 'docs'],
            description: 'Destination app tab.'
          },
          city_id: {
            type: 'integer',
            description: 'Optional city id to switch to.'
          },
          item_id: {
            type: 'integer',
            description: 'Optional itinerary item id to focus.'
          },
          show_overview: {
            type: 'boolean',
            description: 'Set true to show the All Trip overview.'
          }
        }
      }
    }
  ];

  if (canEditShared) {
    declarations.push(
      {
        name: 'add_plan',
        description:
          'Propose adding a new itinerary item (restaurant, bar, sight, activity, transit, or special event).',
        parameters: {
          type: 'object',
          properties: {
            title: {
              type: 'string',
              description: 'Concise title of the plan (e.g. "Dinner at Ichiran Ramen").'
            },
            city_id: {
              type: 'integer',
              description:
                'City id from the trip snapshot. Omit if it is a cross-city or unassigned plan.'
            },
            item_date: {
              type: 'string',
              description: 'Date in YYYY-MM-DD format. Omit if flexible / unscheduled.'
            },
            time_label: {
              type: 'string',
              description: 'Human-friendly time label like "7:00 PM", "Morning", or "14:30".'
            },
            category: {
              type: 'string',
              enum: ['food', 'bars', 'sight', 'transit', 'special', 'activity'],
              description: 'Best matching itinerary category.'
            },
            transit_mode: {
              type: 'string',
              enum: ['plane', 'car', 'train', 'boat'],
              description: 'Optional mode when category is "transit".'
            },
            status: {
              type: 'string',
              enum: ['confirmed', 'tentative', 'idea'],
              description: 'Plan status. Defaults to "tentative" unless user says confirmed/idea.'
            },
            scope: {
              type: 'string',
              enum: ['all', 'individual'],
              description: '"all" for group plans (default), "individual" for specific travelers.'
            },
            traveler_ids: {
              type: 'array',
              items: { type: 'integer' },
              description: 'Traveler ids when scope is "individual".'
            },
            location_name: {
              type: 'string',
              description:
                'Single venue or place name to look up on Google Places / map (e.g. "Ichiran Shibuya"). For multiple locations or per-location notes, use `locations` instead.'
            },
            locations: {
              type: 'array',
              description:
                'One or more venues/places to attach to this new plan. Use whenever a plan has multiple stops or per-location notes.',
              items: {
                type: 'object',
                properties: {
                  name: {
                    type: 'string',
                    description: 'Clean searchable venue or landmark name (e.g. "Tian Tan Giant Buddha").'
                  },
                  note: {
                    type: 'string',
                    description: 'Optional short note for this specific location (e.g. "260 steps").'
                  }
                },
                required: ['name']
              }
            },
            notes: {
              type: 'string',
              description: 'Optional notes, reservation details, or tips.'
            },
            url: {
              type: 'string',
              description: 'Optional http(s) link if provided by the user.'
            }
          },
          required: ['title', 'category']
        }
      },
      {
        name: 'update_plan',
        description:
          'Propose updating an existing itinerary item (time, date, title, status, city, category, notes, or adding/removing/replacing locations). Only include fields that should change.',
        parameters: {
          type: 'object',
          properties: {
            item_id: {
              type: 'integer',
              description: 'Exact integer id of the existing itinerary item to update.'
            },
            title: { type: 'string' },
            city_id: { type: 'integer' },
            item_date: {
              type: 'string',
              description: 'New date in YYYY-MM-DD format, or empty string "" to clear date.'
            },
            time_label: {
              type: 'string',
              description: 'New time label (e.g. "8:00 PM"), or empty string "" to clear.'
            },
            category: {
              type: 'string',
              enum: ['food', 'bars', 'sight', 'transit', 'special', 'activity']
            },
            transit_mode: {
              type: 'string',
              enum: ['plane', 'car', 'train', 'boat']
            },
            status: {
              type: 'string',
              enum: ['confirmed', 'tentative', 'idea']
            },
            scope: {
              type: 'string',
              enum: ['all', 'individual']
            },
            traveler_ids: {
              type: 'array',
              items: { type: 'integer' }
            },
            add_locations: {
              type: 'array',
              description:
                'One or more venues/places to APPEND to this existing plan without removing its current locations. Use this whenever the user asks to add one or more places to an existing plan.',
              items: {
                type: 'object',
                properties: {
                  name: {
                    type: 'string',
                    description: 'Clean searchable venue or landmark name (e.g. "Wong Tai Sin Temple").'
                  },
                  note: {
                    type: 'string',
                    description: 'Optional short note for this location (e.g. "260 steps").'
                  }
                },
                required: ['name']
              }
            },
            remove_locations: {
              type: 'array',
              description:
                'Location names to remove from this existing plan (matching names from the plan\'s current locations list).',
              items: { type: 'string' }
            },
            locations: {
              type: 'array',
              description:
                'Full replacement list of locations ONLY when replacing all locations on the plan. To add locations while keeping existing ones, use `add_locations` instead.',
              items: {
                type: 'object',
                properties: {
                  name: { type: 'string' },
                  note: { type: 'string' }
                },
                required: ['name']
              }
            },
            location_name: {
              type: 'string',
              description:
                'Replace the plan\'s single primary venue name. Do NOT use this to add locations to an existing plan — use `add_locations` instead.'
            },
            notes: { type: 'string' },
            url: { type: 'string' }
          },
          required: ['item_id']
        }
      },
      {
        name: 'delete_plan',
        description: 'Propose deleting an existing itinerary item.',
        parameters: {
          type: 'object',
          properties: {
            item_id: {
              type: 'integer',
              description: 'Exact integer id of the itinerary item to delete.'
            }
          },
          required: ['item_id']
        }
      },
      {
        name: 'save_travel_day',
        description:
          'Propose adding or updating a Travel Day transit card (e.g. flight/train/ferry day between cities).',
        parameters: {
          type: 'object',
          properties: {
            travel_day_id: {
              type: 'integer',
              description: 'Existing travel_day id when updating; omit when creating a new one.'
            },
            day_date: {
              type: 'string',
              description: 'Date in YYYY-MM-DD format.'
            },
            title: {
              type: 'string',
              description: 'Short title (e.g. "Fly Hong Kong -> Vientiane").'
            },
            time_label: {
              type: 'string',
              description: 'Optional time label (e.g. "10:30 AM").'
            },
            icon: {
              type: 'string',
              enum: ['plane', 'car', 'train', 'boat']
            },
            notes: { type: 'string' },
            scope: {
              type: 'string',
              enum: ['all', 'individual']
            },
            traveler_ids: {
              type: 'array',
              items: { type: 'integer' }
            }
          },
          required: ['day_date', 'title']
        }
      }
    );
  }

  return declarations;
}

function buildSystemInstruction(
  caller: { id: number; display_name: string; role: TravelerRole },
  contextJson: string
): string {
  const canEdit = caller.role === 'admin' || caller.role === 'editor';
  return [
    'You are the built-in AI Trip Assistant for the Asia 2027 group travel app.',
    `Current signed-in traveler: ${caller.display_name} (traveler_id=${caller.id}, role=${caller.role}).`,
    canEdit
      ? 'This traveler CAN add, update, and delete shared plans, as well as manage personal checklists, RSVPs, and check-ins.'
      : 'This traveler has VIEWER permissions: they can ask trip questions, toggle their own RSVPs and checklist items, manage their own personal shopping list, check in, and navigate the app, but CANNOT create/edit/delete shared group plans. If they ask to edit a shared plan, explain politely that only editors/admins can modify shared plans.',
    '',
    'Guidelines:',
    '- Answer concisely and clearly for a mobile phone screen. Use short bullet points when listing multiple plans, flights, or checklist items.',
    '- Ground all answers in the Trip Data JSON below. Never fabricate flights, confirmation details, or integer IDs.',
    '- When the user asks to perform an action (add/update/delete a plan, RSVP, mark a visa/ticket/shopping item done, add a packing item, check in, or open a tab/city), call the appropriate function tool(s) using exact IDs from the Trip Data JSON.',
    '- A single itinerary plan can hold MULTIPLE locations (each with its own map pin and optional short note). When a new plan mentions venues/landmarks, pass them in `locations` (or `location_name` for a single venue) using clean searchable place names so Google Places can pin each one.',
    '- When the user asks to add one or more places/stops to an EXISTING plan (for example "add Uniqlo, Tian Tan Giant Buddha (260 steps), and Wong Tai Sin Temple to Other Things to Explore"), make ONE `update_plan` call with `add_locations` containing ALL requested places. Put parenthetical details like "260 steps" in each location\'s `note` field and keep `name` clean for map search. Do NOT use `location_name` to append locations, and do NOT split into separate calls.',
    '- When the user asks to remove specific places from an existing plan, use `update_plan` with `remove_locations`.',
    '- Pay attention to city date ranges when resolving relative dates like "Tuesday", "our first day in Hong Kong", or "tomorrow" (relative to todayIso).',
    '- If a request is genuinely ambiguous (e.g., multiple itinerary items match what they want to change/delete), ask a brief clarifying question instead of guessing.',
    '- If the user sent an audio voice note, understand the speech directly (watch carefully for Asian city, hotel, and venue names like Macau, Hong Kong, Vientiane, Luang Prabang, Bangkok, etc.) and briefly confirm what you understood in your reply.',
    '- For shared edits/deletes (`add_plan`, `update_plan`, `delete_plan`, `save_travel_day`, `delete_shopping_item`), tell the user briefly to review and tap Confirm on the card below.',
    '- For quick personal actions (`toggle_rsvp`, `toggle_doc_check` for self, `add_shopping_item`, `check_in`, `clear_check_in`, `navigate_app`), confirm concisely what is being applied.',
    '',
    'Trip Data JSON:',
    contextJson
  ].join('\n');
}

function buildUpdatePlanSummary(patch: Record<string, unknown>): string {
  const title = typeof patch.title === 'string' ? patch.title : null;
  if (title) return `Update plan "${title}"`;

  const addLocs = Array.isArray(patch.add_locations)
    ? (patch.add_locations as AssistantLocationInput[])
    : [];
  const removeLocs = Array.isArray(patch.remove_locations)
    ? (patch.remove_locations as string[])
    : [];
  const replaceLocs = Array.isArray(patch.locations)
    ? (patch.locations as AssistantLocationInput[])
    : [];

  if (addLocs.length > 0 && removeLocs.length === 0) {
    return addLocs.length === 1
      ? `Add "${addLocs[0].name}" to plan`
      : `Add ${addLocs.length} locations to plan`;
  }
  if (removeLocs.length > 0 && addLocs.length === 0) {
    return removeLocs.length === 1
      ? `Remove "${removeLocs[0]}" from plan`
      : `Remove ${removeLocs.length} locations from plan`;
  }
  if (addLocs.length > 0 && removeLocs.length > 0) {
    return 'Update plan locations';
  }
  if (replaceLocs.length > 1) {
    return `Set ${replaceLocs.length} locations on plan`;
  }
  return 'Update itinerary plan';
}

/**
 * If the model emits multiple `update_plan` calls targeting the same `item_id`
 * in one response (e.g., one per location), merge them into a single action so
 * all locations are appended together instead of overwriting each other.
 */
function mergeUpdatePlanActions(actions: AssistantAction[]): AssistantAction[] {
  const merged: AssistantAction[] = [];
  const updateIndexByItemId = new Map<number, number>();

  for (const action of actions) {
    if (action.tool !== 'update_plan' || typeof action.args.item_id !== 'number') {
      merged.push(action);
      continue;
    }

    const itemId = action.args.item_id;
    const existingIdx = updateIndexByItemId.get(itemId);
    if (existingIdx === undefined) {
      updateIndexByItemId.set(itemId, merged.length);
      merged.push(action);
      continue;
    }

    const prev = merged[existingIdx];
    const nextArgs: Record<string, unknown> = { ...prev.args };

    // Collect location additions from both actions (converting repeated location_name into add_locations)
    const combinedAdds: AssistantLocationInput[] = [];
    const seenAdd = new Set<string>();
    const pushAdd = (loc: AssistantLocationInput) => {
      const key = loc.name.toLowerCase();
      if (seenAdd.has(key)) return;
      seenAdd.add(key);
      combinedAdds.push(loc);
    };

    if (Array.isArray(nextArgs.add_locations)) {
      for (const l of nextArgs.add_locations as AssistantLocationInput[]) pushAdd(l);
    } else if (typeof nextArgs.location_name === 'string' && (action.args.add_locations || action.args.location_name)) {
      pushAdd({ name: nextArgs.location_name });
      delete nextArgs.location_name;
    }

    if (Array.isArray(action.args.add_locations)) {
      for (const l of action.args.add_locations as AssistantLocationInput[]) pushAdd(l);
    }
    if (typeof action.args.location_name === 'string') {
      pushAdd({ name: action.args.location_name });
    }
    if (combinedAdds.length > 0) {
      nextArgs.add_locations = combinedAdds;
      delete nextArgs.location_name;
      delete nextArgs.locations;
    }

    // Merge remove_locations if present
    const combinedRemoves: string[] = [];
    const seenRemove = new Set<string>();
    const pushRemove = (name: string) => {
      const key = name.toLowerCase();
      if (seenRemove.has(key)) return;
      seenRemove.add(key);
      combinedRemoves.push(name);
    };
    if (Array.isArray(nextArgs.remove_locations)) {
      for (const r of nextArgs.remove_locations as string[]) pushRemove(r);
    }
    if (Array.isArray(action.args.remove_locations)) {
      for (const r of action.args.remove_locations as string[]) pushRemove(r);
    }
    if (combinedRemoves.length > 0) {
      nextArgs.remove_locations = combinedRemoves;
    }

    // Merge any other scalar fields from the later call
    for (const [k, v] of Object.entries(action.args)) {
      if (
        k === 'item_id' ||
        k === 'add_locations' ||
        k === 'remove_locations' ||
        k === 'location_name' ||
        k === 'locations'
      ) {
        continue;
      }
      nextArgs[k] = v;
    }

    merged[existingIdx] = {
      ...prev,
      summary: buildUpdatePlanSummary(nextArgs),
      args: nextArgs
    };
  }

  return merged;
}

function validateAndSanitizeAction(
  idx: number,
  name: string,
  rawArgs: Record<string, unknown>,
  caller: { id: number; display_name: string; role: TravelerRole }
): AssistantAction | null {
  const canEditShared = caller.role === 'admin' || caller.role === 'editor';
  const id = `act-${Date.now()}-${idx}`;

  switch (name) {
    case 'toggle_rsvp': {
      const itemId = cleanOptionalInt(rawArgs.item_id);
      if (itemId === undefined) return null;
      const going = typeof rawArgs.going === 'boolean' ? rawArgs.going : undefined;
      return {
        id,
        tool: 'toggle_rsvp',
        tier: 'auto',
        summary: going === true ? 'RSVP Going' : going === false ? 'Remove RSVP' : 'Toggle RSVP',
        args: { item_id: itemId, ...(going !== undefined ? { going } : {}) }
      };
    }

    case 'toggle_doc_check': {
      const docId = cleanOptionalInt(rawArgs.doc_id);
      if (docId === undefined) return null;
      const checked = typeof rawArgs.checked === 'boolean' ? rawArgs.checked : undefined;
      const requestedTarget = cleanOptionalInt(rawArgs.target_traveler_id);
      const isAdmin = caller.role === 'admin';
      const targetTravelerId =
        isAdmin && requestedTarget && requestedTarget > 0 ? requestedTarget : caller.id;
      const targetingOther = targetTravelerId !== caller.id;
      return {
        id,
        tool: 'toggle_doc_check',
        tier: targetingOther ? 'confirm' : 'auto',
        summary:
          checked === true
            ? 'Mark checklist item done'
            : checked === false
              ? 'Uncheck checklist item'
              : 'Toggle checklist item',
        args: {
          doc_id: docId,
          target_traveler_id: targetTravelerId,
          ...(checked !== undefined ? { checked } : {})
        }
      };
    }

    case 'add_shopping_item': {
      const title = cleanOptionalString(rawArgs.title, 160);
      if (!title) return null;
      return {
        id,
        tool: 'add_shopping_item',
        tier: 'auto',
        summary: `Add "${title}" to your shopping list`,
        args: { title }
      };
    }

    case 'delete_shopping_item': {
      const docId = cleanOptionalInt(rawArgs.doc_id);
      if (docId === undefined) return null;
      return {
        id,
        tool: 'delete_shopping_item',
        tier: 'confirm',
        summary: 'Delete shopping list item',
        args: { doc_id: docId }
      };
    }

    case 'check_in': {
      const placeName = cleanOptionalString(rawArgs.place_name, 140);
      if (!placeName) return null;
      const cityId = cleanOptionalInt(rawArgs.city_id);
      const status =
        typeof rawArgs.status === 'string' && VALID_CHECKIN_STATUSES.has(rawArgs.status)
          ? rawArgs.status
          : 'here';
      const note = cleanOptionalString(rawArgs.note, 240);
      return {
        id,
        tool: 'check_in',
        tier: 'auto',
        summary: status === 'left' ? `Mark left ${placeName}` : `Check in at ${placeName}`,
        args: {
          place_name: placeName,
          status,
          ...(cityId !== undefined ? { city_id: cityId } : {}),
          ...(note ? { note } : {})
        }
      };
    }

    case 'clear_check_in': {
      return {
        id,
        tool: 'clear_check_in',
        tier: 'auto',
        summary: 'Clear your check-in',
        args: {}
      };
    }

    case 'navigate_app': {
      const tab =
        typeof rawArgs.tab === 'string' && VALID_TABS.has(rawArgs.tab) ? rawArgs.tab : undefined;
      const cityId = cleanOptionalInt(rawArgs.city_id);
      const itemId = cleanOptionalInt(rawArgs.item_id);
      const showOverview =
        typeof rawArgs.show_overview === 'boolean' ? rawArgs.show_overview : undefined;
      if (!tab && cityId === undefined && itemId === undefined && showOverview === undefined) {
        return null;
      }
      return {
        id,
        tool: 'navigate_app',
        tier: 'auto',
        summary: tab ? `Open ${tab}` : 'Jump to trip view',
        args: {
          ...(tab ? { tab } : {}),
          ...(cityId !== undefined ? { city_id: cityId } : {}),
          ...(itemId !== undefined ? { item_id: itemId } : {}),
          ...(showOverview !== undefined ? { show_overview: showOverview } : {})
        }
      };
    }

    case 'add_plan': {
      if (!canEditShared) return null;
      const title = cleanOptionalString(rawArgs.title, 160);
      const category =
        typeof rawArgs.category === 'string' && VALID_CATEGORIES.has(rawArgs.category)
          ? rawArgs.category
          : 'activity';
      if (!title) return null;

      const cityId = cleanOptionalInt(rawArgs.city_id);
      const rawDate = cleanOptionalString(rawArgs.item_date, 20);
      const itemDate = rawDate && ISO_DATE_RE.test(rawDate) ? rawDate : undefined;
      const timeLabel = cleanOptionalString(rawArgs.time_label, 40);
      const transitMode =
        category === 'transit' &&
        typeof rawArgs.transit_mode === 'string' &&
        VALID_TRANSIT_MODES.has(rawArgs.transit_mode)
          ? rawArgs.transit_mode
          : undefined;
      const status =
        typeof rawArgs.status === 'string' && VALID_STATUSES.has(rawArgs.status)
          ? rawArgs.status
          : 'tentative';
      const scope =
        typeof rawArgs.scope === 'string' && VALID_SCOPES.has(rawArgs.scope)
          ? rawArgs.scope
          : 'all';
      const travelerIds = cleanIntArray(rawArgs.traveler_ids);
      const locationName = cleanOptionalString(rawArgs.location_name, 160);
      const locations = cleanLocationInputs(rawArgs.locations);
      let combinedLocations = locations ? [...locations] : undefined;
      if (locationName && combinedLocations) {
        const lower = locationName.toLowerCase();
        if (!combinedLocations.some((l) => l.name.toLowerCase() === lower)) {
          combinedLocations = [{ name: locationName }, ...combinedLocations];
        }
      }
      const notes = cleanOptionalString(rawArgs.notes, 1000);
      const url = cleanSafeUrl(rawArgs.url);

      return {
        id,
        tool: 'add_plan',
        tier: 'confirm',
        summary:
          combinedLocations && combinedLocations.length > 1
            ? `Add plan "${title}" (${combinedLocations.length} locations)`
            : `Add plan "${title}"`,
        args: {
          title,
          category,
          status,
          scope,
          ...(cityId !== undefined ? { city_id: cityId } : {}),
          ...(itemDate ? { item_date: itemDate } : {}),
          ...(timeLabel ? { time_label: timeLabel } : {}),
          ...(transitMode ? { transit_mode: transitMode } : {}),
          ...(travelerIds && travelerIds.length > 0 ? { traveler_ids: travelerIds } : {}),
          ...(combinedLocations
            ? { locations: combinedLocations }
            : locationName
              ? { location_name: locationName }
              : {}),
          ...(notes ? { notes } : {}),
          ...(url ? { url } : {})
        }
      };
    }

    case 'update_plan': {
      if (!canEditShared) return null;
      const itemId = cleanOptionalInt(rawArgs.item_id);
      if (itemId === undefined) return null;

      const patch: Record<string, unknown> = { item_id: itemId };
      const title = cleanOptionalString(rawArgs.title, 160);
      if (title) patch.title = title;

      const cityId = cleanOptionalInt(rawArgs.city_id);
      if (cityId !== undefined) patch.city_id = cityId;

      if (rawArgs.item_date === '') {
        patch.item_date = null;
      } else {
        const rawDate = cleanOptionalString(rawArgs.item_date, 20);
        if (rawDate && ISO_DATE_RE.test(rawDate)) patch.item_date = rawDate;
      }

      if (rawArgs.time_label === '') {
        patch.time_label = null;
      } else {
        const timeLabel = cleanOptionalString(rawArgs.time_label, 40);
        if (timeLabel) patch.time_label = timeLabel;
      }

      if (typeof rawArgs.category === 'string' && VALID_CATEGORIES.has(rawArgs.category)) {
        patch.category = rawArgs.category;
      }
      if (typeof rawArgs.transit_mode === 'string' && VALID_TRANSIT_MODES.has(rawArgs.transit_mode)) {
        patch.transit_mode = rawArgs.transit_mode;
      }
      if (typeof rawArgs.status === 'string' && VALID_STATUSES.has(rawArgs.status)) {
        patch.status = rawArgs.status;
      }
      if (typeof rawArgs.scope === 'string' && VALID_SCOPES.has(rawArgs.scope)) {
        patch.scope = rawArgs.scope;
      }
      const travelerIds = cleanIntArray(rawArgs.traveler_ids);
      if (travelerIds) patch.traveler_ids = travelerIds;

      const addLocations = cleanLocationInputs(rawArgs.add_locations);
      if (addLocations) patch.add_locations = addLocations;

      const removeLocations = cleanStringArray(rawArgs.remove_locations, 160);
      if (removeLocations) patch.remove_locations = removeLocations;

      const locations = cleanLocationInputs(rawArgs.locations);
      if (locations && !addLocations) patch.locations = locations;

      const locationName = cleanOptionalString(rawArgs.location_name, 160);
      if (locationName && !addLocations && !locations) {
        patch.location_name = locationName;
      }

      if (typeof rawArgs.notes === 'string') {
        patch.notes = rawArgs.notes.trim().slice(0, 1000) || null;
      }
      const url = cleanSafeUrl(rawArgs.url);
      if (url) patch.url = url;

      if (Object.keys(patch).length <= 1) return null;

      return {
        id,
        tool: 'update_plan',
        tier: 'confirm',
        summary: buildUpdatePlanSummary(patch),
        args: patch
      };
    }

    case 'delete_plan': {
      if (!canEditShared) return null;
      const itemId = cleanOptionalInt(rawArgs.item_id);
      if (itemId === undefined) return null;
      return {
        id,
        tool: 'delete_plan',
        tier: 'confirm',
        summary: 'Delete itinerary plan',
        args: { item_id: itemId }
      };
    }

    case 'save_travel_day': {
      if (!canEditShared) return null;
      const dayDate = cleanOptionalString(rawArgs.day_date, 20);
      const title = cleanOptionalString(rawArgs.title, 160);
      if (!dayDate || !ISO_DATE_RE.test(dayDate) || !title) return null;

      const travelDayId = cleanOptionalInt(rawArgs.travel_day_id);
      const timeLabel = cleanOptionalString(rawArgs.time_label, 40);
      const icon =
        typeof rawArgs.icon === 'string' && VALID_TRANSIT_MODES.has(rawArgs.icon)
          ? rawArgs.icon
          : undefined;
      const notes = cleanOptionalString(rawArgs.notes, 1000);
      const scope =
        typeof rawArgs.scope === 'string' && VALID_SCOPES.has(rawArgs.scope)
          ? rawArgs.scope
          : 'all';
      const travelerIds = cleanIntArray(rawArgs.traveler_ids);

      return {
        id,
        tool: 'save_travel_day',
        tier: 'confirm',
        summary: travelDayId ? `Update travel day "${title}"` : `Add travel day "${title}"`,
        args: {
          ...(travelDayId !== undefined ? { travel_day_id: travelDayId } : {}),
          day_date: dayDate,
          title,
          scope,
          ...(timeLabel ? { time_label: timeLabel } : {}),
          ...(icon ? { icon } : {}),
          ...(notes ? { notes } : {}),
          ...(travelerIds && travelerIds.length > 0 ? { traveler_ids: travelerIds } : {})
        }
      };
    }

    default:
      return null;
  }
}

Deno.serve(async (req) => {
  const origin = req.headers.get('Origin');

  if (req.method === 'OPTIONS') {
    if (origin && !isOriginAllowed(origin)) {
      return new Response('Forbidden origin', { status: 403, headers: { Vary: 'Origin' } });
    }
    return new Response('ok', { headers: buildCorsHeaders(origin) });
  }

  if (req.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed' }, 405, origin);
  }

  if (origin && !isOriginAllowed(origin)) {
    return jsonResponse({ error: 'Origin not allowed' }, 403, origin);
  }

  try {
    const authHeader = req.headers.get('Authorization');
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return jsonResponse({ error: 'Missing Authorization header' }, 401, origin);
    }

    const token = authHeader.slice('Bearer '.length).trim();
    if (!token) {
      return jsonResponse({ error: 'Missing bearer token' }, 401, origin);
    }

    const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
    if (!supabaseUrl || !serviceRoleKey) {
      console.error('trip-assistant: missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY');
      return jsonResponse({ error: 'Server configuration error' }, 500, origin);
    }

    const supabaseAdmin = createClient(supabaseUrl, serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false }
    });

    // 1. Verify caller's JWT & confirmed email
    const {
      data: { user: caller },
      error: callerErr
    } = await supabaseAdmin.auth.getUser(token);

    if (callerErr || !caller || !caller.email) {
      return jsonResponse({ error: 'Invalid or expired session' }, 401, origin);
    }
    if (!caller.email_confirmed_at) {
      return jsonResponse({ error: 'Email confirmation required' }, 403, origin);
    }

    const normalizedCallerEmail = caller.email.trim().toLowerCase();

    // 2. Confirm caller is an allowed trip traveler and read authoritative role from DB
    let { data: callerRow, error: travelerErr } = await supabaseAdmin
      .from('travelers')
      .select('id, display_name, role')
      .eq('auth_user_id', caller.id)
      .maybeSingle();

    if (!callerRow && !travelerErr) {
      const byEmail = await supabaseAdmin
        .from('travelers')
        .select('id, display_name, role')
        .is('auth_user_id', null)
        .eq('email', normalizedCallerEmail)
        .maybeSingle();
      callerRow = byEmail.data;
      travelerErr = byEmail.error;
    }

    if (travelerErr) {
      console.error('trip-assistant: traveler lookup failed', travelerErr);
      return jsonResponse({ error: 'Could not verify traveler access' }, 500, origin);
    }
    if (!callerRow) {
      return jsonResponse({ error: 'Forbidden: traveler account required' }, 403, origin);
    }

    const traveler = {
      id: Number(callerRow.id),
      display_name: String(callerRow.display_name || 'Traveler'),
      role: (callerRow.role === 'admin' || callerRow.role === 'editor'
        ? callerRow.role
        : 'viewer') as TravelerRole
    };

    // 3. Per-traveler rate limit
    const limit = checkRateLimit(traveler.id);
    if (!limit.allowed) {
      return jsonResponse(
        {
          error: `You've sent a lot of requests quickly. Try again in ${limit.retryAfterSeconds}s.`,
          retryAfterSeconds: limit.retryAfterSeconds
        },
        429,
        origin
      );
    }

    // 4. Verify Gemini API key secret is configured
    const geminiApiKey = (Deno.env.get('GEMINI_API_KEY') ?? '').trim();
    const geminiModel = (Deno.env.get('GEMINI_MODEL') ?? DEFAULT_GEMINI_MODEL).trim() || DEFAULT_GEMINI_MODEL;

    if (!geminiApiKey) {
      return jsonResponse(
        {
          configured: false,
          error:
            'Trip Assistant needs a GEMINI_API_KEY secret in Supabase Edge Functions before it can reply.'
        },
        200,
        origin
      );
    }

    // 5. Parse & validate request body
    let body: {
      mode?: unknown;
      message?: unknown;
      audio?: { data?: unknown; mimeType?: unknown } | null;
      history?: unknown;
      context?: unknown;
    };
    try {
      body = (await req.json()) as typeof body;
    } catch {
      return jsonResponse({ error: 'Invalid JSON request body' }, 400, origin);
    }

    const isTranscribeMode = body.mode === 'transcribe';
    const messageText = cleanOptionalString(body.message, MAX_MESSAGE_CHARS) ?? '';
    let audioPart: { inlineData: { mimeType: string; data: string } } | null = null;

    if (body.audio && typeof body.audio === 'object') {
      const rawData = typeof body.audio.data === 'string' ? body.audio.data.trim() : '';
      const rawMime = typeof body.audio.mimeType === 'string' ? body.audio.mimeType : '';
      const mimeType = normalizeMimeType(rawMime);

      if (!rawData || !ALLOWED_AUDIO_MIME_TYPES.has(mimeType)) {
        return jsonResponse({ error: 'Unsupported or empty audio clip' }, 400, origin);
      }
      if (rawData.length > MAX_AUDIO_BASE64_CHARS) {
        return jsonResponse(
          { error: 'Voice recording is too long. Please keep clips under ~45 seconds.' },
          400,
          origin
        );
      }
      audioPart = { inlineData: { mimeType, data: rawData } };
    }

    if (isTranscribeMode && !audioPart) {
      return jsonResponse({ error: 'Please provide an audio clip to transcribe.' }, 400, origin);
    }

    if (!messageText && !audioPart) {
      return jsonResponse({ error: 'Please provide a message or voice recording.' }, 400, origin);
    }

    let contextJson = '{}';
    let cityNameHints: string[] = [];
    if (body.context && typeof body.context === 'object') {
      const ctxObj = body.context as Record<string, unknown>;
      if (Array.isArray(ctxObj.cityNames)) {
        cityNameHints = cleanStringArray(ctxObj.cityNames, 80, 20) ?? [];
      }
      if (!isTranscribeMode) {
        const serialized = JSON.stringify(body.context);
        contextJson =
          serialized.length > MAX_CONTEXT_JSON_CHARS
            ? `${serialized.slice(0, MAX_CONTEXT_JSON_CHARS)}...`
            : serialized;
      }
    }

    const rawThinking = (Deno.env.get('GEMINI_THINKING_LEVEL') ?? 'LOW').trim().toUpperCase();
    const thinkingLevel = VALID_THINKING_LEVELS.has(rawThinking) ? rawThinking : 'LOW';
    const candidateModels = Array.from(new Set([geminiModel, ...FALLBACK_GEMINI_MODELS]));

    let basePayload: Record<string, unknown>;

    if (isTranscribeMode && audioPart) {
      const hintLine =
        cityNameHints.length > 0
          ? `Helpful trip place names for spelling accuracy (only if spoken): ${cityNameHints.join(', ')}.`
          : '';
      basePayload = {
        systemInstruction: {
          parts: [
            {
              text: [
                'You are a speech-to-text transcriber for a travel planner app.',
                'Transcribe the spoken audio verbatim into plain text with natural capitalization and punctuation.',
                'Output ONLY the exact spoken words — never answer the request, never add commentary, labels, or surrounding quotes.',
                'If the audio contains no intelligible speech, output exactly [EMPTY].',
                hintLine
              ]
                .filter(Boolean)
                .join('\n')
            }
          ]
        },
        contents: [
          {
            role: 'user',
            parts: [audioPart, { text: 'Transcribe this audio verbatim.' }]
          }
        ]
      };
    } else {
      // 6. Build Gemini conversation turns (enforce alternating user/model turns)
      const contents: Array<{ role: 'user' | 'model'; parts: GeminiPart[] }> = [];

      if (Array.isArray(body.history)) {
        const trimmedHistory = body.history.slice(-MAX_HISTORY_TURNS);
        for (const turn of trimmedHistory) {
          if (!turn || typeof turn !== 'object') continue;
          const role = (turn as { role?: unknown }).role;
          const text = cleanOptionalString((turn as { text?: unknown }).text, MAX_HISTORY_TEXT_CHARS);
          if ((role === 'user' || role === 'model') && text) {
            if (contents.length === 0 && role === 'model') continue;
            const prev = contents[contents.length - 1];
            if (prev && prev.role === role) {
              prev.parts.push({ text });
            } else {
              contents.push({ role, parts: [{ text }] });
            }
          }
        }
        // Drop any trailing user turn from history before appending the new user turn
        while (contents.length > 0 && contents[contents.length - 1].role === 'user') {
          contents.pop();
        }
      }

      const userParts: GeminiPart[] = [];
      if (audioPart) {
        userParts.push(audioPart);
        userParts.push({
          text:
            messageText ||
            'Listen to this voice request from the traveler and answer or call the appropriate trip tool(s).'
        });
      } else {
        userParts.push({ text: messageText });
      }
      contents.push({ role: 'user', parts: userParts });

      const canEditShared = traveler.role === 'admin' || traveler.role === 'editor';
      const functionDeclarations = buildFunctionDeclarations(canEditShared);

      basePayload = {
        systemInstruction: {
          parts: [{ text: buildSystemInstruction(traveler, contextJson) }]
        },
        contents,
        tools: [{ functionDeclarations }],
        toolConfig: {
          functionCallingConfig: {
            mode: 'AUTO'
          }
        }
      };
    }

    const startedAt = Date.now();
    let resolvedModel = geminiModel;
    let geminiJson: GeminiResponse | null = null;
    let lastStatus = 503;
    let lastErrMsg = '';
    let lastTimedOut = false;

    for (const modelName of candidateModels) {
      const elapsed = Date.now() - startedAt;
      const remainingBudget = GEMINI_TOTAL_BUDGET_MS - elapsed;
      if (remainingBudget < 2_500) break;

      const attemptTimeout = Math.min(GEMINI_ATTEMPT_TIMEOUT_MS, remainingBudget);
      const generationConfig: Record<string, unknown> = {
        maxOutputTokens: isTranscribeMode ? 512 : 2048
      };
      if (/^gemini-[34]/i.test(modelName)) {
        generationConfig.thinkingConfig = { thinkingLevel: isTranscribeMode ? 'LOW' : thinkingLevel };
      }

      const geminiUrl = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
        modelName
      )}:generateContent`;

      const geminiAbort = new AbortController();
      const geminiTimeoutId = setTimeout(() => geminiAbort.abort(), attemptTimeout);

      try {
        const res = await fetch(geminiUrl, {
          method: 'POST',
          signal: geminiAbort.signal,
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': geminiApiKey
          },
          body: JSON.stringify({ ...basePayload, generationConfig })
        });
        clearTimeout(geminiTimeoutId);

        const parsed = (await res.json().catch(() => ({}))) as GeminiResponse;

        if (res.ok) {
          resolvedModel = modelName;
          geminiJson = parsed;
          break;
        }

        const rawErrMsg = (parsed.error?.message ?? '').replace(/\s+/g, ' ').trim();
        lastStatus = res.status;
        lastErrMsg = rawErrMsg;
        lastTimedOut = false;
        console.warn('trip-assistant: Gemini model attempt failed', {
          model: modelName,
          status: res.status,
          error: rawErrMsg.slice(0, 160)
        });

        // Immediately fail on auth, billing, or bad-request errors (fallback models won't fix these)
        if (
          res.status === 400 ||
          res.status === 401 ||
          res.status === 402 ||
          res.status === 403
        ) {
          break;
        }
        // Retry next fallback model on 503 (overloaded), 504, 429 (quota/RPM), or 404 (model unavailable)
      } catch (fetchErr) {
        clearTimeout(geminiTimeoutId);
        const isTimeout =
          (fetchErr instanceof DOMException && fetchErr.name === 'AbortError') ||
          (fetchErr instanceof Error && fetchErr.name === 'AbortError');
        lastStatus = isTimeout ? 504 : 502;
        lastTimedOut = isTimeout;
        lastErrMsg = isTimeout ? 'Request timed out' : 'Network error';
        console.warn('trip-assistant: Gemini attempt exception', {
          model: modelName,
          isTimeout
        });
      }
    }

    if (!geminiJson) {
      const shortReason = lastErrMsg ? ` (${lastErrMsg.slice(0, 140)})` : '';
      const userMessage =
        lastStatus === 402
          ? 'Gemini API billing balance or monthly spend cap was reached. Check your Google AI Studio Billing & Spend settings.'
          : lastStatus === 429
            ? 'Gemini rate limit reached across available models right now. Please wait a few seconds and try again.'
            : lastStatus === 401 || lastStatus === 403
              ? `Gemini API key was rejected${shortReason}. Check GEMINI_API_KEY in Supabase secrets.`
              : lastStatus === 404
                ? `Gemini model "${geminiModel}" was not found${shortReason}. Check GEMINI_MODEL in Supabase secrets.`
                : lastStatus === 503
                  ? 'Gemini is temporarily overloaded right now. Please try again in a few seconds.'
                  : lastTimedOut
                    ? 'Gemini took too long to respond across fallback models. Please try again in a moment.'
                    : `Gemini returned an error (HTTP ${lastStatus})${shortReason}.`;
      return jsonResponse({ error: userMessage }, lastTimedOut ? 504 : 502, origin);
    }

    if (geminiJson.usageMetadata) {
      const u = geminiJson.usageMetadata;
      console.info('trip-assistant: Gemini usage', {
        model: resolvedModel,
        travelerId: traveler.id,
        promptTokens: u.promptTokenCount ?? 0,
        cachedTokens: u.cachedContentTokenCount ?? 0,
        outputTokens: u.candidatesTokenCount ?? 0,
        thoughtTokens: u.thoughtsTokenCount ?? 0,
        totalTokens: u.totalTokenCount ?? 0,
        elapsedMs: Date.now() - startedAt
      });
    }

    const parts = geminiJson.candidates?.[0]?.content?.parts ?? [];
    const textChunks: string[] = [];
    const rawActions: AssistantAction[] = [];

    for (const part of parts) {
      if (part.thought) continue;
      if (typeof part.text === 'string' && part.text.trim()) {
        textChunks.push(part.text.trim());
      }
      if (part.functionCall && typeof part.functionCall.name === 'string') {
        const sanitized = validateAndSanitizeAction(
          rawActions.length,
          part.functionCall.name,
          part.functionCall.args ?? {},
          traveler
        );
        if (sanitized) {
          rawActions.push(sanitized);
        }
      }
    }

    if (isTranscribeMode) {
      const rawTranscript = textChunks.join(' ').replace(/\s+/g, ' ').trim();
      const cleanedTranscript = /^\[?empty\]?$/i.test(rawTranscript) ? '' : rawTranscript;
      return jsonResponse(
        {
          configured: true,
          model: resolvedModel,
          transcript: cleanedTranscript,
          reply: cleanedTranscript,
          actions: []
        },
        200,
        origin
      );
    }

    const actions = mergeUpdatePlanActions(rawActions);

    let reply = textChunks.join('\n\n').trim();
    if (!reply) {
      if (actions.length > 0) {
        const hasConfirm = actions.some((a) => a.tier === 'confirm');
        reply = hasConfirm
          ? actions.length === 1
            ? `I've prepared this update: ${actions[0].summary}. Review and tap Confirm below.`
            : `I've prepared ${actions.length} updates below. Review and tap Confirm on each one you want to apply.`
          : actions.length === 1
            ? `Got it — ${actions[0].summary.toLowerCase()}.`
            : `Got it — applying ${actions.length} quick updates for you.`;
      } else {
        reply = "Sorry, I didn't catch a clear request there. Could you try saying or typing that again?";
      }
    }

    return jsonResponse(
      {
        configured: true,
        model: resolvedModel,
        reply,
        actions
      },
      200,
      origin
    );
  } catch (err) {
    console.error('trip-assistant: unexpected error', err);
    return jsonResponse({ error: 'Internal server error' }, 500, origin);
  }
});
