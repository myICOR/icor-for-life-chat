/* THE FIRST-RUN SETUP, in the chat itself (1.3.0, the release check's F9).
 *
 * On a computer without Claude Code, a fresh install looked like it did
 * nothing: the chat opened, a message went nowhere, and the one hint sat in
 * the Bots tab. Now the chat says what is missing and walks a new member
 * through it, mouse first, in plain words: install Claude Code, sign in with
 * their Claude plan, check again. The plugin installs nothing and never sees a
 * login: each button puts a line in a terminal (or on the clipboard) for the
 * member to run themselves, as provider/install.ts always has.
 *
 * The words are pure (setupSteps), so node:test reads them; the drawing is a
 * small DOM builder on top. */

export type SetupStage = 'install' | 'signin' | 'ready';

export interface SetupStep {
  id: 'install' | 'signin' | 'check';
  title: string;
  body: string;
  button: string;
  state: 'done' | 'now' | 'next';
}

export interface SetupWords {
  title: string;
  intro: string;
  steps: SetupStep[];
  footnote: string;
}

/** What the card says at each stage, for this computer and whether ICOR Terminal is here. */
export function setupWords(stage: SetupStage, platform: 'darwin' | 'win32' | 'linux', terminal: boolean): SetupWords {
  const shell = platform === 'win32' ? 'PowerShell' : 'Terminal';
  const openShell = platform === 'darwin'
    ? 'open the Terminal app (press ⌘ Space, type Terminal, press Return), paste with ⌘ V'
    : platform === 'win32'
      ? 'open PowerShell from the Start menu, paste with Ctrl V'
      : 'open a terminal, paste with Ctrl Shift V';
  const typedOr = (what: string) => terminal
    ? `A terminal opens below with ${what} already typed. Click into it and press Return.`
    : `${what.charAt(0).toUpperCase()}${what.slice(1)} is copied for you: ${openShell}, and press Return.`;
  const install: SetupStep = {
    id: 'install',
    title: 'Install Claude Code',
    body: platform === 'win32'
      ? 'Click Install: the install page opens. Follow its Windows steps in PowerShell, then come back here.'
      : `Click Install. ${typedOr('the install line')} Wait until it says it is done (about a minute). The install page opens too, if you want to read along.`,
    button: 'Install',
    state: stage === 'install' ? 'now' : 'done',
  };
  const signin: SetupStep = {
    id: 'signin',
    title: 'Sign in with your Claude account',
    body: `Click Sign in. ${typedOr('the word claude')} Choose your Claude account (Pro or Max), sign in in the browser window that opens, then close the ${shell.toLowerCase()} window.`,
    button: 'Sign in',
    state: stage === 'install' ? 'next' : stage === 'signin' ? 'now' : 'done',
  };
  const check: SetupStep = {
    id: 'check',
    title: 'Check and start',
    body: 'Click Check again. When Claude Code is found, this card goes away and you can write your first message.',
    button: 'Check again',
    state: stage === 'ready' ? 'done' : 'next',
  };
  return {
    title: stage === 'signin' ? 'One more step: sign in' : 'Set up your AI, once',
    intro: stage === 'signin'
      ? 'Claude Code is installed, but it is not signed in yet, so your message could not be answered. Sign in once with your Claude account and send it again.'
      : 'Your bots answer with Claude Code, the free app from Anthropic, on your own Claude plan. It is not on this computer yet. Three steps, about five minutes. Nothing is installed without you.',
    steps: [install, signin, check],
    footnote: 'No Claude plan? You can use your own API key instead: Settings, ICOR Agents, Engine.',
  };
}

/** True when a session's words mean Claude Code is not signed in. */
export function isSignInError(text: string | null | undefined): boolean {
  if (!text) return false;
  return /please run \/login|not logged in|invalid api key|oauth token (?:has )?expired|authentication_error|\/login to (?:sign|log) ?in/i.test(text);
}

export interface SetupActions {
  install: () => void;
  signIn: () => void;
  check: () => Promise<void> | void;
  openSettings?: () => void;
}

/** Draw the card into `host` (emptied first). */
export function renderSetupCard(host: HTMLElement, words: SetupWords, actions: SetupActions): void {
  host.empty();
  host.addClass('aic-setup');
  host.setAttr('role', 'region');
  host.setAttr('aria-label', words.title);
  host.createDiv({ cls: 'aic-setup__title', text: words.title });
  host.createDiv({ cls: 'aic-setup__intro', text: words.intro });
  const list = host.createEl('ol', { cls: 'aic-setup__steps' });
  for (const step of words.steps) {
    const li = list.createEl('li', { cls: `aic-setup__step is-${step.state}` });
    const head = li.createDiv({ cls: 'aic-setup__step-head' });
    head.createSpan({ cls: 'aic-setup__step-title', text: step.title });
    if (step.state === 'done') head.createSpan({ cls: 'aic-setup__done', text: 'Done' });
    li.createDiv({ cls: 'aic-setup__step-body', text: step.body });
    if (step.state === 'done') continue;
    const btn = li.createEl('button', {
      cls: `ik-btn ik-btn--sm aic-setup__btn${step.state === 'now' ? ' is-now' : ''}`,
      text: step.button,
      type: 'button',
    });
    btn.addEventListener('click', () => {
      if (step.id === 'install') actions.install();
      else if (step.id === 'signin') actions.signIn();
      else {
        btn.disabled = true;
        btn.setText('Checking…');
        void Promise.resolve(actions.check()).finally(() => {
          if (btn.isConnected) {
            btn.disabled = false;
            btn.setText(step.button);
          }
        });
      }
    });
  }
  const foot = host.createDiv({ cls: 'aic-setup__foot', text: words.footnote });
  if (actions.openSettings) {
    foot.addClass('is-link');
    foot.setAttr('role', 'link');
    foot.setAttr('tabindex', '0');
    foot.addEventListener('click', () => actions.openSettings?.());
    foot.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') actions.openSettings?.();
    });
  }
}
