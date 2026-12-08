/* THE BOTS IN THE APP NAVIGATION (1.8.0-test.19, ICOR-67; sessions, rooms and faces 1.8.0-test.22, ICOR-72). ICOR
 * Interface 1.8.0 draws an App navigation in the left sidebar; its Holista AI row opens the chat with the lead, says
 * "4 bots" while folded, and unfolds to the bots, each with its state the way the Bots tab draws it: working (a thin
 * ring), needs you (a dot; the navigation gives the window's one marker to the first), stopped or failed (×), done
 * (nothing). Given through the ICOR kit's nav contract (`api.navItem()`).
 *
 * 1.8.0-test.22 (feedback, 5 Dec 2026: "I like that AI shows up in the navigation. but then we should show the nested sessions
 * too imo"), kit 1.6.1: each bot carries its own face (`faceIcon`, the still icon its tab wears; `faceSrc` for a bot with
 * a picture; its initial stays as `face` for an older Interface) and its sessions: its main chat, then its nested
 * sessions (not a group's member sessions), each with its state, when it last changed and which view in front is it.
 * The group rooms are the item's `rooms`. Interface orders them, cuts them at five ("N more") and lights the one in
 * front (ICOR Interface 1.8.4). Pure: the plugin hands in its bots, their activity, their sessions and how to open each. */

import type { NavItem, NavSession, NavSessionState, NavState } from '../icor-kit';
import { NAV_KIND, navStateOfAll } from '../icor-kit';
import { VIEW_TYPE_CHAT, VIEW_TYPE_GROUP } from '../constants';
import { sessionStateOf } from '../state/sessionState';
import type { ActivityLike } from '../state/sessionState';
import { groupKey, nestedKey } from './sessions';
import type { Group, NestedSession } from './sessions';

export interface NavBot { id: string; name: string; hidden?: boolean; lead?: boolean }

/** A bot's state in the navigation's words (a bot row: failed is stopped). */
export function navStateOf(a: ActivityLike | null | undefined): NavState {
  const s = sessionStateOf(a);
  if (s === 'needs-you') return 'needs-you';
  if (s === 'working') return 'working';
  if (s === 'failed' || s === 'stopped') return 'stopped';
  return null;
}

/** A session's state in the contract's words (kit 1.6.1): failed stays failed, so Interface can say "Stopped · error". */
export function navSessionStateOf(a: ActivityLike | null | undefined): NavSessionState {
  const s = sessionStateOf(a);
  if (s === 'needs-you' || s === 'working' || s === 'failed' || s === 'stopped') return s;
  return null;
}

/** Several sessions as one state for a room: needs you, else working, else failed, else stopped. */
function roomState(states: NavSessionState[]): NavSessionState {
  const all = navStateOfAll(states);
  if (all) return all;
  if (states.includes('failed')) return 'failed';
  if (states.includes('stopped')) return 'stopped';
  return null;
}

export interface BotsNavInput {
  bots: NavBot[];
  activity: (key: string) => ActivityLike | null | undefined;
  /** Opens a bot's main chat (null: the lead's), in that bot's one tab (test.24: ICOR Interface 1.8.5 opens every bot, session and room in the bot's one tab, ⌘-click too). */
  open: (id: string | null) => void;
  /** 1.8.0-test.22: a bot's nested sessions (not a group's member sessions). */
  nestedOf?: (bot: string) => NestedSession[];
  /** The group rooms. */
  groups?: Group[];
  /** A group's member sessions (each member's own session for that room). */
  membersOf?: (group: string) => NestedSession[];
  /** When a session last changed (ms) by its key (the bot, `<bot>#<id>`, `group:<id>`), or null. */
  touchedAt?: (key: string) => number | null;
  /** The bot's face as a registered icon id, and a picture's resource URL. */
  faceIcon?: (bot: NavBot) => string | null;
  faceSrc?: (bot: NavBot) => string | null;
  openNested?: (bot: string, id: string) => void;
  openGroup?: (id: string) => void;
}

export function botsNavItem(o: BotsNavInput): NavItem {
  const shown = o.bots.filter((b) => !b.hidden);
  const lead = shown.find((b) => b.lead) ?? shown[0] ?? null;
  const when = (key: string, fallback?: number): number | undefined => {
    const t = o.touchedAt ? o.touchedAt(key) : null;
    const best = Math.max(typeof t === 'number' && Number.isFinite(t) ? t : -Infinity, typeof fallback === 'number' ? fallback : -Infinity);
    return Number.isFinite(best) ? best : undefined;
  };
  const withSessions = !!o.nestedOf;
  const children = shown.map((b) => {
    const mainState = navSessionStateOf(o.activity(b.id));
    const sessions: NavSession[] = [];
    if (withSessions) {
      sessions.push({
        id: b.id, name: 'Main', kind: NAV_KIND.main, state: mainState, updatedAt: when(b.id),
        match: { viewType: VIEW_TYPE_CHAT, state: { bot: b.id, nested: null, group: null } },
        open: () => o.open(b.id),
      });
      for (const n of o.nestedOf!(b.id)) {
        if (n.group) continue;
        const key = nestedKey(b.id, n.id);
        sessions.push({
          id: key, name: n.name, kind: NAV_KIND.nested, state: navSessionStateOf(o.activity(key)), updatedAt: when(key, n.createdAt),
          match: { viewType: VIEW_TYPE_CHAT, state: { bot: b.id, nested: n.id } },
          open: () => { if (o.openNested) o.openNested(b.id, n.id); },
        });
      }
    }
    /* the bot row for an older Interface (it reads no sessions): what its sessions say together */
    const all = withSessions ? navStateOfAll(sessions.map((s) => s.state)) : null;
    const state: NavState = all ?? (mainState === 'failed' || mainState === 'stopped' ? 'stopped' : navStateOf(o.activity(b.id)));
    const faceIcon = o.faceIcon ? o.faceIcon(b) : null;
    const faceSrc = o.faceSrc ? o.faceSrc(b) : null;
    return {
      id: b.id,
      label: b.name,
      face: (b.name.trim()[0] ?? '?').toUpperCase(),
      ...(faceIcon ? { faceIcon } : {}),
      ...(faceSrc ? { faceSrc } : {}),
      ...(b.lead ? { lead: true } : {}),
      state,
      ...(withSessions ? { sessions } : {}),
      open: () => o.open(b.id),
    };
  });
  const rooms: NavSession[] = (o.groups ?? []).map((g) => {
    const key = groupKey(g.id);
    const members = o.membersOf ? o.membersOf(g.id) : [];
    const states = [navSessionStateOf(o.activity(key)), ...members.map((n) => navSessionStateOf(o.activity(nestedKey(n.bot, n.id))))];
    const touched = members.map((n) => when(nestedKey(n.bot, n.id)) ?? -Infinity);
    return {
      id: key, name: g.name, kind: NAV_KIND.room, bots: g.bots.slice(), state: roomState(states),
      updatedAt: when(key, Math.max(g.createdAt, ...touched)),
      match: { viewType: VIEW_TYPE_GROUP, state: { group: g.id } },
      open: () => { if (o.openGroup) o.openGroup(g.id); },
    };
  });
  return {
    meta: shown.length ? `${shown.length} bot${shown.length === 1 ? '' : 's'}` : undefined,
    metaLabel: shown.length ? `${shown.length} bot${shown.length === 1 ? '' : 's'}` : undefined,
    children,
    ...(withSessions ? { rooms, viewType: [VIEW_TYPE_CHAT, VIEW_TYPE_GROUP] } : {}),
    open: () => o.open(lead ? lead.id : null),
  };
}
