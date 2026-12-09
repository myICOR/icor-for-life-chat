/* The composer card: one card, rounded, no dividers, two rows.
 *
 * Row 1 the textarea (with the attachment strip, the awareness tray and the
 * open-decisions badge above it), row 2 the action row. The send pill is the
 * view's one loud marker moment; nothing else in this card may take a solid
 * fill.
 *
 * The statusline strip is NOT a third row and never was: the pane census
 * makes it rung 4, a SIBLING of this card. It used to be created here, which
 * put a non-focusable readout inside this card's `:focus-within` affordance -
 * chrome lighting up as part of the input's focus state. The view mounts it as
 * the pane's last child instead, and nothing below may walk that back: every
 * control this file adds is INSIDE the card because it is focusable and the
 * card's affordance is honest about it.
 *
 * THE THREE PICKERS SHOW ONE VALUE AND OPEN A MENU. They used to be a
 * four-button segmented row plus two click-to-cycle buttons: the row spent
 * horizontal space showing three values nobody had chosen, and cycling hides
 * the option set behind repeated clicks so the user cannot see what exists
 * without changing state. The mode trigger keeps `.aic-seg-btn` with the live
 * `is-active` + `data-tone` pair, so it is still the element the contrast gate
 * measures per tone.
 *
 * THE MODEL TRIGGER NEVER SAYS "DEFAULT". A label that reads "default" is
 * technically true and tells the user nothing about what will answer them. The
 * catalogue comes from the SDK's own `supportedModels()`, so the name shown is
 * the provider's `displayName` and never one assembled here. Until a session
 * has reported a model AND the catalogue has arrived, the trigger reads
 * "Model": no measurement, no fact. */

import { FEATURES, can } from '../../provider/capabilities';
import { softTiming } from './shape';
import { aiLine } from './aiLine';
import { escapeAction, primaryAction } from '../../state/sessionState';
import { Menu, setIcon, setTooltip } from 'obsidian';
import { friendlyModelName } from '../../model/format';
import { findTool, isVideoFile, pathOfFile, probeDuration, removeTempVideo, videoLength, videoThumbnail, writeTempVideo } from '../../media/video';
import type { PreparedVideo } from '../../media/video';
import type { EffortName, ModelChoice, PermissionModeName } from '../../model/types';
import type { ProviderId } from '../../provider/types';
import { applyCommand, filterCommands, normalizeCommands, slashQuery } from './slash';
import { applyBotMention, applyMention, applyWikilink, filterMentions, mentionQuery, wikilinkQuery } from './mention';
import type { MentionFile } from './mention';
import { baseOf, folderOf } from '../../model/context';
import type { ContextPick } from '../../model/context';
import { addQuoteRow, copyDraft, rowLine } from '../stream/quotes';
import type { ComposerDraft, QuoteRow } from '../stream/quotes';

const MODES: Array<{ id: PermissionModeName; label: string; plain: string }> = [
  { id: 'plan', label: 'Plan', plain: 'Plan: it reads your notes and plans with you. It changes nothing.' },
  { id: 'default', label: 'Ask', plain: 'Ask: it reads your notes freely and asks you before it changes anything.' },
  { id: 'acceptEdits', label: 'Auto', plain: 'Auto: it changes notes without asking. It still asks before anything else.' },
  { id: 'bypassPermissions', label: 'Bypass', plain: 'Bypass: it does everything without asking. Use with care.' },
];


/* 'xhigh' is the SDK's name and "Extra" is the word for it in the UI: the
 * levels are a ladder and the label has to read as one rung above High. */
const EFFORTS: Array<{ id: EffortName; label: string }> = [
  { id: 'low', label: 'Low' },
  { id: 'medium', label: 'Medium' },
  { id: 'high', label: 'High' },
  { id: 'xhigh', label: 'Extra' },
];

/** What an image attachment costs to carry: the bytes, and how to show them. */
export interface Attachment {
  /** Stable within one composer instance; the remove button's whole handle. */
  id: string;
  name: string;
  mediaType: string;
  /** Raw base64, no data: prefix. What the SDK's image block wants. */
  data: string;
  /** A data: URL for the thumbnail, built once at attach time. */
  previewUrl: string;
  /* A VIDEO (1.8.0-test.9): `data` and `previewUrl` are one still of it for the chip (empty without ffmpeg); on send
     the chat turns it into stills, a contact sheet and a transcript. The video itself stays where it is. */
  video?: AttachedVideo;
}

export interface AttachedVideo {
  /** Where it is on disk; a pasted one is in a temp folder (`temp`), removed after the send. */
  path: string;
  temp: boolean;
  durationSec: number | null;
  /** The ffmpeg found on this computer; null: the chip says it needs one, and only the path is sent. */
  ffmpeg: string | null;
  /** Its stills and words, once made on send. */
  prepared?: PreparedVideo;
  /** A URL that plays it (1.8.0-test.18): a blob of the file, made when it is attached, so the sent message plays it
   *  inline and in the lightbox after the pasted file's temp copy is gone. Empty where blobs cannot be made. */
  src?: string;
}

/* The image types the API's own image block accepts. A file the API will
 * reject is refused at the composer rather than sent and failed mid-turn,
 * because a rejection there arrives as a wall of provider error text. */
const IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);

/** One counter per plugin load; see `slashId`. */
let composerSeq = 0;

/** A row the picker can show, whichever source produced it. */
interface PickerRow {
  /** What accepting it inserts: a command name, a vault path, or a link text. */
  id: string;
  label: string;
  /** The folder, for mentions. Empty when there is nothing to disambiguate. */
  detail: string;
  prefix: string;
  /** The note behind the row, when there is one, so the preview can read it. */
  path: string | null;
}

/* THE `+` MENU'S VOCABULARY. Lists arrive as FUNCTIONS: a tag scan walks
   every note's cache and a property scan walks every frontmatter, and neither
   should run because a menu opened - only because its submenu did. */
export interface ContextSources {
  notes: () => readonly MentionFile[];
  folders: () => ReadonlyArray<{ path: string; count: number }>;
  tags: () => ReadonlyArray<{ tag: string; count: number }>;
  properties: () => ReadonlyArray<{ key: string; values: ReadonlyArray<{ value: string; count: number }> }>;
  /** The open note and its link counts, or null when no note is open. */
  linked?: () => { path: string; basename: string; from: number; to: number } | null;
}

type MenuView = 'root' | 'notes' | 'folders' | 'tags' | 'properties' | 'values' | 'linked';

/** A source's function type with the optional-ness removed, so its return type can be named. */
type SourceFn<K extends keyof ContextSources> = NonNullable<ContextSources[K]>;
/** The sources that answer with a LIST; `linked` answers with one note and has its own reader. */
type ListSourceKey = Exclude<keyof ContextSources, 'linked'>;

/** One row of the `+` menu. A row either opens a view or makes a pick. */
interface MenuRow {
  icon: string;
  label: string;
  detail: string;
  count: number | null;
  opens: MenuView | null;
  pick: ContextPick | null;
  /** For the properties view: the key whose values the row opens. */
  key: string | null;
  /** A row that names a measured zero: shown, never activated. */
  disabled?: boolean;
  /** A row that does something else than add context (Connect an app). */
  action?: () => void;
}

/** The debounce on a preview read: long enough to skip rows arrowed past. */
const PREVIEW_DELAY_MS = 80;

/** How many rows a `+` submenu shows at once; the filter is the navigation. */
const MENU_LIMIT = 40;

/* 5MB per image, which is the API's own per-image ceiling. Checked on the raw
 * bytes rather than on the base64, because base64 inflates by a third and a
 * limit applied to the encoded form would reject files the API accepts. */
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

export interface ComposerCallbacks {
  /** The message, its attachments, and its quote rows, each with the person's reply (2.0.6-comments; empty when none). */
  onSubmit: (text: string, attachments: Attachment[], rows: QuoteRow[]) => void;
  onStop: () => void;
  onModeChange: (mode: PermissionModeName) => void;
  onModelChange: (model: string) => void;
  onEffortChange: (effort: EffortName) => void;
  /** Something the user did that could not be honoured, in their words. */
  onNotice?: (message: string) => void;
  /**
   * The beginning of a note, for the picker's preview. Absent means no
   * preview panel at all, never an empty one.
   */
  readPreview?: (path: string) => Promise<string>;
  /** A `+` menu pick. The view resolves it into notes and owns the list. */
  onAddContext?: (pick: ContextPick) => void;
  /** The runtime for this conversation, chosen before its first message. */
  onProviderChange?: (provider: ProviderId) => void;
  /**
   * The AI app changes in a conversation that already runs (1.8.0-test.3;
   * Feedback: "there is also no option to switch the LLM in a running session").
   * Absent: the provider stays locked once the conversation has begun.
   */
  onProviderSwitch?: (provider: ProviderId) => void;
  /** The Details chip was pressed: remember the choice. */
  onDetailsChange?: (show: boolean) => void;
  /** Connect an app (1.8.0-test.7): the button in the bottom row and the `+` menu's row. Absent: neither. */
  onConnectApp?: () => void;
  /** The Simple chip was pressed (1.8.0-test.7). Absent: no chip. */
  onSimpleChange?: (simple: boolean) => void;
  /** The box's words changed (typed, pasted, set, sent): the view shows or hides its starters (1.5.0). */
  onTextChange?: (text: string) => void;
  /** A key pressed in the empty box, before it is typed: true when the view used it (a starter's 1 to 3). */
  onEmptyKey?: (ev: KeyboardEvent) => boolean;
  /** An OK waits on an approval card in this chat (1.8.0-test.18): Escape denies it before it stops anything. */
  approvalWaiting?: () => boolean;
  /** Escape denied the waiting OK (1.8.0-test.18). */
  onDenyApproval?: () => void;
}

/** One runtime the provider trigger can offer: only ones detection found. */
export interface ProviderOption {
  id: ProviderId;
  displayName: string;
  /** Not fully tested yet: the chip, the menu and settings all say so. Claude Code never is. */
  alpha: boolean;
}

export interface ComposerState {
  streaming: boolean;
  mode: PermissionModeName;
  model: string;
  effort: EffortName;
  /** Absent means Claude: every pane before 0.8.0 was one. */
  provider?: ProviderId;
  /** True once the conversation exists: a conversation belongs to one runtime. */
  providerLocked?: boolean;
  /**
   * True on the own-key engine (`chat-mobile-engine-spec-v1.md` §3/§4,
   * Felix, 2026-09-06): hides the runtime picker, the permission-mode chip
   * and the reasoning-effort chip. None of the three means anything there -
   * the own-key engine is not a `ProviderId` at all (Mack's own-key facade
   * is a deliberately separate seam, `src/engine/`), it has no permission
   * modes (only the write-tool approval the engine's `WriteApprovalGate`
   * already handles through the same approval UI), and no reasoning-effort
   * concept. The provider (Anthropic / OpenRouter) and model for this engine
   * are chosen once in Settings, not per message, and are shown instead in
   * the pane's own engine-status line (`src/view/EngineStatus.ts`), which
   * has room for the billing framing a composer pill does not.
   */
  hideRuntimeControls?: boolean;
  /**
   * False hides the runtime, model and effort chips and the readout strip
   * behind one Details chip (1.3.0, the release check's F8: "Claude, Ask,
   * claude-opus-5-5, Med" and "CTX USED, 7D LEFT, IN 74.7K" meant nothing to a
   * new member). Absent shows them, as every composer before 1.3.0 did.
   */
  showDetails?: boolean;
  /** Simple mode is on (1.8.0-test.7): the chip in the bottom row is pressed. */
  simple?: boolean;
}

/* Short, so a narrow box shows it whole (1.5.4); how to name a note or run a
   command is the quiet tip under a fresh chat (StreamRenderer.renderEmptyState). */
const DEFAULT_PLACEHOLDER = 'Ask anything…';

/** A picker's label: the full words, and a short name a narrow composer shows instead (data-short, via CSS). */
function labelled(btn: HTMLElement, long: string, short?: string): void {
  btn.createSpan({ cls: 'aic-lbl', text: long });
  /* The short name is real text in its own span, not CSS-generated content: a
     phone's WebKit drew the generated label as nothing, and the pills were
     empty boxes (an iPhone, 2026-12-01). */
  if (short && short !== long) {
    btn.dataset.short = short;
    btn.createSpan({ cls: 'aic-lbl-short', text: short });
  } else delete btn.dataset.short;
}

/** A model's short name: "Opus (1M context)" is "Opus", "Claude Sonnet 4.5" is "Sonnet 4.5". */
export function shortModel(label: string): string {
  return label.replace(/\s*\([^)]*\)\s*$/, '').replace(/^Claude\s+/i, '').trim() || label;
}


export class Composer {
  readonly el: HTMLElement;
  private readonly thumbsEl: HTMLElement;
  /** The quote rows waiting at the top of the box (2.0.6-comments): each a quote and the person's reply to it. */
  private readonly quotesEl: HTMLElement;
  private quotes: QuoteRow[] = [];
  /** The row whose reply field is open; -1 for none. */
  private openRow = -1;
  private readonly trayEl: HTMLElement;
  /** The chips last asked for (their actions are called through this), and the look last drawn (2.1.5). */
  private trayChips: TrayChip[] = [];
  private trayShown: string | null = null;
  private readonly textarea: HTMLTextAreaElement;
  private readonly modeEl: HTMLElement;
  private readonly modeBtn: HTMLButtonElement;
  private readonly modelBtn: HTMLButtonElement;
  private readonly effortBtn: HTMLButtonElement;
  private readonly aiLineBtn: HTMLButtonElement;
  /* THE RUNTIME TRIGGER, before the mode chip because it is the widest
     decision in the row: the process behind everything to its right. It is
     enabled only until the conversation has a session, because a session id
     belongs to the runtime that minted it and a mid-conversation switch would
     be a resume into a runtime that has never seen the thread. */
  private readonly providerBtn: HTMLButtonElement;
  private readonly detailsBtn: HTMLButtonElement;
  private readonly simpleBtn: HTMLButtonElement;
  private readonly appsBtn: HTMLButtonElement;
  private providerOptions: ProviderOption[] = [];
  private missingProviders: Array<{ displayName: string; reason: string }> = [];
  /** The runtime's own name for the mode, shown beside ours. Null when the names match. */
  private modeDetail: string | null = null;
  private readonly sendBtn: HTMLButtonElement;
  /** Click only. Never bound to Enter; see `fire`. */
  private readonly stopBtn: HTMLButtonElement;
  /** Rung 4 lives INSIDE the card now; see the note over its creation. */
  readonly factsEl: HTMLElement;
  /** The row under the card: the pickers and the usage readout. */
  readonly metaEl: HTMLElement;
  private readonly slashEl: HTMLElement;
  /** The rows, inside the floating box, under the preview. */
  private readonly slashListEl: HTMLElement;
  /** The preview panel, above the rows. Empty and hidden until a note row is lit. */
  private readonly previewEl: HTMLElement;
  private previewTimer: number | null = null;
  private previewSeq = 0;
  private readonly previewCache = new Map<string, string>();
  /** The `+` button and the popover it opens. */
  private readonly addBtn: HTMLButtonElement;
  /** Opens the message as a full page to write in, and closes it again. */
  private readonly expandBtn: HTMLButtonElement;
  /** Writing on the full page. */
  private full = false;
  /** Measures a line of the field's text, to know whether it still fits on one line. */
  private readonly menuEl: HTMLElement;
  private menuOpen = false;
  private menuView: MenuView = 'root';
  private menuKey: string | null = null;
  private menuActive = 0;
  private menuRows: MenuRow[] = [];
  private menuFilterText = '';
  private sources: ContextSources | null = null;
  /** Lists fetched while the menu is open; dropped when it closes. */
  private menuCache: { [K in keyof ContextSources]?: ReturnType<SourceFn<K>> } = {};
  /* THE OUTSIDE-CLICK GUARD RUNS IN THE CAPTURE PHASE, and that is the whole
     fix for "clicking Tags does nothing" (feedback, 2026-09-04). A row answers on
     mousedown by entering the next view, which EMPTIES the menu and rebuilds
     it; a bubbling document listener then saw a mousedown whose target was a
     node no longer in the document, `contains` said no, and the menu closed on
     the very click that had just opened its submenu. Capture runs before the
     row's own handler, so the row is still attached when containment is
     decided. The connected check is belt and braces: a target that has left
     the document is never evidence of a click outside it. */
  private readonly onDocMouseDown = (ev: MouseEvent): void => {
    if (!this.menuOpen) return;
    const target = ev.target as Node | null;
    if (!target || !target.isConnected) return;
    if (this.menuEl.contains(target) || this.addBtn.contains(target)) return;
    this.closeMenu(false);
  };
  private slashNames: string[] = [];
  /** What a command does, for the plugin's own commands (2.0.7: /goal, /goal clear); the runtime's carry no words. */
  private slashDetails = new Map<string, string>();
  /* ONE PICKER, TWO SOURCES. `/` and `@` differ only in where the query comes
     from and what accepting one types; everything about opening, filtering,
     arrowing and dismissing is identical. Two pickers would be two places for
     the Enter-key handling to drift apart. */
  private picker: PickerRow[] = [];
  private pickerKind: 'slash' | 'mention' | 'wikilink' = 'slash';
  private slashActive = 0;
  private slashOpen = false;
  /** The vault's notes, supplied by the view. Empty until it hands them over. */
  private mentionFiles: readonly MentionFile[] = [];
  private mentionBots: ReadonlyArray<{ name: string; description: string; ref: string; session?: boolean }> = [];
  private state: ComposerState;
  /** The SDK's catalogue, or null while it has not answered yet. */
  private catalog: ModelChoice[] | null = null;
  /** The model the SESSION reported, which outranks the configured choice. */
  private resolvedModel: string | null = null;
  private attachments: Attachment[] = [];
  private attachSeq = 0;
  /* A document-wide id, and a vault can hold two chat tabs: without the counter
     the second pane's `aria-activedescendant` would name the FIRST pane's row. */
  private readonly slashId = `aic-slash-${composerSeq++}`;

  constructor(parent: HTMLElement, initial: ComposerState, private readonly cb: ComposerCallbacks) {
    this.state = { ...initial };
    this.el = parent.createDiv({ cls: 'aic-composer' });
    /* THE ROW UNDER THE CARD (1.2.1, feedback: the box you type in is one row, on a
       computer too). The runtime, mode, model and effort pickers and the usage
       readout used to take a row inside the card; they are facts about the
       conversation, not about the message, and now sit under it. The dock's
       measured status-bar clearance (statusbar.ts) keeps this row clear of
       Obsidian's status bar, which is what once kept the readout in the card. */
    this.metaEl = parent.createDiv({ cls: 'aic-meta' });
    this.quotesEl = this.el.createDiv({ cls: 'aic-cquotes is-empty' });
    this.thumbsEl = this.el.createDiv({ cls: 'aic-thumbs is-empty' });
    this.trayEl = this.el.createDiv({ cls: 'aic-tray' });
    this.textarea = this.el.createEl('textarea', { cls: 'aic-input' });
    this.textarea.rows = 1;
    // Its width changes when its tab comes to the front, the pane is resized or it moves to another window: measure again then.
    if (typeof ResizeObserver !== 'undefined') {
      this.resizer = new ResizeObserver(() => {
        const w = this.el.clientWidth;
        if (Math.abs(w - this.lastWidth) < 1) return;
        this.lastWidth = w;
        this.autoGrow();
      });
      this.resizer.observe(this.el);
    }
    this.textarea.placeholder = DEFAULT_PLACEHOLDER;
    this.textarea.setAttr('aria-label', 'Message ICOR Agents');
    /* WRITING ROOM. Past three lines the message gets a button in its corner
       that opens it as a full page to write in, and closes it again; the text
       is the same text, nothing is copied. Escape closes it too. */
    this.expandBtn = this.el.createEl('button', { cls: 'aic-expand ik-icon-btn', type: 'button' });
    this.expandBtn.addEventListener('click', () => this.setFull(!this.full));
    this.paintExpand();

    const action = this.el.createDiv({ cls: 'aic-action' });
    /* THE `+` BUTTON, first in the row, because it is the one control here
       that is about the MESSAGE rather than about the session: what the
       model gets to read alongside the words. It opens a menu of the vault's
       own shapes - the open note, any note, a folder, a tag, a property - and
       the view turns a pick into the notes it stands for. */
    this.addBtn = action.createEl('button', { cls: 'aic-add ik-icon-btn', type: 'button' });
    setIcon(this.addBtn, 'plus');
    this.addBtn.setAttr('aria-label', 'Add context');
    this.addBtn.setAttr('aria-haspopup', 'menu');
    this.addBtn.setAttr('aria-expanded', 'false');
    setTooltip(this.addBtn, 'Add context: a note, a folder, a tag, a property');
    this.addBtn.addEventListener('click', () => {
      if (this.menuOpen) this.closeMenu(true);
      else this.openMenu();
    });
    /* Its own class, not `.aic-text-btn`: the three-picker census (mode,
       model, effort) is a gate, and a fourth pill wearing the same class would
       pass it by absence. The pill look is restated for this class in the
       stylesheet's F2 region. */
    /* THE PICKERS WRAP (feedback, 2026-11-30: "if width is too small the UI should
       adapt the tighter space dynamically"). They sit in their own group that
       wraps onto a second line, each label ends in "…" rather than spilling,
       and in a narrow composer each says its short name (data-short, swapped
       in by a container query). Send and Stop stay on the right. */
    const pickers = this.metaEl.createDiv({ cls: 'aic-pickers' });
    this.providerBtn = pickers.createEl('button', { cls: 'aic-provider-btn ik-btn ik-btn--sm', type: 'button' });
    this.providerBtn.addEventListener('click', (ev) => this.openProviderMenu(ev));
    this.providerBtn.setAttr('aria-haspopup', 'menu');
    /* The mode trigger keeps the segmented button's class and its tone pair.
       The wrapper survives because the contrast gate reaches the chip through
       `.aic-seg-btn.is-active[data-tone=...]`, and because a picker that
       changed class would silently leave those four measurements pointing at
       an element that no longer exists - a sweep going green by absence. */
    this.modeEl = pickers.createDiv({ cls: 'aic-seg' });
    this.modeBtn = this.modeEl.createEl('button', { cls: 'aic-seg-btn ik-btn ik-btn--sm', type: 'button' });
    this.modeBtn.addEventListener('click', (ev) => this.openModeMenu(ev));

    this.modelBtn = pickers.createEl('button', { cls: 'aic-text-btn ik-btn ik-btn--sm', type: 'button' });
    this.modelBtn.addEventListener('click', (ev) => this.openModelMenu(ev));
    this.effortBtn = pickers.createEl('button', { cls: 'aic-text-btn ik-btn ik-btn--sm', type: 'button' });
    this.effortBtn.addEventListener('click', (ev) => this.openEffortMenu(ev));
    /* WHICH AI IS AT WORK, while the details are off (1.8.0, composer/aiLine.ts):
       one quiet line in the chips' place. A click shows the details. */
    this.aiLineBtn = pickers.createEl('button', { cls: 'aic-ai-line', type: 'button' });
    // The line is the switch (1.8.0-test.3): the AI app, its model and its effort, in one small menu.
    this.aiLineBtn.addEventListener('click', (ev) => this.openAiMenu(ev));
    /* DETAILS, ONE CLICK AWAY (1.3.0). The runtime, model and effort chips and
       the readouts are for a member who wants them; a new one sees the mode
       and this chip. Its own class, not `.aic-text-btn`: the picker census. */
    this.detailsBtn = pickers.createEl('button', { cls: 'aic-details-btn ik-btn ik-btn--sm', type: 'button' });
    /* SIMPLE MODE, ONE CLICK AWAY (1.8.0-test.7): the AI's working steps hidden
       or shown again, on the fly. A pressed toggle, calm like Details. */
    this.simpleBtn = pickers.createEl('button', { cls: 'aic-simple-btn ik-btn ik-btn--sm', type: 'button' });
    // CONNECT AN APP (1.8.0-test.7): one quiet button, the plug, beside Simple.
    this.appsBtn = pickers.createEl('button', { cls: 'aic-apps-btn ik-btn ik-btn--sm', type: 'button' });
    setIcon(this.appsBtn.createSpan({ cls: 'aic-apps-icon' }), 'plug');
    this.appsBtn.createSpan({ cls: 'aic-lbl', text: 'Apps' });
    this.appsBtn.setAttr('aria-label', 'Connect an app: sign in once, and every bot can use it');
    setTooltip(this.appsBtn, 'Connect an app: sign in once, and every bot can use it');
    this.appsBtn.hidden = !this.cb.onConnectApp;
    this.appsBtn.addEventListener('click', () => this.cb.onConnectApp?.());
    this.simpleBtn.addEventListener('click', () => {
      this.state.simple = this.state.simple !== true;
      this.cb.onSimpleChange?.(this.state.simple);
      this.paintSimple();
    });
    this.detailsBtn.addEventListener('click', () => {
      this.state.showDetails = !this.detailsShown();
      this.cb.onDetailsChange?.(this.state.showDetails);
      this.paint();
      this.autoGrow();
    });

    /* THE FACT THAT THESE OPEN A MENU, stated where a screen reader can hear
       it. The chevron was the only thing that ever said so, and it said it to
       nobody: it carried `aria-hidden`, correctly, because a glyph announcing
       "chevron down" is noise. So removing it took away the sighted
       affordance and revealed that the other one was never built. `aria-
       haspopup` is the affordance; the arrow was its picture. */
    for (const btn of [this.modeBtn, this.modelBtn, this.effortBtn]) {
      btn.setAttr('aria-haspopup', 'menu');
    }
    /* THE ATTACH BUTTON IS GONE, and removing it is the honest move.
     *
       It could not attach anything. Clicking it raised a toast telling the user
       to paste or drop an image instead, which is a control whose entire
       function is to explain that it has none - and it sat in the action row
       looking exactly as operable as the three pickers beside it. Paste and
       drop are wired on the card itself and are what the placeholder and the
       toast were both pointing at, so nothing was lost with it. */
    /* THE LEAN COMPOSER (1.8.0-test.18, INKLINERL; plan §5): text, +, "Ask ▾", Send. The mode chip comes into the
       card beside +; model and effort are the bot's defaults and sit in the Ask menu (and Details), the Details, Simple
       and Apps chips leave the row (Apps stays in the + menu, Simple in the settings; the activity block folds the
       work by default). */
    action.appendChild(this.modeEl);
    this.modeEl.addClass('aic-seg--lean');
    action.createDiv({ cls: 'aic-action-spacer' });
    /* STOP IS ITS OWN CONTROL, and Enter never reaches it (feedback, 2026-09-04).
     *
       The send pill used to BECOME Stop while a turn ran, so a follow-up typed
       mid-turn and sent with Enter interrupted the very work it was about.
       The CLI queues a mid-turn message and answers it after the running turn
       (measured; the finding is at the top of sdk/session.ts), so Enter always
       submits and this button, reachable by click or by focusing it, is the
       only way to interrupt. It exists only while a turn is running: a Stop
       with nothing to stop is a control that lies. */
    this.stopBtn = action.createEl('button', { cls: 'aic-stop ik-icon-btn', type: 'button' });
    const stopGlyph = this.stopBtn.createSpan({ cls: 'aic-stop-icon' });
    setIcon(stopGlyph, 'square');
    // The glyph alone (feedback, 2026-09-06): the word made the control wide
    // enough to push the Queue pill out of the card. The name is the label.
    this.stopBtn.setAttr('aria-label', 'Stop the current turn');
    setTooltip(this.stopBtn, 'Stop the current turn');
    this.stopBtn.addEventListener('click', () => this.cb.onStop());
    // The view's one marker (INKLINE kit, 0.31.0), with its key.
    /* CALM, WITH ITS KEY (1.4.0, INKLINER: "removing the prominent accent colour buttons"): the ↵ makes it
       the primary action, not the colour. */
    this.sendBtn = action.createEl('button', { cls: 'aic-send ik-btn ik-btn--sm', type: 'button' });

    /* RUNG 4, THE READOUT STRIP, inside the card and below the action row.
     *
       It was the pane's last child, a sibling of this card, and on a right
       sidebar Obsidian's own status bar is painted straight over that band: the
       strip rendered perfectly and was invisible. Inside the card it clears the
       bar, and the card's bottom padding is pulled back so the hairline still
       spans edge to edge.

       The old placement had a real reason and it has since been retired
       independently. The card's focus affordance is `:has(> textarea.aic-input:
       focus)`, a DIRECT-child trigger, so a non-focusable readout in here can no
       longer light up as part of the input's focus state - which was the entire
       argument for keeping it outside. The property that mattered is enforced
       by the selector now, not by the geometry. */
    this.factsEl = this.metaEl.createDiv({ cls: 'aic-facts' });

    /* The command picker, positioned over the card rather than inside its flow:
       a list that pushed the textarea down would move the target the user is
       typing at, every keystroke. */
    this.slashEl = this.el.createDiv({ cls: 'aic-slash' });
    /* THE PREVIEW SITS ABOVE THE ROWS, in the same floating box, and the rows
       scroll under it: a preview inside the scrolling list would scroll away
       with the third arrow press. It is a glance at the lit note - path and
       opening lines - so the user picks the note they meant rather than the
       note that shares its name. */
    this.previewEl = this.slashEl.createDiv({ cls: 'aic-picker-preview' });
    this.slashListEl = this.slashEl.createDiv({ cls: 'aic-slash-list' });
    this.slashListEl.id = this.slashId;
    this.slashListEl.setAttr('role', 'listbox');
    this.slashListEl.setAttr('aria-label', 'Commands and notes');
    /* The `+` menu, a second floating box over the card. Built once, hidden
       until opened; nothing in it can catch a click while it is closed. */
    this.menuEl = this.el.createDiv({ cls: 'aic-ctx-menu' });
    this.menuEl.setAttr('role', 'dialog');
    this.menuEl.setAttr('aria-label', 'Add context');
    /* The field is the combobox and the list is what it controls, stated so a
       screen reader announces the row the arrow keys are moving over. Without
       these the picker is visible chrome that nothing narrates. */
    this.textarea.setAttr('role', 'combobox');
    this.textarea.setAttr('aria-autocomplete', 'list');
    this.textarea.setAttr('aria-controls', this.slashId);
    this.closeSlash();

    this.sendBtn.addEventListener('click', () => this.fire());
    /* SEND KEEPS THE KEYBOARD. On a phone, the press on Send took focus from
       the field first: the keyboard went down, the box moved with it, and the
       click landed where the button had been, so the first tap sent nothing
       (an iPhone, 2026-12-02). The buttons in the action row never take
       focus from the field on a press; the click still fires, and the keyboard
       stays up for the next message, as in any messaging app. Keyboard users
       still reach them with Tab. */
    for (const btn of [this.sendBtn, this.stopBtn]) {
      btn.addEventListener('mousedown', (ev) => ev.preventDefault());
      btn.addEventListener('pointerdown', (ev) => {
        if (ev.pointerType !== 'mouse') ev.preventDefault();
      });
    }
    this.textarea.addEventListener('input', () => {
      this.cb.onTextChange?.(this.textarea.value);
      // Typed: a change of shape now glides (on a repaint or a resize it simply is).
      this.typedAt = performance.now();
      this.autoGrow();
      this.refreshSlash();
      // The send pill's enabled state is derived from the textarea, so it has
      // to be re-derived when the textarea changes. Without this the pill only
      // ever left `disabled` on a full repaint, which nothing on the typing
      // path triggers - the view's one marker moment was unreachable by typing.
      this.syncSend();
    });
    this.textarea.addEventListener('keydown', (ev: KeyboardEvent) => {
      /* A STARTER'S KEY (1.5.0): 1 to 3 in the empty box pick a starter
         prompt instead of typing the digit; the view says whether it did. */
      if (!ev.isComposing && !this.slashOpen && this.textarea.value === '' && this.cb.onEmptyKey?.(ev)) {
        ev.preventDefault();
        return;
      }
      /* The picker owns these keys while it is open, and only while it is open.
         Enter must accept the highlighted command rather than send: a list you
         can see but cannot choose from with the keyboard is a list that forces
         the mouse. */
      if (this.slashOpen && !ev.isComposing) {
        if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
          ev.preventDefault();
          const step = ev.key === 'ArrowDown' ? 1 : -1;
          const n = this.picker.length;
          if (n > 0) this.slashActive = (this.slashActive + step + n) % n;
          this.markActive();
          return;
        }
        if (ev.key === 'Enter' || ev.key === 'Tab') {
          ev.preventDefault();
          this.accept(this.picker[this.slashActive]);
          return;
        }
        if (ev.key === 'Escape') {
          ev.preventDefault();
          this.closeSlash();
          return;
        }
      }
      if (this.full && ev.key === 'Escape') {
        ev.preventDefault();
        this.setFull(false);
        return;
      }
      /* ESCAPE IN THE BOX (1.8.0-test.18): a waiting OK is denied, else a running turn stops. Idle, the key is left to
         Obsidian. The box's own Escape, never a hotkey: no Obsidian key is taken. */
      if (ev.key === 'Escape' && !ev.isComposing) {
        const act = escapeAction({ pickerOpen: this.slashOpen, fullOpen: this.full, approvalWaiting: this.cb.approvalWaiting?.() === true, streaming: this.state.streaming });
        if (act === 'deny') {
          ev.preventDefault();
          ev.stopPropagation();
          this.cb.onDenyApproval?.();
          return;
        }
        if (act === 'stop') {
          ev.preventDefault();
          ev.stopPropagation();
          this.cb.onStop();
          return;
        }
      }
      /* On the full page Enter starts a new line, as in any page you write
         on; Cmd or Ctrl with Enter sends, and so does the send button. */
      if (this.full && ev.key === 'Enter' && !(ev.metaKey || ev.ctrlKey)) return;
      if (ev.key === 'Enter' && !ev.shiftKey && !ev.isComposing) {
        ev.preventDefault();
        this.fire();
      }
    });
    /* Moving the caret changes the answer without changing the text: clicking
       behind the slash, or arrowing out of the word, has to close the picker. */
    this.textarea.addEventListener('keyup', (ev: KeyboardEvent) => {
      // Up and down move the highlight while the list is open (keydown); they never move the caret then.
      if (this.slashOpen && (ev.key === 'ArrowUp' || ev.key === 'ArrowDown')) return;
      if (ev.key.startsWith('Arrow') || ev.key === 'Home' || ev.key === 'End') this.refreshSlash();
    });
    this.textarea.addEventListener('click', () => this.refreshSlash());
    /* THE CARD'S FOCUS AFFORDANCE, driven from here. The stylesheet used to
       derive it with `:has(> textarea:focus)`; the directory's CSS lint flags
       `:has` for its invalidation cost, and this component already owns the
       field's focus. The rule is unchanged - the card steps for the TEXTAREA
       and for no other control inside it - only the carrier moved from a
       selector to a class. `focus`/`blur`, not focusin/out: those bubble from
       the send pill and the pickers, which is the exact lie the narrow
       trigger exists to prevent. */
    this.textarea.addEventListener('focus', () => this.el.addClass('is-input-focused'));
    this.textarea.addEventListener('blur', () => this.el.removeClass('is-input-focused'));
    // The dock knows you are typing: on a phone the keyboard is up then, and the box sits on it (styles, H.13).
    this.textarea.addEventListener('focus', () => parent.addClass('is-typing'));
    this.textarea.addEventListener('blur', () => parent.removeClass('is-typing'));
    this.textarea.addEventListener('blur', () => {
      // A click on a row is a mousedown on the list and a blur on the field, in
      // that order, so the close has to wait for the click to land.
      window.setTimeout(() => this.closeSlash(), 120);
    });
    /* The `+` menu closes on a click anywhere else. Registered on the
       document once; the handler checks the open flag first so a closed menu
       costs one boolean per click. */
    document.addEventListener('mousedown', this.onDocMouseDown, { capture: true });

    /* PASTE AND DROP, on the CARD rather than on the textarea.
     *
     * A screenshot is pasted while the caret is in the field, but a file is
     * dropped anywhere over the composer and a drop bound to the textarea
     * alone lands on the card's padding and is handled by the browser: the
     * image opens as a page and the vault's workspace is gone. Both handlers
     * therefore sit on the card, and `preventDefault` on dragover is what
     * makes this element a drop target at all - without it the browser never
     * offers the drop and the handler below never runs. */
    this.el.addEventListener('paste', (ev: ClipboardEvent) => {
      const files = mediaFilesOf(ev.clipboardData);
      if (!files.length) return;
      ev.preventDefault();
      void this.attachFiles(files);
    });
    this.el.addEventListener('dragover', (ev: DragEvent) => {
      if (!hasFiles(ev.dataTransfer)) return;
      ev.preventDefault();
      this.el.addClass('is-dropping');
    });
    this.el.addEventListener('dragleave', (ev: DragEvent) => {
      // A dragleave fires for every child the pointer crosses, so the class is
      // only cleared when the pointer has actually left the card.
      if (ev.relatedTarget instanceof Node && this.el.contains(ev.relatedTarget)) return;
      this.el.removeClass('is-dropping');
    });
    this.el.addEventListener('drop', (ev: DragEvent) => {
      const files = mediaFilesOf(ev.dataTransfer);
      this.el.removeClass('is-dropping');
      if (!files.length) return;
      ev.preventDefault();
      void this.attachFiles(files);
    });

    this.paint();
  }

  get trayContainer(): HTMLElement {
    return this.trayEl;
  }

  focus(): void {
    this.textarea.focus();
  }

  /** Replace the whole field. "Edit and resend" puts the old words back to be changed. */
  /** What the box holds now. */
  get text(): string {
    return this.textarea.value;
  }

  setText(text: string): void {
    this.textarea.value = text;
    this.cb.onTextChange?.(text);
    this.textarea.setSelectionRange(text.length, text.length);
    this.textarea.focus();
    this.autoGrow();
    this.refreshSlash();
    this.syncSend();
    this.paint();
  }

  /** Insert text at the caret and focus. The decision chip's whole job. */
  insert(text: string): void {
    const start = this.textarea.selectionStart ?? this.textarea.value.length;
    const end = this.textarea.selectionEnd ?? start;
    const value = this.textarea.value;
    this.textarea.value = `${value.slice(0, start)}${text}${value.slice(end)}`;
    const caret = start + text.length;
    this.textarea.setSelectionRange(caret, caret);
    this.textarea.focus();
    this.autoGrow();
    this.refreshSlash();
    this.paint();
  }

  setStreaming(streaming: boolean): void {
    this.state.streaming = streaming;
    this.paint();
  }

  /** The box's hint: another one while something else is asked (a question waiting), the usual one with null. */
  setPlaceholder(text: string | null): void {
    this.textarea.placeholder = text ?? DEFAULT_PLACEHOLDER;
  }

  /** Hide or show the runtime, mode, model and effort pickers: a phone paired with a computer has none of its own. */
  setRuntimeControlsHidden(hidden: boolean): void {
    if ((this.state.hideRuntimeControls === true) === hidden) return;
    this.state.hideRuntimeControls = hidden;
    this.paint();
    this.autoGrow();
  }

  /** What the pill is showing right now. The view reads it to spot a self-started turn. */
  get isStreaming(): boolean {
    return this.state.streaming;
  }

  /**
   * The model the settings cascade says WILL be used, resolved before any
   * session exists. It fills the trigger on a fresh pane and is outranked by
   * everything truer: a configured plugin choice, a menu pick, and the
   * session event all win. Applied only while nothing else is known, so a
   * slow resolve can never overwrite a fact that arrived first.
   */
  presetModel(model: string): void {
    if (this.resolvedModel !== null || this.state.model) return;
    this.resolvedModel = model;
    this.paint();
  }

  /** The model the SESSION reported. Outranks the configured choice on screen. */
  setModel(model: string): void {
    this.resolvedModel = model || null;
    this.state.model = model;
    this.paint();
  }

  /** The SDK's own catalogue. Until this lands the model menu has nothing true to offer. */
  setModelCatalog(models: ModelChoice[]): void {
    this.catalog = models;
    this.paint();
  }

  setMode(mode: PermissionModeName): void {
    this.state.mode = mode;
    this.paint();
  }

  /** The runtimes detection found. The trigger offers nothing else. */
  setProviders(options: ProviderOption[], missing: Array<{ displayName: string; reason: string }> = []): void {
    this.providerOptions = options;
    this.missingProviders = missing;
    this.paint();
  }

  /** The runtime this pane is on, before any message. */
  /** Each AI app's icon, as the chat has fetched it (1.8.0-test.2). */
  private providerLogos: Partial<Record<string, string>> = {};

  /** An AI app's icon has arrived: the collapsed line shows it in place of the name. */
  setProviderLogo(provider: string, src: string | null): void {
    if (!src || this.providerLogos[provider] === src) return;
    this.providerLogos[provider] = src;
    this.paint();
  }

  setProvider(provider: ProviderId): void {
    this.state.provider = provider;
    this.paint();
  }

  /** The conversation exists now: the runtime is a fact, not a choice. */
  lockProvider(): void {
    this.state.providerLocked = true;
    this.paint();
  }

  /** The runtime's own words for the current mode, or null. */
  setModeDetail(detail: string | null): void {
    this.modeDetail = detail;
    this.paint();
  }

  private providerName(): string {
    const id = this.state.provider ?? 'claude';
    return this.providerOptions.find((p) => p.id === id)?.displayName ?? (id === 'claude' ? 'Claude Code' : id);
  }

  /** Whether the pane's runtime is one the user is warned about. Claude Code never is. */
  private providerAlpha(): boolean {
    const id = this.state.provider ?? 'claude';
    if (id === 'claude') return false;
    return this.providerOptions.find((p) => p.id === id)?.alpha ?? true;
  }

  /**
   * THE SWITCH: which AI app, which model, how long it thinks. A model or an
   * effort changes in place; another app takes over the conversation from the
   * next message, with what was said so far. An app that cannot do something
   * says so in its row, rather than failing later ("works best with Claude").
   */
  private openAiMenu(evt: MouseEvent): void {
    const menu = new Menu();
    const current = this.state.provider ?? 'claude';
    for (const option of this.providerOptions) {
      // What this app cannot do here, from the one capability table (provider/capabilities.ts).
      const locked = FEATURES.filter((f) => !can(option.id, f)).length ? ` · ${FEATURES.filter((f) => !can(option.id, f)).join(', ')}: not here (works best with Claude)` : '';
      menu.addItem((item) =>
        item
          .setTitle(`${option.displayName}${locked}`)
          .setChecked(current === option.id)
          .setSection('app')
          .onClick(() => {
            if (option.id === current) return;
            if (this.state.providerLocked && this.cb.onProviderSwitch) {
              this.cb.onProviderSwitch(option.id);
              return;
            }
            if (this.state.providerLocked) return;
            this.state.provider = option.id;
            this.catalog = null;
            this.resolvedModel = null;
            this.state.model = '';
            this.paint();
            this.cb.onProviderChange?.(option.id);
          }),
      );
    }
    for (const gone of this.missingProviders) {
      menu.addItem((item) => item.setTitle(`${gone.displayName} · ${gone.reason}`).setDisabled(true).setSection('app'));
    }
    menu.addItem((item) => item.setTitle(`Model: ${this.modelLabel() ?? 'Default'}…`).setIcon('cpu').setSection('more').onClick(() => this.openModelMenu(evt)));
    if (!this.effortBtn.hidden) {
      const effort = EFFORTS.find((e) => e.id === this.state.effort)?.label ?? 'Medium';
      menu.addItem((item) => item.setTitle(`Effort: ${effort}…`).setIcon('gauge').setSection('more').onClick(() => this.openEffortMenu(evt)));
    }
    menu.addItem((item) => item.setTitle('Show the details').setIcon('sliders-horizontal').setSection('more').onClick(() => {
      this.state.showDetails = true;
      this.cb.onDetailsChange?.(true);
      this.paint();
    }));
    this.showMenu(menu, evt);
  }

  private openProviderMenu(evt: MouseEvent): void {
    /* THE PROVIDER CHIP IS THE SWITCH (1.8.0-test.6): in a running conversation it opens the same list as the AI
       line (every app, what each lacks, then model and effort), and another app takes over from the next message. */
    if (this.state.providerLocked && this.cb.onProviderSwitch) {
      this.openAiMenu(evt);
      return;
    }
    const menu = new Menu();
    if (this.state.providerLocked) {
      menu.addItem((item) => item.setTitle('A conversation belongs to one runtime').setDisabled(true));
      this.showMenu(menu, evt);
      return;
    }
    if (this.providerOptions.length === 0) {
      menu.addItem((item) => item.setTitle('No runtime found on this machine').setDisabled(true));
      this.showMenu(menu, evt);
      return;
    }
    for (const option of this.providerOptions) {
      menu.addItem((item) =>
        item
          .setTitle(option.alpha ? `${option.displayName} · Alpha` : option.displayName)
          .setChecked((this.state.provider ?? 'claude') === option.id)
          .onClick(() => {
            this.state.provider = option.id;
            this.catalog = null;
            this.resolvedModel = null;
            this.state.model = '';
            this.paint();
            this.cb.onProviderChange?.(option.id);
          }),
      );
    }
    this.showMenu(menu, evt);
  }

  /** Every image currently attached, in attach order. */
  get pendingAttachments(): Attachment[] {
    return [...this.attachments];
  }

  /* ----------------------------------------------------------- the pickers */

  /** The provider's own command list, from the session event. Never invented. */
  setSlashCommands(names: readonly string[], details: ReadonlyArray<{ name: string; detail: string }> = []): void {
    this.slashNames = normalizeCommands(names);
    this.slashDetails = new Map(details.map((d) => [d.name, d.detail]));
  }

  /** The vault's own notes. Never a list assembled here. */
  setMentionFiles(files: readonly MentionFile[]): void {
    this.mentionFiles = files;
  }

  /** The bots @ can name (0.20): listed above the notes, and picking one writes `@Name`. */
  setMentionBots(bots: ReadonlyArray<{ name: string; description: string; ref: string; session?: boolean }>): void {
    this.mentionBots = bots;
  }

  /** The `+` menu's lists, as functions the menu calls when a submenu opens. */
  setContextSources(sources: ContextSources): void {
    this.sources = sources;
  }

  /** Release the document listener. The view calls this on close. */
  dispose(): void {
    this.resizer?.disconnect();
    this.resizer = null;
    for (const a of this.gliding) a.cancel();
    document.removeEventListener('mousedown', this.onDocMouseDown, { capture: true });
    if (this.previewTimer !== null) window.clearTimeout(this.previewTimer);
  }

  /** Open, filter or close the picker from the field's current state. */
  private refreshSlash(): void {
    const caret = this.textarea.selectionStart ?? 0;
    const rows = this.rowsFor(caret);
    if (rows === null || rows.length === 0) {
      this.closeSlash();
      return;
    }
    /* The highlight follows the LIST, not the previous index: after typing one
       more character the row that was second may not exist, and an index left
       pointing past the end accepts nothing on Enter. */
    const previous = this.picker[this.slashActive]?.id;
    const kept = previous ? rows.findIndex((r) => r.id === previous) : -1;
    this.picker = rows;
    this.slashActive = kept >= 0 ? kept : 0;
    this.slashOpen = true;
    this.paintSlash();
  }

  /* Which picker the caret is in, and its rows. Slash is checked first because
     its rule is the stricter one - column zero - so the two can never both
     claim the same caret. */
  private rowsFor(caret: number): PickerRow[] | null {
    const value = this.textarea.value;
    const command = slashQuery(value, caret);
    if (command !== null && this.slashNames.length > 0) {
      this.pickerKind = 'slash';
      return filterCommands(this.slashNames, command).map((name) => ({
        id: name, label: name, detail: this.slashDetails.get(name) ?? '', prefix: '/', path: null,
      }));
    }
    /* `[[` before `@`: a link's query may contain a space and an `@`, while a
       mention's may contain neither, so the link rule is the one that can
       claim a caret the mention rule would refuse. */
    const link = wikilinkQuery(value, caret);
    if (link !== null && this.mentionFiles.length > 0) {
      this.pickerKind = 'wikilink';
      return filterMentions(this.mentionFiles, link).map((file) => ({
        id: file.linktext ?? file.basename,
        label: file.basename,
        detail: file.folder ?? folderOf(file.path),
        prefix: '[[',
        path: file.path,
      }));
    }
    const mention = mentionQuery(value, caret);
    if (mention !== null && (this.mentionFiles.length > 0 || this.mentionBots.length > 0)) {
      this.pickerKind = 'mention';
      const q = mention.toLowerCase();
      const bots = this.mentionBots
        .filter((b) => b.name.toLowerCase().includes(q))
        .sort((a, b) => Number(!a.name.toLowerCase().startsWith(q)) - Number(!b.name.toLowerCase().startsWith(q)))
        .slice(0, 5)
        .map((b) => ({ id: b.ref, label: b.name, detail: b.session ? 'Nested session' : b.description ? `Bot · ${b.description}` : 'Bot', prefix: '@', path: null }));
      return [...bots, ...filterMentions(this.mentionFiles, mention).map((file) => ({
        id: file.path,
        label: file.basename,
        // The folder, so two notes with the same name are told apart. Without
        // it the picker offers the user a choice it has not shown them.
        detail: file.folder ?? folderOf(file.path),
        prefix: '@',
        path: file.path,
      }))];
    }
    return null;
  }

  private closeSlash(): void {
    this.slashOpen = false;
    this.picker = [];
    this.slashActive = 0;
    this.slashListEl.empty();
    this.slashEl.removeClass('is-open');
    this.clearPreview();
    this.previewCache.clear();
    this.textarea.removeAttribute('aria-activedescendant');
    this.textarea.setAttr('aria-expanded', 'false');
  }

  private paintSlash(): void {
    this.slashListEl.empty();
    this.slashEl.addClass('is-open');
    this.textarea.setAttr('aria-expanded', 'true');
    this.picker.forEach((item, i) => {
      const row = this.slashListEl.createDiv({ cls: 'aic-slash-row' });
      row.id = `${this.slashId}-${i}`;
      row.setAttr('role', 'option');
      row.setAttr('aria-selected', i === this.slashActive ? 'true' : 'false');
      row.toggleClass('is-active', i === this.slashActive);
      row.createSpan({ cls: 'aic-slash-slash', text: item.prefix });
      row.createSpan({ cls: 'aic-slash-name', text: item.label });
      if (item.detail) row.createSpan({ cls: 'aic-slash-detail', text: item.detail });
      // mousedown, not click: the field blurs on mousedown and the blur handler
      // closes the list, so a click listener would fire on a row already gone.
      row.addEventListener('mousedown', (ev: MouseEvent) => {
        ev.preventDefault();
        this.accept(item);
      });
      /* MOUSEMOVE, NOT MOUSEENTER (feedback, 2026-11-29: "I cannot select using
         arrow keys"). A row drawn under a pointer that is resting on the list
         gets a mouseenter without the mouse moving, and that took the
         highlight back from the arrow keys on every press. Only a real move
         of the mouse moves the highlight, and nothing is redrawn for it. */
      row.addEventListener('mousemove', () => {
        if (this.slashActive === i) return;
        this.slashActive = i;
        this.markActive(false);
      });
    });
    this.markActive();
  }

  /**
   * The highlighted row, marked in place: the rows are not redrawn, so the
   * list keeps its scroll, and a row the arrows reach below the fold is
   * scrolled into view (`scroll` false for the mouse, which is already there).
   */
  private markActive(scroll = true): void {
    const rows = Array.from(this.slashListEl.children) as HTMLElement[];
    rows.forEach((row, i) => {
      const on = i === this.slashActive;
      row.toggleClass('is-active', on);
      row.setAttr('aria-selected', on ? 'true' : 'false');
      if (on && scroll) row.scrollIntoView({ block: 'nearest' });
    });
    if (this.picker[this.slashActive] !== undefined) {
      this.textarea.setAttr('aria-activedescendant', `${this.slashId}-${this.slashActive}`);
    }
    this.schedulePreview(this.picker[this.slashActive]?.path ?? null);
  }

  /* ---------------------------------------------------------- the preview */

  /* THE PREVIEW FOLLOWS THE LIT ROW, and it never lies about which row.
     Reads are asynchronous and a user arrowing down a list outruns them, so
     every request carries a sequence number and a reply is painted only if it
     is still the newest ask. Debounced so five rows arrowed past cost no read
     at all, and cached so arrowing back costs none either. */
  private schedulePreview(path: string | null): void {
    if (this.previewTimer !== null) {
      window.clearTimeout(this.previewTimer);
      this.previewTimer = null;
    }
    const read = this.cb.readPreview;
    if (!path || !read) {
      this.clearPreview();
      return;
    }
    const cached = this.previewCache.get(path);
    if (cached !== undefined) {
      this.paintPreview(path, cached);
      return;
    }
    const seq = ++this.previewSeq;
    this.previewTimer = window.setTimeout(() => {
      this.previewTimer = null;
      void read(path).then((text) => {
        this.previewCache.set(path, text);
        if (seq !== this.previewSeq || !this.slashOpen) return;
        if (this.picker[this.slashActive]?.path !== path) return;
        this.paintPreview(path, text);
      }).catch(() => undefined);
    }, PREVIEW_DELAY_MS);
  }

  private paintPreview(path: string, text: string): void {
    this.previewEl.empty();
    this.previewEl.addClass('is-open');
    this.previewEl.createDiv({ cls: 'aic-kicker', text: 'PREVIEW' });
    this.previewEl.createDiv({ cls: 'aic-picker-preview-path', text: path });
    this.previewEl.createDiv({
      cls: 'aic-picker-preview-body',
      text: text.trim() ? text : 'This note is empty.',
    });
  }

  private clearPreview(): void {
    this.previewSeq += 1;
    this.previewEl.empty();
    this.previewEl.removeClass('is-open');
  }

  private accept(item: PickerRow | undefined): void {
    if (!item) return;
    const caret = this.textarea.selectionStart ?? this.textarea.value.length;
    const next = this.pickerKind === 'slash'
      ? applyCommand(this.textarea.value, item.id)
      : this.pickerKind === 'wikilink'
        ? applyWikilink(this.textarea.value, caret, item.id)
        : item.path === null
          ? applyBotMention(this.textarea.value, caret, item.id)
          : applyMention(this.textarea.value, caret, item.id);
    this.textarea.value = next.value;
    this.textarea.setSelectionRange(next.caret, next.caret);
    this.closeSlash();
    this.autoGrow();
    this.syncSend();
    this.textarea.focus();
  }

  /* Enter and the pill ALWAYS submit. While a turn runs the message is queued
     by the CLI for the next turn; stopping is the click-only button beside. */
  private fire(): void {
    const text = this.textarea.value.trim();
    // An image with no words is still a message: "what is this?" is the most
    // common thing a pasted screenshot means, so an empty prompt with an
    // attachment sends.
    if (!text && !this.attachments.length && !this.quotes.length) return;
    const attachments = this.attachments;
    this.attachments = [];
    const quotes = this.quotes.map((r) => ({ ...r, reply: r.reply.trim() }));
    this.quotes = [];
    this.openRow = -1;
    this.renderQuotes();
    this.textarea.value = '';
    this.cb.onTextChange?.('');
    this.closeSlash();
    if (this.full) this.setFull(false);
    this.autoGrow();
    this.paint();
    this.cb.onSubmit(text, attachments, quotes);
  }

  /* ---------------------------------------------------------- the pickers */

  private openModeMenu(evt: MouseEvent): void {
    const menu = new Menu();
    for (const mode of MODES) {
      menu.addItem((item) =>
        item
          .setTitle(mode.label)
          .setChecked(mode.id === this.state.mode)
          .onClick(() => {
            this.state.mode = mode.id;
            this.paint();
            this.cb.onModeChange(mode.id);
          }),
      );
    }
    /* The bot's AI, model and effort (1.8.0-test.18): one row that opens the AI menu, and Details for the chips and
       the readouts. Not on the own-key engine, which has none of the three. */
    if (this.state.hideRuntimeControls !== true) {
      const providerName = this.providerName();
      const label = this.modelLabel();
      const effort = EFFORTS.find((e) => e.id === this.state.effort)?.label ?? null;
      const words = [providerName, label ? shortModel(label) : null, this.effortBtn.hidden ? null : effort].filter(Boolean).join(' · ');
      menu.addItem((item) => item.setTitle(`AI: ${words}…`).setIcon('cpu').setSection('ai').onClick(() => this.openAiMenu(evt)));
      const details = this.detailsShown();
      menu.addItem((item) =>
        item.setTitle(details ? 'Hide details' : 'Show details').setIcon('sliders-horizontal').setSection('ai').onClick(() => {
          this.state.showDetails = !details;
          this.cb.onDetailsChange?.(this.state.showDetails);
          this.paint();
          this.autoGrow();
        }),
      );
    }
    this.showMenu(menu, evt);
  }

  private openModelMenu(evt: MouseEvent): void {
    const menu = new Menu();
    const catalog = this.catalog;
    if (!catalog || !catalog.length) {
      /* No catalogue is not an empty catalogue, and it is certainly not a
         reason to offer a list assembled here. The menu says which one it is.
         Since 0.11.1 the last list a runtime reported is kept between
         sessions, so this line is read once per runtime per machine. */
      menu.addItem((item) =>
        item.setTitle('No model list yet. It arrives with the first session and is kept for next time.').setDisabled(true),
      );
      this.showMenu(menu, evt);
      return;
    }
    for (const choice of catalog) {
      menu.addItem((item) =>
        item
          .setTitle(choice.displayName)
          .setChecked(this.activeModelId() === choice.value)
          .onClick(() => {
            this.resolvedModel = choice.value;
            this.state.model = choice.value;
            this.paint();
            this.cb.onModelChange(choice.value);
          }),
      );
    }
    this.showMenu(menu, evt);
  }

  private openEffortMenu(evt: MouseEvent): void {
    const menu = new Menu();
    /* Scoped to what the ACTIVE model actually carries, when the catalogue
       says. A level the model silently downgrades is a control that lies. */
    const allowed = this.allowedEfforts();
    for (const effort of EFFORTS) {
      if (allowed && !allowed.includes(effort.id)) continue;
      menu.addItem((item) =>
        item
          .setTitle(effort.label)
          .setChecked(effort.id === this.state.effort)
          .onClick(() => {
            this.state.effort = effort.id;
            this.paint();
            this.cb.onEffortChange(effort.id);
          }),
      );
    }
    this.showMenu(menu, evt);
  }

  private showMenu(menu: Menu, evt: MouseEvent): void {
    /* Drawn in the page, never as the system's own menu (1.8.0-test.6): with Obsidian's "native menus" on, the
       switch opened as a macOS menu without its sections, styles or greyed rows, and could not be checked. */
    (menu as unknown as { setUseNativeMenu?: (v: boolean) => void }).setUseNativeMenu?.(false);
    const dom = (menu as unknown as { dom?: HTMLElement }).dom;
    if (dom) dom.addClass('aic-menu');
    menu.showAtMouseEvent(evt);
  }

  private activeModelId(): string {
    return this.resolvedModel ?? this.state.model;
  }

  private allowedEfforts(): EffortName[] | null {
    const id = this.activeModelId();
    const row = this.catalog?.find((c) => c.value === id);
    return row?.supportedEffortLevels ?? null;
  }

  /** The provider's own name for the active model, or null when nothing is known. */
  /** Simple mode from outside (the setting changed, or another chat's chip). */
  setSimple(simple: boolean): void {
    if (this.state.simple === simple) return;
    this.state.simple = simple;
    this.paintSimple();
  }

  private paintSimple(): void {
    const btn = this.simpleBtn;
    btn.hidden = !this.cb.onSimpleChange;
    if (btn.hidden) return;
    const on = this.state.simple === true;
    btn.empty();
    setIcon(btn.createSpan({ cls: 'aic-simple-icon' }), on ? 'eye-off' : 'eye');
    btn.createSpan({ cls: 'aic-lbl', text: 'Simple' });
    btn.setAttr('aria-pressed', String(on));
    const words = on
      ? 'Simple mode is on: the working steps are hidden. Click to show every step.'
      : 'Simple mode: hide the working steps (tools, commands, code). Answers and questions for you stay.';
    btn.setAttr('aria-label', words);
    setTooltip(btn, words);
  }

  /** Whether the details are shown: absent means shown, as before 1.3.0. */
  private detailsShown(): boolean {
    return this.state.showDetails !== false;
  }

  private modelLabel(): string | null {
    const id = this.activeModelId();
    if (!id) return null;
    const row = this.catalog?.find((c) => c.value === id);
    // The id is a fact even without the catalogue, said in words; "default" is not.
    return row ? row.displayName : friendlyModelName(id);
  }

  /* ------------------------------------------------------- the attachments */

  /* Public because the computed-style fixture attaches through it, so the
     thumbnail the gate measures is built by the shipped render and not by
     hand-typed markup that would only ever agree with itself. */
  async attachFiles(files: File[]): Promise<void> {
    for (const file of files) {
      if (isVideoFile(file.name, file.type)) {
        await this.attachVideo(file);
        continue;
      }
      if (!IMAGE_TYPES.has(file.type)) {
        this.notice(`${file.name || 'That file'} is not an image type the model reads.`);
        continue;
      }
      if (file.size > MAX_IMAGE_BYTES) {
        this.notice(`${file.name || 'That image'} is over the 5 MB per-image limit.`);
        continue;
      }
      const data = await base64Of(file);
      if (!data) {
        this.notice(`${file.name || 'That image'} could not be read.`);
        continue;
      }
      this.attachSeq += 1;
      this.attachments.push({
        id: `att-${this.attachSeq}`,
        name: file.name || 'pasted image',
        mediaType: file.type,
        data,
        previewUrl: `data:${file.type};base64,${data}`,
      });
    }
    this.renderThumbs();
    this.syncSend();
  }

  /* A VIDEO, DROPPED OR PASTED (1.8.0-test.9): a chip with one still and its length. Without ffmpeg the chip says
     so and only the path goes with the message. */
  private async attachVideo(file: File): Promise<void> {
    let path = pathOfFile(file);
    let temp = false;
    if (!path) {
      // Pasted from the clipboard: no file of its own, so it gets one in the temp folder (never the vault).
      path = writeTempVideo(file.name || 'pasted video.mp4', new Uint8Array(await file.arrayBuffer()));
      temp = path !== null;
    }
    if (!path) {
      this.notice(`${file.name || 'That video'} could not be read.`);
      return;
    }
    const ffmpeg = findTool('ffmpeg');
    const durationSec = ffmpeg ? await probeDuration(ffmpeg, path) : null;
    const still = ffmpeg ? await videoThumbnail(ffmpeg, path, Math.min(1, (durationSec ?? 0) / 2)) : null;
    this.attachSeq += 1;
    this.attachments.push({
      id: `att-${this.attachSeq}`,
      name: file.name || 'pasted video',
      mediaType: still ? 'image/jpeg' : '',
      data: still ?? '',
      previewUrl: still ? `data:image/jpeg;base64,${still}` : '',
      video: { path, temp, durationSec, ffmpeg, src: playableUrl(file) },
    });
  }

  /* QUOTE ROWS AT THE TOP OF THE BOX (2.0.6-comments; 1.8.0-test.11 held bare quotes). Several can wait; each is a
     row with its quote on one line, "With reply" once something is said to it, and its ×. A click opens the row's
     own reply field under it; Enter there sends the whole message, Shift+Enter is a new line, Escape closes the field.
     The box below stays for a general message. All of it goes as one message, each quote with its reply, in order. */
  addQuote(quote: string | QuoteRow, opts: { open?: boolean } = {}): void {
    const row: QuoteRow = typeof quote === 'string' ? { quote, reply: '' } : quote;
    const { rows, index } = addQuoteRow(this.quotes, row);
    if (index < 0) return;
    this.quotes = rows;
    this.openRow = opts.open === false ? -1 : index;
    this.renderQuotes();
    this.syncSend();
    // An open row's field takes the focus as it is drawn; a row added from elsewhere (a comment on a note) never takes it.
  }

  /** The rows waiting, as they will go. */
  get pendingQuotes(): QuoteRow[] {
    return this.quotes.map((r) => ({ ...r }));
  }

  /** The box's words and rows, for keeping while its tab shows another session. */
  draft(): ComposerDraft {
    return copyDraft({ text: this.textarea.value, rows: this.quotes });
  }

  /** A kept draft back in the box: its rows (no field open) and, when the box is empty, its words. */
  restoreDraft(d: ComposerDraft): void {
    const kept = copyDraft(d);
    for (const r of kept.rows) this.quotes = addQuoteRow(this.quotes, r).rows;
    this.openRow = -1;
    this.renderQuotes();
    if (kept.text && !this.textarea.value.trim()) {
      this.textarea.value = kept.text;
      this.cb.onTextChange?.(kept.text);
      this.autoGrow();
    }
    this.syncSend();
    this.paint();
  }

  private renderQuotes(): void {
    this.quotesEl.empty();
    this.quotesEl.toggleClass('is-empty', this.quotes.length === 0);
    if (this.openRow >= this.quotes.length) this.openRow = -1;
    this.quotes.forEach((r, i) => {
      const open = i === this.openRow;
      const cell = this.quotesEl.createDiv({ cls: `aic-cquote${open ? ' is-open' : ''}` });
      cell.setAttr('role', 'group');
      const head = cell.createDiv({ cls: 'aic-cquote__head' });
      const main = head.createEl('button', { cls: 'aic-cquote__main', type: 'button' });
      main.setAttr('aria-expanded', open ? 'true' : 'false');
      const where = r.source ? `${(r.source.path.split('/').pop() ?? r.source.path).replace(/\.md$/i, '')}${r.source.where ? `, ${r.source.where}` : ''}` : '';
      if (where) {
        const src = main.createSpan({ cls: 'aic-cquote__src' });
        setIcon(src.createSpan({ cls: 'aic-cquote__src-icon' }), 'message-square');
        src.createSpan({ text: where });
      }
      main.createSpan({ cls: 'aic-cquote__text', text: rowLine(r.quote) });
      const said = r.reply.trim().length > 0;
      if (said) main.createSpan({ cls: 'aic-cquote__tag', text: 'With reply' });
      const label = `${where ? `Comment on ${where}: ` : 'Quote: '}${rowLine(r.quote, 80)}${said ? ', with reply' : ''}. ${open ? 'Close the reply' : 'Write a reply to it'}`;
      main.setAttr('aria-label', label);
      setTooltip(main, open ? 'Close the reply' : said ? 'Change your reply to this quote' : 'Reply to this quote');
      main.addEventListener('click', () => {
        this.openRow = open ? -1 : i;
        this.renderQuotes();
        if (open) this.focusRow(i);
      });
      const x = head.createEl('button', { cls: 'aic-cquote__x', type: 'button' });
      setIcon(x, 'x');
      x.setAttr('aria-label', 'Remove this quote');
      setTooltip(x, 'Remove this quote');
      x.addEventListener('click', () => {
        this.quotes.splice(i, 1);
        if (this.openRow === i) this.openRow = -1;
        else if (this.openRow > i) this.openRow -= 1;
        this.renderQuotes();
        this.syncSend();
        this.textarea.focus();
      });
      if (!open) return;
      const field = cell.createEl('textarea', { cls: 'aic-cquote__reply' });
      field.rows = 1;
      field.value = r.reply;
      field.placeholder = r.source ? 'Your comment' : 'Your reply to this quote';
      field.setAttr('aria-label', r.source ? 'Your comment on this quote' : 'Your reply to this quote');
      const grow = (): void => {
        field.setCssStyles({ height: 'auto' });
        field.setCssStyles({ height: `${Math.min(field.scrollHeight, 160)}px` });
      };
      field.addEventListener('input', () => {
        const before = this.quotes[i]?.reply.trim().length ?? 0;
        const row = this.quotes[i];
        if (row) row.reply = field.value;
        grow();
        // The tag follows what is written, without redrawing the field being typed in.
        if ((before > 0) !== (field.value.trim().length > 0)) {
          const tag = main.querySelector('.aic-cquote__tag');
          if (field.value.trim() && !tag) main.createSpan({ cls: 'aic-cquote__tag', text: 'With reply' });
          if (!field.value.trim()) tag?.remove();
        }
        this.syncSend();
      });
      field.addEventListener('keydown', (ev: KeyboardEvent) => {
        // The field's own keys, only while it has the focus: Enter sends everything, Shift+Enter is a new line, Escape closes it.
        if (ev.key === 'Enter' && !ev.shiftKey && !ev.isComposing) {
          ev.preventDefault();
          this.fire();
        } else if (ev.key === 'Escape' && !ev.isComposing) {
          ev.preventDefault();
          ev.stopPropagation();
          this.openRow = -1;
          this.renderQuotes();
          this.focusRow(i);
        }
      });
      window.setTimeout(() => {
        if (!field.isConnected) return;
        grow();
        field.focus();
        field.setSelectionRange(field.value.length, field.value.length);
      }, 0);
    });
  }

  /** The keyboard back on a row's own button. */
  private focusRow(i: number): void {
    this.quotesEl.querySelectorAll<HTMLElement>('.aic-cquote__main')[i]?.focus();
  }

  private removeAttachment(id: string): void {
    const gone = this.attachments.find((a) => a.id === id);
    if (gone?.video?.temp) removeTempVideo(gone.video.path);
    this.attachments = this.attachments.filter((a) => a.id !== id);
    this.renderThumbs();
    this.syncSend();
    this.textarea.focus();
  }

  private notice(message: string): void {
    this.cb.onNotice?.(message);
  }

  /** The thumbnail strip. Zero attachments renders nothing at all. */
  private renderThumbs(): void {
    this.thumbsEl.empty();
    this.thumbsEl.toggleClass('is-empty', this.attachments.length === 0);
    for (const att of this.attachments) {
      const video = att.video;
      const cell = this.thumbsEl.createDiv({ cls: video ? (video.ffmpeg ? 'aic-thumb aic-thumb--video' : 'aic-thumb aic-thumb--video is-plain') : 'aic-thumb' });
      if (video && !att.previewUrl) {
        // No ffmpeg (or no still could be taken): the chip says what it is and what it needs, in words.
        const words = cell.createDiv({ cls: 'aic-thumb-words' });
        words.createDiv({ cls: 'aic-thumb-name', text: att.name });
        words.createDiv({ cls: 'aic-thumb-need', text: video.ffmpeg ? 'Only its path is sent' : 'Needs ffmpeg to show a video' });
        setTooltip(cell, video.ffmpeg ? `${att.name}: no picture could be taken from it; only its path is sent.` : `${att.name}: install ffmpeg (brew install ffmpeg) to send what is in it. Now only its path is sent.`);
      } else {
        const img = cell.createEl('img', { cls: 'aic-thumb-img' });
        img.src = att.previewUrl;
        img.alt = att.name;
      }
      if (video && att.previewUrl) {
        const badge = cell.createSpan({ cls: 'aic-thumb-length' });
        setIcon(badge.createSpan({ cls: 'aic-thumb-play' }), 'play');
        badge.createSpan({ text: videoLength(video.durationSec) || 'video' });
        setTooltip(cell, `${att.name}${video.durationSec ? `, ${videoLength(video.durationSec)}` : ''}: sent as stills and what is said in it`);
      }
      /* The remove control is a real <button> and not a hover-only glyph: it
         is reachable by keyboard whether or not a pointer ever hovers the
         cell, which is what the CSS then chooses to reveal on hover. */
      const x = cell.createEl('button', { cls: 'aic-thumb-x', type: 'button' });
      setIcon(x, 'x');
      x.setAttr('aria-label', `Remove ${att.name}`);
      setTooltip(x, `Remove ${att.name}`);
      x.addEventListener('click', () => this.removeAttachment(att.id));
    }
  }

  /** Narrow enough to run on every keystroke: no DOM churn, one boolean. */
  private syncSend(): void {
    // Derived from the field in every state: a queued message is still a message.
    this.sendBtn.disabled = this.textarea.value.trim().length === 0 && this.attachments.length === 0 && this.quotes.length === 0;
    // While a turn runs, typing swaps Stop and Send in their one place (1.8.0-test.18).
    if (this.state.streaming) {
      const action = primaryAction({ streaming: true, hasText: this.textarea.value.trim().length > 0, hasAttachments: this.attachments.length > 0 || this.quotes.length > 0 });
      if (this.sendBtn.hidden !== (action === 'stop')) {
        this.sendBtn.hidden = action === 'stop';
        this.stopBtn.toggleClass('is-primary', action === 'stop');
        this.paintStop(action === 'stop');
      }
    }
  }

  private autoGrow(): void {
    /* NOTHING IS MEASURED WHILE THE BOX IS NOT LAID OUT (1.8.0-test.2). A chat
       in a tab that is not in front, or not yet attached, has a field with no
       width: its scrollHeight is 0 (so the field was set to 0 px and took no
       click, a second tab) or, at a few pixels' width, the placeholder
       wraps a word a line (so the field was set to 260 px and the buttons sat
       in the middle of an empty box, a Holista tab). The ResizeObserver below
       measures again the moment the box has a real width. */
    if (!this.textarea.isConnected || this.textarea.clientWidth < 40) {
      this.textarea.setCssStyles({ height: '' });
      return;
    }
    /* A computed value, so it rides the sanctioned dynamic channel rather than
       a class: there is no finite set of heights to enumerate. Clearing the
       inline height first (the stylesheet sets none, so the field is back to
       its natural height), because scrollHeight read under the previous fixed
       height reports that height back and the field never shrinks. */
    this.textarea.setCssStyles({ height: '' });
    /* THE SHAPE FIRST, THEN THE HEIGHT (1.8.0). The shape changes the width
       the words have, and with it how many lines they take: a height read
       before the change was one keystroke stale, which is half of the jitter
       seen (the other half is in composer/shape.ts). */
    const before = this.decideShape() ? this.snapshot() : null;
    // On the full page the page decides the height (the stylesheet), not the text.
    if (!this.full) this.textarea.setCssStyles({ height: `${Math.min(this.textarea.scrollHeight, 260)}px` });
    const lineHeight = parseFloat(window.getComputedStyle(this.textarea).lineHeight) || 22;
    // Three lines or more, and the corner offers the full page.
    const tall = this.full || Math.max(1, Math.round(this.textarea.scrollHeight / lineHeight)) >= 3;
    if (tall !== this.el.hasClass('is-tall')) this.el.toggleClass('is-tall', tall);
    // Only a change the person typed glides; the box arriving, a repaint or a resize simply is its new shape.
    if (before && performance.now() - this.typedAt < 250) this.glide(before);
  }

  /** When the person last typed in the box. */
  private typedAt = -1e9;
  /** Measures the box again when its width changes: a tab coming to the front, a pane resized. */
  private resizer: ResizeObserver | null = null;
  private lastWidth = 0;

  /* THE CARD'S SHAPE FOLLOWS THE MESSAGE: one row while it fits on one line, a
     block once it wraps. The rule, and why it cannot flip back and forth, is
     composer/shape.ts. True when the shape is about to change: `snapshot()`
     then keeps the card's look and changes it, so the change can glide. */
  private decideShape(): boolean {
    /* TWO ROWS, ALWAYS (1.8.0-test.18, INKLINERL's lean composer as approved in the mockups): the words on top with
       the card's whole width, then +, Ask ▾ and Send (or Stop) under them. The one-row shape of 1.2.1 is retired; the
       rule that kept it from flipping (composer/shape.ts) stays for its tests and in case it comes back. */
    if (!this.el.hasClass('is-compact')) return false;
    this.pendingShape = false;
    return true;
  }

  /** The shape `shape()` decided on, applied by `snapshot()` once the card's look before it is kept. */
  private pendingShape = false;

  /** Keep where the card and its buttons are, then change the shape. */
  private snapshot(): { card: number; buttons: Array<[HTMLElement, DOMRect]> } {
    const before = {
      card: this.el.getBoundingClientRect().height,
      buttons: [this.addBtn, this.sendBtn, this.stopBtn].filter((b) => b.offsetParent !== null).map((b) => [b, b.getBoundingClientRect()] as [HTMLElement, DOMRect]),
    };
    this.el.toggleClass('is-compact', this.pendingShape);
    return before;
  }

  /* ONE MOVE, NOT A JUMP: the card grows (or shrinks) to its new height and the
     buttons travel from where they were to where they are, on INKLINE's SOFT
     (layout moves). The words are already in their new place, so typing never
     waits on it; with reduced motion nothing is animated at all. */
  private glide(before: { card: number; buttons: Array<[HTMLElement, DOMRect]> }): void {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches || typeof this.el.animate !== 'function') return;
    const { duration, easing } = softTiming(window.getComputedStyle(this.el).getPropertyValue('--ik-soft'));
    for (const a of this.gliding) a.cancel();
    this.gliding = [];
    // Where everything is now, read before anything moves: a place read under a running animation is that animation's, not the layout's.
    const after = this.el.getBoundingClientRect().height;
    const now = before.buttons.map(([button, was]) => [button, was, button.getBoundingClientRect()] as const);
    const grows = after - before.card;
    if (Math.abs(grows) > 0.5) {
      this.gliding.push(this.el.animate([{ height: `${before.card}px` }, { height: `${after}px` }], { duration, easing }));
    }
    for (const [button, was, is] of now) {
      /* The card sits at the pane's bottom, so it grows upward, and while its height is still the old one everything in
         it lies lower by what it has yet to grow. The button starts where it was on screen and ends where it is. */
      const dx = was.left - is.left;
      const dy = was.top - is.top - grows;
      if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) continue;
      this.gliding.push(button.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'translate(0, 0)' }], { duration, easing }));
    }
  }

  private gliding: Animation[] = [];

  /** Write on the full page, or back in the card. */
  setFull(full: boolean): void {
    if (this.full === full) return;
    this.full = full;
    this.el.toggleClass('is-full', full);
    // The page covers the conversation, inside the chat's own pane and nowhere else.
    this.el.closest('.aic-root')?.toggleClass('aic-writing-full', full);
    this.paintExpand();
    this.autoGrow();
    this.textarea.focus();
  }

  private paintExpand(): void {
    this.expandBtn.empty();
    setIcon(this.expandBtn, this.full ? 'minimize-2' : 'maximize-2');
    const label = this.full ? 'Back to the chat' : 'Write on a full page';
    this.expandBtn.setAttr('aria-label', label);
    setTooltip(this.expandBtn, label);
  }

  /** The thumbs / send / stop tail, shared by both `paint()` paths so the
   * own-key engine's early return cannot drift from the normal one. */
  private paintTail(): void {
    this.renderThumbs();

    this.sendBtn.empty();
    /* The pill names what will happen, and it never turns into Stop. "Queue"
       is the measured word: the CLI holds a mid-turn message and answers it
       after the running turn. The disabled state is the field's, not the turn's. */
    const queueing = this.state.streaming;
    /* STOP TAKES SEND'S PLACE (1.8.0-test.18, plan §5) while a turn runs and the box is empty: "Stop esc" in the same
       spot. Words typed while it runs bring Send back (they queue, as before; Enter never stops), with the small square
       beside it so Stop stays one click away. */
    const action = primaryAction({ streaming: this.state.streaming, hasText: this.textarea.value.trim().length > 0, hasAttachments: this.attachments.length > 0 });
    this.sendBtn.hidden = action === 'stop';
    this.stopBtn.toggleClass('is-primary', action === 'stop');
    this.paintStop(action === 'stop');
    this.sendBtn.toggleClass('is-queue', queueing);
    // On a narrow card the pill is a round arrow; the words come back where there is room (styles).
    setIcon(this.sendBtn.createSpan({ cls: 'aic-send-icon', attr: { 'aria-hidden': 'true' } }), queueing ? 'list-plus' : 'arrow-up');
    this.sendBtn.createSpan({ cls: 'aic-send-label', text: queueing ? 'Queue' : 'Send' });
    this.sendBtn.createSpan({ cls: 'ik-key', text: '↵', attr: { 'aria-hidden': 'true' } });
    this.sendBtn.disabled =
      this.textarea.value.trim().length === 0 && this.attachments.length === 0;
    this.sendBtn.setAttr(
      'aria-label',
      queueing ? 'Queue this message for the running turn' : 'Send the message',
    );
    // `hidden`, not a class: the property is the one thing no theme can restyle.
    this.stopBtn.hidden = !this.state.streaming;
    this.autoGrow();
  }

  /** The Stop control: the word and its esc while it stands in Send's place, the square alone beside Send. */
  private paintStop(primary: boolean): void {
    const shown = this.stopBtn.dataset.look;
    const want = primary ? 'primary' : 'square';
    if (shown === want) return;
    this.stopBtn.dataset.look = want;
    this.stopBtn.empty();
    this.stopBtn.toggleClass('ik-btn', primary);
    this.stopBtn.toggleClass('ik-btn--sm', primary);
    this.stopBtn.toggleClass('ik-icon-btn', !primary);
    const glyph = this.stopBtn.createSpan({ cls: 'aic-stop-icon' });
    setIcon(glyph, 'square');
    if (primary) {
      this.stopBtn.createSpan({ cls: 'aic-stop-label', text: 'Stop' });
      this.stopBtn.createEl('kbd', { cls: 'ik-key', text: 'esc', attr: { 'aria-hidden': 'true' } });
    }
    const words = primary ? 'Stop the current turn (Escape in the message box)' : 'Stop the current turn';
    this.stopBtn.setAttr('aria-label', words);
    setTooltip(this.stopBtn, words);
  }

  private paint(): void {
    /* THE OWN-KEY ENGINE HIDES THREE CHIPS RATHER THAN REPURPOSING THEM.
     * A picker that still opened and offered nothing true (a "runtime" that
     * is not a `ProviderId`, a "permission mode" the engine never reads, an
     * "effort" rung it has no concept of) would be the exact control-that-
     * lies failure mode `providerLocked` already exists to avoid one control
     * over. Absence is not silently hiding capability: the engine-status
     * line above the stream says which engine and model this conversation
     * uses, in words, every time. */
    const hideRuntime = this.state.hideRuntimeControls === true;
    this.providerBtn.hidden = hideRuntime;
    this.modeEl.hidden = hideRuntime;
    // Leave the row (1.8.0-test.18): Details is in the Ask menu, Simple in the settings, Apps in the + menu.
    this.detailsBtn.hidden = true;
    this.paintSimple();
    this.simpleBtn.hidden = true;
    this.appsBtn.hidden = true;
    const details = this.detailsShown();
    this.metaEl.toggleClass('aic-details-off', !hideRuntime && !details);
    if (hideRuntime) {
      this.effortBtn.hidden = true;
      this.modelBtn.hidden = true;
      this.aiLineBtn.hidden = true;
      this.paintTail();
      return;
    }
    this.detailsBtn.empty();
    setIcon(this.detailsBtn.createSpan({ cls: 'aic-details-icon' }), details ? 'chevron-left' : 'sliders-horizontal');
    this.detailsBtn.createSpan({ cls: 'aic-lbl', text: details ? 'Less' : 'Details' });
    this.detailsBtn.setAttr('aria-expanded', String(details));
    const detailsWords = details
      ? 'Hide the details: which AI and model answer, how long it thinks, and how much of your plan is used.'
      : 'Show the details: which AI and model answer, how long it thinks, and how much of your plan is used.';
    this.detailsBtn.setAttr('aria-label', detailsWords);
    setTooltip(this.detailsBtn, detailsWords);
    const providerName = this.providerName();
    const alpha = this.providerAlpha();
    this.providerBtn.empty();
    labelled(this.providerBtn, providerName, providerName.replace(/ Code$/, ''));
    /* THE ALPHA WORD, on every runtime but Claude Code (feedback, 2026-09-06): the
       other runtimes joined through the seam and have not been tested turn
       by turn the way Claude has. Said on the chip, in the menu and in the
       tooltip, so the user knows before the first message and not after. */
    if (alpha) this.providerBtn.createSpan({ cls: 'aic-provider-alpha', text: 'ALPHA' });
    const switchable = !!this.cb.onProviderSwitch;
    this.providerBtn.disabled = this.state.providerLocked === true && !switchable;
    this.providerBtn.toggleClass('is-locked', this.state.providerLocked === true && !switchable);
    const alphaNote = alpha ? ' Alpha: not fully tested yet.' : '';
    setTooltip(
      this.providerBtn,
      this.state.providerLocked && switchable
        ? `Which AI app answers: ${providerName}. Click to switch: another app takes over from your next message, with what was said so far.${alphaNote}`
        : this.state.providerLocked
        ? `Runtime: ${providerName}. A conversation belongs to one runtime.${alphaNote}`
        : `Which AI app answers: ${providerName}, on your own plan. Click to choose another before the first message.${alphaNote}`,
    );
    this.providerBtn.setAttr('aria-label', alpha ? `Runtime: ${providerName}, Alpha: not fully tested yet` : `Runtime: ${providerName}`);

    const mode = MODES.find((m) => m.id === this.state.mode) ?? MODES[1];
    this.modeBtn.empty();
    labelled(this.modeBtn, mode?.label ?? 'Ask');
    setIcon(this.modeBtn.createSpan({ cls: 'aic-seg-chevron', attr: { 'aria-hidden': 'true' } }), 'chevron-down');
    /* The runtime's own name for the mode, beside ours, so the chip never
       claims a name the process does not carry (Codex: approval policy and
       sandbox, not one of our four words). */
    if (this.modeDetail) {
      this.modeBtn.createSpan({ cls: 'aic-middot', text: '·' });
      this.modeBtn.createSpan({ cls: 'aic-mode-detail', text: this.modeDetail });
    }
    this.modeBtn.addClass('is-active');
    this.modeBtn.dataset.mode = this.state.mode;
    this.modeBtn.dataset.tone = this.state.mode;
    setTooltip(this.modeBtn, `${mode?.plain ?? 'Ask: it reads your notes freely and asks you before it changes anything.'} Click to change.`);
    this.modeBtn.setAttr('aria-label', `Permission mode: ${mode?.label ?? 'Ask'}`);

    const label = this.modelLabel();
    this.modelBtn.empty();
    /* With no catalogue and no reported model the trigger says whose default
       will answer, which is true; "Model" alone was a placeholder wearing a
       control's clothes. */
    labelled(this.modelBtn, label ?? `${providerName} default model`, label ? shortModel(label) : 'Default');
    this.modelBtn.toggleClass('is-unset', label === null);
    setTooltip(
      this.modelBtn,
      label ? `Which model answers: ${label}. Click to choose another.` : 'Which model answers. Click to choose one.',
    );
    /* The visible string is the VALUE, so on its own the accessible name reads
       "Opus (1M context)" and never says what choosing it changes. `setTooltip`
       is Obsidian's own hover chrome and is not an accessible name. With the
       arrow gone the label is the only carrier left, so it is stated. */
    this.modelBtn.setAttr('aria-label', label ? `Model: ${label}` : 'Model');

    const effort = EFFORTS.find((e) => e.id === this.state.effort) ?? EFFORTS[1];
    /* Effort exists only where the catalogue says the model carries it. A
       catalogue that has not arrived says nothing, so the control stays; a
       catalogue row with no levels retires it rather than offering a rung
       the runtime would silently ignore. */
    const allowed = this.allowedEfforts();
    this.effortBtn.hidden = this.catalog !== null && this.catalog.length > 0 && allowed !== null && allowed.length === 0;
    this.effortBtn.empty();
    const effortLabel = effort?.label ?? 'Medium';
    labelled(this.effortBtn, effortLabel, effortLabel.length > 4 ? effortLabel.slice(0, 3) : effortLabel);
    setTooltip(this.effortBtn, `How long it thinks before it answers: ${effortLabel}. Longer is more careful and uses more of your plan.`);
    this.effortBtn.setAttr('aria-label', `Reasoning effort: ${effort?.label ?? 'Medium'}`);

    /* The details are off: the AI, the model and the effort still stand, as one
       line. Painted from the same values as the three chips, on every paint, so
       it changes the moment one of them does. */
    /* The AI line stays out of the lean composer (1.8.0-test.18): the bot's model and effort are its defaults, named in
       the Ask menu. Details shows the chips, as before. */
    this.aiLineBtn.hidden = true;
    this.aiLineBtn.empty();
    if (!details) {
      const provider = this.state.provider ?? 'claude';
      const line = aiLine({ provider, providerName, logo: this.providerLogos[provider] ?? null, model: label, effort: this.effortBtn.hidden ? null : effortLabel });
      if (line.logo) this.aiLineBtn.createEl('img', { cls: 'aic-ai-line__logo', attr: { src: line.logo, alt: line.name, width: 14, height: 14 } });
      else this.aiLineBtn.createSpan({ cls: 'aic-ai-line__name', text: line.name });
      this.aiLineBtn.createSpan({ cls: 'aic-middot', text: '·' });
      this.aiLineBtn.createSpan({ cls: 'aic-ai-line__model', text: line.model });
      if (line.effort) {
        this.aiLineBtn.createSpan({ cls: 'aic-middot', text: '·' });
        this.aiLineBtn.createSpan({ cls: 'aic-ai-line__effort', text: line.effort });
      }
      this.aiLineBtn.setAttr('aria-label', `${line.spoken}. Show the details.`);
      setTooltip(this.aiLineBtn, `${line.spoken}. Click for the details.`);
    }

    this.paintTail();
  }

  /** The awareness tray. Zero context renders nothing. */
  renderTray(chips: TrayChip[]): void {
    /* 2.1.5 (Tom, 9 Dec 2026: "it's flickering if I click in a different window"): the tray is asked again on every
       leaf change, file open and selection, in every chat. Chips that look the same are kept as they are; only their
       actions move to the new ones, so nothing is drawn again when nothing changed. */
    const key = trayKey(chips);
    this.trayChips = chips;
    if (key === this.trayShown) return;
    this.trayShown = key;
    this.trayEl.empty();
    this.trayEl.toggleClass('is-empty', chips.length === 0);
    for (const [i, drawn] of chips.entries()) {
      const chip: TrayChip = {
        ...drawn,
        ...(drawn.onOpen ? { onOpen: () => this.trayChips[i]?.onOpen?.() } : {}),
        ...(drawn.onDismiss ? { onDismiss: () => this.trayChips[i]?.onDismiss?.() } : {}),
      };
      /* A chip that OPENS something is a button; a chip that only says
         something is a span. A group chip opens the list it stands for, and a
         list nobody can see is a count nobody can check. */
      const el = chip.onOpen
        ? this.trayEl.createEl('button', { cls: 'aic-chip ik-chip is-link', type: 'button' })
        : this.trayEl.createSpan({ cls: 'aic-chip ik-chip' });
      if (chip.count !== undefined) el.addClass('is-group');
      const glyph = el.createSpan({ cls: 'aic-chip-icon' });
      setIcon(glyph, chip.icon);
      el.createSpan({ cls: 'aic-chip-label', text: chip.label });
      if (chip.detail) {
        el.createSpan({ cls: 'aic-middot', text: '·' });
        el.createSpan({ cls: 'aic-chip-detail', text: chip.detail });
      }
      if (chip.count !== undefined) {
        el.createSpan({ cls: 'aic-chip-count', text: `· ${chip.count}` });
      }
      if (chip.onOpen) {
        const what = chip.count !== undefined
          ? `Show the ${chip.count} notes in ${chip.label}`
          : `Open ${chip.label}`;
        el.setAttr('aria-label', what);
        setTooltip(el, what);
        el.addEventListener('click', (ev: MouseEvent) => {
          if ((ev.target as HTMLElement | null)?.closest('.aic-chip-x')) return;
          chip.onOpen?.();
        });
      }
      if (chip.onDismiss) {
        const x = el.createEl('button', { cls: 'aic-chip-x', type: 'button' });
        setIcon(x, 'x');
        x.setAttr('aria-label', `Remove ${chip.label} from context`);
        x.addEventListener('click', (ev: MouseEvent) => {
          ev.stopPropagation();
          chip.onDismiss?.();
        });
      }
    }
  }

  /* ------------------------------------------------------------ the + menu */

  private openMenu(): void {
    this.closeSlash();
    this.menuOpen = true;
    this.menuView = 'root';
    this.menuKey = null;
    this.menuFilterText = '';
    this.menuCache = {};
    this.addBtn.setAttr('aria-expanded', 'true');
    this.menuEl.addClass('is-open');
    this.paintMenu();
  }

  /** Close, and put the caret back where the user was typing. */
  private closeMenu(refocus: boolean): void {
    if (!this.menuOpen) return;
    this.menuOpen = false;
    this.menuRows = [];
    this.menuCache = {};
    this.menuEl.empty();
    this.menuEl.removeClass('is-open');
    this.addBtn.setAttr('aria-expanded', 'false');
    if (refocus) this.textarea.focus();
  }

  private enterView(view: MenuView, key: string | null = null): void {
    this.menuView = view;
    this.menuKey = key;
    this.menuFilterText = '';
    this.menuActive = 0;
    this.paintMenu();
  }

  /** One level up. From the root, up is out. */
  private menuBack(): void {
    if (this.menuView === 'root') {
      this.closeMenu(true);
      return;
    }
    this.enterView(this.menuView === 'values' ? 'properties' : 'root');
  }

  private source<K extends ListSourceKey>(key: K): ReturnType<SourceFn<K>> {
    const cache = this.menuCache as Record<string, unknown>;
    const cached = cache[key];
    if (cached !== undefined) return cached as ReturnType<SourceFn<K>>;
    let fetched: ReturnType<SourceFn<K>>;
    try {
      const fn = this.sources?.[key] as (() => ReturnType<SourceFn<K>>) | undefined;
      fetched = (fn ? fn() : []) as ReturnType<SourceFn<K>>;
    } catch (error) {
      // A vault-side scan that throws must say so; an empty list would read
      // as "this vault has no tags", which is a lie about the vault.
      this.notice(`Could not list ${key}: ${error instanceof Error ? error.message : String(error)}`);
      fetched = [] as unknown as ReturnType<SourceFn<K>>;
    }
    cache[key] = fetched;
    return fetched;
  }

  private noteRows(query: string, limit = MENU_LIMIT): MenuRow[] {
    return filterMentions(this.source('notes'), query, limit).map((file) => ({
      icon: 'file-text',
      label: file.basename,
      detail: file.folder ?? folderOf(file.path),
      count: null,
      opens: null,
      pick: { kind: 'note', path: file.path },
      key: null,
    }));
  }

  /** The rows for the current view and filter. Pure over the sources. */
  private rowsForMenu(): MenuRow[] {
    const q = this.menuFilterText.trim().toLowerCase();
    const has = (s: string): boolean => !q || s.toLowerCase().includes(q);
    switch (this.menuView) {
      case 'root': {
        if (q) return this.noteRows(q);
        const rows: MenuRow[] = [];
        rows.push(
          { icon: 'eye', label: 'Active note', detail: '', count: null, opens: null, pick: { kind: 'active' }, key: null },
          { icon: 'file-text', label: 'Notes', detail: '', count: null, opens: 'notes', pick: null, key: null },
          { icon: 'folder', label: 'Folders', detail: '', count: null, opens: 'folders', pick: null, key: null },
          { icon: 'tag', label: 'Tags', detail: '', count: null, opens: 'tags', pick: null, key: null },
          { icon: 'sliders-horizontal', label: 'Properties', detail: '', count: null, opens: 'properties', pick: null, key: null },
        );
        if (this.sources?.linked && this.linkedNote() !== null) {
          rows.push({ icon: 'link', label: 'Linked notes', detail: '', count: null, opens: 'linked', pick: null, key: null });
        }
        const connect = this.cb.onConnectApp;
        if (connect) rows.push({ icon: 'plug', label: 'Connect an app…', detail: '', count: null, opens: null, pick: null, key: null, action: connect });
        return rows;
      }
      case 'linked': {
        const note = this.linkedNote();
        if (!note) return [];
        const rows: MenuRow[] = [
          {
            icon: 'link', label: `Linked from ${note.basename}`, detail: 'the notes this note links to', count: note.from,
            opens: null, pick: { kind: 'linked', direction: 'from', path: note.path }, key: null, disabled: note.from === 0,
          },
          {
            icon: 'link', label: `Links to ${note.basename}`, detail: 'the notes that link here', count: note.to,
            opens: null, pick: { kind: 'linked', direction: 'to', path: note.path }, key: null, disabled: note.to === 0,
          },
        ];
        return rows.filter((r) => has(r.label));
      }
      case 'notes':
        return this.noteRows(q);
      case 'folders':
        return this.source('folders')
          .filter((f) => has(f.path))
          .slice(0, MENU_LIMIT)
          .map((f) => ({
            icon: 'folder', label: baseOf(f.path), detail: folderOf(f.path), count: f.count,
            opens: null, pick: { kind: 'folder', path: f.path }, key: null,
          }));
      case 'tags':
        return this.source('tags')
          .filter((t) => has(t.tag))
          .slice(0, MENU_LIMIT)
          .map((t) => ({
            icon: 'tag', label: t.tag, detail: '', count: t.count,
            opens: null, pick: { kind: 'tag', tag: t.tag }, key: null,
          }));
      case 'properties':
        return this.source('properties')
          .filter((p) => has(p.key))
          .slice(0, MENU_LIMIT)
          .map((p) => ({
            icon: 'sliders-horizontal', label: p.key,
            detail: `${p.values.length} ${p.values.length === 1 ? 'value' : 'values'}`,
            count: null, opens: 'values', pick: null, key: p.key,
          }));
      case 'values': {
        const key = this.menuKey ?? '';
        const prop = this.source('properties').find((p) => p.key === key);
        return (prop?.values ?? [])
          .filter((v) => has(v.value))
          .slice(0, MENU_LIMIT)
          .map((v) => ({
            icon: 'sliders-horizontal', label: `${key}: ${v.value}`, detail: '', count: v.count,
            opens: null, pick: { kind: 'property', key, value: v.value }, key: null,
          }));
      }
    }
  }

  private menuTitle(): string {
    switch (this.menuView) {
      case 'root': return 'Add context';
      case 'notes': return 'Notes';
      case 'folders': return 'Folders';
      case 'tags': return 'Tags';
      case 'properties': return 'Properties';
      case 'values': return this.menuKey ?? 'Values';
      case 'linked': return 'Linked notes';
    }
  }

  /** The open note's link counts, read once per menu open. */
  private linkedNote(): { path: string; basename: string; from: number; to: number } | null {
    const cache = this.menuCache as Record<string, unknown>;
    if ('linked' in cache) return cache.linked as ReturnType<NonNullable<ContextSources['linked']>>;
    let value: ReturnType<NonNullable<ContextSources['linked']>> = null;
    try {
      value = this.sources?.linked ? this.sources.linked() : null;
    } catch (error) {
      this.notice(`Could not read the open note's links: ${error instanceof Error ? error.message : String(error)}`);
    }
    cache.linked = value;
    return value;
  }

  /** Rebuild the popover for the current view. Cheap: forty rows at most. */
  private paintMenu(): void {
    const el = this.menuEl;
    el.empty();
    const listId = `${this.slashId}-menu`;

    const head = el.createDiv({ cls: 'aic-ctx-head' });
    if (this.menuView !== 'root') {
      const back = head.createEl('button', { cls: 'aic-ctx-back', type: 'button' });
      setIcon(back, 'chevron-left');
      back.setAttr('aria-label', 'Back');
      setTooltip(back, 'Back');
      back.addEventListener('click', () => this.menuBack());
    }
    head.createSpan({ cls: 'aic-kicker aic-ctx-title', text: this.menuTitle().toUpperCase() });

    /* THE ROOT'S FIELD SITS BELOW ITS ROWS and a submenu's ABOVE: at the root
       the five rows are the menu and the field is the shortcut past them; in
       a submenu the field is the navigation and the rows are what it finds. */
    const list = el.createDiv({ cls: 'aic-ctx-list' });
    list.id = listId;
    list.setAttr('role', 'listbox');
    list.setAttr('aria-label', this.menuTitle());

    const field = el.createEl('input', { cls: 'aic-ctx-search', type: 'text' });
    field.placeholder = this.menuView === 'root' ? 'Search notes' : `Filter ${this.menuTitle().toLowerCase()}`;
    field.value = this.menuFilterText;
    field.setAttr('role', 'combobox');
    field.setAttr('aria-autocomplete', 'list');
    field.setAttr('aria-controls', listId);
    field.setAttr('aria-expanded', 'true');
    field.setAttr('aria-label', field.placeholder);
    if (this.menuView === 'root') el.appendChild(field);
    else el.insertBefore(field, list);

    field.addEventListener('input', () => {
      this.menuFilterText = field.value;
      this.menuActive = 0;
      this.paintMenuRows(list, field);
    });
    field.addEventListener('keydown', (ev: KeyboardEvent) => {
      if (ev.isComposing) return;
      if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
        ev.preventDefault();
        const n = this.menuRows.length;
        if (n > 0) this.menuActive = (this.menuActive + (ev.key === 'ArrowDown' ? 1 : -1) + n) % n;
        this.paintMenuRows(list, field);
        return;
      }
      if (ev.key === 'Enter') {
        ev.preventDefault();
        this.activateMenuRow(this.menuRows[this.menuActive]);
        return;
      }
      if (ev.key === 'Escape') {
        ev.preventDefault();
        this.closeMenu(true);
        return;
      }
      if (ev.key === 'Backspace' && field.value === '') {
        ev.preventDefault();
        this.menuBack();
      }
    });

    this.paintMenuRows(list, field);
    field.focus();
  }

  private paintMenuRows(list: HTMLElement, field: HTMLInputElement): void {
    this.menuRows = this.rowsForMenu();
    list.empty();
    if (this.menuRows.length === 0) {
      list.createDiv({ cls: 'aic-ctx-empty', text: this.menuFilterText ? 'Nothing matches.' : 'Nothing here yet.' });
      field.removeAttribute('aria-activedescendant');
      return;
    }
    const listId = list.id;
    this.menuRows.forEach((row, i) => {
      const el = list.createDiv({ cls: 'aic-ctx-row' });
      el.id = `${listId}-${i}`;
      el.setAttr('role', 'option');
      el.setAttr('aria-selected', i === this.menuActive ? 'true' : 'false');
      el.toggleClass('is-active', i === this.menuActive);
      el.toggleClass('is-disabled', row.disabled === true);
      if (row.disabled) el.setAttr('aria-disabled', 'true');
      const glyph = el.createSpan({ cls: 'aic-ctx-row-icon' });
      setIcon(glyph, row.icon);
      const text = el.createSpan({ cls: 'aic-ctx-row-text' });
      text.createSpan({ cls: 'aic-ctx-row-label', text: row.label });
      if (row.detail) text.createSpan({ cls: 'aic-ctx-row-detail', text: row.detail });
      if (row.count !== null) el.createSpan({ cls: 'aic-ctx-row-count', text: `${row.count}` });
      if (row.opens) {
        const chevron = el.createSpan({ cls: 'aic-ctx-row-more' });
        setIcon(chevron, 'chevron-right');
      }
      // mousedown, not click: the field blurs on mousedown and the document
      // handler would otherwise see a click that has left the menu.
      el.addEventListener('mousedown', (ev: MouseEvent) => {
        ev.preventDefault();
        this.activateMenuRow(row);
      });
      el.addEventListener('mouseenter', () => {
        if (this.menuActive === i) return;
        this.menuActive = i;
        this.paintMenuRows(list, field);
      });
    });
    field.setAttr('aria-activedescendant', `${listId}-${this.menuActive}`);
  }

  private activateMenuRow(row: MenuRow | undefined): void {
    if (!row || row.disabled) return;
    if (row.action) {
      this.closeMenu(true);
      row.action();
      return;
    }
    if (row.opens) {
      this.enterView(row.opens, row.key);
      return;
    }
    if (row.pick) {
      this.cb.onAddContext?.(row.pick);
      this.closeMenu(true);
    }
  }
}

/** One chip in the awareness tray. */
/** What a row of chips looks like, without its actions: equal keys draw the same tray (pure). */
export function trayKey(chips: readonly TrayChip[]): string {
  return JSON.stringify(chips.map((c) => [c.icon, c.label, c.detail ?? null, c.count ?? null, !!c.onOpen, !!c.onDismiss]));
}

export interface TrayChip {
  icon: string;
  label: string;
  detail?: string;
  /** A group: how many notes it stands for. Absent for a single note. */
  count?: number;
  /** Opens the note, or the group's list. Makes the chip a button. */
  onOpen?: () => void;
  onDismiss?: () => void;
}

function hasFiles(dt: DataTransfer | null): boolean {
  if (!dt) return false;
  return Array.from(dt.types).includes('Files');
}

/** The pictures and videos in a paste or a drop (videos since 1.8.0-test.9). */
function mediaFilesOf(dt: DataTransfer | null): File[] {
  if (!dt) return [];
  return Array.from(dt.files).filter((f) => f.type.startsWith('image/') || isVideoFile(f.name, f.type));
}

/* Raw base64 with the `data:` prefix stripped, because the API's image block
 * wants the payload and rejects the URL form. FileReader rather than a manual
 * walk over an ArrayBuffer: a byte-by-byte String.fromCharCode loop blows the
 * argument limit on a multi-megabyte screenshot. */
async function base64Of(file: File): Promise<string | null> {
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onerror = () => resolve(null);
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const comma = result.indexOf(',');
      resolve(comma < 0 ? null : result.slice(comma + 1));
    };
    reader.readAsDataURL(file);
  });
}

/** A URL that plays a video file in this window: a blob of it (no copy on disk, nothing in the vault). '' when none. */
export function playableUrl(file: Blob): string {
  try {
    return typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function' ? URL.createObjectURL(file) : '';
  } catch {
    return '';
  }
}
