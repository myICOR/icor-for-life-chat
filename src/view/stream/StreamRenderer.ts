import type { BotPost, Exchange } from '../../bots/post';
/* The message stream: append-mostly DOM, one renderer per transcript.
 *
 * Every event either appends a node or mutates the one node it names, which is
 * why there is no diffing here and no framework under it. Two behaviours are
 * structural rather than incidental:
 *   - A tool row is created by whichever event arrives first. A result that
 *     beats its own call still lands on the right row.
 *   - Streaming text is written as text; markdown is rendered once, at
 *     finalize. Code fences and math therefore never re-parse mid-token. */

import { isNoOpReply, mayBecomeNoOp } from '../../state/background';
import { holdGoalLine, stripGoalLine } from '../../bots/goal';
import type { FaceState } from '../../bots/faceView';
import { streamView } from './streamBlocks';
import { CODE_WRAP_KEY, codeWrapFor, isProseBlock } from './codeBlocks';
import type { CodeKind } from './codeBlocks';
import { Component, MarkdownRenderer, Menu, TFile, setIcon, setTooltip } from 'obsidian';
import type { App } from 'obsidian';
import type { ChatEvent, ToolQuestion, StepItem, ToolStatus, TurnContext, TurnImage } from '../../model/types';
import { dot, kicker, ownKeyCostLine, plainAge, winOf } from '../dom';
import { stepTimeWords } from '../../model/format';
import { activitySummary } from '../../model/activity';
import type { BoundAction } from '../actions';
import { fallbackPurpose, isDocumentedNothingFound } from '../../provider/tooling';
import type { ApprovalChoice, QuestionAnswer } from '../../provider/types';
import { isAnswered, joinChoices } from '../../provider/questions';
import { Lightbox, type LightboxImage } from './Lightbox';
import { imageSourceOf, wireImageMenu } from './imageMenu';
import { hiddenPathOptions, renderHiddenEmbeds } from '../hiddenEmbeds';
import { hiddenVaultPath } from '../../model/hiddenEmbeds';
import { neutraliseUntrustedMarkdown, stripRemoteMedia } from '../../safety/untrusted';
import { webUrl } from '../../web/browser';
import { linkVaultPaths, resolveAgainstVault } from '../../model/vaultLinks';
import { mcpToolParts, connectorToolLabel } from '../../connectors/toolApps';
import { shapeOfTool } from '../../bots/work';
import { paintAppLogo } from '../appLogo';
import { keyHints, statusGlyph as kitStatusGlyph, typeBadge } from '../../icor-kit';
import { andList, isMessageBotTool, parseDelivered, parseReply, THREAD_BUDGET, threadGist, threadStateWord } from '../../bots/botMessages';
import type { ThreadState } from '../../bots/botMessages';
import { parsePickup, pickupLine } from '../../connectors/pickup';
import { linearByline, linearHeadline, parseLinear, resultLine } from '../../linear/inbox';
import type { InboxResult, LinearMarker } from '../../linear/inbox';
import type { CardKind, DeliveredMessage, Party } from '../../bots/botMessages';
import { nameColour } from '../../bots/face';
import { fullTime, locateQuote, relativeTime, splitQuoteRows } from './quotes';
import type { QuoteSource } from './quotes';
import { QuoteBar } from './QuoteBar';
import { parseCommentMarker, replyWords, threadFirstWords } from '../../comments/threads';
import type { CommentThread } from '../../comments/threads';
import { approvalPreview, didClause, liveClock, liveRowsWanted, rowMeta, turnLine } from '../../state/sessionState';
import type { SessionState } from '../../state/sessionState';

const COLLAPSE_AFTER = 3;

/** One glyph per context kind, the same set the composer tray uses. */
const CONTEXT_ICON: Record<TurnContext['kind'], string> = {
  active: 'eye',
  note: 'file-text',
  folder: 'folder',
  tag: 'tag',
  property: 'sliders-horizontal',
  linked: 'link',
  // Only on turns replayed from conversations stored before 0.17.0.
  wip: 'briefcase',
  tasks: 'list-checks',
};

interface ToolRow {
  /** A failed step the turn got past: shown quietly, not in red (1.4.0, R2-17). */
  recovered?: boolean;
  el: HTMLElement;
  gutter: HTMLElement;
  iconEl: HTMLElement;
  /** The purpose sentence: what the call did. The one thing the closed row says. */
  purposeEl: HTMLElement;
  /** On a "sent a subagent" row: the bot's face in the icon's place. */
  face?: StreamFace | null;
  /** A row that continued or wrote to a helper (1.8.0-test.8): it wears the face too. */
  helper?: boolean;
  rightEl: HTMLElement;
  /** The opened row: command or input, then the result. Empty while closed. */
  bodyEl: HTMLElement;
  name: string;
  purpose: string;
  /** The raw argument. Empty when the call carried none. */
  target: string;
  /** The call's own input (1.8.0-test.18): the approval card previews what it would write, run or send. */
  input?: Record<string, unknown>;
  /** The result body, once it has arrived. */
  output: string;
  /* A BACKGROUND TASK (2026-09-06): a Bash call sent with `run_in_background`,
     or a task the CLI started on its own. Its tool result is only the start
     ("Command running in background"); the row stays running until the CLI's
     task notification names it done, and outlives the turn that started it. */
  background: boolean;
  /** The CLI's own summary of a background task's outcome. Empty until it ends. */
  summary: string;
  status: ToolStatus;
  startedAt: number;
  /** Stamped by the result, so the duration stops being re-read on repaint. */
  finishedAt: number | null;
  /** Over, its outcome not known (1.8.0-test.21): a background step read back with no stored end. No mark, no time. */
  unsure?: boolean;
  group: ToolGroup;
  /**
   * Survives every repaint, because a row is keyed by its tool-use id and
   * reused rather than rebuilt. A stream that collapsed a row the user had
   * opened, every time a later tool finished, would be unusable.
   */
  expanded: boolean;
}

/** What the stream needs of a face: change what it does, and let go of it. */
export interface StreamFace {
  setState(state: FaceState): void;
  /** The shape of the work (bots/work.ts), or null for the face itself (1.8.0-test.7). Absent on a picture. */
  setSubject?(shape: string | null): void;
  destroy(): void;
}

/** The least time the answering face keeps a state before it takes the next one. */
const FACE_HOLD_MS = 600;

/** A face that moves needs room: under this size the face component shows no thinking or working (bots/faceView.ts). */
// 20 px on the activity block's live line (1.8.0-test.18; 40 before, beside a word of its own).
const WORKING_FACE = 20;
/** The face that stands in for the robot icon on a "sent a subagent" row: an icon's size, still. */
const ROW_FACE = 18;

/** A reply being written: what of it is finished and drawn, and the block still growing. */
interface LiveReply {
  done: string[];
  doneEls: HTMLElement[];
  openEl: HTMLElement | null;
  /** The growing block as it was last drawn (stream/streamBlocks.ts `showable`). */
  openShown: string;
  scheduled: boolean;
  busy: boolean;
  dirty: boolean;
  /** The reply is complete (or the stream was reset): a paint still on its way draws nothing. */
  closed: boolean;
}

/** The live "thinking / writing" row and the box it opens. */
interface WorkingIndicator {
  /** The answering bot's face beside the label, thinking or working with it. Null in a chat without a bot. */
  face: StreamFace | null;
  el: HTMLElement;
  head: HTMLElement;
  labelEl: HTMLElement;
  /** The live line's clock (1.8.0-test.18): how long this turn has worked, ticking each second. */
  clockEl: HTMLElement;
  clockTimer: number | null;
  /** What it works on, after the word ("Reading Quote Glacier Gutters.pdf"); '' for none. */
  detail: string;
  body: HTMLElement;
  label: string;
  /** The work shape the face was asked for with this label (bots/work.ts), or null. */
  subject: string | null;
}

interface ToolGroup {
  el: HTMLElement;
  summary: HTMLElement;
  summaryLabel: HTMLElement;
  summaryGutter: HTMLElement;
  rowsEl: HTMLElement;
  rows: ToolRow[];
  expanded: boolean;
  forcedOpen: boolean;
}

/* A SIDE THREAD BETWEEN BOTS (1.8.0-test.25, ICOR-74). One quiet folded line, "↳ <face> Forge asked: who are P1 and
 * P2? · answered", that opens onto the message and the answer; the person's own thread goes on above and below it.
 * In the receiving chat the bot's whole answer (its activity, its words) is drawn inside; in the sending chat the
 * message_bot call and its result are. */
interface Thread {
  el: HTMLElement;
  row: HTMLElement;
  line: HTMLElement;
  stateEl: HTMLElement;
  body: HTMLElement;
  ask: HTMLElement;
  answer: HTMLElement;
  state: ThreadState;
  setOpen: (open: boolean) => void;
  /** A comment thread's row (2.2.0): its thread, and the words its turn answered with. */
  comment?: { id: string; answer: string[]; foot: HTMLElement };
}

/** What a block hands the view when it asks which actions apply to it. */
/* ONE ACTIVITY BLOCK PER TURN (1.8.0-test.18, INKLINERL, plan §5 after Linear's agents). Everything the bot did in a
 * turn - its step list, its tool rows, its reasoning - sits in one block where the turn began; the answer follows it.
 * While the turn runs the block shows the step list and one grey line saying what it does now ("Reading Shed
 * budget.md · 1 min 52 s"), the tool rows folded to one quiet line. When the turn is over it folds to one line,
 * "Worked 41 s · read 3 notes ▸", that opens onto all of it. It replaces the Details and Simple chips. */
interface TurnBlock {
  el: HTMLElement;
  head: HTMLElement;
  line: HTMLElement;
  body: HTMLElement;
  startedAt: number;
  open: boolean;
  steps: { done: number; total: number } | null;
}

export interface ActionTarget {
  blockId: string;
  text: string;
  el: HTMLElement;
  role: 'assistant' | 'user';
  /** The user well's transcript key; null on a reply. */
  key: string | null;
}

export interface StreamCallbacks {
  /** Whether the chat follows the newest words (2.3.1, ICOR-86): when you read further up, a new card never scrolls you to it. Absent: it does. */
  following?: () => boolean;
  onApproval: (toolUseId: string, choice: ApprovalChoice) => void;
  /** A party's live state (1.8.0-test.18), for the handoff row in the sending chat. Absent: no state word. */
  partyState?: (p: Party) => SessionState | null;
  /** "Send now" on a queued message (1.8.0-test.7): stop the current step so it goes at once. Absent: no button. */
  onSendNow?: (key: string) => void;
  /** The app reads a message sent mid-turn only after its answer (the own-key engine): the mark says WAITS. */
  queueWaits?: () => boolean;
  /** A connected app's own icon, by MCP server name, as a data URL (1.8.0-test.7). Absent or null: the bundled mark. */
  toolLogo?: (server: string) => string | null;
  /* THE ANSWER TO A QUESTION CARD. Optional, because a surface that only
     replays a stored transcript has no live session to answer into: the card
     is drawn as a record there, with no controls, rather than with buttons
     that would do nothing. */
  onQuestion?: (toolUseId: string, answer: QuestionAnswer) => void;
  /** Quote and reply to a message: its words go into the box as a row, its reply field open. Absent: not in the long-press menu. */
  onReply?: (text: string, at?: HTMLElement) => void;
  /** A question card opened or was answered: whether one is still waiting (the box says so in its placeholder). */
  onQuestionState?: (open: boolean) => void;
  /* THE ACTIONS A BLOCK OFFERS, already bound to it. The renderer draws a
     bar from whatever list comes back and knows none of the names: the list
     is the plugin's registry, so an action added elsewhere shows up here
     without this file changing. Absent means no bar (the subagent view, the
     fixtures that are not about actions). */
  actionsFor?: (target: ActionTarget) => BoundAction[];
  onOpenSubagent?: (agentId: string) => void;
  /* THE FACE OF THE BOT THAT IS ANSWERING (1.8.0; feedback, 3 Dec 2026: "update also
     the icon shown in the chat when thinking also showing the actual bot face
     and it's animations there"). Drawn into `wrap` at `size` px in `state`;
     `still` for a face that stands in for an icon and never moves. Absent, or
     null back (a chat without a bot): the row keeps its words and its icon. */
  face?: (wrap: HTMLElement, size: number, state: FaceState, still: boolean) => StreamFace | null;
  /* BOTS MESSAGING EACH OTHER (1.8.0-test.10). Who a bot or a nested session is (its name, its colour), its face,
     what the plugin's record knows of an exchange (an answer that came after the tool stopped waiting), and opening
     the conversation between this chat and the other one. Absent: the call is drawn as a tool row, as before. */
  party?: (p: Party) => { name: string; color: string | null; party: Party } | null;
  partyFace?: (wrap: HTMLElement, bot: string, size: number) => StreamFace | null;
  exchange?: (id: string) => { state: 'waiting' | 'answered' | 'failed' | 'open' | 'done'; answer: string | null } | null;
  /** The person settles a card from a bot-to-bot thread (2.1.0): got it, or a thread's limit go on / stop. */
  onSettleCard?: (cardId: string, choice: 'ok' | 'go-on' | 'stop' | 'answer', answer?: string) => Promise<void> | void;
  onOpenTalk?: (other: Party, exchangeId: string | null, from: HTMLElement) => void;
  /** Retry on a failed side thread (1.8.0-test.25): send the message again. Absent: no Retry. */
  onRetryExchange?: (exchangeId: string) => boolean;
  /** A group chip on a sent turn was clicked: show the notes it stood for. */
  onOpenContextGroup?: (label: string) => void;
  /** The pin control on a message was clicked. `key` is a user well's transcript index, or an answer's key ("a3.0"); `index` orders it in the tray. */
  onTogglePin?: (key: string, text: string, index: number) => void;
  /* QUOTING PART OF AN ANSWER (1.8.0-test.11; one way since 2.0.6-comments). Absent: no bar over a selection (the
     subagent view, a replay-only surface). `onQuote` adds the words and the reply written at them to the box as a row. */
  onQuote?: (quote: string, reply: string) => void;
  /** A comment's place in a sent message was clicked: open the file there (2.0.6-comments). Absent: not a button. */
  onOpenSource?: (source: QuoteSource) => void;
  /* COMMENT THREADS (2.2.0). A comment sent from a note is one folded row, like a side thread between bots; its
     answer is kept with the thread, and the row offers the place, a reply and Resolve. Absent: drawn as before. */
  commentThread?: (id: string) => CommentThread | null;
  onCommentAnswered?: (id: string, text: string) => void;
  onCommentReply?: (id: string, words: string) => void;
  onCommentResolve?: (id: string, resolve: boolean) => void;
  onCommentGoTo?: (id: string) => void;
  /** The answering bot's name, for "Reply to Holista". */
  botName?: () => string | null;
  /** What became of work from Linear (1.8.0-test.14, ICOR-40): answered on the issue, failed, still working. Absent: no footer. */
  linearResult?: (notificationId: string) => InboxResult | null;
  /** The key that quotes, as Obsidian shows it, for the Quote button's tooltip. */
  quoteKey?: () => string | null;
  renderHost: RenderHost;
}

/** What a rendered block can ask the view to do. */
export interface RenderHost {
  openFile: (path: string) => void;
  /** A web link (http or https) in a reply was clicked: open it where the person chose. Absent: Obsidian's own handling. */
  openWebLink?: (url: string) => void;
  /** A note link was clicked: when it names a bot, open that bot's chat and answer true. Absent or false: the note opens. */
  openBotLink?: (target: string) => boolean;
}

export class StreamRenderer {
  private readonly blocks = new Map<string, HTMLElement>();
  private readonly blockText = new Map<string, string>();
  private readonly tools = new Map<string, ToolRow>();
  /** Question cards by tool-use id, so the answer can settle the one card. */
  private readonly questionCards = new Map<string, HTMLElement>();
  /** How the message box answers each live question card. */
  private readonly questionAnswerers = new Map<string, (text: string) => void>();

  /** User wells by transcript key, and answers by theirs ("a3.0"), so a pin can repaint or scroll to its message. */
  private readonly wells = new Map<string, { el: HTMLElement; pin: HTMLElement | null; answer: boolean }>();
  /** The quiet row under each answer, by block id: an answer finalised again gets one row, not two. */
  private readonly answerRows = new Map<string, HTMLElement>();
  /** The last user well's key, and how many answers followed it: an answer's key is `a<well>.<n>` (1.8.0-test.11). */
  private lastWellKey: string | null = null;
  private answersSinceWell = 0;
  /** A replay's clock: the stored time of the message being drawn. Null live (now). */
  private clock: number | null = null;
  /** A replay is drawing (1.8.0-test.15). */
  private replaying = false;
  /** The one timer that moves running steps' times on, once a second, while any runs (1.8.0-test.21). */
  private rowTick: { win: Window; id: number } | null = null;
  private destroyed = false;
  /** The bar over a selection in an answer (1.8.0-test.11). */
  private quoteBar: QuoteBar | null = null;
  private group: ToolGroup | null = null;
  /** This turn's activity block (1.8.0-test.18), or null between turns. */
  private turnBlock: TurnBlock | null = null;
  /** The person stopped this turn (1.8.0-test.18): its end reads "Stopped by you", whatever the wire calls it. */
  private stopRequested = false;
  /** Approval cards by tool-use id (1.8.0-test.18): the card is the control, the row in the block the record. */
  private readonly approvalCards = new Map<string, { el: HTMLElement; choose: (c: ApprovalChoice) => void }>();
  private emptyEl: HTMLElement | null = null;
  /** The shape of a conversation being read (2.0.4), in place of the welcome. */
  private loadingEl: HTMLElement | null = null;
  /** The Remote Control hand-off's own banner, appended as the transcript's own last block. */
  private handoffBannerEl: HTMLElement | null = null;
  /* THE WORKING INDICATOR, one per renderer, reused for the whole turn.
   *
   * It used to be a bare "thinking..." line that appeared on the first thinking
   * token and was destroyed by the next tool call, so the reasoning it was
   * named after was never visible - the label promised a window onto the work
   * and showed a row of dots. It is now a disclosure: the dots while there is
   * nothing to read, a control that opens the live reasoning the moment there
   * is. */
  private working: WorkingIndicator | null = null;
  private observer: MutationObserver | null = null;
  /** The answering bot's face for the turn now running (1.8.0-test.2): one face per answer, whatever the working row does. */
  private turnFace: {
    wrap: HTMLElement; face: StreamFace; shown: FaceState; at: number; want: FaceState | null; timer: number | null;
    /** The work shape shown, and the one asked for (1.8.0-test.7: the face morphs into what it works on). */
    subject: string | null; wantSubject: string | null;
  } | null = null;
  /** Opened by clicking a sent image. Mounted on the pane root, not on body. */
  private readonly lightbox: Lightbox;
  /** message_bot calls drawn as side threads, by tool-use id: who they went to, and their thread (1.8.0-test.10, test.25). */
  private readonly b2bCalls = new Map<string, { to: Party; thread: Thread; replyId: string | null; answered: boolean }>();
  /** The received side thread this turn answers into (1.8.0-test.25): its answer is drawn inside it, not in the column. */
  private threadIn: Thread | null = null;
  /** Received side threads still queued behind a running turn, by their turn's key: they take the answer when it begins. */
  private readonly pendingThreads = new Map<string, Thread>();
  /** Every comment thread row drawn, in order (2.2.0). */
  private readonly commentRows: Thread[] = [];
  /** The user turn being drawn was queued (a send while a turn runs). */
  private wellQueued = false;
  /** The faces drawn on those lines and messages. */
  private b2bFaces: StreamFace[] = [];
  /** What was drawn before the bots were known (a replay at start-up): drawn again by refreshParties. */
  private b2bRedo: Array<() => boolean> = [];
  /** This turn's reasoning, kept across hide/show so reopening restores it. */
  private thinkingText = '';
  /** Open/closed survives every repaint; a box that shut itself is unreadable. */
  private thinkingOpen = false;

  /* SELECTING WHILE AN ANSWER IS WRITTEN (2.1.5, feedback 9 Dec 2026): the growing paragraph is drawn again with every
     piece, and the finished answer is swapped in once more at its end, which took the person's selection (and the quote
     bar with it). While words in it are selected, or the mouse is pressed in it, that redraw waits; it happens as soon as
     the selection is gone. */
  private held: Array<{ el: HTMLElement; run: () => void }> = [];
  private pressIn: Node | null = null;
  private unlisten: (() => void) | null = null;
  private unwireImageMenu: (() => void) | null = null;

  /** Whether the person is selecting in this element: words selected that touch it, or the mouse pressed inside it. */
  selectionIn(el: HTMLElement): boolean {
    if (this.pressIn && el.contains(this.pressIn)) return true;
    const sel = el.ownerDocument.getSelection();
    if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return false;
    try { return sel.getRangeAt(0).intersectsNode(el); } catch { return false; }
  }

  /** Run this once the person no longer selects in the element; false (and nothing held) when they do not now. */
  private holdWhileSelected(el: HTMLElement, run: () => void): boolean {
    if (!this.selectionIn(el)) return false;
    if (!this.held.some((h) => h.el === el)) this.held.push({ el, run });
    return true;
  }

  private releaseHeld(): void {
    if (!this.held.length) return;
    const ready = this.held.filter((h) => !this.selectionIn(h.el));
    if (!ready.length) return;
    this.held = this.held.filter((h) => !ready.includes(h));
    for (const h of ready) h.run();
  }

  constructor(
    private readonly app: App,
    private readonly owner: Component,
    private readonly column: HTMLElement,
    private readonly sourcePath: string,
    private readonly callbacks: StreamCallbacks,
  ) {
    // Any element in the right document will do; the Lightbox mounts on that
    // document's body so a popout window gets its own overlay.
    /* A right click (a long press on a phone) on a picture opens its menu,
       full size too (2.3.2, ICOR-87): Copy image above all. */
    this.lightbox = new Lightbox(this.column, (overlay, img, current) =>
      wireImageMenu(overlay, this.app, (target) => {
        const image = current();
        if (target !== img || !image || image.video) return null;
        return { source: { path: image.path ?? null, src: image.src }, sourcePath: this.sourcePath };
      }),
    );
    this.unwireImageMenu = wireImageMenu(this.column, this.app, (target) => {
      // By its tag, not instanceof: in a popout window the picture belongs to that window's realm.
      const el = target as Element | null;
      const img = typeof el?.matches === 'function' && el.matches('img.aic-zoomable') ? (el as HTMLImageElement) : null;
      if (!img || !this.column.contains(img) || img.closest('a')) return null;
      return { source: imageSourceOf(this.app, img, this.sourcePath), sourcePath: this.sourcePath };
    });
    const doc = this.column.ownerDocument;
    const onPress = (ev: PointerEvent): void => { this.pressIn = ev.target instanceof Node ? ev.target : null; };
    const onLetGo = (): void => { this.pressIn = null; this.releaseHeld(); };
    const onSelect = (): void => this.releaseHeld();
    doc.addEventListener('pointerdown', onPress, true);
    doc.addEventListener('pointerup', onLetGo, true);
    doc.addEventListener('selectionchange', onSelect);
    this.unlisten = () => {
      doc.removeEventListener('pointerdown', onPress, true);
      doc.removeEventListener('pointerup', onLetGo, true);
      doc.removeEventListener('selectionchange', onSelect);
    };
    // Select words in an answer: Quote and reply (1.8.0-test.11; one button since 2.0.6-comments).
    if (this.callbacks.onQuote) {
      this.quoteBar = new QuoteBar(this.column, {
        onQuote: (q, r) => this.callbacks.onQuote?.(q, r),
        quoteKey: () => this.callbacks.quoteKey?.() ?? null,
      });
    }
    /* Anything put in the column later (a note, a card the view adds) goes
       above the working row too. A mutation record is delivered before the next
       paint, so the row is never seen anywhere but last. */
    const Observer = this.column.ownerDocument.defaultView?.MutationObserver;
    if (Observer) {
      this.observer = new Observer(() => this.keepWorkingLast());
      this.observer.observe(this.column, { childList: true });
    }
    /* EVERY PICTURE IN THE CHAT OPENS (1.8.0): the ones the person sent and the
       ones a reply embeds from the vault, here and in a subagent's tab (the
       same renderer). One listener on the column, so a picture that arrives
       later needs nothing of its own; Enter and Space do what a click does. */
    const openFrom = (target: EventTarget | null): boolean => {
      const img = target instanceof HTMLElement ? target.closest<HTMLImageElement>('img.aic-zoomable') ?? (target.closest('.aic-user-image')?.querySelector<HTMLImageElement>('img.aic-zoomable') ?? null) : null;
      if (!img || !this.column.contains(img)) return false;
      const all = Array.from(this.column.querySelectorAll<HTMLImageElement>('img.aic-zoomable'));
      const from = img.closest<HTMLElement>('.aic-user-image') ?? img;
      const entry = (i: HTMLImageElement): LightboxImage => ({ src: i.currentSrc || i.src, alt: i.alt, path: imageSourceOf(this.app, i, this.sourcePath).path });
      this.lightbox.open(entry(img), { from, index: all.indexOf(img), all: all.map(entry) });
      return true;
    };
    this.column.addEventListener('click', (ev: MouseEvent) => {
      // A picture inside a link opens the link's own way.
      if (ev.target instanceof HTMLElement && ev.target.closest('a')) return;
      if (openFrom(ev.target)) ev.preventDefault();
    });
    this.column.addEventListener('keydown', (ev: KeyboardEvent) => {
      if ((ev.key !== 'Enter' && ev.key !== ' ') || !(ev.target instanceof HTMLImageElement)) return;
      if (openFrom(ev.target)) ev.preventDefault();
    });
    /* A web link in a reply opens where the "Browser for web pages" setting
       says. Capture phase, so it runs before Obsidian's own handler for
       external links; vault links and anything that is not http or https are
       left to Obsidian. */
    this.column.addEventListener('click', (ev) => this.onLinkClick(ev), true);
  }

  private onLinkClick(ev: MouseEvent): void {
    if (ev.defaultPrevented || ev.button !== 0) return;
    const anchor = (ev.target as Element | null)?.closest?.('a');
    /* A NOTE LINK OPENS ITS NOTE, in a tab of its own, so the chat stays where
       it is (on a phone the chat is a full-screen tab, and the note would have
       replaced it). The link text goes to Obsidian as it is, so a heading or
       a block in it lands where it points. */
    if (anchor && this.column.contains(anchor) && (anchor.classList.contains('internal-link') || anchor.classList.contains('aic-live-row__open'))) {
      const target = anchor.getAttribute('data-href') ?? anchor.getAttribute('href');
      const workspace = (this.app as Partial<App>).workspace;
      /* A LINK TO A BOT OPENS ITS CHAT (feedback, 2026-12-02: "shouldn't actually
         this link lead to the holista chat rather than to holista's .md
         file?"). Cmd or Ctrl and click still opens the bot's note. */
      if (target && !ev.metaKey && !ev.ctrlKey && this.callbacks.renderHost.openBotLink?.(target)) {
        ev.preventDefault();
        ev.stopPropagation();
        return;
      }
      if (target && workspace && typeof workspace.openLinkText === 'function') {
        ev.preventDefault();
        ev.stopPropagation();
        void workspace.openLinkText(target, this.sourcePath, 'tab');
        return;
      }
    }
    const open = this.callbacks.renderHost.openWebLink;
    if (!open) return;
    const href = anchor && this.column.contains(anchor) ? anchor.getAttribute('href') : null;
    const url = href ? webUrl(href) : null;
    if (!url) return;
    ev.preventDefault();
    ev.stopPropagation();
    open(url);
  }

  get isEmpty(): boolean {
    return this.blocks.size === 0 && this.tools.size === 0;
  }

  /** The empty state is typography: kicker, display line, one hand note. */
  renderEmptyState(): void {
    this.clearLoading();
    if (this.emptyEl) return;
    const wrap = this.column.createDiv({ cls: 'aic-empty' });
    // The suite's eyebrow, in sentence case like the other plugins' (1.5.3, design review N4).
    wrap.createDiv({ cls: 'aic-kicker aic-eyebrow', text: 'ICOR Agents' });
    wrap.createDiv({ cls: 'aic-empty-display', text: 'What are we working on?' });
    wrap.createDiv({ cls: 'aic-empty-hand', text: 'it reads this vault' });
    // How to point at things, said once here rather than in the box's hint (1.5.4).
    wrap.createDiv({ cls: 'aic-empty-tip', text: '[[ or @ names a note · / runs a command or skill' });
    this.emptyEl = wrap;
  }

  /** A bot's chat opens on the bot (its face, name and line) instead of the plain chat's words. */
  renderBotEmpty(draw: (head: HTMLElement) => void): void {
    if (!this.emptyEl) return;
    this.emptyEl.addClass('aic-empty--bot');
    // A bot has one conversation: other sessions are not offered in its tab.
    this.emptyEl.querySelector('.aic-sessions')?.remove();
    this.emptyEl.querySelector('.aic-bot-head')?.remove();
    const head = this.emptyEl.createDiv({ cls: 'aic-bot-head' });
    this.emptyEl.prepend(head);
    draw(head);
  }

  /**
   * What the chat found in this vault to work from, one quiet line under the
   * hand note: the vault's AGENTS.md, its skills and its schema. Absent parts
   * are left out; a vault with none of them gets no line at all.
   */
  renderEmptyVault(parts: readonly string[]): void {
    if (!this.emptyEl) return;
    this.emptyEl.querySelector('.aic-empty-vault')?.remove();
    if (parts.length === 0) return;
    const line = this.emptyEl.createDiv({ cls: 'aic-empty-vault' });
    line.setText(parts.join(' · '));
    // One line, cut with "…" in a narrow pane; the whole line on hover (1.5.3, design review N6).
    setTooltip(line, parts.join(' · '));
    const tip = this.emptyEl.querySelector('.aic-empty-tip');
    const sessions = this.emptyEl.querySelector('.aic-sessions');
    if (tip) this.emptyEl.insertBefore(line, tip);
    else if (sessions) this.emptyEl.insertBefore(line, sessions);
  }

  /**
   * Three starter prompts under the empty state (1.5.0): a click, or its key,
   * puts the prompt in the message box. Calm buttons that show their key cap.
   * Gone with the empty state once the conversation has a message.
   */
  renderStarters(starters: readonly { label: string; prompt: string }[], onPick: (prompt: string) => void): void {
    if (!this.emptyEl) return;
    this.emptyEl.querySelector('.aic-starters')?.remove();
    if (!starters.length) return;
    const row = this.emptyEl.createDiv({ cls: 'aic-starters', attr: { role: 'group', 'aria-label': 'Ways to start' } });
    /* QUIET KEYS (1.8.0-test.15, ICOR-33, ICOR kit 1.3.0): no number cap on each button any more; its key is in its
       tooltip, and one quiet hint under the row says the keys once. */
    starters.forEach((s, i) => {
      const btn = row.createEl('button', { cls: 'ik-btn ik-btn--sm aic-starter', type: 'button' });
      btn.createSpan({ cls: 'aic-starter__label', text: s.label });
      btn.setAttr('aria-label', `${s.label}: put it in the message box (key ${i + 1})`);
      btn.setAttr('aria-keyshortcuts', String(i + 1));
      setTooltip(btn, `Key ${i + 1}`, { placement: 'top' });
      btn.addEventListener('click', () => onPick(s.prompt));
    });
    const hints = keyHints(row, { hints: [[starters.length > 1 ? `1–${starters.length}` : '1', 'start with one']], cls: 'aic-starters__hints' });
    hints.setAttr('aria-hidden', 'true');
    const sessions = this.emptyEl.querySelector('.aic-sessions');
    if (sessions) this.emptyEl.insertBefore(row, sessions);
  }

  /** Hide the starters while the message box holds something, show them again when it is empty. */
  setStartersHidden(hidden: boolean): void {
    this.emptyEl?.querySelector('.aic-starters')?.toggleClass('is-hidden', hidden);
  }

  /** At most three resume rows, and only when there is history to resume. */
  renderResumeRows(
    sessions: Array<{ sessionId: string; title: string; lastModified: number }>,
    onPick: (sessionId: string) => void,
  ): void {
    if (!this.emptyEl || sessions.length === 0) return;
    const existing = this.emptyEl.querySelector('.aic-sessions');
    if (existing) existing.remove();
    const block = this.emptyEl.createDiv({ cls: 'aic-sessions' });
    kicker(block, 'Sessions');
    for (const session of sessions.slice(0, 3)) {
      const row = block.createDiv({ cls: 'aic-session-row' });
      row.setAttr('role', 'button');
      row.setAttr('tabindex', '0');
      row.setAttr('aria-label', `Resume: ${session.title}`);
      const title = row.createDiv({ cls: 'aic-session-title', text: session.title });
      setTooltip(title, session.title);
      row.createDiv({
        cls: 'aic-session-meta',
        text: plainAge(Date.now() - session.lastModified),
      });
      const pick = (): void => onPick(session.sessionId);
      row.addEventListener('click', pick);
      row.addEventListener('keydown', (ev: KeyboardEvent) => {
        if (ev.key === 'Enter' || ev.key === ' ') {
          ev.preventDefault();
          pick();
        }
      });
    }
  }

  /**
   * A CONVERSATION ON ITS WAY (2.0.4). A tab that opens a session with history shows the shape of that history
   * while it is read, never the welcome of an empty chat (Tom, 9 Dec 2026: the welcome made a long session look
   * empty). INKLINE's skeleton: two exchanges, a message in its well and the reply's lines, breathing in the fill.
   * No starters, no face, no words but the ones a screen reader hears. Whatever the stream draws next removes it.
   */
  renderLoading(): void {
    if (this.loadingEl) return;
    this.emptyEl?.remove();
    this.emptyEl = null;
    const wrap = this.column.createDiv({ cls: 'aic-loading', attr: { 'aria-busy': 'true', role: 'status', 'aria-label': 'Opening the conversation' } });
    for (const lines of [3, 2]) {
      wrap.createDiv({ cls: lines === 3 ? 'aic-loading__well' : 'aic-loading__well aic-loading__well--short' }).createDiv({ cls: 'ik-skel ik-skel--line' });
      const reply = wrap.createDiv({ cls: 'aic-loading__reply' });
      for (let i = 0; i < lines; i += 1) reply.createDiv({ cls: 'ik-skel ik-skel--line' });
    }
    this.loadingEl = wrap;
  }

  /** Whether the stream shows the loading shape (and nothing else). */
  get isLoading(): boolean {
    return this.loadingEl !== null;
  }

  /** The loading shape goes, without drawing anything in its place. */
  clearLoading(): void {
    this.loadingEl?.remove();
    this.loadingEl = null;
  }

  private clearEmptyState(): void {
    this.emptyEl?.remove();
    this.emptyEl = null;
    this.clearLoading();
  }

  /**
   * The plain state a session shows while handed off to a terminal running
   * Remote Control: the ONE thing the pane says, and the one control back.
   * Appended as the transcript's own last block regardless of whether the
   * empty state is showing - a handed-off session usually has history behind
   * it. Idempotent: calling again while a banner exists replaces it in place
   * rather than stacking a second one; `null` removes it.
   */
  renderHandoffBanner(banner: { text: string; buttonLabel: string; onClick: () => void } | null): void {
    this.handoffBannerEl?.remove();
    this.handoffBannerEl = null;
    if (!banner) return;
    const el = this.column.createDiv({ cls: 'aic-rc-banner' });
    el.createDiv({ cls: 'aic-rc-banner-text', text: banner.text });
    // `aic-text-btn` is the plugin's own existing shared pill button (already
    // registered in the reserved control-reset list every other room draws
    // from); this region only adds the banner's own layout around it.
    const btn = el.createEl('button', { cls: 'aic-text-btn aic-rc-banner-btn', type: 'button', text: banner.buttonLabel });
    btn.addEventListener('click', banner.onClick);
    this.handoffBannerEl = el;
    if (this.callbacks.following?.() !== false) el.scrollIntoView({ block: 'nearest' });
  }

  /** Where a turn's own output goes: inside the side thread it answers (1.8.0-test.25), else the column. */
  private get host(): HTMLElement {
    return this.threadIn?.el.isConnected ? this.threadIn.answer : this.column;
  }

  apply(event: ChatEvent): void {
    this.applyEvent(event);
    // Whatever this event added lands above the working row, never below it.
    this.keepWorkingLast();
  }

  private applyEvent(event: ChatEvent): void {
    switch (event.kind) {
      case 'user-turn': {
        // The plugin's own turn (2.0.7, the goal's "Keep going"): a quiet line, not the person's words.
        if (event.quiet) {
          if (event.text) this.note(event.text);
          this.showWorking('working');
          break;
        }
        this.wellQueued = event.queued === true;
        const isThread = (this.callbacks.party ? parseDelivered(event.text) !== null : false) || (this.callbacks.commentThread ? parseCommentMarker(event.text) !== null : false);
        this.appendUserWell(
          event.text, event.contextNote, event.images, event.contextPath, event.contexts ?? [], event.key ?? null, event.via ?? null,
        );
        this.wellQueued = false;
        if (event.queued && !isThread) this.markLastWellQueued();
        /* BUSY FROM THE FIRST MOMENT (feedback, 2026-09-01). The indicator used to
           appear only when the model's output began - thinking tokens or held
           text - which left the FIRST stretch of every turn, the seconds
           between send and the model's first signal, with nothing on screen at
           all. Fifteen quiet seconds read as a stalled session when they were
           a session at work. The turn itself is the busy signal: the SDK
           brackets it with this event and turn-end, so no polling and no new
           provider surface is needed - only the honesty of showing it. */
        this.showWorking('working');
        break;
      }
      case 'text-open':
        this.closeToolGroup();
        this.ensureBlock(event.blockId, 'aic-assistant');
        break;
      case 'text-delta':
        this.appendDelta(event.blockId, event.text);
        break;
      case 'text-final':
        /* A WAKE-UP WITH NOTHING TO SAY (1.8.0-test.17, ICOR-57): a reply that is only "No response requested." (or
           nothing at all) is no reply; its block goes, unseen. */
        /* THE GOAL'S END LINE (2.0.7) is for the plugin: it leaves the shown answer, live and in a replay alike. */
        if (isNoOpReply(stripGoalLine(event.text || this.blockText.get(event.blockId) || ''))) {
          this.dropBlock(event.blockId);
          break;
        }
        // A comment thread's answer is kept with it (2.2.0).
        if (this.threadIn?.comment && this.threadIn.el.isConnected) this.threadIn.comment.answer.push(stripGoalLine(event.text || this.blockText.get(event.blockId) || ''));
        // The row stays for the whole turn (1.8.0-test.7): only its word changes.
        this.relabelWorking('working');
        this.commitThinking();
        void this.finalizeMarkdown(event.blockId, stripGoalLine(event.text || this.blockText.get(event.blockId) || ''));
        // An answer after a failed step means the bot got past it; a replay has no turn end to say so.
        if (event.text.trim()) this.quietRecoveredRows();
        break;
      case 'thinking-open':
        this.showWorking('thinking');
        break;
      case 'thinking-delta':
        /* The reasoning is READ, not counted. These deltas used to be dropped
           on the floor, which is why a long silent stretch of thinking looked
           exactly like a stalled session: there was nothing on screen that
           could change. */
        this.appendThinking(event.text);
        break;
      case 'thinking-final':
        this.setThinking(event.text);
        break;
      case 'tool-call': {
        /* THE ROW STAYS (1.8.0-test.7, feedback: the face and "thinking" flickered). It
           was removed here and made again at the next thinking step, so the
           chat jumped by its height several times a turn. Now only its word
           changes: "using Asana", "running a command". */
        this.showWorking(workingLabelForTool(event.name), shapeOfTool(event.name, event.target), workingDetail(event.name, event.target));
        /* A transcript stored before 0.6 carries no purpose. The row derives
           one from the name and the target rather than showing a blank. */
        // A message to another bot (1.8.0-test.10): a quiet "Messaged" line, not a tool row.
        if (isMessageBotTool(event.name) && this.callbacks.party && this.drawMessaged(event.toolUseId, event.input)) break;
        const purpose = event.purpose || fallbackPurpose(event.name, event.target);
        const known = this.tools.has(event.toolUseId);
        const row = this.upsertTool(event.toolUseId, event.name, event.target, purpose);
        row.input = event.input;
        // Its real start: the stored time on a replay (1.8.0-test.15), now live.
        if (!known || (this.replaying && typeof event.at === 'number')) row.startedAt = this.eventTime(event);
        row.status = 'running';
        // The one honest signal that a shell command will outlive its result.
        if ((event as { input?: Record<string, unknown> }).input?.run_in_background === true) row.background = true;
        this.paintTool(event.toolUseId);
        // A helper the bot sent: its row opens the helper's work in the panel (1.8.0-test.2), long after its chip has gone.
        if ((event.name === 'Agent' || event.name === 'Task') && this.callbacks.onOpenSubagent) this.offerHelperWork(row, event.toolUseId);
        break;
      }
      case 'tool-approval': {
        const purpose = event.purpose || fallbackPurpose(event.name, event.target);
        const row = this.upsertTool(event.toolUseId, event.name, event.target, purpose);
        row.status = 'awaiting-approval';
        this.paintTool(event.toolUseId);
        this.relabelWorking('waiting');
        this.renderApprovalCard(event.toolUseId);
        break;
      }
      case 'tool-question': {
        const row = this.upsertTool(event.toolUseId, 'AskUserQuestion', '', 'Asked you a question');
        row.status = 'awaiting-approval';
        this.relabelWorking('waiting');
        this.paintTool(event.toolUseId);
        // The card is a BLOCK in the column, not a control squeezed into a
        // tool row's right cell: it carries a question, its choices and a
        // field, and none of that fits where three pill buttons fit.
        this.closeToolGroup();
        this.renderQuestionCard(event.toolUseId, event.questions);
        break;
      }
      case 'tool-approval-resolved': {
        const row = this.tools.get(event.toolUseId);
        if (row) {
          row.status = event.allowed ? 'running' : 'failed';
          row.rightEl.empty();
          this.paintTool(event.toolUseId);
        }
        this.settleQuestionCard(event.toolUseId, event.allowed);
        this.settleApprovalCard(event.toolUseId, event.allowed);
        if (this.working && this.working.label === 'waiting') this.relabelWorking('working');
        this.callbacks.onQuestionState?.(this.hasOpenQuestion());
        break;
      }
      case 'tool-result': {
        if (this.b2bCalls.has(event.toolUseId)) {
          this.drawReply(event.toolUseId, (event as { output?: string }).output ?? '', event.ok);
          if (![...this.tools.values()].some((r) => r.status === 'running')) this.showWorking('working');
          break;
        }
        const row = this.upsertTool(event.toolUseId, 'tool', '', '');
        // A stored transcript from before 0.6 carries no body; the field is
        // read defensively so a replay of one still paints the row.
        row.output = (event as { output?: string }).output ?? '';
        // A vault tool's documented "nothing found" exit is an answer, not a failure (1.6.1, R3-38).
        const ok = event.ok || (row.name === 'Bash' && isDocumentedNothingFound(row.target, row.output || event.detail || ''));
        if (!ok && event.detail) setTooltip(row.el, event.detail);
        /* A BACKGROUND command's result is its START, not its end: the CLI
           answers "Command running in background" at once and reports the
           real outcome later as a task notification. A row marked done here
           told the reader the work was over while it was still running. The
           notification is the finish; a failed start is still a finish. */
        /* Its end can come FIRST (1.8.0-test.21, ICOR-68): a helper's background command ends on the main wire (its
           task notification) while its start ("running in background") still comes through the helper's own messages.
           The start arriving after the end put the row back to running, its dot for good. An ended row stays ended. */
        if (row.background && ok && (row.finishedAt !== null || row.unsure) && (row.status === 'done' || row.status === 'failed')) {
          // ended already: nothing to change but the start's words
        } else if (row.background && ok) {
          row.status = 'running';
        } else {
          row.status = ok ? 'done' : 'failed';
          row.finishedAt = this.eventTime(event);
          if (Number.isFinite(row.finishedAt) && Number.isFinite(row.startedAt) && row.finishedAt < row.startedAt) row.finishedAt = row.startedAt;
        }
        this.paintTool(event.toolUseId);
        /* The OTHER quiet stretch: between a tool's result and the model's
           next move the pane used to hold still - no dot, no text, nothing.
           The model is reading that result right now, so say so. Only when
           nothing else is still pulsing: while a sibling tool runs, its dot
           is the signal. */
        if (![...this.tools.values()].some((r) => r.status === 'running')) {
          this.showWorking('working');
        }
        break;
      }
      case 'task-update': {
        /* THE ROW IS THE TASK. Keyed by the tool call that started it when
           the CLI names one, else by the CLI's own task id, so a task nothing
           in the transcript opened still gets a row: a running thing with no
           row is invisible work, which is the defect this event exists for. */
        const key = event.toolUseId ?? `task:${event.taskId}`;
        const known = this.tools.get(key);
        const purpose = known?.purpose || event.description || (event.taskType ? `Ran a ${event.taskType} task` : 'Ran a background task');
        const row = this.upsertTool(key, known?.name ?? 'Task', known?.target ?? '', purpose);
        // A task nothing opened starts when the CLI first says it (1.8.0-test.21).
        if (!known) row.startedAt = this.eventTime(event);
        row.background = true;
        if (event.summary) row.summary = event.summary;
        if (event.status === 'running') {
          if (row.status !== 'awaiting-approval') row.status = 'running';
          row.unsure = false;
        } else {
          row.status = event.status === 'completed' ? 'done' : 'failed';
          row.unsure = false;
          // Its end is its notification: the time from its call to that (1.8.0-test.21, ICOR-68).
          row.finishedAt = this.eventTime(event);
          if (Number.isFinite(row.finishedAt) && Number.isFinite(row.startedAt) && row.finishedAt < row.startedAt) row.finishedAt = row.startedAt;
          if (event.status === 'stopped') setTooltip(row.el, 'Stopped before it finished');
        }
        this.paintTool(key);
        break;
      }
      /* A HELPER CONTINUED, OR WRITTEN TO WHILE AT WORK (1.8.0-test.8). In the conversation it is the call's row,
         named for the helper, with "See its work"; inside the helper's work it is what it was asked, where its new
         work follows. */
      case 'subagent-resume':
      case 'subagent-message': {
        const resumed = event.kind === 'subagent-resume';
        if (event.stream === null) {
          this.markHelperRow(event.via, resumed, event.description);
        } else {
          this.helperAsked(event.via, resumed ? 'Asked next' : 'Written to it while it worked', resumed ? event.task : event.text);
        }
        break;
      }
      /* A HELPER IN THE BACKGROUND IS A BACKGROUND STEP (1.8.0-test.21, ICOR-68). Its spawn's result is only
         "launched" (0.1 s after the call), so its row read "0.1 s ✓" while the helper still worked. The row says
         "running · 40 s" until the helper's own end, then the time from the call to that end. */
      case 'subagent-update': {
        const row = event.background === true ? this.tools.get(event.agentId) : undefined;
        if (!row || (row.name !== 'Agent' && row.name !== 'Task') || row.background) break;
        row.background = true;
        if (row.status === 'done') {
          row.status = 'running';
          row.finishedAt = null;
        }
        this.paintTool(event.agentId);
        break;
      }
      case 'subagent-end': {
        const row = this.tools.get(event.agentId);
        if (!row || !row.background || (row.status !== 'running' && !row.unsure)) break;
        row.status = event.ok ? 'done' : 'failed';
        row.unsure = false;
        row.finishedAt = this.eventTime(event);
        if (Number.isFinite(row.finishedAt) && Number.isFinite(row.startedAt) && row.finishedAt < row.startedAt) row.finishedAt = row.startedAt;
        this.paintTool(event.agentId);
        break;
      }
      case 'steps':
        this.paintSteps(event.steps);
        break;
      case 'compact-boundary':
        this.appendCompactBoundary();
        break;
      case 'user-delivered':
        this.markDelivered(event.key);
        break;
      case 'turn-end':
      case 'aborted':
        // Stopped: the side threads still waiting their turn will not get one (1.8.0-test.25).
        if (event.kind === 'aborted') this.dropPendingThreads();
        this.hideWorking();
        this.dropTurnFace();
        this.commitThinking();
        this.settleRunningRows();
        if (event.kind === 'turn-end' && !event.isError) this.quietRecoveredRows();
        this.closeApprovalCards();
        this.sealActivity(
          event.kind === 'aborted' || this.stopRequested ? 'stopped' : event.isError ? 'failed' : 'done',
          event.kind === 'turn-end' && Number.isFinite(event.durationMs) && event.durationMs > 0 ? event.durationMs : null,
        );
        this.endThread(event.kind === 'turn-end' && !event.isError ? 'answered' : 'failed');
        break;
      case 'error':
        this.hideWorking();
        this.dropTurnFace();
        this.commitThinking();
        this.settleRunningRows();
        this.closeApprovalCards();
        this.sealActivity('failed', null);
        this.appendError(event.message);
        this.endThread('failed');
        break;
      default:
        break;
    }
  }

  /* ------------------------------------------------------------- messages */

  /* THE USER'S OWN TURN, pictures included.
   *
   * The images arrive here because a message is what was SENT, and a screenshot
   * that previewed in the composer and then vanished on send reads as a message
   * that failed. They render above the words for the same reason the SDK block
   * puts them first: the picture is the subject and the sentence is about it.
   *
   * `text` may be empty when the turn was an image on its own, which is a real
   * message ("what is this?") and not an empty one - so the text line is
   * omitted rather than left as a blank row. */
  appendUserWell(
    text: string,
    contextNote: string | null,
    images: readonly TurnImage[] = [],
    contextPath: string | null = null,
    contexts: readonly TurnContext[] = [],
    key: string | null = null,
    via: string | null = null,
    at: number | null = null,
  ): void {
    /* A MESSAGE FROM ANOTHER BOT (1.8.0-test.10), live or read back from the session: drawn as that bot's, under
       "Message from", never as the person's words. */
    /* A CONNECTOR JUST CONNECTED, told to the bot by the chat (1.8.0-test.13, ICOR-2): one quiet line, never the
       person's words, live and on a replay alike. */
    const pickup = parsePickup(text);
    if (pickup) {
      this.stepsCard = null;
      const line = this.b2bLine('');
      line.addClass('aic-conn-line');
      line.empty();
      setIcon(line.createSpan({ cls: 'aic-conn-line__icon' }), pickup.state === 'failed' ? 'plug-zap' : pickup.state === 'key' ? 'key-round' : 'plug');
      line.createSpan({ cls: 'aic-conn-line__text', text: pickupLine(pickup, this.callbacks.botName?.() ?? null) });
      return;
    }
    const comment = this.callbacks.commentThread ? parseCommentMarker(text) : null;
    if (comment) {
      this.appendComment(comment, key, this.wellQueued);
      return;
    }
    const fromBot = this.callbacks.party ? parseDelivered(text) : null;
    if (fromBot?.id.startsWith('summary-')) {
      this.sealActivity('done', null);
      this.endThread('answered');
      this.clearEmptyState();
      return;
    }
    if (fromBot) {
      this.appendDelivered(fromBot, key, this.wellQueued);
      return;
    }
    /* WORK FROM LINEAR (1.8.0-test.14, ICOR-40), live or read back: "From Linear: ICOR-40 · <title>", who asked, the
       comment quoted, and what became of the answer; never the person's words. */
    const linear = parseLinear(text);
    if (linear) {
      this.appendLinear(linear);
      return;
    }
    // A new turn gets its own step card, if the bot keeps a list in it (live and on a replay alike).
    /* A message the person sends while a side thread is being answered waits its turn (it is queued): the thread
       keeps the answer. Otherwise the thread is over and the person's thread goes on in the column. */
    if (!(this.wellQueued && this.threadIn)) {
      this.sealActivity('done', null);
      this.endThread('answered');
    }
    this.stepsCard = null;
    this.clearEmptyState();
    this.closeToolGroup();
    const well = this.column.createDiv({ cls: 'aic-user' });
    well.dataset.userText = text;
    // Only the last message of the person can be tried again (1.8.0-test.11).
    for (const w of Array.from(this.column.querySelectorAll('.aic-user.is-last-well'))) w.removeClass('is-last-well');
    well.addClass('is-last-well');
    if (key !== null) {
      this.lastWellKey = key;
      this.answersSinceWell = 0;
    }
    /* NOT TYPED BY THE PERSON (1.4.2): a request another plugin handed over
       says so above its words, so it never reads as something they wrote. */
    if (via) {
      well.addClass('is-handed-over');
      well.createDiv({ cls: 'aic-user-via', text: `Handed over by ${via}` });
    }
    /* THE PIN CONTROL, only on a well that has a key. The key is the
       transcript index the view assigned, and it is what ties this well to
       its row in the pin tray; a well without one (a stored transcript from
       an older build) has nothing to pin against and gets no control, rather
       than a button that does nothing. */
    if (key !== null && text) {
      well.dataset.wellKey = key;
      this.wells.set(key, { el: well, pin: null, answer: false });
    }
    /* THE CONTEXT CHIPS, above the words, because they are what the words are
       ABOUT: a `[[note]]` the user named, a folder or a tag they added. A
       single note opens; a group opens the list it stood for. The old open
       note pill below is kept for transcripts that carry only that, and it is
       skipped when the chips already say it. */
    if (contexts.length > 0) {
      const strip = well.createDiv({ cls: 'aic-user-chips' });
      for (const ctx of contexts) {
        const openable = ctx.path !== null || ctx.count > 1 || ctx.kind !== 'note';
        const chip = openable
          ? strip.createEl('button', { cls: 'aic-chip ik-chip is-link', type: 'button' })
          : strip.createSpan({ cls: 'aic-chip ik-chip' });
        if (ctx.count > 1) chip.addClass('is-group');
        const glyph = chip.createSpan({ cls: 'aic-chip-icon' });
        setIcon(glyph, CONTEXT_ICON[ctx.kind]);
        chip.createSpan({ cls: 'aic-chip-label', text: ctx.label });
        if (ctx.count > 1) chip.createSpan({ cls: 'aic-chip-count', text: `· ${ctx.count}` });
        if (!openable) continue;
        const what = ctx.path !== null ? `Open ${ctx.label}` : `Show the ${ctx.count} notes in ${ctx.label}`;
        chip.setAttr('aria-label', what);
        setTooltip(chip, what);
        chip.addEventListener('click', () => {
          if (ctx.path !== null) this.callbacks.renderHost.openFile(ctx.path);
          else this.callbacks.onOpenContextGroup?.(ctx.label);
        });
      }
      if (contexts.some((c) => c.kind === 'active')) contextNote = null;
    }
    if (images.length > 0) {
      const strip = well.createDiv({ cls: 'aic-user-images' });
      for (const image of images) {
        if (image.video) {
          this.videoCell(strip, image);
          continue;
        }
        if (!image.data) continue;
        const src = `data:${image.mediaType};base64,${image.data}`;
        const alt = image.name || 'attached image';
        /* A BUTTON, because it does something. It was a div, which meant the
           only way to read a screenshot back was to squint at a 240px
           thumbnail - and a keyboard user had no way at all. */
        const cell = strip.createEl('button', { cls: 'aic-user-image', type: 'button' });
        const img = cell.createEl('img', { cls: 'aic-user-image-img' });
        img.src = src;
        img.alt = alt;
        cell.setAttr('aria-label', `Open ${alt} full size`);
        setTooltip(cell, alt);
        // Every picture of the conversation opens in the lightbox (1.8.0); the delegated click below does it.
        img.addClass('aic-zoomable');
      }
    }
    /* A QUOTE OF AN ANSWER (1.8.0-test.11): the `> ` lines at the top are drawn as quiet quote lines above the
       bubble; a click finds the words in the answer they came from and lights them briefly. */
    /* QUOTE AND REPLY PAIRS (2.0.6-comments): each quote line with the person's reply to it under it, in order,
       then the general message. A comment's quote names its file and place, and opens it there. */
    const { rows, body } = splitQuoteRows(text);
    if (rows.length) {
      const list = well.createDiv({ cls: 'aic-user-quotes' });
      for (const r of rows) {
        const q = r.quote;
        const src = r.source ?? null;
        const line = list.createEl('button', { cls: `aic-user-quote${src ? ' is-comment' : ''}`, type: 'button' });
        setIcon(line.createSpan({ cls: 'aic-user-quote__icon' }), src ? 'message-square' : 'quote');
        if (src) line.createSpan({ cls: 'aic-user-quote__src', text: `${src.path.split('/').pop() ?? src.path}${src.where ? ` · ${src.where}` : ''}` });
        line.createSpan({ cls: 'aic-user-quote__text', text: q.replace(/\s+/g, ' ') });
        if (src) {
          line.setAttr('aria-label', `Open ${src.path} where this was commented on: ${q.slice(0, 80)}`);
          setTooltip(line, 'Open the file at this place');
          line.addEventListener('click', () => this.callbacks.onOpenSource?.(src));
        } else {
          line.setAttr('aria-label', `Show the quoted words in the answer: ${q.slice(0, 80)}`);
          setTooltip(line, 'Show where this is in the answer');
          line.addEventListener('click', () => this.showQuoted(q, well));
        }
        if (r.reply) this.userText(list.createDiv({ cls: 'aic-user-text aic-user-reply' }), r.reply);
      }
    }
    const shown = rows.length ? body : text;
    if (shown) this.userText(well.createDiv({ cls: 'aic-user-text' }), shown);
    if (contextNote) {
      const row = well.createDiv({ cls: 'aic-user-context' });
      /* THE PILL OPENS THE NOTE when we know where it is.
         It named a note and did nothing, which is the worst of both: it looks
         like a link, it is the only reference to that note in the
         conversation, and clicking it taught the user that this surface does
         not respond. Without a path it stays a plain label rather than
         pretending. */
      const openable = contextPath !== null && contextPath !== '';
      const chip = openable
        ? row.createEl('button', { cls: 'aic-chip ik-chip is-link', type: 'button' })
        : row.createSpan({ cls: 'aic-chip ik-chip' });
      const glyph = chip.createSpan({ cls: 'aic-chip-icon' });
      setIcon(glyph, 'eye');
      chip.createSpan({ text: contextNote });
      if (openable) {
        chip.setAttr('aria-label', `Open ${contextNote}`);
        setTooltip(chip, `Open ${contextNote}`);
        chip.addEventListener('click', () => this.callbacks.renderHost.openFile(contextPath));
      }
    }
    // The quiet row last, under everything the message carries (1.8.0-test.11).
    if (key !== null && text) this.renderActionBar(well, { blockId: key, text, el: well, role: 'user', key }, at ?? this.clock ?? Date.now());
  }

  /** A reply block that turned out to say nothing: gone, and nothing of it drawn later. */
  private dropBlock(blockId: string): void {
    const live = this.live.get(blockId);
    if (live) live.closed = true;
    this.live.delete(blockId);
    this.blocks.get(blockId)?.remove();
    this.blocks.delete(blockId);
    this.blockText.delete(blockId);
  }

  private ensureBlock(blockId: string, cls: string): HTMLElement {
    const existing = this.blocks.get(blockId);
    if (existing) return existing;
    this.clearEmptyState();
    const el = this.host.createDiv({ cls });
    this.blocks.set(blockId, el);
    this.blockText.set(blockId, '');
    return el;
  }

  private appendDelta(blockId: string, text: string): void {
    const next = (this.blockText.get(blockId) ?? '') + text;
    this.blockText.set(blockId, next);
    // Words that may still turn out to be "No response requested." are held back until they are whole (ICOR-57).
    if (mayBecomeNoOp(next)) return;
    this.ensureBlock(blockId, 'aic-assistant');
    /* FORMATTED WHILE IT IS WRITTEN (1.8.0, stream/streamBlocks.ts). It was
       `el.setText(next)`: the raw markdown, asterisks and table pipes and all,
       until the reply was complete. Now the text is drawn block by block, at
       most once per frame however many deltas arrive in it. */
    this.scheduleLive(blockId);
    // The row stays under the words while they are written (1.8.0-test.7): it says "writing".
    if (this.working) this.relabelWorking('writing');
  }

  /* ------------------------------------------- a reply, drawn as it grows */

  /** The replies being written: their finished blocks (each drawn once) and the one still growing. */
  private readonly live = new Map<string, LiveReply>();

  /** Draw this reply on the next frame. A window that is not shown has no frames: then shortly. */
  private scheduleLive(blockId: string): void {
    let live = this.live.get(blockId);
    if (!live) {
      live = { done: [], doneEls: [], openEl: null, openShown: '', scheduled: false, busy: false, dirty: false, closed: false };
      this.live.set(blockId, live);
    }
    if (live.scheduled || live.closed) return;
    live.scheduled = true;
    const run = (): void => {
      live.scheduled = false;
      void this.paintLive(blockId, live);
    };
    const doc = this.column.ownerDocument;
    if (doc.hidden || typeof window.requestAnimationFrame !== 'function') window.setTimeout(run, 50);
    else window.requestAnimationFrame(run);
  }

  /**
   * Draw what has arrived. A finished block is rendered once and left alone;
   * only the block still growing is rendered again, into an element of its own
   * that replaces the old one in a single step (never an empty moment). One
   * paint at a time: text that arrives during one is drawn by the next.
   */
  private async paintLive(blockId: string, live: LiveReply): Promise<void> {
    if (live.busy) {
      live.dirty = true;
      return;
    }
    live.busy = true;
    try {
      do {
        live.dirty = false;
        const el = this.blocks.get(blockId);
        if (!el || live.closed) return;
        // Words selected in the growing paragraph: it is drawn again once they are let go (2.1.5).
        if (live.openEl && this.holdWhileSelected(live.openEl, () => { if (this.live.get(blockId) === live && !live.closed) this.scheduleLive(blockId); })) return;
        // A last line that is (or may become) the goal's end line is held back while it is written (2.0.7).
        const view = streamView(holdGoalLine(this.blockText.get(blockId) ?? ''));
        el.addClass('is-live');
        for (let i = live.done.length; i < view.done.length; i += 1) {
          const text = view.done[i]!;
          let part: HTMLElement;
          if (live.openEl && live.openShown === text) {
            // What was growing is now finished, and already drawn exactly so: it stays as it is.
            part = live.openEl;
            live.openEl = null;
            live.openShown = '';
          } else {
            part = winOf(el).createDiv({ cls: 'aic-sblock' });
            await this.renderMarkdown(part, text);
            if (live.closed) return;
            el.insertBefore(part, live.openEl);
          }
          live.done.push(text);
          live.doneEls.push(part);
        }
        if (view.open !== live.openShown) {
          if (!view.open) {
            live.openEl?.remove();
            live.openEl = null;
          } else {
            const fresh = winOf(el).createDiv({ cls: 'aic-sblock is-open' });
            await this.renderMarkdown(fresh, view.open);
            if (live.closed) return;
            if (live.openEl) live.openEl.replaceWith(fresh);
            else el.appendChild(fresh);
            live.openEl = fresh;
          }
          live.openShown = view.open;
        }
      } while (live.dirty && !live.closed);
    } finally {
      live.busy = false;
    }
  }

  private async finalizeMarkdown(blockId: string, text: string): Promise<void> {
    // Its time is taken now, before the render waits: a replay's clock has moved on by then.
    const at = this.clock ?? Date.now();
    // The reply is complete: whatever was being drawn as it grew stops here.
    const live = this.live.get(blockId);
    if (live) live.closed = true;
    this.live.delete(blockId);
    const source = text || this.blockText.get(blockId) || '';
    if (!source.trim()) {
      // An interrupted turn keeps whatever text it received; an empty final
      // block is dropped rather than left as a blank paragraph.
      if (!this.blockText.get(blockId)) {
        this.blocks.get(blockId)?.remove();
        this.blocks.delete(blockId);
      }
      return;
    }
    const el = this.ensureBlock(blockId, 'aic-assistant');
    this.blockText.set(blockId, source);
    // The finished answer is swapped in once the person no longer selects in it (2.1.5).
    if (this.selectionIn(el)) {
      await new Promise<void>((done) => { if (!this.holdWhileSelected(el, done)) done(); });
      if (!el.isConnected || this.blocks.get(blockId) !== el) return;
    }
    /* What the model wrote is untrusted: a remote image would be fetched the
       moment it renders, carrying whatever the URL holds. Neutralised before
       the renderer sees it, stripped again after (src/safety/untrusted.ts).
       The action bar copies the reply as it was written.

       THE WHOLE REPLY, RENDERED ONCE MORE AND SWAPPED IN (1.8.0): beside the
       page first, then in one step in place of what was drawn while it grew.
       It is the same markup, so nothing moves; and the block is never empty
       for the length of a render, which it was. */
    const whole = winOf(el).createDiv();
    await this.renderMarkdown(whole, source);
    this.liveRows(whole);
    el.replaceChildren(...Array.from(whole.childNodes));
    el.removeClass('is-live');
    el.addClass('is-rendered');
    this.renderActionBar(el, { blockId, text: source, el, role: 'assistant', key: null }, at);
  }

  /* LIVE ROWS IN ANSWERS (1.8.0-test.18, plan §5): a list in an answer whose items each lead with a link to a note in
     the vault (two or more) is drawn as compact rows: the note's type badge (a task's status glyph), its name, and the
     rest of the item as quiet meta on the right. A row opens its note. Anything else stays the list the bot wrote. */
  private liveRows(root: HTMLElement): void {
    for (const list of Array.from(root.querySelectorAll<HTMLElement>(':scope > ul, :scope > ol'))) {
      const items = Array.from(list.children).filter((c): c is HTMLElement => c.instanceOf(HTMLElement) && c.tagName === 'LI');
      const parsed = items.map((li) => {
        const first = li.firstElementChild;
        const lead = (li.textContent ?? '').trimStart();
        const link = first instanceof HTMLAnchorElement && first.hasClass('internal-link') && !li.querySelector('ul, ol') && lead.startsWith((first.textContent ?? '').trim()) ? first : null;
        const href = link ? (link.getAttr('data-href') ?? link.getAttr('href') ?? '') : '';
        const file = href ? this.app.metadataCache.getFirstLinkpathDest(href.split('#')[0] ?? href, this.sourcePath) : null;
        return { li, link, href, file, leadsWithNote: !!link && file instanceof TFile };
      });
      if (!liveRowsWanted(parsed)) continue;
      const box = winOf(root).createDiv({ cls: 'aic-live' });
      box.setAttr('role', 'list');
      for (const p of parsed) {
        if (!p.link || !(p.file instanceof TFile)) continue;
        const file = p.file;
        const row = box.createDiv({ cls: 'aic-live-row' });
        row.setAttr('role', 'listitem');
        // Not Obsidian's internal-link class: the theme underlines those; the click is the chat's own (onLinkClick).
        const open = row.createEl('a', { cls: 'aic-live-row__open', href: p.href });
        open.setAttr('data-href', p.href);
        const fm: Record<string, unknown> | undefined = this.app.metadataCache.getFileCache(file)?.frontmatter;
        const type = typeof fm?.type === 'string' ? fm.type : '';
        const status = typeof fm?.status === 'string' ? fm.status.toLowerCase() : '';
        const glyph = open.createSpan({ cls: 'aic-live-row__glyph' });
        if (type === 'task') statusGlyph(glyph, /done|complete/.test(status) ? 'done' : /progress|started|doing/.test(status) ? 'started' : /wait/.test(status) ? 'waiting' : 'open');
        else typeBadge(glyph, { type: type || 'note', size: 20, app: this.app, label: false });
        open.createSpan({ cls: 'aic-live-row__name', text: (p.link.textContent ?? '').trim() || file.basename });
        const rest = Array.from(p.li.childNodes).slice(Array.from(p.li.childNodes).indexOf(p.link) + 1).map((n) => n.textContent ?? '').join('');
        const meta = rowMeta(rest);
        if (meta) open.createSpan({ cls: 'ik-row__meta aic-live-row__meta', text: meta });
        setTooltip(open, `Open ${file.basename}`);
      }
      list.replaceWith(box);
    }
  }

  /* A SENT VIDEO PLAYS (1.8.0-test.18, feedback: after sending, the video no longer played, here nor in the lightbox). The
     message kept only its still. Now the well holds the video itself with its controls (the still as its poster), and
     a corner button opens it large in the lightbox, playing. A replay has no file to play: it shows the still. */
  private videoCell(strip: HTMLElement, image: TurnImage): void {
    const alt = image.name || 'attached video';
    const cell = strip.createDiv({ cls: 'aic-user-image aic-user-video' });
    const video = cell.createEl('video', { cls: 'aic-user-video-el' });
    video.controls = true;
    video.preload = 'metadata';
    video.playsInline = true;
    if (image.data && image.mediaType) video.poster = `data:${image.mediaType};base64,${image.data}`;
    video.src = image.video ?? '';
    video.setAttr('aria-label', alt);
    const big = cell.createEl('button', { cls: 'aic-user-video-open clickable-icon', type: 'button', attr: { 'aria-label': `Open ${alt} large` } });
    setIcon(big, 'maximize-2');
    setTooltip(big, 'Open it large');
    big.addEventListener('click', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      video.pause();
      this.lightbox.open({ src: image.video ?? '', alt, video: true, poster: video.poster || undefined, at: video.currentTime }, { from: big });
    });
  }

  /* THE QUIET ROW UNDER A MESSAGE (1.8.0-test.11, Asana "Fix the hover actions on messages").
   *
   * It was a boxed toolbar floating over the bubble's lower edge, the pin sticking out beside it. Now one plain row
   * sits UNDER the message, on its side, clear of it: the person's message has its time and then copy, edit, pin and
   * try again (the last message only); an answer has copy, pin and the rest behind ⋯, then its time. Plain icons, no
   * box, muted until pointed at. Its height is kept whether it shows or not, so nothing moves when it appears.
   *
   * It shows when the message is hovered, when anything in it has the keyboard focus (Tab from the message before
   * reaches its first icon), and on a phone when the message is tapped. Every control is a real <button> with a name
   * and a tooltip. The actions come from the plugin's registry, so one added elsewhere appears here too. */
  private renderActionBar(host: HTMLElement, target: ActionTarget, at: number): void {
    const actions = this.callbacks.actionsFor?.(target) ?? [];
    const user = target.role === 'user';
    if (user) host.querySelector(':scope > .aic-msgrow')?.remove();
    else this.answerRows.get(target.blockId)?.remove();
    if (actions.length === 0) return;
    this.holdForMenu(host, actions, target);
    const row = winOf(host).createDiv({ cls: `aic-msgrow ${user ? 'is-user' : 'is-answer'}` });
    row.setAttr('role', 'toolbar');
    row.setAttr('aria-label', user ? 'Actions for your message' : 'Actions for this answer');
    if (user) host.appendChild(row);
    else {
      host.insertAdjacentElement('afterend', row);
      this.answerRows.set(target.blockId, row);
    }
    // The answer's key, for its pin: the well it answers and its place after it.
    let pinKey: string | null = target.key;
    let pinIndex = Number(target.key);
    if (!user && host.dataset.answerKey) {
      pinKey = host.dataset.answerKey;
      pinIndex = Number(host.dataset.answerIndex);
    } else if (!user && this.lastWellKey !== null) {
      const n = this.answersSinceWell;
      this.answersSinceWell += 1;
      pinKey = `a${this.lastWellKey}.${n}`;
      pinIndex = Number(this.lastWellKey) + 0.5 + Math.min(n, 40) / 100;
      host.dataset.answerKey = pinKey;
      host.dataset.answerIndex = String(pinIndex);
      this.wells.set(pinKey, { el: host, pin: null, answer: true });
    }
    const time = row.createSpan({ cls: 'aic-msgrow__time' });
    const paintTime = (): void => {
      time.setText(relativeTime(at, Date.now()));
      if (at > 0) setTooltip(time, fullTime(at));
    };
    paintTime();
    // The time is said as people say it, so it is said again each time the row is about to show.
    for (const ev of ['mouseenter', 'focusin', 'touchstart']) (user ? host : row).addEventListener(ev, paintTime, { passive: true });
    if (!user) host.addEventListener('mouseenter', paintTime, { passive: true });
    const button = (icon: string, label: string, run: () => void, id: string): HTMLButtonElement => {
      const btn = row.createEl('button', { cls: 'aic-msgrow__btn', type: 'button' });
      btn.dataset.action = id;
      setIcon(btn, icon);
      btn.setAttr('aria-label', label);
      setTooltip(btn, label);
      btn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        run();
      });
      return btn;
    };
    const primary = actions.filter((a) => a.section === 'primary');
    const more = actions.filter((a) => a.section === 'more');
    const pinAfter = user ? 'edit-resend' : 'copy';
    let pinned = false;
    const addPin = (): void => {
      if (pinned || pinKey === null || !this.callbacks.onTogglePin || !Number.isFinite(pinIndex)) return;
      pinned = true;
      const key = pinKey;
      const label = user ? 'Pin this message' : 'Pin this answer';
      const pin = button('pin', label, () => this.callbacks.onTogglePin?.(key, target.text, pinIndex), 'pin');
      pin.addClass('aic-msgrow__pin');
      const entry = this.wells.get(key);
      if (entry) entry.pin = pin;
    };
    for (const action of primary) {
      button(action.icon, action.label, () => void action.run(), action.id);
      if (action.id === pinAfter) addPin();
    }
    addPin();
    if (more.length > 0) {
      const btn = button('ellipsis', 'More actions', () => {}, 'more');
      btn.setAttr('aria-haspopup', 'menu');
      btn.addEventListener('click', (ev) => {
        const menu = new Menu();
        for (const action of more) {
          menu.addItem((item) => item.setTitle(action.label).setIcon(action.icon).onClick(() => void action.run()));
        }
        const dom = (menu as unknown as { dom?: HTMLElement }).dom;
        if (dom) dom.addClass('aic-menu');
        menu.showAtMouseEvent(ev);
      });
    }
    // The person's time comes first, read from the right; an answer's last, read from the left.
    if (!user) row.appendChild(time);
    // On a phone a tap shows the row (a tap is not a hover there); a second tap, or a tap elsewhere, hides it.
    const bubble = user ? host.querySelector<HTMLElement>('.aic-user-text') ?? host : host;
    bubble.addEventListener('click', (ev) => {
      if (!host.ownerDocument.defaultView?.matchMedia?.('(hover: none)').matches) return;
      if ((ev.target as Element | null)?.closest?.('a, button')) return;
      const show = !row.hasClass('is-shown');
      for (const r of Array.from(this.column.querySelectorAll('.aic-msgrow.is-shown'))) r.removeClass('is-shown');
      row.toggleClass('is-shown', show);
      if (show) paintTime();
    });
  }

  /** Find quoted words in the answers before `well` and light them up briefly; the answer scrolls into view. */
  private showQuoted(quote: string, well: HTMLElement): void {
    const answers = Array.from(this.column.querySelectorAll<HTMLElement>('.aic-assistant'));
    const before = answers.filter((a) => a.compareDocumentPosition(well) & Node.DOCUMENT_POSITION_FOLLOWING).reverse();
    for (const answer of [...before, ...answers.filter((a) => !before.includes(a))]) {
      const doc = answer.ownerDocument;
      const walker = doc.createTreeWalker(answer, NodeFilter.SHOW_TEXT, {
        acceptNode: (n) => (n.parentElement?.closest('.aic-msgrow, button') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
      });
      const nodes: Text[] = [];
      for (let n = walker.nextNode(); n; n = walker.nextNode()) nodes.push(n as Text);
      const hit = locateQuote(nodes.map((n) => n.data), quote);
      if (!hit) continue;
      const range = doc.createRange();
      range.setStart(nodes[hit.start.node]!, hit.start.offset);
      range.setEnd(nodes[hit.end.node]!, hit.end.offset);
      const anchor = range.startContainer.parentElement ?? answer;
      anchor.scrollIntoView({ behavior: 'smooth', block: 'center' });
      this.lightRange(range, answer);
      return;
    }
    // Not found (the answer is no longer in the column): the quote line says so by doing nothing loud.
  }

  /** A short neutral highlight on a range of an answer: the CSS Highlight API where there is one, else the answer flashes. */
  private lightRange(range: Range, answer: HTMLElement): void {
    const win = answer.ownerDocument.defaultView as (Window & { CSS?: { highlights?: Map<string, unknown> }; Highlight?: new (r: Range) => unknown }) | null;
    const highlights = win?.CSS?.highlights;
    const Highlight = win?.Highlight;
    if (highlights && Highlight) {
      highlights.set('aic-quoted', new Highlight(range));
      window.setTimeout(() => highlights.delete('aic-quoted'), 2400);
      return;
    }
    answer.addClass('is-flash');
    window.setTimeout(() => answer.removeClass('is-flash'), 900);
  }

  /** A replay draws a stored message with its stored time; null goes back to now. `replay` says a replay is drawing,
   *  so a message stored without a time gets no made-up one (1.8.0-test.15: its rows showed "0 ms"). */
  setClock(at: number | null, replay = false): void {
    // A replay is over: the side thread it ended on is answered (a replay has no turn end to say so).
    if (!replay && this.replaying && this.threadIn) {
      this.sealActivity('done', null);
      this.endThread('answered');
    }
    this.clock = at;
    this.replaying = replay;
  }

  /** The time an event happened: its own stored time, else the replay's clock, else now live; NaN in a replay that
   *  stored none (the row then shows no time rather than a wrong one). */
  private eventTime(event?: { at?: unknown; seen?: unknown }): number {
    /* Live, a row is timed by when its call and result arrive here (Codex stamps a command with its own few
       milliseconds, which reads like the old "0 ms"); on a replay the stored time is all there is. `seen` is when the
       event reached the plugin (1.8.0-test.21, ICOR-68): a helper's work drawn again when its view opens is timed by
       when its steps really came, not by the moment it is drawn (that drew every row "0MS"). */
    const at = typeof event?.at === 'number' && Number.isFinite(event.at) ? event.at : null;
    const seen = typeof event?.seen === 'number' && Number.isFinite(event.seen) ? event.seen : null;
    if (this.replaying && at !== null) return at;
    if (seen !== null) return seen;
    // Live, every event the session hands over has `seen`; one with only a stored time is history drawn again (a
    // helper read back, opened in its view), and its stored time is its real one.
    if (at !== null) return at;
    if (this.clock !== null) return this.clock;
    return this.replaying ? Number.NaN : Date.now();
  }

  /** The keys of the answers the column drew, for the view to paint their pinned state. */
  answerKeys(): string[] {
    return [...this.wells.entries()].filter(([, w]) => w.answer).map(([k]) => k);
  }

  /** The words selected in an answer, quoted now (the keyboard command). True when there were some. */
  /** A whole message quoted from its menu: the reply box opens at it. False where there is no bar (nothing opened). */
  replyTo(quote: string, at: HTMLElement): boolean {
    if (!this.quoteBar || !at.isConnected) return false;
    this.quoteBar.replyTo(quote, at);
    return true;
  }

  quoteSelection(): boolean {
    return this.quoteBar?.quoteSelection() ?? false;
  }

  /** Whether words in one of this column's answers are selected. */
  hasQuotableSelection(): boolean {
    return this.quoteBar?.hasSelection() ?? false;
  }

  /* ON A PHONE, A MESSAGE'S ACTIONS ARE A LONG PRESS AWAY, and they say what
     they do. The floating icon row showed on every tap (a tap is a hover on a
     touch screen), covered the words, and four bare icons meant nothing (an
     iPhone, 2026-12-02). Held for half a second, a message opens Obsidian's own
     menu with every action named; the row stays for a pointer that hovers. */
  private holdForMenu(host: HTMLElement, actions: BoundAction[], target: ActionTarget): void {
    host.dataset.holdActions = '1';
    // Quote and reply and Select text first, as on any phone; then the message's own actions, by name.
    const own: BoundAction[] = [];
    if (this.callbacks.onReply) {
      own.push({ id: 'quote-reply', icon: 'reply', label: 'Quote and reply', section: 'primary', run: () => this.callbacks.onReply?.(target.text, target.el) });
      actions = actions.filter((a) => a.id !== 'quote-reply');
    }
    own.push({
      id: 'select-text', icon: 'text-select', label: 'Select text', section: 'primary',
      run: () => {
        const words = host.querySelector<HTMLElement>('.aic-user-text') ?? host;
        window.getSelection()?.selectAllChildren(words);
      },
    });
    (host as HTMLElement & { aicActions?: BoundAction[] }).aicActions = [...own, ...actions];
    if (host.dataset.holdWired) return;
    host.dataset.holdWired = '1';
    let timer: number | null = null;
    let start: { x: number; y: number } | null = null;
    const cancel = (): void => {
      if (timer !== null) window.clearTimeout(timer);
      timer = null;
    };
    host.addEventListener('touchstart', (ev: TouchEvent) => {
      const touch = ev.touches[0];
      if (!touch || ev.touches.length > 1) return cancel();
      // A link keeps its own tap and hold.
      if ((ev.target as Element | null)?.closest?.('a')) return;
      start = { x: touch.clientX, y: touch.clientY };
      cancel();
      timer = window.setTimeout(() => {
        timer = null;
        const list = (host as HTMLElement & { aicActions?: BoundAction[] }).aicActions ?? [];
        if (!start || list.length === 0) return;
        const menu = new Menu();
        list.forEach((action, n) => {
          // A rule after Reply and Select text, between talking about the message and acting on it.
          if (n > 0 && list[n - 1]!.id === 'select-text') menu.addSeparator();
          menu.addItem((item) => item.setTitle(action.label).setIcon(action.icon).onClick(() => void action.run()));
        });
        const dom = (menu as unknown as { dom?: HTMLElement }).dom;
        if (dom) dom.addClass('aic-menu');
        window.getSelection()?.removeAllRanges();
        menu.showAtPosition({ x: start.x, y: start.y });
      }, 500);
    }, { passive: true });
    host.addEventListener('touchmove', (ev: TouchEvent) => {
      const touch = ev.touches[0];
      if (start && touch && Math.hypot(touch.clientX - start.x, touch.clientY - start.y) > 10) cancel();
    }, { passive: true });
    host.addEventListener('touchend', cancel);
    host.addEventListener('touchcancel', cancel);
  }

  /** Every block in the column, in order. "Edit and resend" repaints from a clean slate. */
  reset(): void {
    this.commentRows.length = 0;
    this.threadIn = null;
    this.pendingThreads.clear();
    for (const live of this.live.values()) live.closed = true;
    this.live.clear();
    this.dropFaces();
    this.column.empty();
    this.blocks.clear();
    this.blockText.clear();
    this.tools.clear();
    this.wells.clear();
    this.answerRows.clear();
    this.lastWellKey = null;
    this.answersSinceWell = 0;
    this.group = null;
    this.turnBlock = null;
    this.approvalCards.clear();
    this.stepsCard = null;
    if (this.working?.clockTimer) window.clearInterval(this.working.clockTimer);
    this.working = null;
    this.emptyEl = null;
    this.thinkingText = '';
    this.thinkingOpen = false;
  }

  /* ------------------------------------------------- the working indicator */

  /**
   * Show it, or relabel the one already up.
   *
   * The label is a FACT about what is happening and not a mood: "thinking"
   * while reasoning tokens are arriving, "writing" while a reply is being held
   * back. It is always the last thing in the column, because it is the only
   * element that describes the present.
   */
  private showWorking(label: string, subject: string | null = null, detail = ''): void {
    this.clearEmptyState();
    if (this.working && !this.working.el.isConnected) this.hideWorking();
    if (!this.working) {
      // The live line lives at the foot of the turn's activity block (1.8.0-test.18).
      const el = this.ensureActivity().body.createDiv({ cls: 'aic-thinking' });
      const head = el.createDiv({ cls: 'aic-thinking-head' });
      /* The bot itself, thinking or working: its own face and its own
         animations. ONE FACE PER ANSWER (1.8.0-test.2): the row comes and goes
         as text and tools arrive, and each time it used to make a new face, so
         the face began again many times a second. The face now outlives the
         row for the whole turn: the row takes the same face back. */
      let face: StreamFace | null = null;
      if (this.callbacks.face) {
        if (!this.turnFace) {
          const wrap = winOf(this.column).createSpan({ cls: 'aic-thinking-face' });
          const made = this.callbacks.face(wrap, WORKING_FACE, workingFaceState(label), false);
          if (made) this.turnFace = { wrap, face: made, shown: workingFaceState(label), at: performance.now(), want: null, timer: null, subject: null, wantSubject: null };
        }
        if (this.turnFace) {
          head.appendChild(this.turnFace.wrap);
          face = this.turnFace.face;
          el.addClass('has-face');
        }
      }
      const labelEl = head.createSpan({ cls: 'aic-thinking-label' });
      const dots = head.createSpan({ cls: 'aic-thinking-dots' });
      for (let i = 0; i < 3; i += 1) dots.createSpan({ cls: 'aic-thinking-dot', text: '.' });
      const clockEl = head.createSpan({ cls: 'aic-thinking-clock' });
      const body = el.createDiv({ cls: 'aic-thinking-body' });
      const toggle = (): void => {
        if (!this.readableText().trim()) return;
        this.thinkingOpen = !this.thinkingOpen;
        this.paintWorking();
      };
      head.addEventListener('click', toggle);
      head.addEventListener('keydown', (ev: KeyboardEvent) => {
        if (ev.key !== 'Enter' && ev.key !== ' ') return;
        ev.preventDefault();
        toggle();
      });
      this.working = { el, head, labelEl, clockEl, clockTimer: null, detail, body, label, face, subject: null };
      // The clock is the turn's (the block's start), so it keeps counting across the row's relabels.
      if (!this.replaying) {
        const win = el.ownerDocument.defaultView ?? window;
        this.working.clockTimer = win.setInterval(() => this.paintClock(), 1000);
      }
      this.paintClock();
    }
    if (detail || label !== this.working.label) this.working.detail = detail;
    /* The face thinks while reasoning arrives, works on anything else, and while
       a tool runs it morphs into the shape of that work (1.8.0-test.7). */
    if (this.working.label !== label || this.working.subject !== subject) this.faceTo(workingFaceState(label), subject);
    this.working.label = label;
    this.working.subject = subject;
    /* Always the LAST child. A tool call that lands while the indicator is up
       would otherwise append below it, leaving "thinking..." floating above
       work that has visibly moved on.

       Guarded, because this runs on every delta: reparenting an element that is
       already last is a layout invalidation per token for no change on screen. */
    this.keepWorkingLast();
    this.paintWorking();
  }

  /** Change the row's word when it is up; a turn that has no row gets none. */
  private relabelWorking(label: string): void {
    if (this.working) this.showWorking(label);
  }

  /* THE ROW STAYS LAST WITHOUT MOVING (1.8.0-test.7). It used to be re-appended
     (taken out and put back) each time something landed below it, and removed
     and re-made by tools and text, so the face began again and the column
     jumped. Now what landed below it is moved above it instead: those nodes
     are new and not painted yet, and the row itself is never detached. */
  private keepWorkingLast(): void {
    const w = this.working;
    const parent = w?.el.parentElement;
    if (!w || !parent) return;
    let next = w.el.nextSibling;
    while (next) {
      const after = next.nextSibling;
      parent.insertBefore(next, w.el);
      next = after;
    }
  }

  /** The live line's clock: since the turn's block began. */
  private paintClock(): void {
    const w = this.working;
    if (!w) return;
    const since = this.turnBlock?.startedAt ?? null;
    const text = since !== null && !this.replaying ? liveClock(Date.now() - since) : '';
    if (w.clockEl.getText() !== text) w.clockEl.setText(text);
    w.clockEl.toggleClass('is-empty', !text);
  }

  /* ------------------------------------------------- the activity block (1.8.0-test.18) */

  private ensureActivity(): TurnBlock {
    if (this.turnBlock && this.turnBlock.el.isConnected && this.column.contains(this.turnBlock.el)) return this.turnBlock;
    this.clearEmptyState();
    const el = this.host.createDiv({ cls: 'aic-activity is-live' });
    const head = el.createDiv({ cls: 'aic-activity-head' });
    const chevron = head.createSpan({ cls: 'aic-activity-chevron' });
    setIcon(chevron, 'chevron-right');
    const line = head.createSpan({ cls: 'aic-activity-line' });
    const body = el.createDiv({ cls: 'aic-activity-body' });
    const block: TurnBlock = { el, head, line, body, startedAt: this.eventTime(), open: false, steps: null };
    const toggle = (): void => {
      if (!el.hasClass('is-sealed')) return;
      block.open = !block.open;
      this.paintBlock(block);
    };
    head.addEventListener('click', toggle);
    head.addEventListener('keydown', (ev: KeyboardEvent) => {
      if (ev.key !== 'Enter' && ev.key !== ' ') return;
      ev.preventDefault();
      toggle();
    });
    this.turnBlock = block;
    return block;
  }

  private paintBlock(block: TurnBlock): void {
    const sealed = block.el.hasClass('is-sealed');
    block.el.toggleClass('is-open', sealed && block.open);
    if (sealed) {
      block.head.setAttr('role', 'button');
      block.head.setAttr('tabindex', '0');
      block.head.setAttr('aria-expanded', block.open ? 'true' : 'false');
      block.head.setAttr('aria-label', `${block.open ? 'Fold' : 'Show'} what the bot did: ${block.line.getText()}`);
    }
  }

  /** The view's Stop (button, Escape, a queued message sent now): the turn's end will say the person stopped it. */
  markStopRequested(): void {
    if (this.turnBlock) this.stopRequested = true;
  }

  /** The turn is over: its block folds to one line, or goes when the turn did nothing but answer. */
  private sealActivity(how: 'done' | 'stopped' | 'failed', durationMs: number | null): void {
    this.stopRequested = false;
    this.stepNow = '';
    const block = this.turnBlock;
    this.turnBlock = null;
    this.group = null;
    if (!block || block.el.hasClass('is-sealed')) return;
    if (this.working && block.el.contains(this.working.el)) this.hideWorking();
    const rows = [...this.tools.values()].filter((r) => block.el.contains(r.el));
    if (!block.body.hasChildNodes()) {
      block.el.remove();
      // A stopped or failed turn that did nothing still says so, quietly, where it stopped.
      if (how === 'done') return;
      this.host.appendChild(block.el);
    }
    // Live, from the block's start; a helper's work drawn again opens its block when drawn, so its steps' own span counts.
    let took = durationMs ?? (this.replaying ? spanOf(rows) : Math.max(0, this.eventTime() - block.startedAt, spanOf(rows) ?? 0));
    // A replayed turn's span can hold a wait (a key pasted hours later): past 15 minutes it is no work time, so none is said.
    if (this.replaying && durationMs === null && took !== null && took > 15 * 60000) took = null;
    // What it did: a step that was denied or failed did not happen (a denied write is no edit).
    const { sentence } = activitySummary(rows.filter((r) => r.status !== 'failed').map((r) => ({ name: r.name, target: r.target, status: r.status, startedAt: r.startedAt, endedAt: r.finishedAt })));
    block.line.setText(turnLine({ how, durationMs: took, did: didClause(sentence), steps: block.steps }));
    block.el.removeClass('is-live');
    block.el.addClass('is-sealed', `is-${how}`);
    block.el.toggleClass('is-empty', !block.body.hasChildNodes());
    block.open = false;
    this.paintBlock(block);
  }

  /**
   * BACK IN A TAB (1.8.0-test.9, feedback: a session swapped back to mid-turn showed a bare "thinking" with no face). The
   * working row is put back exactly as live: a turn at work has its row with the answering face, in its state and
   * its shape, in the loop again (a face that left the loop while out of the page is woken); a row that lost its
   * face gets it back; a turn that ended while no tab showed it leaves no row behind.
   */
  resyncWorking(busy: boolean): void {
    if (!busy) {
      this.hideWorking();
      this.dropTurnFace();
      return;
    }
    const w = this.working;
    if (!w) {
      this.showWorking('working');
      return;
    }
    const f = this.turnFace;
    if (this.callbacks.face && (!f || !w.el.contains(f.wrap))) {
      const { label, subject } = w;
      w.el.remove();
      this.working = null;
      this.dropTurnFace();
      this.showWorking(label, subject);
      if (this.turnFace) this.turnFace.face.setSubject?.(subject);
      return;
    }
    if (f) {
      f.face.setState(f.shown);
      f.face.setSubject?.(f.subject);
    }
    this.keepWorkingLast();
  }

  /** A task of this chat still runs in the background (a command, a helper): its notice will wake the bot again. */
  hasBackgroundWork(): boolean {
    for (const row of this.tools.values()) if (row.background && row.status === 'running') return true;
    return false;
  }

  /** The working element now in the column, or null: for the tests and the view. */
  workingElement(): HTMLElement | null {
    return this.working?.el ?? null;
  }

  private hideWorking(): void {
    // The row goes; its face stays with the turn (dropTurnFace), so the next row takes it back as it is.
    if (this.working?.clockTimer) (this.working.el.ownerDocument.defaultView ?? window).clearInterval(this.working.clockTimer);
    this.working?.el.remove();
    this.working = null;
  }

  /* WHAT THE BOX CAN ACTUALLY SHOW, and it is not always the reasoning.
   *
   * Measured against the real CLI on 2026-08-31, on claude-opus-5 at high
   * effort: a thinking block starts, two `thinking_delta` frames arrive, and
   * both carry `thinking: ""`. The finished block is `{thinking: "", signature:
   * "CAISqAIK..."}` - the reasoning is ENCRYPTED by the provider and the plugin
   * is never sent the words. A disclosure wired only to that text would be a
   * control that opens onto nothing, every time, on the default model.
   *
   * So the box opens only when there is reasoning to read. */
  private readableText(): string {
    return this.thinkingText.trim() ? this.thinkingText : '';
  }

  /** Repaint label, disclosure state and body. Cheap enough for every delta. */
  private paintWorking(): void {
    const w = this.working;
    if (!w) return;
    // Also on the per-delta path, so it only writes when the word changed.
    // Between tools the plain word gives way to the step at work, as the bot named it (1.8.0-test.18).
    const words = w.label === 'working' && !w.detail && this.stepNow ? this.stepNow : nowWords(w.label, w.detail);
    if (w.labelEl.getText() !== words) w.labelEl.setText(words);
    // The bare word, for the tests and for whoever reads the row's state (1.8.0-test.18).
    w.labelEl.dataset.word = w.label;
    const text = this.readableText();
    const readable = text.trim().length > 0;
    /* THE CONTROL EXISTS ONLY WHEN THERE IS SOMETHING TO OPEN. A row that
       announces itself as a button and reveals nothing is the same empty
       promise as an expand affordance on a row that is not cut - and this
       plugin already refuses that one, by measurement, for tool rows. */
    w.el.toggleClass('is-readable', readable);
    if (readable) {
      w.head.setAttr('role', 'button');
      w.head.setAttr('tabindex', '0');
      w.head.setAttr('aria-expanded', this.thinkingOpen ? 'true' : 'false');
      w.head.setAttr(
        'aria-label',
        this.thinkingOpen ? 'Hide the reasoning' : 'Show the reasoning',
      );
    } else {
      w.head.removeAttribute('role');
      w.head.removeAttribute('tabindex');
      w.head.removeAttribute('aria-expanded');
      w.head.removeAttribute('aria-label');
    }
    const open = readable && this.thinkingOpen;
    w.el.toggleClass('is-open', open);
    if (open) {
      w.body.setText(text);
      /* The newest reasoning is the part worth reading, and it is at the
         bottom. An open box that stayed scrolled to the top would show the
         oldest paragraph for the whole turn. */
      w.body.scrollTop = w.body.scrollHeight;
    } else {
      w.body.empty();
    }
  }

  private appendThinking(text: string): void {
    if (!text) return;
    this.thinkingText += text;
    this.showWorking(this.working?.label ?? 'thinking', this.working?.subject ?? null);
  }

  /** The provider's own finished block, which supersedes the deltas it sent. */
  private setThinking(text: string): void {
    if (text.trim().length >= this.thinkingText.trim().length) this.thinkingText = text;
    if (this.working) this.paintWorking();
  }

  /**
   * Move this turn's reasoning out of the live box and into the transcript.
   *
   * The record is the same collapsed fold it always was, so a finished
   * conversation reads the same as before; what changed is that the text was
   * also readable WHILE it was being produced. Idempotent by clearing the
   * buffer, because both `text-final` and `turn-end` call it on a normal turn.
   */
  private commitThinking(): void {
    const text = this.thinkingText;
    this.thinkingText = '';
    this.thinkingOpen = false;
    if (!text.trim()) return;
    // Into the turn's activity block when there is one (1.8.0-test.18): the reasoning folds with the work.
    const host = this.turnBlock?.el.isConnected ? this.turnBlock.body : this.host;
    const details = host.createEl('details', { cls: 'aic-fold' });
    const summary = details.createEl('summary', { cls: 'aic-fold-summary' });
    summary.createSpan({ cls: 'aic-kicker', text: 'THINKING' });
    details.createDiv({ cls: 'aic-fold-body', text });
  }

  /* THE BOT'S STEP LIST (1.8.0-test.9, feedback: "as Claude Desktop does"). One card per turn, drawn where the list was
   * first written and changed in place: done steps ticked and quiet, the step at work bright with a ring that draws
   * itself (INKLINE: never a spinner for known work), the ones to come in a dashed circle. Under it, the step at work
   * in its own words, the live line. It is outside the tool groups, so simple mode keeps it: it is the plain-words
   * summary of the work. */
  private stepsCard: HTMLElement | null = null;
  /** The step at work in its own words ("Reading each project note"), for the live line between tools (1.8.0-test.18). */
  private stepNow = '';

  private paintSteps(steps: readonly StepItem[]): void {
    this.clearEmptyState();
    // In this column (not "in the page": a chat swapped out of its tab is out of the page and keeps its card).
    if (!this.stepsCard || !this.column.contains(this.stepsCard)) {
      // The step list heads the turn's activity block (1.8.0-test.18): the plan first, the work under it.
      const block = this.ensureActivity();
      this.stepsCard = block.body.createDiv({ cls: 'aic-steps' });
      block.body.prepend(this.stepsCard);
      this.stepsCard.setAttr('role', 'group');
    }
    const card = this.stepsCard;
    card.empty();
    const done = steps.filter((x) => x.status === 'done').length;
    if (this.turnBlock && this.turnBlock.el.contains(card)) {
      this.turnBlock.steps = { done, total: steps.length };
      this.turnBlock.el.addClass('has-steps');
    }
    card.setAttr('aria-label', `Steps, ${done} of ${steps.length} done`);
    const head = card.createDiv({ cls: 'aic-steps-head' });
    head.createSpan({ cls: 'aic-steps-title', text: 'Steps' });
    head.createSpan({ cls: 'aic-steps-count', text: `${done} of ${steps.length}` });
    const list = card.createEl('ol', { cls: 'aic-steps-list' });
    for (const step of steps) {
      const li = list.createEl('li', { cls: `aic-step is-${step.status}` });
      const mark = li.createSpan({ cls: 'aic-step-mark' });
      mark.setAttr('aria-hidden', 'true');
      // State by shape (INKLINERL ik-status): an open circle, a half for the step at work, a filled tick when done.
      statusGlyph(mark, step.status === 'done' ? 'done' : step.status === 'active' ? 'started' : 'open');
      li.createSpan({ cls: 'aic-step-text', text: step.text });
      li.setAttr('aria-label', `${step.text}, ${step.status === 'done' ? 'done' : step.status === 'active' ? 'at work' : 'to come'}`);
    }
    const now = steps.find((x) => x.status === 'active');
    this.stepNow = now?.active || now?.text || '';
    if (this.working) this.paintWorking();
    if (now) {
      const line = card.createDiv({ cls: 'aic-steps-live' });
      line.setAttr('aria-live', 'polite');
      line.setText(now.active);
    }
  }

  private appendCompactBoundary(): void {
    this.closeToolGroup();
    const el = this.column.createDiv({ cls: 'aic-boundary' });
    kicker(el, 'CONTEXT COMPACTED');
  }

  private appendError(message: string): void {
    this.closeToolGroup();
    const el = this.host.createDiv({ cls: 'aic-error' });
    el.createSpan({ cls: 'aic-error-glyph', text: '×' });
    el.createSpan({ cls: 'aic-error-text', text: message });
  }

  /* ---------------------------------------------------------------- tools */

  private ensureGroup(): ToolGroup {
    if (this.group) return this.group;
    this.clearEmptyState();
    const el = this.ensureActivity().body.createDiv({ cls: 'aic-toolgroup' });
    const summary = el.createDiv({ cls: 'aic-tool-summary' });
    summary.setAttr('role', 'button');
    summary.setAttr('tabindex', '0');
    const chevron = summary.createSpan({ cls: 'aic-chevron' });
    setIcon(chevron, 'chevron-right');
    const summaryGutter = summary.createSpan({ cls: 'aic-tool-summary-gutter' });
    const summaryLabel = summary.createSpan({ cls: 'aic-tool-summary-label' });
    const rowsEl = el.createDiv({ cls: 'aic-tool-rows' });
    const group: ToolGroup = {
      el,
      summary,
      summaryLabel,
      summaryGutter,
      rowsEl,
      rows: [],
      // Folded by default (1.8.0-test.18): one quiet line, the rows a click away.
      expanded: false,
      forcedOpen: false,
    };
    const toggle = (): void => {
      group.expanded = !group.expanded;
      this.paintGroup(group);
    };
    summary.addEventListener('click', toggle);
    summary.addEventListener('keydown', (ev: KeyboardEvent) => {
      if (ev.key === 'Enter' || ev.key === ' ') {
        ev.preventDefault();
        toggle();
      }
    });
    this.group = group;
    return group;
  }

  /* ONE GROUP PER TURN (1.8.0-test.18): the turn's rows gather in its activity block, so text, a question or a card
     between them no longer starts a new group. A new turn (sealActivity) does. */
  private closeToolGroup(): void {
    if (this.group && !this.group.el.isConnected) this.group = null;
  }

  private upsertTool(toolUseId: string, name: string, target: string, purpose: string): ToolRow {
    const existing = this.tools.get(toolUseId);
    if (existing) {
      // A result names its row with the placeholder name and no argument;
      // only a real call is allowed to overwrite what the row already knows.
      if (name !== 'tool') {
        existing.name = name;
        if (target) existing.target = target;
        if (purpose) existing.purpose = purpose;
        this.paintHead(existing);
      }
      return existing;
    }
    const group = this.ensureGroup();
    const el = group.rowsEl.createDiv({ cls: 'aic-tool' });
    const gutter = el.createSpan({ cls: 'aic-tool-gutter' });
    const main = el.createSpan({ cls: 'aic-tool-main' });
    const iconEl = main.createSpan({ cls: 'aic-tool-icon' });
    const purposeEl = main.createSpan({ cls: 'aic-tool-purpose' });
    const rightEl = el.createSpan({ cls: 'aic-tool-right' });
    const bodyEl = el.createDiv({ cls: 'aic-tool-body' });
    const row: ToolRow = {
      el,
      gutter,
      iconEl,
      purposeEl,
      rightEl,
      bodyEl,
      name,
      purpose,
      target,
      output: '',
      background: false,
      summary: '',
      status: 'running',
      startedAt: this.eventTime(),
      finishedAt: null,
      group,
      expanded: false,
    };
    group.rows.push(row);
    this.tools.set(toolUseId, row);
    this.paintHead(row);
    this.wireExpand(row);
    this.paintGroup(group);
    this.paintExpand(row);
    return row;
  }

  /* THE ROW SAYS WHAT WAS DONE, and opens onto how.
   *
   * The closed row is an icon for the tool family and one sentence: "Read 02
   * Inner World/Contacts/People/maren-okafor.md", "Ran Open the demo note in
   * Obsidian". It used to be the tool's NAME in a kicker and the raw argument
   * beside it, which for Bash is the shell command - every row in a session
   * began with the same cd and the part that differed was the part the pane
   * cut off, so a reader learned what the agent typed and never what it meant.
   *
   * The WHOLE ROW is the control. The right cell carries the duration, the
   * verdict mark, and a chevron that exists only when there is a body to open:
   * a row that carried no argument and produced no output has nothing behind
   * it, and an affordance with nothing behind it is the same shape as a guard
   * that cannot fail. Opened, the body shows the command (or the input) and
   * the result, wrapping rather than scrolling sideways: a horizontal scrollbar
   * inside a chat row hides the end of the string behind a gesture. */
  private paintHead(row: ToolRow): void {
    row.face?.destroy();
    row.face = null;
    row.iconEl.empty();
    row.iconEl.removeClass('has-face');
    // A subagent the bot sent: the bot's own face stands where the robot icon stood, as an icon (still, at an icon's size).
    if ((row.name === 'Task' || row.name === 'Agent' || row.helper) && this.callbacks.face) {
      row.face = this.callbacks.face(row.iconEl, ROW_FACE, 'idle', true);
      if (row.face) row.iconEl.addClass('has-face');
    }
    /* A CONNECTED APP'S TOOL WEARS THAT APP (1.8.0-test.7): its logo where the
       wrench stood, and "Asana · Get task" for "Used Claude ai asana (get task)",
       on a live row and on one replayed from a transcript stored before. */
    const app = row.face ? null : mcpToolParts(row.name);
    row.iconEl.removeClass('aic-app-logo', 'is-server', 'is-bundled', 'is-letter');
    if (app && !app.builtIn) {
      paintAppLogo(row.iconEl, app.app, app.logoKey, this.callbacks.toolLogo?.(app.server) ?? null);
      row.iconEl.setAttr('aria-label', app.app);
    } else if (!row.face) {
      setIcon(row.iconEl, toolIcon(row.name));
    }
    const words = this.rowWords(row);
    row.purposeEl.setText(words);
    setTooltip(row.purposeEl, words);
  }

  /** What a closed row says: a connector's tool as "App · Tool" unless its purpose says more than the generic words. */
  private rowWords(row: ToolRow): string {
    const label = connectorToolLabel(row.name);
    if (label && (!row.purpose || /^Used /.test(row.purpose))) return label;
    return row.purpose || row.name;
  }

  private wireExpand(row: ToolRow): void {
    const toggle = (): void => {
      if (!this.hasBody(row)) return;
      row.expanded = !row.expanded;
      this.paintExpand(row);
    };
    row.el.addEventListener('click', (ev: MouseEvent) => {
      // A row carries approval buttons in its right cell. A click that landed
      // on one of those is an answer to a permission prompt, not a request to
      // read the command, and swallowing it would open the row instead. A
      // click INSIDE the opened body is a reader selecting text, not a toggle.
      const target = ev.target as HTMLElement | null;
      if (target?.closest('button')) return;
      if (target?.closest('.aic-tool-body')) return;
      toggle();
    });
    row.el.addEventListener('keydown', (ev: KeyboardEvent) => {
      if (ev.key !== 'Enter' && ev.key !== ' ') return;
      if ((ev.target as HTMLElement | null)?.closest('button')) return;
      ev.preventDefault();
      toggle();
    });
  }

  /** A row opens when it has something to show: a raw argument, or a result. */
  private hasBody(row: ToolRow): boolean {
    return row.target !== '' || row.output !== '' || row.summary !== '';
  }

  private paintExpand(row: ToolRow): void {
    const openable = this.hasBody(row);
    if (!openable) row.expanded = false;
    row.el.toggleClass('is-expandable', openable);
    row.el.toggleClass('is-expanded', openable && row.expanded);
    if (!openable) {
      row.el.removeAttribute('role');
      row.el.removeAttribute('tabindex');
      row.el.removeAttribute('aria-expanded');
      row.el.removeAttribute('aria-label');
      row.bodyEl.empty();
      return;
    }
    row.el.setAttr('role', 'button');
    row.el.setAttr('tabindex', '0');
    row.el.setAttr('aria-expanded', row.expanded ? 'true' : 'false');
    /* An explicit name, because a role="button" takes its name from its own
       contents and the contents are the purpose sentence plus a duration. The
       NAME says what the control does. */
    const what = row.purpose || row.name;
    row.el.setAttr('aria-label', row.expanded ? `Collapse ${what}` : `Show what happened: ${what}`);
    this.paintBody(row);
  }

  /* The body is BUILT when the row opens and emptied when it closes. A closed
     row that kept a 4000-character result in the DOM would be paying layout
     for text nobody can see, on every row, for the whole conversation. */
  private paintBody(row: ToolRow): void {
    row.bodyEl.empty();
    if (!row.expanded) return;
    if (row.target) {
      kicker(row.bodyEl, row.name === 'Bash' ? 'COMMAND' : 'INPUT', 'aic-tool-body-kicker');
      row.bodyEl.createEl('pre', { cls: 'aic-tool-target', text: row.target });
    }
    /* A background task has two results: what the CLI said when it STARTED
       the task, and what it said when the task ENDED. Both are shown, under
       their own words, because the first alone reads as the whole story. */
    if (row.output) {
      kicker(row.bodyEl, row.summary ? 'STARTED' : 'RESULT', 'aic-tool-body-kicker');
      row.bodyEl.createEl('pre', { cls: 'aic-tool-body-pre', text: row.output });
      /* MEASURED, not estimated. A line count is a fact about the text on
         screen; a token figure would be a guess wearing a number's clothes. */
      const lines = row.output.split('\n').length;
      row.bodyEl.createDiv({ cls: 'aic-tool-lines', text: `${lines} ${lines === 1 ? 'line' : 'lines'}` });
    }
    if (row.summary) {
      kicker(row.bodyEl, row.status === 'running' ? 'PROGRESS' : 'RESULT', 'aic-tool-body-kicker');
      row.bodyEl.createEl('pre', { cls: 'aic-tool-body-pre', text: row.summary });
    }
  }

  /**
   * Kept as the name the resize path used to call. Whether a row opens is a
   * property of its content now, so there is nothing to re-take on resize.
   */
  remeasureTools(): void {
    for (const row of this.tools.values()) this.paintExpand(row);
  }

  /* A STEP THAT FAILED IS NOT AN ALARM ONCE THE TURN GOT PAST IT (1.4.0, the
     release check's R2-17). Models try a step, it fails or is declined, and
     they go on another way; a red row under a good answer reads as something
     still wrong. When an answer follows, or the turn ends well, its failed steps turn quiet: the
     cross stays, in the faint ink, and the row says why on hover. */
  private quietRecoveredRows(): void {
    for (const [id, row] of this.tools) {
      if (row.status !== 'failed' || row.recovered) continue;
      row.recovered = true;
      setTooltip(row.el, 'This step did not work out, and the bot went on another way.');
      this.paintTool(id);
    }
  }

  private paintTool(toolUseId: string): void {
    const row = this.tools.get(toolUseId);
    if (!row) return;
    row.el.removeClass('is-running', 'is-done', 'is-failed', 'is-approval', 'is-recovered');
    row.el.toggleClass('is-background', row.background);
    row.gutter.empty();
    switch (row.status) {
      case 'running':
        row.el.addClass('is-running');
        dot(row.gutter, 'marker');
        break;
      case 'awaiting-approval':
        row.el.addClass('is-approval');
        dot(row.gutter, 'warning');
        break;
      case 'failed':
        row.el.addClass('is-failed');
        if (row.recovered) row.el.addClass('is-recovered');
        row.gutter.createSpan({ cls: 'aic-glyph-fail', text: '×' });
        break;
      case 'done':
      default:
        row.el.addClass('is-done');
        break;
    }
    this.paintRight(row);
    this.paintExpand(row);
    this.paintGroup(row.group);
  }

  /* The right cell, repainted whole: duration once finished, the verdict mark,
     then the disclosure chevron. The approval buttons are added by
     `renderApprovalControls` AFTER this, into the same cell, so a repaint
     never wipes a pending prompt: the awaiting state paints no mark and the
     buttons are the cell's whole content. */
  private paintRight(row: ToolRow): void {
    row.rightEl.empty();
    /* THE TIME IS REAL (1.8.0-test.21, ICOR-68). From its call to its result, counting up while it runs (the tick
       below moves it on in place), the final duration after; none when it is not known. A background step says what
       it is doing in words: "running · 2 min", and "in background", quiet and in lower case. */
    if (row.status !== 'awaiting-approval') {
      const words = stepTimeWords(row, Date.now());
      if (words) row.rightEl.createSpan({ cls: 'aic-tool-time', text: words });
    }
    // The word, not a colour: a row that outlives its turn says why while it runs; once over, its time and mark say it.
    if (row.background && row.status === 'running') row.rightEl.createSpan({ cls: 'aic-tool-bg', text: 'in background' });
    this.tickRows();
    // Over with its outcome not known: no mark, rather than a check that may not be true.
    if (row.status === 'done' && !row.unsure) {
      const mark = row.rightEl.createSpan({ cls: 'aic-tool-mark is-ok' });
      setIcon(mark, 'check');
      mark.setAttr('aria-label', 'done');
    } else if (row.status === 'failed') {
      row.rightEl.createSpan({ cls: 'aic-tool-mark is-fail aic-glyph-fail', text: '×' });
    }
    if (this.hasBody(row)) {
      const chevron = row.rightEl.createSpan({ cls: 'aic-chevron aic-tool-chevron' });
      setIcon(chevron, 'chevron-right');
    }
  }

  /* A RUNNING STEP'S TIME COUNTS UP (1.8.0-test.21, ICOR-68). One timer for the whole column, once a second, only
     while a step runs; it changes the time's text in place and nothing else, so nothing is redrawn and an opened row
     stays open. A popped-out window's own timer, so the count runs where the column is. */
  private tickRows(): void {
    // A tick set in a window that has since closed never fires: start again in the column's window.
    if (this.rowTick && !this.rowTick.win.closed) return;
    if (this.destroyed) return;
    let any = false;
    for (const row of this.tools.values()) if (row.status === 'running') { any = true; break; }
    if (!any) return;
    const win = this.column.ownerDocument.defaultView ?? window;
    const id = win.setTimeout(() => {
      this.rowTick = null;
      if (this.destroyed) return;
      const now = Date.now();
      for (const row of this.tools.values()) if (row.status === 'running') this.paintTime(row, now);
      this.tickRows();
    }, 1000);
    this.rowTick = { win, id };
  }

  /** A running row's time, moved on in place. */
  private paintTime(row: ToolRow, now: number): void {
    const words = stepTimeWords(row, now);
    let span = row.rightEl.querySelector<HTMLElement>('.aic-tool-time');
    if (!words) {
      span?.remove();
      return;
    }
    if (!span) {
      span = row.rightEl.createSpan({ cls: 'aic-tool-time' });
      row.rightEl.prepend(span);
    }
    if (span.textContent !== words) span.textContent = words;
  }

  private paintGroup(group: ToolGroup): void {
    const count = group.rows.length;
    const anyApproval = group.rows.some((r) => r.status === 'awaiting-approval');
    const anyRunning = group.rows.some((r) => r.status === 'running');
    const anyFailed = group.rows.some((r) => r.status === 'failed' && !r.recovered);
    // Always one line (1.8.0-test.18): the block folds the rows; the approval card, not the row, asks.
    const collapsible = count > 0 && !group.forcedOpen;
    void COLLAPSE_AFTER;
    group.el.toggleClass('has-summary', collapsible);
    // Simple mode keeps a group that asks for the person's OK (1.8.0-test.7).
    group.el.toggleClass('has-approval', anyApproval);
    const open = collapsible ? group.expanded && group.rows.length <= COLLAPSE_AFTER : true;
    // A group that is collapsible starts closed; a request for a human never
    // hides behind a chevron, which is what forcedOpen guarantees.
    const showRows = collapsible ? group.expanded : true;
    group.el.toggleClass('is-collapsed', collapsible && !showRows);
    group.summary.toggleClass('is-open', showRows);
    // No inline display: `.aic-toolgroup:not(.has-summary) .aic-tool-summary`
    // hides it in the stylesheet, so visibility has ONE driver - the class set
    // three lines up - instead of a class and an inline style that can split.
    /* THE SENTENCE, not the count. "Read 4 notes, edited 2, ran 3 commands
       · 41.0S" is measured off the rows themselves; the count rides beside it
       in the quiet mono voice so nothing the old label said is lost. A group
       whose rows the table cannot name falls back to the count alone. */
    // What was done (1.8.0-test.18): a step still waiting for an OK, or denied or failed, is not counted as done.
    const doneRows = group.rows.filter((r) => r.status !== 'awaiting-approval' && r.status !== 'failed');
    const { sentence, clauses } = activitySummary(doneRows.map((r) => ({
      name: r.name, target: r.target, status: r.status, startedAt: r.startedAt, endedAt: r.finishedAt,
    })));
    const waiting = group.rows.length - doneRows.length;
    const fallback = doneRows.length === 0 && waiting > 0
      ? (anyApproval ? 'One step asks first' : `${waiting} ${waiting === 1 ? 'step' : 'steps'} did not go ahead`)
      : `${count} tool calls`;
    group.summaryLabel.empty();
    group.summaryLabel.createSpan({ cls: 'aic-tool-summary-text', text: sentence || fallback });
    // One clause already says how many ("Used Asana 5 times"): the count beside it would say it twice.
    if (sentence && clauses > 1) {
      group.summaryLabel.createSpan({ cls: 'aic-tool-summary-count', text: `${count} ${count === 1 ? 'call' : 'calls'}` });
    }
    group.summaryGutter.empty();
    if (anyRunning) dot(group.summaryGutter, 'marker');
    else if (anyApproval) dot(group.summaryGutter, 'warning');
    else if (anyFailed) group.summaryGutter.createSpan({ cls: 'aic-glyph-fail', text: '×' });
    void open;
  }

  /* THE APPROVAL CARD (1.8.0-test.18, INKLINERL; plan §5): built like the question card, in the column after the work.
     What the bot wants to do, a preview of it (the command, the file and what it would write), then Allow once ↵,
     Always allow and Deny esc. The row in the activity block stays as the record; the card is the control. While it
     waits the session "needs you" (the Bots tab's one marker). Enter on the card allows once; Escape on it, or in the
     message box (ChatView), denies. Nothing is allowed by a key outside the card. */
  private renderApprovalCard(toolUseId: string): void {
    const row = this.tools.get(toolUseId);
    if (!row || this.approvalCards.has(toolUseId)) return;
    this.clearEmptyState();
    const who = this.callbacks.botName?.() ?? 'The bot';
    const pv = approvalPreview(who, row.name, row.target, row.input ?? null, row.purpose);
    // A path inside the vault reads from the vault's top ("08 Workbench/x.md"), not from the disk's.
    const base = ((this.app as Partial<App>).vault?.adapter as { getBasePath?: () => string } | undefined)?.getBasePath?.();
    if (base && pv.subject.startsWith(`${base}/`)) pv.subject = pv.subject.slice(base.length + 1);
    const card = this.column.createDiv({ cls: 'aic-approve-card' });
    card.setAttr('role', 'group');
    card.setAttr('tabindex', '0');
    card.setAttr('aria-label', pv.heading);
    const q = card.createDiv({ cls: 'aic-approve-q' });
    setIcon(q.createSpan({ cls: 'aic-approve-q__icon' }), 'bell');
    q.createSpan({ cls: 'aic-approve-q__text', text: pv.heading });
    if (pv.subject || pv.body) {
      const box = card.createDiv({ cls: 'aic-approve-pv' });
      if (pv.subject) box.createSpan({ cls: 'aic-approve-pv__subject', text: pv.subject });
      if (pv.body) box.createEl(row.name === 'Bash' ? 'code' : 'span', { cls: 'aic-approve-pv__body', text: pv.body });
    }
    const btns = card.createDiv({ cls: 'aic-approve-btns aic-approval' });
    const once = btns.createEl('button', { cls: 'ik-btn ik-btn--sm aic-approve-once', type: 'button' });
    once.createSpan({ text: 'Allow once' });
    once.createEl('kbd', { cls: 'ik-key', text: '↵' });
    const always = btns.createEl('button', { cls: 'ik-btn ik-btn--sm ik-btn--ghost aic-approve-always', type: 'button', text: 'Always allow' });
    setTooltip(always, 'Allow this kind of step without asking again, as the AI app offers it (Claude Code: its suggested rule; Codex: this chat).');
    btns.createDiv({ cls: 'aic-approve-spacer' });
    const deny = btns.createEl('button', { cls: 'ik-btn ik-btn--sm ik-btn--ghost aic-approve-deny', type: 'button' });
    deny.createSpan({ text: 'Deny' });
    deny.createEl('kbd', { cls: 'ik-key ik-key--bare', text: 'esc' });
    const choose = (choice: ApprovalChoice): void => {
      if (!this.approvalCards.has(toolUseId)) return;
      this.approvalCards.delete(toolUseId);
      card.addClass('is-settled', choice === 'deny' ? 'is-denied' : 'is-allowed');
      btns.remove();
      card.createDiv({ cls: 'aic-approve-said', text: choice === 'deny' ? 'Denied' : choice === 'allow-always' ? 'Always allowed' : 'Allowed once' });
      this.callbacks.onApproval(toolUseId, choice);
    };
    once.addEventListener('click', () => choose('allow-once'));
    always.addEventListener('click', () => choose('allow-always'));
    deny.addEventListener('click', () => choose('deny'));
    card.addEventListener('keydown', (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        ev.preventDefault();
        ev.stopPropagation();
        choose('deny');
      } else if (ev.key === 'Enter' && ev.target === card) {
        ev.preventDefault();
        choose('allow-once');
      }
    });
    this.approvalCards.set(toolUseId, { el: card, choose });
  }

  /** The runtime settled it (answered here, elsewhere, or timed out): the card says how, and loses its buttons. */
  private settleApprovalCard(toolUseId: string, allowed: boolean): void {
    const entry = this.approvalCards.get(toolUseId);
    if (!entry) return;
    this.approvalCards.delete(toolUseId);
    entry.el.addClass('is-settled', allowed ? 'is-allowed' : 'is-denied');
    entry.el.querySelector('.aic-approve-btns')?.remove();
    if (!entry.el.querySelector('.aic-approve-said')) entry.el.createDiv({ cls: 'aic-approve-said', text: allowed ? 'Allowed' : 'Denied' });
  }

  /** A turn that ended (or was stopped) leaves no card asking. */
  private closeApprovalCards(): void {
    for (const id of Array.from(this.approvalCards.keys())) this.settleApprovalCard(id, false);
  }

  /** An OK is waiting on a card in this chat. */
  hasPendingApproval(): boolean {
    return this.approvalCards.size > 0;
  }

  /** Escape in the message box: the newest waiting card is denied. True when there was one. */
  denyPendingApproval(): boolean {
    const last = Array.from(this.approvalCards.values()).pop();
    if (!last) return false;
    last.choose('deny');
    return true;
  }

  /* THE QUESTION CARD.
   *
   * Holger Schwan, 2026-09-15: an AskUserQuestion arrived as a bare permission
   * card - "Claude wants to run AskUserQuestion", Allow once / Always allow /
   * Deny - so the questions the model had actually asked were nowhere on
   * screen and no answer could be given. The questions were in the request's
   * input the whole time and the seam threw them away; see
   * `provider/questions.ts` for what the wire really carries.
   *
   * One card per question when several arrive, because the format allows up
   * to four and stacking them into one control would make the choices read as
   * one list. Every card carries the same three things: the question, its
   * choices as buttons, and a field for an answer that is not on the list.
   * Nothing submits on its own: a member answering three questions gets one
   * Send, so an early click cannot settle the other two by accident.
   *
   * The vocabulary is the approval card's - the same mono kicker, the same
   * pill controls - with no new colour and no new type size. */
  private renderQuestionCard(toolUseId: string, questions: ToolQuestion[]): void {
    this.clearEmptyState();
    const live = typeof this.callbacks.onQuestion === 'function';
    const wrap = this.column.createDiv({ cls: 'aic-question' });
    wrap.setAttr('role', 'group');
    wrap.setAttr('aria-label', 'A question for you');
    /* ONE QUESTION, ONE CHOICE: a tap is the answer. Nothing to confirm, so no
       Send button under it; the choice goes as it is made. More than one
       question, or a question that takes several choices, keeps the Send. */
    const instant = live && questions.length === 1 && !questions[0]!.multiSelect;
    wrap.toggleClass('is-instant', instant);
    const chosen = new Map<string, Set<string>>();
    const free = new Map<string, string>();
    let submit: HTMLButtonElement | null = null;

    const answerOf = (): QuestionAnswer => {
      const answers: Record<string, string> = {};
      for (const question of questions) {
        const picked = Array.from(chosen.get(question.question) ?? []);
        if (picked.length > 0) answers[question.question] = joinChoices(picked);
      }
      // Every field's text, in question order, as the one free-text answer the
      // tool takes. The format carries a single `response`, so several fields
      // filled in are joined rather than one of them silently winning.
      const typed = questions
        .map((question) => (free.get(question.question) ?? '').trim())
        .filter((text) => text !== '');
      const answer: QuestionAnswer = { answers };
      if (typed.length > 0) answer.response = typed.join('\n');
      return answer;
    };
    // Send stays inert until something has actually been answered: a card that
    // can be sent empty is a control that promises the model an answer and
    // hands it nothing.
    /* SEVERAL QUESTIONS ARE ASKED ONE AT A TIME. The card shows the current
       question; dots under it say how many and where you are; Skip leaves one
       unanswered and Next moves on, and on the last question Next is Send. */
    const paged = live && questions.length > 1;
    const cards: HTMLElement[] = [];
    let current = 0;
    const answeredAt = (i: number): boolean => {
      const q = questions[i]!;
      return (chosen.get(q.question)?.size ?? 0) > 0 || (free.get(q.question) ?? '').trim() !== '';
    };
    const repaintSubmit = (): void => {
      if (!submit) return;
      submit.disabled = paged ? !answeredAt(current) : !isAnswered(answerOf());
    };

    questions.forEach((question, index) => {
      const card = wrap.createDiv({ cls: 'aic-qcard' });
      cards.push(card);
      const id = `aic-q-${toolUseId}-${index}`;
      card.setAttr('role', 'group');
      card.setAttr('aria-labelledby', id);
      if (question.header || question.multiSelect) {
        const head = card.createDiv({ cls: 'aic-kicker' });
        if (question.header) head.createSpan({ text: question.header });
        if (question.header && question.multiSelect) head.createSpan({ cls: 'aic-middot', text: '·' });
        if (question.multiSelect) head.createSpan({ text: 'PICK ANY' });
      }
      const text = card.createDiv({ cls: 'aic-qtext', text: question.question });
      text.id = id;
      const picks = new Set<string>();
      chosen.set(question.question, picks);
      const opts = card.createDiv({ cls: 'aic-qopts' });
      question.options.forEach((option, optionIndex) => {
        const btn = opts.createEl('button', { cls: 'aic-qopt', type: 'button' });
        btn.disabled = !live;
        btn.setAttr('aria-pressed', 'false');
        /* The option's letter: A, B, C. It says which key picks it (the card
           listens while it has focus) and gives each row a place to show it
           was chosen. */
        const letter = String.fromCharCode(65 + (optionIndex % 26));
        /* Quiet keys (1.8.0-test.15, ICOR-33): the letter is no longer a cap on each row; it is in the row's tooltip,
           and the card's foot says the keys once. The row's mark is the check at its end. */
        if (live) setTooltip(btn, `Key ${letter}`, { placement: 'left' });
        btn.setAttr('aria-keyshortcuts', letter);
        btn.dataset.key = letter;
        btn.createSpan({ cls: 'aic-qopt-label', text: option.label });
        if (option.description) {
          btn.createSpan({ cls: 'aic-qopt-desc', text: option.description });
        }
        /* THE MARK, in the row's end track. Its visibility is the stylesheet's
           (`.is-chosen`), so the class the click sets is the single source of
           the state; the glyph is decorative and hidden from the reader,
           because `aria-pressed` on the button already says it. */
        const check = btn.createSpan({ cls: 'aic-qopt-check' });
        setIcon(check, 'check');
        check.setAttr('aria-hidden', 'true');
        btn.addEventListener('click', () => {
          if (picks.has(option.label)) picks.delete(option.label);
          else {
            // Single select is single: taking one choice releases the other.
            if (!question.multiSelect) picks.clear();
            picks.add(option.label);
          }
          for (const el of Array.from(opts.querySelectorAll<HTMLElement>('.aic-qopt'))) {
            const label = el.querySelector('.aic-qopt-label')?.textContent ?? '';
            const on = picks.has(label);
            el.toggleClass('is-chosen', on);
            el.setAttr('aria-pressed', on ? 'true' : 'false');
          }
          repaintSubmit();
          if (instant && picks.size > 0) {
            const answer = answerOf();
            this.settleQuestionCard(toolUseId, true, answer);
            this.callbacks.onQuestion?.(toolUseId, answer);
            this.callbacks.onQuestionState?.(this.hasOpenQuestion());
          }
        });
      });
      // A letter picks its option while focus is in this question's card.
      card.addEventListener('keydown', (ev: KeyboardEvent) => {
        if (ev.target instanceof HTMLInputElement || ev.metaKey || ev.ctrlKey || ev.altKey) return;
        if (!/^[a-z]$/i.test(ev.key)) return;
        const target = opts.querySelector<HTMLButtonElement>(`.aic-qopt[data-key="${ev.key.toUpperCase()}"]`);
        if (!target || target.disabled) return;
        ev.preventDefault();
        target.focus();
        target.click();
      });
      const other = card.createDiv({ cls: 'aic-qother' });
      const field = other.createEl('input', { cls: 'aic-qother-input', type: 'text' });
      field.placeholder = question.options.length > 0 ? 'Something else' : 'Your answer';
      field.setAttr('aria-label', `Another answer to: ${question.question}`);
      field.disabled = !live;
      field.addEventListener('input', () => {
        free.set(question.question, field.value);
        repaintSubmit();
      });
      field.addEventListener('keydown', (ev: KeyboardEvent) => {
        if (ev.key !== 'Enter') return;
        ev.preventDefault();
        if (submit && !submit.disabled) submit.click();
      });
    });

    if (live) {
      const foot = wrap.createDiv({ cls: 'aic-question-foot' });
      const send = (): void => {
        let answer = answerOf();
        // Every question skipped is still an answer: the runtime is told so, in words.
        if (!isAnswered(answer)) answer = { answers: {}, response: 'Skipped' };
        this.settleQuestionCard(toolUseId, true, answer);
        this.callbacks.onQuestion?.(toolUseId, answer);
        this.callbacks.onQuestionState?.(this.hasOpenQuestion());
      };
      let dots: HTMLElement[] = [];
      let skip: HTMLButtonElement | null = null;
      const show = (i: number): void => {
        current = i;
        cards.forEach((c, n) => c.toggleClass('is-later', n !== i));
        dots.forEach((d, n) => {
          d.toggleClass('is-current', n === i);
          d.toggleClass('is-answered', n !== i && answeredAt(n));
        });
        if (submit) submit.setText(i < questions.length - 1 ? 'Next' : 'Send answer');
        repaintSubmit();
        // Moving on takes focus to the next question; a card arriving leaves it where you are typing.
        if (i > 0) cards[i]?.querySelector<HTMLElement>('.aic-qopt')?.focus({ preventScroll: true });
      };
      if (paged) {
        const dotRow = foot.createDiv({ cls: 'aic-qdots', attr: { 'aria-hidden': 'true' } });
        dots = questions.map(() => dotRow.createSpan({ cls: 'aic-qdot' }));
        skip = foot.createEl('button', { cls: 'aic-qskip', type: 'button', text: 'Skip' });
        skip.addEventListener('click', () => {
          const q = questions[current]!;
          chosen.get(q.question)?.clear();
          free.delete(q.question);
          // Skipped is unanswered on screen too: a choice made before Skip no longer shows as chosen (1.8.0-test.15).
          cards[current]?.querySelectorAll<HTMLElement>('.aic-qopt.is-chosen').forEach((el) => { el.removeClass('is-chosen'); el.setAttr('aria-pressed', 'false'); });
          const typed = cards[current]?.querySelector<HTMLInputElement>('.aic-qother-input');
          if (typed) typed.value = '';
          if (current < questions.length - 1) show(current + 1);
          else send();
        });
      }
      // The keys, once, quiet (ICOR-33): the letters pick, ↵ sends what is typed in "Something else".
      const most = Math.max(0, ...questions.map((q) => q.options.length));
      if (most > 0) keyHints(foot, { hints: [[most > 1 ? `A–${String.fromCharCode(64 + Math.min(most, 26))}` : 'A', 'choose']], cls: 'aic-question-hints' }).setAttr('aria-hidden', 'true');
      submit = foot.createEl('button', { cls: 'aic-qsubmit', type: 'button', text: 'Send answer' });
      submit.disabled = true;
      submit.addEventListener('click', () => {
        if (paged && current < questions.length - 1) show(current + 1);
        else send();
      });
      if (paged) show(0);
    }
    this.questionCards.set(toolUseId, wrap);
    if (live) {
      this.questionAnswerers.set(toolUseId, (text: string) => {
        const answer: QuestionAnswer = { answers: {}, response: text };
        this.settleQuestionCard(toolUseId, true, answer);
        this.callbacks.onQuestion?.(toolUseId, answer);
      });
      this.callbacks.onQuestionState?.(true);
    }
  }

  /** Whether a question is waiting for an answer that the message box could give. */
  hasOpenQuestion(): boolean {
    for (const [id, wrap] of this.questionCards) {
      if (!wrap.hasClass('is-settled') && this.questionAnswerers.has(id)) return true;
    }
    return false;
  }

  /**
   * THE MESSAGE BOX ANSWERS AN OPEN QUESTION. While a card waits, words sent
   * from the box are the answer to it, in the person's own words, as the
   * card's "something else" field would send them. Returns false when no
   * question is waiting, and the words go as a message.
   */
  answerOpenQuestion(text: string): boolean {
    const ids = Array.from(this.questionCards.keys()).reverse();
    for (const id of ids) {
      const wrap = this.questionCards.get(id);
      const answer = this.questionAnswerers.get(id);
      if (!wrap || !answer || wrap.hasClass('is-settled')) continue;
      answer(text);
      this.callbacks.onQuestionState?.(this.hasOpenQuestion());
      return true;
    }
    return false;
  }

  /* A REPLAYED CARD IS NOT ANSWERABLE (Flint, 2026-09-15).
   *
   * A stored transcript can carry a `tool-question` whose resolution was never
   * written, and the renderer cannot tell one of those from a live one: it has
   * no session, only callbacks. So the two replayers close the cards
   * themselves when their replay ends. The card keeps every choice it was
   * drawn with and says NOTHING about the outcome, because the archive
   * measured none: a verdict line here would be an invented one.
   */
  private closeOpenQuestionCards(): void {
    this.questionAnswerers.clear();
    this.callbacks.onQuestionState?.(false);
    for (const wrap of this.questionCards.values()) {
      if (wrap.hasClass('is-settled')) continue;
      wrap.addClass('is-settled');
      wrap.querySelector('.aic-question-foot')?.remove();
      for (const el of Array.from(wrap.querySelectorAll<HTMLElement>('.aic-qother'))) el.remove();
      for (const el of Array.from(wrap.querySelectorAll<HTMLButtonElement>('.aic-qopt'))) el.disabled = true;
    }
  }

  /* THE CARD AFTER THE ANSWER. It is not removed: what was asked, and what
     was answered, is part of the transcript. It stops being a control and
     becomes the record of one - which is also what a replayed transcript
     needs, since the stored stream carries the question and its resolution
     but no live session to answer into. */
  private settleQuestionCard(toolUseId: string, allowed: boolean, answer?: QuestionAnswer): void {
    const wrap = this.questionCards.get(toolUseId);
    if (!wrap || wrap.hasClass('is-settled')) return;
    wrap.addClass('is-settled');
    // Answered, every question shows again: the card is the record of what was asked and said.
    for (const c of Array.from(wrap.querySelectorAll<HTMLElement>('.aic-qcard'))) c.removeClass('is-later');
    wrap.querySelector('.aic-question-foot')?.remove();
    for (const el of Array.from(wrap.querySelectorAll<HTMLElement>('.aic-qother'))) el.remove();
    for (const el of Array.from(wrap.querySelectorAll<HTMLButtonElement>('.aic-qopt'))) {
      el.disabled = true;
      // A choice that was not taken is not part of the record.
      if (!el.hasClass('is-chosen')) el.remove();
    }
    const foot = wrap.createDiv({ cls: 'aic-question-said' });
    if (!allowed) {
      foot.setText('Not answered');
      return;
    }
    const response = (answer?.response ?? '').trim();
    foot.setText(response ? `You wrote: ${response}` : 'Answered');
  }

  /**
   * Remote Control hand-off (Vex L1): a row still awaiting a decision at the
   * moment `ChatView.continueOnPhone` disposes the session has nowhere left
   * to send that decision - the buttons are DISABLED in place, not removed,
   * so the row and its "waiting on you" gutter dot stay legible and honest
   * (a decision was asked for; it is only unavailable HERE now) rather than
   * quietly vanishing or staying clickable into a silent no-op.
   */
  disablePendingApprovals(): void {
    for (const { el } of this.approvalCards.values()) {
      for (const btn of Array.from(el.querySelectorAll('button'))) btn.disabled = true;
      el.setAttr('aria-disabled', 'true');
      setTooltip(el, 'Decide this in the terminal - the session moved to Remote Control.');
    }
    for (const row of this.tools.values()) {
      if (row.status !== 'awaiting-approval') continue;
      const controls = row.rightEl.querySelector<HTMLElement>('.aic-approval');
      if (!controls) continue;
      for (const btn of Array.from(controls.querySelectorAll('button'))) {
        btn.disabled = true;
      }
      controls.setAttr('aria-disabled', 'true');
      setTooltip(controls, 'Decide this in the terminal - the session moved to Remote Control.');
    }
  }

  private settleRunningRows(): void {
    for (const [id, row] of this.tools) {
      // A background task outlives the turn on purpose; its notification
      // closes it, and a turn end says nothing about it.
      if (row.status === 'running' && !row.background) {
        // No result ever arrived, so there is no duration to print: the
        // finish is not stamped and the right cell carries the mark alone.
        row.status = 'done';
        this.paintTool(id);
      }
    }
    if (this.group) this.paintGroup(this.group);
  }

  /* NOTHING IN A REPLAY RUNS (1.8.0-test.21, ICOR-68). A background step read back whose end was never stored (the
     CLI keeps a notification that came mid-turn only in its queue, which a replay does not read) stood "running" with
     its dot for good, its time counting from days ago. Read back, it is over: no dot, no time (its end is not known).
     A notification that still comes, live, sets its real end. */
  private settleReplayedBackground(): void {
    for (const [id, row] of this.tools) {
      if (row.status !== 'running' || !row.background) continue;
      row.status = 'done';
      row.finishedAt = null;
      row.unsure = true;
      this.paintTool(id);
    }
  }

  /* CLOSE OUT A REPLAYED TRANSCRIPT.
   *
   * The subagent view replays a stored event log, and a stored log has no
   * turn-end: the bus records what was forwarded and the lifecycle arrives as
   * a separate close signal, not as an event in the log. This is the same
   * close the live stream runs at turn-end, callable by a replayer that knows
   * the run is over. */
  settleReplay(): void {
    this.sealActivity('done', null);
    this.hideWorking();
    this.dropTurnFace();
    this.commitThinking();
    this.settleRunningRows();
    this.settleReplayedBackground();
    this.closeOpenQuestionCards();
  }

  /* QUEUED, said on the well itself.
   *
   * A follow-up sent mid-turn lands in the stream at once, because it was
   * sent, but the CLI will not read it until the running turn ends. Without a
   * mark the well reads as a message the model is answering right now, which is
   * exactly the misreading the old Stop-on-Enter behaviour came from. The mark
   * is a kicker in the well's corner and it leaves when the running turn ends. */
  markLastWellQueued(): void {
    // The column's own query answers in the column's own realm, so no
    // cross-window check is needed here; the cast names what querySelector
    // already guarantees for this selector.
    const wells = this.column.querySelectorAll<HTMLElement>('.aic-user');
    const last = wells[wells.length - 1];
    if (!last || last.hasClass('is-queued')) return;
    last.addClass('is-queued');
    /* WHEN IT IS READ (1.8.0-test.7, feedback: answered and still QUEUED). Claude
       Code and Codex take a message mid-turn at the AI's next step, and the
       mark comes off the moment they do (`user-delivered`). An app that only
       reads it after the answer says so: it waits. */
    const waits = this.callbacks.queueWaits?.() === true;
    const row = last.createDiv({ cls: 'aic-user-queued-row' });
    const mark = row.createSpan({ cls: 'aic-kicker aic-user-queued', text: waits ? 'WAITS' : 'QUEUED' });
    const words = waits ? 'This AI reads it once the answer it is writing is done.' : 'The AI reads it at its next step.';
    mark.setAttr('aria-label', words);
    setTooltip(mark, words);
    /* SEND NOW: stop the step it is on and take this message at once (the
       Stop path; the message itself stays queued and goes next). */
    const key = last.dataset.wellKey;
    if (this.callbacks.onSendNow && key !== undefined) {
      const now = row.createEl('button', { cls: 'aic-user-sendnow ik-btn ik-btn--sm', type: 'button', text: 'Send now' });
      setTooltip(now, 'Stop the current step and send this message at once.');
      now.addEventListener('click', () => {
        now.disabled = true;
        this.callbacks.onSendNow?.(key);
      });
    }
  }

  /** The AI took this message (1.8.0-test.7): its mark comes off now, not at the turn's end. */
  markDelivered(key: string): void {
    /* A side thread that waited behind a turn begins now (1.8.0-test.25): the answer goes into it. A person's queued
       message read while a thread was answered ends that thread. */
    const pending = this.pendingThreads.get(key);
    if (pending) {
      this.pendingThreads.delete(key);
      this.hostThread(pending);
    } else if (this.threadIn && Array.from(this.column.querySelectorAll<HTMLElement>('.aic-user.is-queued')).some((w) => w.dataset.wellKey === key)) {
      this.sealActivity('done', null);
      this.endThread('answered');
    }
    for (const well of Array.from(this.column.querySelectorAll<HTMLElement>('.aic-user.is-queued'))) {
      if (well.dataset.wellKey !== key) continue;
      well.removeClass('is-queued');
      well.querySelector('.aic-user-queued-row')?.remove();
    }
  }

  /** The turn ended: every queued well has been read or is about to be. All marks come off. */
  clearQueued(): void {
    for (const well of Array.from(this.column.querySelectorAll<HTMLElement>('.aic-user.is-queued'))) {
      well.removeClass('is-queued');
      well.querySelector('.aic-user-queued-row')?.remove();
    }
  }

  /** A quiet line of plugin-voice narration. Never styled as the assistant talking. */
  /** An empty block at the end of the stream for a view to fill (a mention card). */
  block(cls: string): HTMLElement {
    this.clearEmptyState();
    return this.column.createDiv({ cls });
  }

  /** Model-written markdown into an element of the view's own (a call's recap), with the same care as a reply. */
  async renderMarkdown(el: HTMLElement, source: string): Promise<void> {
    el.empty();
    // Pointers into the vault become links that open and pictures that show (model/vaultLinks.ts); the walls below still run on the result.
    source = linkVaultPaths(source, (raw) => this.resolveVaultPath(raw));
    await MarkdownRenderer.render(this.app, neutraliseUntrustedMarkdown(source), el, this.sourcePath, this.owner);
    stripRemoteMedia(el);
    markZoomable(el);
    // A file in a hidden folder (`.work/`), shown from the file itself (1.8.0-test.34, ICOR-84).
    renderHiddenEmbeds(el, this.app, this.sourcePath, { chat: true });
    // A PDF draws its pages once its viewer has laid them out (2.2.1).
    readyPdfEmbeds(el);
    // Every code block: wrap and copy, always in reach (2.2.2).
    codeBlockTools(el);
  }

  /** A path as the model wrote it, as a file in this vault, or null. */
  private resolveVaultPath(raw: string): string | null {
    const app = this.app as Partial<App>;
    const vault = app.vault;
    if (!vault || typeof vault.getAbstractFileByPath !== 'function') return null;
    const found = resolveAgainstVault(raw, (path) => vault.getAbstractFileByPath(path) instanceof TFile);
    if (found) return found;
    // A file in a hidden folder is not in the vault's index: its path, when the rules allow it, is checked once drawn (ICOR-84).
    if (vault.adapter) {
      const hidden = hiddenVaultPath(raw, hiddenPathOptions(this.app));
      if (hidden) return hidden;
    }
    // A bare note name ("Weekly plan") resolves the way a [[link]] would.
    if (!raw.includes('/') && app.metadataCache) {
      const dest = app.metadataCache.getFirstLinkpathDest(raw.replace(/\.md$/i, ''), this.sourcePath);
      if (dest) return dest.path;
    }
    return null;
  }

  note(text: string): void {
    this.clearEmptyState();
    this.column.createDiv({ cls: 'aic-note', text });
  }

  /**
   * The own-key engine's per-reply cost line (`chat-mobile-engine-spec-v1.md`
   * §3/§4: "an estimated cost line under every reply on mobile"). Called
   * directly by `ChatView.runOwnKeyTurnNow` once `runOwnKeyTurn` resolves,
   * NOT routed through a `ChatEvent` kind: the event spine's `turn-end.usage.costUsd`
   * is a plain `number` that Codex already fills with `0` for "nothing to
   * report" (`provider/codex/normalize.ts`), and reusing that field here
   * would print "about 0.00 USD" for a model this build has no price row
   * for - the exact invented number the engine's own `cost.ts` refuses to
   * produce (`estimateAnthropicCost` returns `null`, never a guess). This
   * method's `costUsd: number | null` keeps that distinction alive all the
   * way to the pixel: null renders NOTHING, not a zero.
   */
  /** Under a reply on your own key: what it cost, then today and the month against the limits, opening the usage view. */
  appendOwnKeyCostLine(costUsd: number | null, spend?: string, openUsage?: () => void): void {
    if (costUsd === null && !spend) return;
    this.closeToolGroup();
    const el = this.column.createDiv({ cls: 'aic-own-key-cost' });
    el.setText([costUsd === null ? 'cost not reported' : ownKeyCostLine(costUsd), spend].filter(Boolean).join(' · '));
    if (openUsage) {
      el.addClass('is-link');
      el.setAttr('role', 'button');
      el.setAttr('tabindex', '0');
      el.setAttr('aria-label', 'Show usage');
      el.addEventListener('click', openUsage);
      el.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openUsage(); } });
    }
  }

  /**
   * Close the replayed history off from what follows. A resumed conversation
   * has a real seam in it - everything above happened in another sitting - and
   * hiding that seam would make the two look like one continuous turn.
   */
  sealReplay(): void {
    this.settleReplayedBackground();
    this.sealActivity('done', null);
    this.group = null;
    this.hideWorking();
    this.dropTurnFace();
    this.thinkingText = '';
    this.closeOpenQuestionCards();
    const seam = this.column.createDiv({ cls: 'aic-seam' });
    seam.createSpan({ cls: 'aic-kicker', text: 'RESUMED' });
  }

  /* ------------------------------------------------------------ pins */

  /** Repaint one well's pinned state. A key the column never saw is a no-op. */
  setPinned(key: string, pinned: boolean): void {
    const well = this.wells.get(key);
    if (!well) return;
    well.el.toggleClass('is-pinned', pinned);
    /* The button is held, not queried: a realm check on a found node is the
       kind of thing a popout window gets wrong, and the well already knows
       which button it built. */
    if (!well.pin) return;
    well.pin.toggleClass('is-on', pinned);
    well.pin.setAttr('aria-pressed', pinned ? 'true' : 'false');
    const what = well.answer ? 'answer' : 'message';
    const label = pinned ? `Unpin this ${what}` : `Pin this ${what}`;
    well.pin.setAttr('aria-label', label);
    setTooltip(well.pin, label);
    // A pinned message says so at rest: its row keeps the pin in sight.
    const row = well.answer ? well.el.nextElementSibling : well.el.querySelector(':scope > .aic-msgrow');
    row?.toggleClass('has-pinned', pinned);
  }

  /** Bring a user well into view, with the same flash the decision badge uses. */
  scrollToWell(key: string): void {
    const well = this.wells.get(key)?.el;
    if (!well) return;
    well.scrollIntoView({ behavior: 'smooth', block: 'center' });
    well.addClass('is-flash');
    window.setTimeout(() => well.removeClass('is-flash'), 600);
  }

  /** The call that continued a helper (or wrote to one at work) says so, with its face and "See its work" on that round. */
  private markHelperRow(via: string, resumed: boolean, description: string): void {
    const d = description.trim();
    const words = resumed ? (d ? `Continued a helper: ${d}` : 'Continued a helper') : (d ? `Wrote to a helper: ${d}` : 'Wrote to a helper');
    const known = this.tools.get(via);
    const row = this.upsertTool(via, known?.name ?? 'SendMessage', known?.target ?? '', words);
    row.helper = true;
    row.purpose = words;
    if (!known) {
      // A row this call never drew (a helper continued without a call of its own): it is done, its helper works on.
      row.status = 'done';
      row.finishedAt = Date.now();
    }
    this.paintTool(via);
    if (this.callbacks.onOpenSubagent) this.offerHelperWork(row, via);
  }

  /** Inside a helper's work: what it was asked next, or told while it worked. The round's work follows it. */
  private helperAsked(via: string, kicker: string, text: string): void {
    this.clearEmptyState();
    this.closeToolGroup();
    this.hideWorking();
    const block = this.column.createDiv({ cls: 'aic-task aic-task--next' });
    block.dataset.via = via;
    block.createDiv({ cls: 'aic-kicker', text: kicker });
    if (text.trim()) block.createDiv({ cls: 'aic-task-body', text: text.trim() });
  }

  /** "See its work" on a helper's row: the row's own words stay; one quiet button opens the helper's work in the panel. */
  private offerHelperWork(row: ToolRow, agentId: string): void {
    if (row.el.querySelector('.aic-tool-helper')) return;
    // In the row's main cell, after its words: the right cell is redrawn as the call runs.
    const main = row.purposeEl.parentElement ?? row.el;
    const btn = main.createEl('button', { cls: 'aic-tool-helper ik-btn ik-btn--sm', type: 'button', text: 'See its work' });
    btn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      this.callbacks.onOpenSubagent?.(agentId);
    });
  }

  /** The answer is over: its face stops and goes. */
  private dropTurnFace(): void {
    const f = this.turnFace;
    if (!f) return;
    if (f.timer !== null) window.clearTimeout(f.timer);
    f.face.destroy();
    f.wrap.remove();
    this.turnFace = null;
  }

  /**
   * The face takes a new state, but holds each one at least FACE_HOLD_MS:
   * thinking, a tool and writing can follow each other within a few frames,
   * and a face that changed its mood at that pace only flickered. A request
   * inside the hold waits for it to end, and only the last one is taken.
   */
  private faceTo(state: FaceState, subject: string | null = null): void {
    const f = this.turnFace;
    if (!f) return;
    f.want = state;
    // Only work morphs: thinking keeps its own motion, so the face comes home for it.
    f.wantSubject = state === 'work' ? subject : null;
    if (f.timer !== null) return;
    const apply = (): void => {
      f.timer = null;
      if (this.turnFace !== f || f.want === null) return;
      const next = f.want;
      const shape = f.wantSubject;
      f.want = null;
      if (next === f.shown && shape === f.subject) return;
      f.at = performance.now();
      if (next !== f.shown) {
        f.shown = next;
        f.face.setState(next);
      }
      if (shape !== f.subject) {
        f.subject = shape;
        f.face.setSubject?.(shape);
      }
    };
    const wait = FACE_HOLD_MS - (performance.now() - f.at);
    if (wait <= 0) apply();
    else f.timer = window.setTimeout(apply, wait);
  }

  /** Every face this stream drew stops and lets go of its timers. */
  private dropFaces(): void {
    this.dropTurnFace();
    for (const row of this.tools.values()) {
      row.face?.destroy();
      row.face = null;
    }
  }

  /* ------------------------------------------------ bots messaging each other */

  /**
   * The person's words, with each @ mention of a bot or nested session drawn as a reference: its face and name
   * (1.8.0-test.10: a mention points at it; the message stays here). Anything else stays as written.
   */
  private userText(el: HTMLElement, text: string, retry = true): void {
    const resolve = this.callbacks.party;
    if (!resolve || !text.includes('@')) {
      el.setText(text);
      return;
    }
    let at = 0;
    let missed = false;
    for (const m of text.matchAll(/(^|\s)@(?:"([^"]+)"|([^\s"@]+))/g)) {
      const raw = (m[2] ?? m[3] ?? '').replace(/[.,;:!?)]+$/, '');
      const hit = raw ? resolve({ bot: raw, session: null }) : null;
      if (!hit) {
        missed = true;
        continue;
      }
      const start = (m.index ?? 0) + (m[1] ?? '').length;
      const written = m[2] !== undefined ? `@"${m[2]}"` : `@${raw}`;
      el.append(text.slice(at, start));
      const ref = el.createSpan({ cls: 'aic-ref', attr: { title: `${hit.name}: a reference; the message stayed in this chat` } });
      const wrap = ref.createSpan({ cls: 'aic-b2b-face' });
      const face = this.callbacks.partyFace?.(wrap, hit.party.bot, 14) ?? null;
      if (face) this.b2bFaces.push(face);
      else wrap.remove();
      ref.createSpan({ cls: 'aic-ref__name', text: `@${hit.name}` });
      at = start + written.length;
    }
    el.append(text.slice(at));
    // A name not known yet (the bots still loading): tried again once they are; a note's @ stays as it is.
    if (missed && retry) {
      this.b2bRedo.push(() => {
        if (!el.isConnected) return true;
        el.empty();
        this.userText(el, text, false);
        return true;
      });
    }
  }

  /** The bots are known now: what was drawn before (faces, names, references) is drawn again (1.8.0-test.10). */
  refreshParties(): void {
    const redo = this.b2bRedo;
    this.b2bRedo = [];
    for (const r of redo) {
      if (!r()) this.b2bRedo.push(r);
    }
  }

  /** A party's name as the lines say it: the bot, or "Bot · Session". */
  private partyName(p: Party): string {
    return this.callbacks.party?.(p)?.name ?? (p.session ? `${p.bot} · ${p.session}` : p.bot);
  }

  /** A party as a button on a line: its face and its name. Enter or a click opens the two chats' conversation. */
  private partyButton(parent: HTMLElement, p: Party, exchangeId: string | null): HTMLElement {
    const b = parent.createEl('button', { cls: 'aic-b2b-who', type: 'button' });
    const paint = (): boolean => {
      b.empty();
      const wrap = b.createSpan({ cls: 'aic-b2b-face' });
      const face = this.callbacks.partyFace?.(wrap, p.bot, 16) ?? null;
      if (face) this.b2bFaces.push(face);
      else wrap.remove();
      b.createSpan({ cls: 'aic-b2b-name', text: this.partyName(p) });
      return this.callbacks.party?.(p) != null;
    };
    if (!paint()) this.b2bRedo.push(paint);
    const name = this.partyName(p);
    b.setAttr('aria-label', `Open the conversation with ${name}`);
    setTooltip(b, `Open the conversation with ${name}`);
    b.addEventListener('click', () => this.callbacks.onOpenTalk?.(p, exchangeId, b));
    return b;
  }

  /** A quiet centred line: "Messaged A", "Message from B". */
  private b2bLine(word: string): HTMLElement {
    this.clearEmptyState();
    this.closeToolGroup();
    const line = this.column.createDiv({ cls: 'aic-b2b-line' });
    line.createSpan({ cls: 'aic-b2b-word', text: word });
    return line;
  }

  /** A message one bot wrote another, shown as that bot's: its face, its name small in its colour, its words. */
  private b2bMessage(p: Party, text: string, pending = false, parent: HTMLElement = this.column): HTMLElement {
    const msg = parent.createDiv({ cls: 'aic-b2b-msg' });
    const head = msg.createDiv({ cls: 'aic-b2b-msg__head' });
    const paint = (): boolean => {
      head.empty();
      const wrap = head.createSpan({ cls: 'aic-b2b-msg__face' });
      const face = this.callbacks.partyFace?.(wrap, p.bot, 20) ?? null;
      if (face) this.b2bFaces.push(face);
      else wrap.remove();
      const info = this.callbacks.party?.(p) ?? null;
      const name = head.createSpan({ cls: 'aic-b2b-msg__name', text: info?.name ?? this.partyName(p) });
      const tint = nameColour(info?.color);
      if (tint) name.style.setProperty('--aic-b2b-color', tint);
      return info !== null;
    };
    if (!paint()) this.b2bRedo.push(paint);
    const body = msg.createDiv({ cls: 'aic-b2b-msg__body' });
    // The words at once, so the chat follows to them; formatted a moment later, swapped in whole (as a reply is).
    body.setText(text);
    if (pending) msg.addClass('is-pending');
    else {
      const whole = body.cloneNode(false) as HTMLElement;
      void this.renderMarkdown(whole, text).then(() => {
        body.replaceChildren(...Array.from(whole.childNodes));
      });
    }
    return msg;
  }

  /** Footers of work from Linear by notification id, repainted when its result changes. */
  private readonly linearFooters = new Map<string, { el: HTMLElement; issue: string }>();

  /** Work from Linear: a quiet line with the issue, who asked, the comment as a quote, and a footer for its answer. */
  private appendLinear(p: LinearMarker): void {
    this.stepsCard = null;
    const line = this.b2bLine('');
    line.addClass('aic-linear-line');
    line.empty();
    setIcon(line.createSpan({ cls: 'aic-linear-line__icon' }), 'inbox');
    if (p.url) {
      const a = line.createEl('a', { cls: 'aic-linear-line__title', text: linearHeadline(p), href: p.url });
      a.setAttr('target', '_blank');
      a.setAttr('rel', 'noopener');
    } else line.createSpan({ cls: 'aic-linear-line__title', text: linearHeadline(p) });
    const msg = this.column.createDiv({ cls: 'aic-b2b-msg aic-linear-msg' });
    msg.createDiv({ cls: 'aic-linear-msg__by', text: linearByline(p, this.callbacks.botName?.() ?? null) });
    if (p.comment) {
      const quote = msg.createEl('blockquote', { cls: 'aic-linear-msg__quote' });
      quote.setText(p.comment);
    }
    const foot = msg.createDiv({ cls: 'aic-linear-msg__foot' });
    this.linearFooters.set(p.id, { el: foot, issue: p.issue });
    this.paintLinearFooter(p.id);
  }

  /** Its footer again, from what the inbox knows now ("Answered on ICOR-40 in Linear as Forge · marked read"). */
  paintLinearFooter(notificationId: string): void {
    const f = this.linearFooters.get(notificationId);
    if (!f || !f.el.isConnected) return;
    const r = this.callbacks.linearResult?.(notificationId) ?? null;
    const words = resultLine(r, this.callbacks.botName?.() ?? null, f.issue);
    f.el.empty();
    f.el.toggleClass('is-hidden', !words);
    f.el.toggleClass('is-failed', r?.state === 'failed');
    if (!words) return;
    setIcon(f.el.createSpan({ cls: 'aic-linear-msg__foot-icon' }), r?.state === 'answered' ? 'check' : r?.state === 'failed' ? 'alert-circle' : 'loader');
    if (r?.state === 'answered' && r.commentUrl) {
      const a = f.el.createEl('a', { text: words, href: r.commentUrl });
      a.setAttr('target', '_blank');
      a.setAttr('rel', 'noopener');
    } else f.el.createSpan({ text: words });
  }

  /** Every footer of work from Linear again (a result came in). */
  paintLinearFooters(): void {
    for (const id of this.linearFooters.keys()) this.paintLinearFooter(id);
  }

  /* ------------------------------------------------ side threads between bots (1.8.0-test.25, ICOR-74) */

  /** One folded side-thread line in the column, its body hidden: "↳ <face> Forge asked: …" or "↳ <face> Asked Scout: …". */
  private makeThread(dir: 'from' | 'to', p: Party, gist: string, state: ThreadState, verb = 'asked'): Thread {
    this.clearEmptyState();
    this.closeToolGroup();
    const el = this.column.createDiv({ cls: `aic-thread is-${dir}` });
    const row = el.createDiv({ cls: 'aic-thread__row' });
    const line = row.createEl('button', { cls: 'aic-thread__line', type: 'button' });
    line.setAttr('aria-expanded', 'false');
    line.createSpan({ cls: 'aic-thread__glyph', text: '↳' });
    const face = line.createSpan({ cls: 'aic-thread__face' });
    const words = line.createSpan({ cls: 'aic-thread__words' });
    const stateEl = line.createSpan({ cls: 'aic-thread__state' });
    const body = el.createDiv({ cls: 'aic-thread__body' });
    body.hidden = true;
    const ask = body.createDiv({ cls: 'aic-thread__ask' });
    const answer = body.createDiv({ cls: 'aic-thread__answer' });
    const foot = body.createDiv({ cls: 'aic-thread__foot' });
    foot.createSpan({ cls: 'aic-b2b-word', text: 'All messages with' });
    this.partyButton(foot, p, null);
    const paint = (): boolean => {
      if (!el.isConnected && !el.parentElement) return true;
      face.empty();
      const f = this.callbacks.partyFace?.(face, p.bot, 16) ?? null;
      if (f) this.b2bFaces.push(f);
      words.empty();
      const name = this.partyName(p);
      if (dir === 'from' && verb === 'reminder') {
        // A reminder from ICOR Agents about a promise (2.1.0): no bot is talking.
        words.createSpan({ cls: 'aic-thread__who', text: 'Reminder' });
        words.append(': ');
      } else if (dir === 'from') {
        words.createSpan({ cls: 'aic-thread__who', text: name });
        words.append(` ${verb}: `);
      } else {
        words.append('Asked ');
        words.createSpan({ cls: 'aic-thread__who', text: name });
        words.append(': ');
      }
      words.createSpan({ cls: 'aic-thread__gist', text: gist });
      return this.callbacks.party?.(p) != null;
    };
    if (!paint()) this.b2bRedo.push(paint);
    const setOpen = (open: boolean): void => {
      body.hidden = !open;
      el.toggleClass('is-open', open);
      line.setAttr('aria-expanded', open ? 'true' : 'false');
    };
    // The line is a button: Enter or a click unfolds it, Escape anywhere in it folds it again.
    line.addEventListener('click', () => setOpen(body.hidden));
    el.addEventListener('keydown', (ev: KeyboardEvent) => {
      if (ev.key !== 'Escape' || body.hidden) return;
      ev.preventDefault();
      ev.stopPropagation();
      setOpen(false);
      line.focus();
    });
    const t: Thread = { el, row, line, stateEl, body, ask, answer, state, setOpen };
    this.paintThread(t, state);
    return t;
  }

  private paintThread(t: Thread, state: ThreadState): void {
    t.state = state;
    t.el.dataset.state = state;
    if (t.comment) return this.paintComment(t);
    t.stateEl.setText(threadStateWord(state));
  }

  /** The other bot's message in this chat (1.8.0-test.25): a side thread that this turn's answer goes into. */
  private appendDelivered(m: DeliveredMessage, key: string | null, queued: boolean): void {
    const verb = m.kind === 'answer' ? 'answered' : m.kind === 'done' ? 'finished' : m.kind === 'handover' ? 'handed over' : m.kind === 'nudge' ? 'reminder' : 'asked';
    const t = this.makeThread('from', m.from, threadGist(m.text), queued ? 'queued' : 'working', verb);
    this.b2bMessage(m.from, m.text, false, t.ask);
    if (queued && key !== null) this.pendingThreads.set(key, t);
    else this.hostThread(t);
  }

  /** This turn answers a side thread: what it does and says is drawn inside it. */
  private hostThread(t: Thread): void {
    if (this.threadIn !== t) {
      this.sealActivity('done', null);
      this.endThread('answered');
    }
    this.stepsCard = null;
    this.threadIn = t;
    this.paintThread(t, 'working');
  }

  /** Queued side threads whose turn will not come (a stop): failed, never "waits its turn" for good. */
  private dropPendingThreads(): void {
    for (const t of this.pendingThreads.values()) this.paintThread(t, 'failed');
    this.pendingThreads.clear();
  }

  /** The side thread this turn answered is over: its line says how, and the column takes the output again. */
  private endThread(state: 'answered' | 'failed'): void {
    const t = this.threadIn;
    if (!t) return;
    this.threadIn = null;
    // A comment thread's answer goes to its record (a replay tells it again; the record keeps it once).
    if (t.comment) this.callbacks.onCommentAnswered?.(t.comment.id, t.comment.answer.filter((x) => x.trim()).join('\n\n'));
    this.stepsCard = null;
    this.closeToolGroup();
    this.paintThread(t, state);
  }

  /* ------------------------------------------------ comment threads (2.2.0) */

  /**
   * A comment sent from a note, or a reply in its thread: one folded line, "↳ Comment on Plan · Who reviews it? ·
   * answered", that opens onto the words, the comment and the answer, with the place, a reply field and Resolve.
   */
  private appendComment(m: { id: string; reply: boolean; rest: string }, key: string | null, queued: boolean): void {
    this.clearEmptyState();
    this.closeToolGroup();
    const rec = this.callbacks.commentThread?.(m.id) ?? null;
    const { rows } = splitQuoteRows(m.rest);
    const first = rows[0];
    const path = rec?.path ?? first?.source?.path ?? '';
    const name = path.split('/').pop()?.replace(/\.md$/i, '') || 'a note';
    const said = m.reply ? replyWords(m.rest) : (first?.reply || (rec ? threadFirstWords(rec, 400) : ''));
    const el = this.column.createDiv({ cls: 'aic-cthread' });
    el.dataset.thread = m.id;
    const row = el.createDiv({ cls: 'aic-cthread__row' });
    const line = row.createEl('button', { cls: 'aic-cthread__line', type: 'button' });
    line.setAttr('aria-expanded', 'false');
    line.createSpan({ cls: 'aic-cthread__glyph', text: '↳' });
    setIcon(line.createSpan({ cls: 'aic-cthread__face aic-cthread__icon' }), 'message-square');
    const words = line.createSpan({ cls: 'aic-cthread__words' });
    words.createSpan({ cls: 'aic-cthread__who', text: `${m.reply ? 'Reply on' : 'Comment on'} ${name}` });
    words.append(' · ');
    const gist = said.replace(/\s+/g, ' ').trim();
    words.createSpan({ cls: 'aic-cthread__gist', text: gist.length > 90 ? `${gist.slice(0, 89).trimEnd()}…` : gist });
    const stateEl = line.createSpan({ cls: 'aic-cthread__state' });
    const body = el.createDiv({ cls: 'aic-cthread__body' });
    body.hidden = true;
    const ask = body.createDiv({ cls: 'aic-cthread__ask' });
    // The words, as a quiet quote: "Go to the place" below is the one way to them.
    if (!m.reply && first) ask.createDiv({ cls: 'aic-cthread__quote', text: first.quote.replace(/\s+/g, ' ') });
    if (said) this.userText(ask.createDiv({ cls: 'aic-user-text aic-cthread__said' }), said);
    const answer = body.createDiv({ cls: 'aic-cthread__answer' });
    const foot = body.createDiv({ cls: 'aic-cthread__foot aic-cmt-foot' });
    const setOpen = (open: boolean): void => {
      body.hidden = !open;
      el.toggleClass('is-open', open);
      line.setAttr('aria-expanded', open ? 'true' : 'false');
    };
    line.addEventListener('click', () => setOpen(body.hidden));
    el.addEventListener('keydown', (ev: KeyboardEvent) => {
      if (ev.key !== 'Escape' || body.hidden) return;
      ev.preventDefault();
      ev.stopPropagation();
      setOpen(false);
      line.focus();
    });
    const t: Thread = { el, row, line, stateEl, body, ask, answer, state: queued ? 'queued' : 'working', setOpen, comment: { id: m.id, answer: [], foot } };
    this.commentRows.push(t);
    this.paintThread(t, t.state);
    // An older row of the same thread gives its reply field to this one.
    for (const r of this.commentRows) if (r !== t && r.comment?.id === m.id && r.el.isConnected) this.paintComment(r);
    if (queued && key !== null) this.pendingThreads.set(key, t);
    else this.hostThread(t);
  }

  /** A comment row's state word and its foot: answering, answered, resolved; Resolve or Reopen. */
  private paintComment(t: Thread): void {
    const c = t.comment;
    if (!c) return;
    const rec = this.callbacks.commentThread?.(c.id) ?? null;
    const resolved = rec?.state === 'resolved';
    t.el.toggleClass('is-resolved', resolved);
    t.stateEl.setText(resolved ? 'resolved' : threadStateWord(t.state));
    // The foot once the turn is over (a reply field while the bot answers would only wait).
    const live = t.state === 'working' || t.state === 'queued';
    c.foot.empty();
    if (!rec || live) return;
    const go = c.foot.createEl('button', { cls: 'aic-cmt-foot__go ik-btn ik-btn--sm ik-btn--ghost', type: 'button' });
    setIcon(go.createSpan({ cls: 'aic-cmt-foot__icon' }), 'file-text');
    go.createSpan({ text: 'Go to the place' });
    go.addEventListener('click', () => this.callbacks.onCommentGoTo?.(c.id));
    // A reply continues the thread here, in the same chat.
    if (this.callbacks.onCommentReply && this.commentRows.filter((r) => r.comment?.id === c.id).at(-1) === t) {
      const field = c.foot.createEl('input', { cls: 'aic-cmt-foot__reply', type: 'text' });
      field.placeholder = resolved ? 'Reply to open it again  ↵' : 'Reply  ↵';
      field.setAttr('aria-label', 'Reply in this comment thread');
      field.addEventListener('keydown', (ev) => {
        if (ev.key !== 'Enter' || ev.isComposing || !field.value.trim()) return;
        ev.preventDefault();
        const words = field.value.trim();
        field.value = '';
        this.callbacks.onCommentReply?.(c.id, words);
      });
    } else c.foot.createDiv({ cls: 'aic-comment__space' });
    if (this.callbacks.onCommentResolve) {
      const res = c.foot.createEl('button', { cls: 'aic-cmt-foot__resolve ik-btn ik-btn--sm', type: 'button' });
      setIcon(res.createSpan({ cls: 'aic-cmt-foot__icon' }), resolved ? 'rotate-ccw' : 'check');
      res.createSpan({ text: resolved ? 'Reopen' : 'Resolve' });
      setTooltip(res, resolved ? 'Mark it on the note again' : 'Take the mark off the note; the thread stays here');
      res.addEventListener('click', () => this.callbacks.onCommentResolve?.(c.id, !resolved));
    }
  }

  /** The comment threads' records changed: every row says what became of its thread. */
  refreshCommentThreads(): void {
    for (const t of this.commentRows) if (t.el.isConnected) this.paintComment(t);
  }

  /** A comment thread's newest row, unfolded and in view. */
  revealCommentThread(id: string): void {
    const t = [...this.commentRows].reverse().find((r) => r.comment?.id === id && r.el.isConnected);
    if (!t) return;
    t.setOpen(true);
    t.el.scrollIntoView({ block: 'center' });
    t.line.focus();
  }

  /** A message_bot call (1.8.0-test.25): a side thread under this turn, the message in it, the answer to come. False: not drawable. */
  private drawMessaged(toolUseId: string, input: Record<string, unknown> | undefined): boolean {
    const bot = typeof input?.bot === 'string' ? input.bot.trim() : '';
    if (!bot) return false;
    if (this.b2bCalls.has(toolUseId)) return true;
    const session = typeof input?.session === 'string' && input.session.trim() ? input.session.trim() : null;
    const text = typeof input?.text === 'string' ? input.text : typeof input?.message === 'string' ? input.message : '';
    // The bot's own words name it (a name or an id); the plugin knows it by id.
    const to = this.callbacks.party?.({ bot, session })?.party ?? { bot, session };
    const thread = this.makeThread('to', to, threadGist(text), 'sending');
    if (text.trim()) this.ownMessage(thread.ask, text);
    const call = { to, thread, replyId: null, answered: false };
    this.b2bCalls.set(toolUseId, call);
    this.paintSendingState(call);
    return true;
  }

  /** A sending thread's word while it waits: "sending", or "needs you" while the other side waits for the person. */
  private paintSendingState(call: { to: Party; thread: Thread; answered: boolean }): void {
    if (call.answered) return;
    const live = this.callbacks.partyState?.(call.to) ?? null;
    const idle = call.thread.state === 'delivered' || call.thread.state === 'needs-you' ? 'delivered' : 'sending';
    this.paintThread(call.thread, live === 'needs-you' ? 'needs-you' : idle);
  }

  /** The other sessions' states changed (the registry's activity): the waiting side threads say so. */
  refreshPartyStates(): void {
    for (const c of this.b2bCalls.values()) this.paintSendingState(c);
  }

  /** The answer to a message_bot call, inside its thread. A message still waited for: nothing yet. */
  private drawReply(toolUseId: string, output: string, ok: boolean): void {
    const call = this.b2bCalls.get(toolUseId);
    if (!call || call.answered) return;
    const reply = parseReply(output);
    if (!reply) {
      // A refusal in words (no such bot, an empty message): failed, with its reason; nothing to try again.
      if (!ok || output.trim()) this.failThread(call, output.trim().split('\n')[0] ?? '', false);
      else {
        call.answered = true;
        this.paintThread(call.thread, 'answered');
      }
      return;
    }
    call.replyId = reply.id;
    call.to = reply.to;
    if (reply.state === 'failed') {
      this.failThread(call, reply.text, true);
      return;
    }
    let answer = reply.state === 'answered' ? reply.text : null;
    let settled: 'answered' | 'open' | 'done' = 'answered';
    if (answer === null) {
      // Waited for longer than the tool waits: the plugin's record may have the answer by now (a replay), else it comes later.
      const known = this.callbacks.exchange?.(reply.id);
      if ((known?.state === 'answered' || known?.state === 'open' || known?.state === 'done') && known.answer) {
        answer = known.answer;
        settled = known.state;
      }
      else if (known?.state === 'failed') {
        this.failThread(call, known.answer ?? 'The message did not reach it.', true);
        return;
      }
    }
    if (answer === null) {
      call.thread.el.dataset.waiting = reply.id;
      // Delivered (2.1.0): the sender goes on; the answer settles this line when it comes.
      if (reply.state === 'delivered') this.paintThread(call.thread, 'delivered');
      return;
    }
    this.placeReply(call, answer, settled);
  }

  private placeReply(call: { to: Party; thread: Thread; answered: boolean }, answer: string, state: 'answered' | 'open' | 'done' = 'answered'): void {
    call.answered = true;
    const t = call.thread;
    delete t.el.dataset.waiting;
    t.row.querySelector('.aic-thread__retry')?.remove();
    t.answer.empty();
    this.b2bMessage(call.to, answer, false, t.answer);
    this.paintThread(t, state);
  }

  /** The message failed: the line says so, the reason waits inside, and Retry sends it again when it can. */
  private failThread(call: { to: Party; thread: Thread; replyId: string | null; answered: boolean }, why: string, canRetry: boolean): void {
    call.answered = true;
    const t = call.thread;
    delete t.el.dataset.waiting;
    t.answer.empty();
    t.answer.createDiv({ cls: 'aic-b2b-note aic-thread__why', text: why || 'The message did not reach it.' });
    this.paintThread(t, 'failed');
    t.row.querySelector('.aic-thread__retry')?.remove();
    const id = call.replyId;
    const retry = this.callbacks.onRetryExchange;
    if (!canRetry || !id || !retry) return;
    const btn = t.row.createEl('button', { cls: 'aic-thread__retry', type: 'button', text: 'Retry' });
    btn.setAttr('aria-label', `Send it to ${this.partyName(call.to)} again`);
    btn.addEventListener('click', () => {
      // It cannot go again from here: the line stays failed, with its reason.
      if (!retry(id)) return;
      btn.remove();
      call.answered = false;
      t.answer.empty();
      t.el.dataset.waiting = id;
      this.paintThread(t, 'sending');
    });
  }

  /** An answer that came after the tool stopped waiting (1.8.0-test.10), or after a retry: drawn in the thread that waits for it. */
  settleExchange(id: string, state: 'answered' | 'failed' | 'open' | 'done', answer: string): void {
    for (const call of this.b2bCalls.values()) {
      if (call.replyId !== id) continue;
      // Work handed over and answered, now reported finished (2.1.0): only its word changes.
      if (call.answered) {
        if (state === 'done' && call.thread.state === 'open') this.paintThread(call.thread, 'done');
        continue;
      }
      // Work handed over, open, with no answer yet (2.1.1): its word only; the answer, if one comes, is drawn then.
      if (state === 'open' && !answer.trim()) {
        this.paintThread(call.thread, 'open');
        continue;
      }
      if (state === 'failed') this.failThread(call, answer, true);
      else this.placeReply(call, answer, state);
      this.keepWorkingLast();
    }
  }

  /* ------------------------------------------------ never blocked, and what concerns the person (2.1.0) */

  /**
   * The person's message while this chat answers another bot: shown at once at the end of the stream, waiting, and
   * gone when it is sent (its own well takes its place). Returns that removal.
   */
  holdWell(text: string, note: string): () => void {
    this.clearEmptyState();
    const well = this.column.createDiv({ cls: 'aic-user is-queued is-held' });
    this.userText(well.createDiv({ cls: 'aic-user-text' }), text);
    const row = well.createDiv({ cls: 'aic-user-queued-row' });
    const mark = row.createSpan({ cls: 'aic-kicker aic-user-queued', text: 'NEXT' });
    mark.setAttr('aria-label', note);
    setTooltip(mark, note);
    row.createSpan({ cls: 'aic-user-held-note', text: note });
    this.keepWorkingLast();
    well.scrollIntoView({ block: 'nearest' });
    return () => well.remove();
  }

  /** The cards on screen, by id. */
  private readonly jobRows = new Map<string, HTMLDetailsElement>();
  private dockIndex = 0;

  paintJobs(post: BotPost, exchanges: Exchange[]): void {
    const batches = new Map<string, Exchange[]>();
    for (const e of exchanges) if (e.batch) {
      const jobs = batches.get(e.batch) ?? [];
      jobs.push(e);
      batches.set(e.batch, jobs);
    }
    const latest = [...batches.keys()].pop();
    for (const [id, row] of this.jobRows) {
      if (batches.has(id)) continue;
      row.remove();
      this.jobRows.delete(id);
    }
    for (const [id, jobs] of batches) {
      if (!this.jobRows.has(id) && jobs[0]?.report === 'sent' && id !== latest) continue;
      const row = this.jobRows.get(id) ?? this.column.createEl('details', { cls: 'aic-results' });
      this.jobRows.set(id, row);
      const stamp = jobs.map((e) => [e.id, e.state, e.answeredAt, e.report, e.result?.length].join(':')).join('|');
      if (row.dataset.revision === stamp && row.isConnected) continue;
      row.dataset.revision = stamp;
      if (!row.isConnected) this.column.append(row);
      const was = row.open;
      const done = jobs.filter((e) => e.state === 'done' || e.state === 'answered').length;
      const status = jobs[0]?.report;
      const summary = `${done} of ${jobs.length} complete${status === 'retry' ? ' · Report waiting for delivery' : status === 'sent' && jobs.some((e) => e.answeredAt && e.answeredAt > e.at + 900000) ? ' · Updated' : ''}`;
      row.empty();
      row.createEl('summary', { text: summary, attr: { 'aria-label': summary + '. Show exchanges' } });
      if (status === 'retry') row.createEl('button', { text: 'Retry report' }).onclick = () => { void post.flush(id, true, true); };
      for (const e of jobs) {
        row.createDiv({ text: `${post.nameOf(e.to)} · ${e.state}` });
        row.createDiv({ text: e.request });
        row.createDiv({ text: e.result ?? e.answer ?? '' });
        if (e.state === 'failed') row.createEl('button', { text: 'Retry job' }).onclick = () => { void post.retry(e); };
      }
      row.open = was;
    }
  }

  private readonly cardEls = new Map<string, HTMLElement>();

  /**
   * A card from a bot-to-bot thread for the person: in the main column, never folded, with who it is from, what it
   * says, the way to the whole exchange, and how to settle it. Drawn once per card; `cards` is every unsettled one.
   */
  paintCards(cards: ReadonlyArray<{
    draft?: string; id: string; kind: CardKind; from: Party; text: string; title: string; other: Party;
    /** 2.1.3: what the card is in one word, whether it asks, the answers offered, who asked and who passed it on. */
    kindWord?: string; question?: boolean; options?: string[]; fromName?: string; also?: string[];
    /** 2.3.1: made before this chat was opened, so not news for its jump button. */
    old?: boolean;
  }>): void {
    const live = new Set(cards.map((c) => c.id));
    for (const [id, el] of this.cardEls) {
      if (live.has(id)) continue;
      el.remove();
      this.cardEls.delete(id);
    }
    for (const c of cards) {
      const known = this.cardEls.get(c.id);
      // A second bot passed the same question on (2.1.3): the card says so, it is not drawn twice.
      if (known) {
        this.paintCardAlso(known, c.also ?? []);
        continue;
      }
      this.clearEmptyState();
      this.closeToolGroup();
      const el = this.column.createDiv({ cls: `aic-pcard is-${c.kind}${c.question ? ' is-question' : ''}` });
      if (c.old) el.dataset.aicSeen = '1';
      el.setAttr('role', c.question ? 'group' : 'status');
      const who = c.fromName ?? this.partyName(c.from);
      // WHAT IT IS, in one line (2.1.3): Question, Decision, Result, Warning or Note.
      const kindRow = el.createDiv({ cls: 'aic-pcard__kind' });
      const icon = kindRow.createSpan({ cls: 'aic-pcard__icon' });
      const iconWords: Record<CardKind, string> = {
        'for-you': c.question ? `${who} needs your answer` : `${who} wants you to know this`,
        finished: `${who} finished work it was handed`,
        budget: 'Two bots reached the limit of their thread: decide whether they keep going',
        failed: 'A message between bots did not arrive',
        stale: `${who} owes a report and went quiet`,
        overtime: 'A background job runs longer than expected',
      };
      setIcon(icon, c.kind === 'finished' ? 'check' : c.kind === 'failed' ? 'circle-alert' : c.kind === 'budget' ? 'pause' : c.kind === 'stale' ? 'moon' : c.kind === 'overtime' ? 'timer' : c.question ? 'message-circle-question' : 'info');
      icon.setAttr('aria-label', iconWords[c.kind]);
      setTooltip(icon, iconWords[c.kind]);
      kindRow.createSpan({ cls: 'aic-kicker aic-pcard__kindword', text: c.kindWord ?? 'Note' });
      kindRow.createSpan({ cls: 'aic-pcard__kindsub', text: c.question ? 'Answer it here; it goes to the bot that asked.' : c.kind === 'budget' ? 'Choose below.' : 'For you to know.' });
      const head = el.createDiv({ cls: 'aic-pcard__head' });
      const face = head.createSpan({ cls: 'aic-pcard__face' });
      const f = this.callbacks.partyFace?.(face, c.from.bot, 20) ?? null;
      if (f) this.b2bFaces.push(f);
      else face.remove();
      head.createSpan({ cls: 'aic-pcard__title', text: c.question ? `${who} asks` : c.title });
      const body = el.createDiv({ cls: 'aic-pcard__body' });
      body.setText(c.text);
      const whole = body.cloneNode(false) as HTMLElement;
      void this.renderMarkdown(whole, c.text).then(() => {
        body.replaceChildren(...Array.from(whole.childNodes));
      });
      el.createDiv({ cls: 'aic-pcard__also' });
      this.paintCardAlso(el, c.also ?? []);
      const settle = this.callbacks.onSettleCard;
      // ANSWERED ON THE CARD (2.1.3): the options as buttons, or a short reply; it goes to the bot that asked.
      if (c.question && settle) {
        const answer = el.createDiv({ cls: 'aic-pcard__answer' });
        const send = (words: string): void => {
          if (!words.trim()) return;
          for (const b of Array.from(answer.querySelectorAll('button, input'))) (b as HTMLButtonElement).disabled = true;
          input.value = words.trim();
          void Promise.resolve(settle(c.id, 'answer', words.trim())).finally(() => {
            for (const b of Array.from(answer.querySelectorAll('button, input'))) (b as HTMLButtonElement).disabled = false;
          });
        };
        if (c.options?.length) {
          const opts = answer.createDiv({ cls: 'aic-pcard__options' });
          for (const o of c.options) {
            const b = opts.createEl('button', { cls: 'ik-btn ik-btn--sm', type: 'button', text: o });
            const tip = `Answer ${who}: "${o}"`;
            b.setAttr('aria-label', tip);
            setTooltip(b, tip);
            b.addEventListener('click', () => send(o));
          }
        }
        const reply = answer.createDiv({ cls: 'aic-pcard__reply' });
        const input = reply.createEl('input', { cls: 'aic-pcard__input', type: 'text' });
        input.value = c.draft ?? '';
        input.placeholder = c.options?.length ? 'Your answer…' : `Answer ${who}…`;
        input.setAttr('aria-label', `Your answer to ${who}`);
        const go = reply.createEl('button', { cls: 'ik-btn ik-btn--sm', type: 'button', text: 'Send' });
        setTooltip(go, `Send your answer to ${who} (Enter)`);
        go.addEventListener('click', () => send(input.value));
        input.addEventListener('keydown', (ev: KeyboardEvent) => {
          if (ev.key !== 'Enter' || ev.isComposing) return;
          ev.preventDefault();
          send(input.value);
        });
      }
      const foot = el.createDiv({ cls: 'aic-pcard__foot' });
      const open = foot.createEl('button', { cls: 'aic-pcard__link', type: 'button', text: 'Open the exchange' });
      open.hidden = !this.callbacks.onOpenTalk;
      setTooltip(open, 'Show the whole conversation between the bots');
      open.addEventListener('click', () => this.callbacks.onOpenTalk?.(c.other, null, open));
      if (settle) {
        const acts = foot.createDiv({ cls: 'aic-pcard__acts' });
        if (c.kind === 'budget') {
          const stop = acts.createEl('button', { cls: 'ik-btn ik-btn--sm', type: 'button', text: 'Stop here' });
          setTooltip(stop, 'Hold this thread; the held message is not sent');
          stop.addEventListener('click', () => void settle(c.id, 'stop'));
          const go = acts.createEl('button', { cls: 'ik-btn ik-btn--sm', type: 'button', text: 'Keep going' });
          setTooltip(go, `Send the held message; the bots may exchange ${THREAD_BUDGET} more`);
          go.addEventListener('click', () => void settle(c.id, 'go-on'));
        } else {
          const ok = acts.createEl('button', { cls: c.question ? 'aic-pcard__link' : 'ik-btn ik-btn--sm', type: 'button', text: c.question ? 'Dismiss' : 'Got it' });
          setTooltip(ok, c.question ? 'Remove the card without answering' : 'Seen: remove the card');
          ok.addEventListener('click', () => void settle(c.id, 'ok'));
        }
      }
      this.cardEls.set(c.id, el);
      this.keepWorkingLast();
      if (!c.question && this.callbacks.following?.() !== false) el.scrollIntoView({ block: 'nearest' });
    }
    const dock = this.column.closest('.aic-root')?.querySelector<HTMLElement>('.aic-dock');
    if (!dock) return;
    const pending = cards.filter((c) => c.question || c.kind === 'budget');
    const holder = dock.querySelector<HTMLElement>('.aic-decisions') ?? dock.createDiv({ cls: 'aic-decisions' });
    dock.prepend(holder);
    const nav = holder.querySelector<HTMLElement>('.aic-decisions-nav') ?? holder.createDiv({ cls: 'aic-decisions-nav' });
    const display = (): void => {
      this.dockIndex = Math.max(0, Math.min(this.dockIndex, pending.length - 1));
      holder.hidden = !pending.length;
      dock.closest('.aic-root')?.toggleClass('has-decisions', pending.length > 0);
      nav.hidden = pending.length < 2;
      nav.empty();
      nav.createSpan({ text: `Decision ${this.dockIndex + 1} of ${pending.length}`, attr: { 'aria-live': 'polite' } });
      for (const [delta, label] of [[-1, 'Previous'], [1, 'Next']] as const) {
        const button = nav.createEl('button', { text: label, attr: { 'aria-label': label + ' decision' } });
        button.onclick = () => {
          this.dockIndex = (this.dockIndex + delta + pending.length) % pending.length;
          display();
          nav.querySelectorAll('button')[delta === 1 ? 1 : 0]?.focus();
        };
      }
      pending.forEach((c, i) => {
        const el = this.cardEls.get(c.id);
        if (!el) return;
        if (el.parentElement !== holder) holder.append(el);
        el.hidden = i !== this.dockIndex;
        el.setAttr('aria-label', c.title);
      });
    };
    display();
  }

  /** "Also asked by Channela": the bots that passed the same question on. */
  private paintCardAlso(el: HTMLElement, also: readonly string[]): void {
    const row = el.querySelector<HTMLElement>('.aic-pcard__also');
    if (!row) return;
    row.setText(also.length ? `Also passed on by ${andList([...also])}` : '');
    row.toggleClass('is-empty', also.length === 0);
  }

  /** This chat's own bot's message in a sending thread: its face and name, then its words. */
  private ownMessage(parent: HTMLElement, text: string): HTMLElement {
    const msg = parent.createDiv({ cls: 'aic-b2b-msg is-own' });
    const head = msg.createDiv({ cls: 'aic-b2b-msg__head' });
    const wrap = head.createSpan({ cls: 'aic-b2b-msg__face' });
    const face = this.callbacks.face?.(wrap, 20, 'idle', true) ?? null;
    if (face) this.b2bFaces.push(face);
    else wrap.remove();
    head.createSpan({ cls: 'aic-b2b-msg__name', text: this.callbacks.botName?.() ?? 'This bot' });
    const body = msg.createDiv({ cls: 'aic-b2b-msg__body' });
    body.setText(text);
    const whole = body.cloneNode(false) as HTMLElement;
    void this.renderMarkdown(whole, text).then(() => {
      body.replaceChildren(...Array.from(whole.childNodes));
    });
    return msg;
  }

  destroy(): void {
    this.destroyed = true;
    if (this.rowTick) this.rowTick.win.clearTimeout(this.rowTick.id);
    this.rowTick = null;
    this.observer?.disconnect();
    this.observer = null;
    this.quoteBar?.destroy();
    this.unlisten?.();
    this.unlisten = null;
    this.unwireImageMenu?.();
    this.unwireImageMenu = null;
    this.held = [];
    this.quoteBar = null;
    for (const f of this.b2bFaces) f.destroy();
    this.b2bFaces = [];
    this.b2bCalls.clear();
    this.b2bRedo = [];
    for (const live of this.live.values()) live.closed = true;
    this.live.clear();
    this.dropFaces();
    this.wells.clear();
    this.lightbox.close();
    this.blocks.clear();
    this.blockText.clear();
    this.tools.clear();
    this.group = null;
    this.working = null;
    this.thinkingText = '';
  }
}

/* One glyph per tool FAMILY, never per tool: the icon says what kind of thing
   happened (a file was read, a command ran, a search was made) and the
   sentence beside it says which. A new tool the table does not know gets the
   wrench rather than nothing, so the column of icons never has a hole. */
function toolIcon(name: string): string {
  switch (name) {
    case 'Read':
      return 'file-text';
    case 'Write':
    case 'Edit':
    case 'MultiEdit':
    case 'NotebookEdit':
      return 'pencil';
    case 'Bash':
      return 'terminal';
    case 'Glob':
    case 'Grep':
      return 'search';
    case 'WebFetch':
    case 'WebSearch':
      return 'globe';
    case 'Task':
    case 'Agent':
      return 'bot';
    case 'TodoWrite':
      return 'list-checks';
    default:
      return 'wrench';
  }
}

/* THE WORKING ROW'S WORD WHILE A TOOL RUNS (1.8.0-test.7): the app a
   connector belongs to ("using Asana"), else what kind of thing is done. */
export function workingLabelForTool(name: string): string {
  const app = mcpToolParts(name);
  if (app) return app.builtIn ? 'working' : `using ${app.app}`;
  switch (name) {
    case 'Bash': return 'running a command';
    case 'Read': return 'reading';
    case 'Write': case 'Edit': case 'MultiEdit': case 'NotebookEdit': return 'editing';
    case 'Glob': case 'Grep': return 'searching';
    case 'WebFetch': case 'WebSearch': return 'looking on the web';
    case 'Task': case 'Agent': return 'sending a helper';
    default: return 'working';
  }
}

/** What the face does for the working row's label: it thinks while reasoning arrives, and works on anything else ("writing", a tool). */
export function workingFaceState(label: string): FaceState {
  return label === 'thinking' ? 'think' : 'work';
}


/** The pictures of a rendered reply become things that open: named, focusable, and marked for the lightbox. A picture inside a link, an icon or a face is left as it is. */
/* A PDF IN AN ANSWER (2.2.1, Tom 11 Dec 2026: the toolbar said "1 of 2", the page area stayed empty). Obsidian's PDF
   embed draws its first page outside its viewer when its page area already has room while the viewer starts up; the
   viewer then stays at 0 px and draws nothing. Found in the Demo vault: started with no room (the chat's block layout)
   and given its column once the viewer has laid out a page, it draws every page and scrolls like a PDF in a note. So
   each PDF embed gets its column (`is-ready`, styles.css) when its first page exists, or after 10 s whatever happens. */
export function readyPdfEmbeds(root: HTMLElement, waitMs = 10_000): void {
  for (const embed of Array.from(root.querySelectorAll<HTMLElement>('.internal-embed.pdf-embed'))) {
    if (embed.hasClass('is-ready')) continue;
    const ready = (): boolean => !!embed.querySelector('.pdf-container .page');
    if (ready()) {
      embed.addClass('is-ready');
      continue;
    }
    const Observer = embed.ownerDocument.defaultView?.MutationObserver;
    if (!Observer) {
      embed.addClass('is-ready');
      continue;
    }
    const watch = new Observer(() => {
      if (!ready()) return;
      watch.disconnect();
      window.clearTimeout(timer);
      embed.addClass('is-ready');
    });
    const timer = window.setTimeout(() => {
      watch.disconnect();
      embed.addClass('is-ready');
    }, waitMs);
    watch.observe(embed, { childList: true, subtree: true });
  }
}

/* CODE BLOCKS IN THE CHAT (2.2.2, Tom 11 Dec 2026: "we need the option to wrap code blocks and always show a copy to
   clipboard icon"; his German email draft ran off the bubble, and the block was tall with an empty band, Obsidian's own
   copy button drawn as a row of its own at the bottom). Each block gets two quiet buttons in its top-right corner,
   always shown (a touch screen has no hover): wrap, and copy. Prose (no language, text, md, or lines that are mostly
   words) wraps by default; code does not, and scrolls inside its block. A click on wrap is remembered on this computer
   for that kind of block. Copy takes the exact text, never the wrapped layout. */
export function codeBlockTools(root: HTMLElement): void {
  const storage = (() => { try { return root.ownerDocument.defaultView?.localStorage ?? null; } catch { return null; } })();
  for (const pre of Array.from(root.querySelectorAll<HTMLElement>('pre'))) {
    if (pre.hasClass('aic-code') || pre.closest('.aic-tool, .aic-hidden-embed')) continue;
    const code = pre.querySelector('code');
    const text = (code ?? pre).textContent ?? '';
    const language = /language-([\w+-]+)/.exec(code?.className ?? '')?.[1] ?? null;
    const kind: CodeKind = isProseBlock(language, text) ? 'prose' : 'code';
    // Obsidian's own copy button (a row of its own here) gives way to the corner's.
    pre.querySelectorAll('.copy-code-button').forEach((b) => b.remove());
    pre.addClass('aic-code');
    pre.dataset.kind = kind;
    // A slim head row above the code holds its language and the two buttons, so they never sit on the code.
    const box = createDiv({ cls: 'aic-codeblock' });
    pre.replaceWith(box);
    const head = box.createDiv({ cls: 'aic-code-head' });
    head.createSpan({ cls: 'aic-code-lang', text: language && !['text', 'txt', 'plain', 'plaintext'].includes(language.toLowerCase()) ? language : kind === 'prose' ? 'Text' : 'Code' });
    box.appendChild(pre);
    const setWrap = (on: boolean): void => {
      pre.toggleClass('is-wrapped', on);
      box.toggleClass('is-wrapped', on);
      wrap.setAttr('aria-pressed', String(on));
      const words = on ? 'Do not wrap lines' : 'Wrap lines';
      wrap.setAttr('aria-label', words);
      setTooltip(wrap, words);
    };
    const tools = head.createDiv({ cls: 'aic-code-tools' });
    const wrap = tools.createEl('button', { cls: 'aic-code-tool', type: 'button' });
    setIcon(wrap, 'wrap-text');
    const copy = tools.createEl('button', { cls: 'aic-code-tool', type: 'button' });
    setIcon(copy, 'copy');
    copy.setAttr('aria-label', 'Copy');
    setTooltip(copy, 'Copy');
    setWrap(codeWrapFor(kind, storage?.getItem(CODE_WRAP_KEY) ?? null));
    wrap.addEventListener('click', (e) => {
      e.stopPropagation();
      const on = !pre.hasClass('is-wrapped');
      setWrap(on);
      try {
        const prefs = JSON.parse(storage?.getItem(CODE_WRAP_KEY) ?? '{}') as Record<string, boolean>;
        storage?.setItem(CODE_WRAP_KEY, JSON.stringify({ ...prefs, [kind]: on }));
      } catch {
        storage?.setItem(CODE_WRAP_KEY, JSON.stringify({ [kind]: on }));
      }
    });
    copy.addEventListener('click', (e) => {
      e.stopPropagation();
      void navigator.clipboard.writeText(text.replace(/\n$/, '')).then(() => {
        setIcon(copy, 'check');
        copy.setAttr('aria-label', 'Copied');
        setTooltip(copy, 'Copied');
        window.setTimeout(() => {
          setIcon(copy, 'copy');
          copy.setAttr('aria-label', 'Copy');
          setTooltip(copy, 'Copy');
        }, 1500);
      });
    });
  }
}

export function markZoomable(root: HTMLElement): void {
  for (const img of Array.from(root.querySelectorAll('img'))) {
    if (img.closest('a, button, .aic-face, .aic-tool-icon, .aic-thinking-face')) continue;
    img.addClass('aic-zoomable');
    img.tabIndex = 0;
    img.setAttr('role', 'button');
    img.setAttr('aria-label', `Open ${img.alt || 'the image'} full size`);
  }
}

/* ------------------------------------------------------------ 1.8.0-test.18 helpers */

/** What the live line names after its word: the file a file tool works on ("Quote Glacier Gutters.pdf"); else nothing. */
export function workingDetail(name: string, target: string): string {
  if (!target) return '';
  switch (name) {
    case 'Read': case 'Write': case 'Edit': case 'MultiEdit': case 'NotebookEdit': {
      const base = target.split(/[\\/]/).pop() ?? target;
      return base.replace(/\.md$/i, '');
    }
    default:
      return '';
  }
}

/** The live line's words: "Reading Quote Glacier Gutters.pdf", "Thinking", "Running a command". */
export function nowWords(label: string, detail: string): string {
  const head = label ? label.charAt(0).toUpperCase() + label.slice(1) : 'Working';
  return detail ? `${head} ${detail}` : head;
}

/** First start to last end of rows, for a replayed turn's "Worked …" (null when none finished). */
function spanOf(rows: readonly ToolRow[]): number | null {
  let first = Number.POSITIVE_INFINITY;
  let last = Number.NEGATIVE_INFINITY;
  for (const r of rows) {
    if (Number.isFinite(r.startedAt)) first = Math.min(first, r.startedAt);
    if (r.finishedAt !== null && Number.isFinite(r.finishedAt)) last = Math.max(last, r.finishedAt);
  }
  return Number.isFinite(first) && Number.isFinite(last) && last >= first ? last - first : null;
}

/** An INKLINERL status glyph (1.8.0-test.26, ICOR-70): the ICOR kit's own (kit 1.8.0, INKLINE's work states, drawn and
 *  never filled, rule 21; only done green, rule 22), so Holista draws the same glyph as every ICOR plugin. Waiting is the
 *  kit's paused (a dashed ring). */
export function statusGlyph(host: HTMLElement, state: 'open' | 'started' | 'waiting' | 'done' | 'dropped'): void {
  host.empty();
  kitStatusGlyph(host, state === 'waiting' ? 'paused' : state);
}
