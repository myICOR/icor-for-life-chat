/* Where a web link opens, what was found to open it with, and which file
 * "Open artifact" may open. The decisions are pure (src/web/); the one file
 * that touches Obsidian, the shell and the disk only carries them out. */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_SETTINGS, settingsFrom, settingDefinitions, isNote,
  isWebBrowser, webUrl, hasControlChar, webViewerState, chromeHostDirs, detectChromeHelper,
  CHROME_HELPER_MANIFESTS, browserOptions, browserNote, routeWebLink, artifactEntryPath,
} from './build/pure.mjs';

const HOME = '/Users/sam';
const MAC_DIR = `${HOME}/Library/Application Support/Google/Chrome/NativeMessagingHosts`;
const found = (chrome, webViewer = true, platform = 'darwin') => ({ webViewer, chrome, platform });

/* -------------------------------------------------------------- the choice */

test('the stored browser is system by default, and a stored value outside the three is dropped', () => {
  assert.equal(DEFAULT_SETTINGS.webBrowser, 'system');
  assert.equal(settingsFrom({}).webBrowser, 'system');
  assert.equal(settingsFrom({ webBrowser: 'chrome' }).webBrowser, 'chrome');
  assert.equal(settingsFrom({ webBrowser: 'internal' }).webBrowser, 'internal');
  assert.equal(settingsFrom({ webBrowser: 'firefox' }).webBrowser, 'system');
  assert.equal(settingsFrom({ webBrowser: 7 }).webBrowser, 'system');
  assert.ok(isWebBrowser('system') && !isWebBrowser('') && !isWebBrowser(undefined));
});

test('the setting has one dropdown row and one note row, in Conversations', () => {
  const groups = settingDefinitions({ settings: { ...DEFAULT_SETTINGS }, catalog: [], defaultArchiveFolder: 'x' });
  const rows = groups.find((g) => g.heading === 'Conversations').items;
  const dropdowns = rows.filter((r) => !isNote(r) && r.control?.key === 'webBrowser');
  assert.equal(dropdowns.length, 1);
  assert.deepEqual(Object.keys(dropdowns[0].control.options), ['system']);
  assert.ok(rows.some((r) => isNote(r) && r.name === 'Browsers found'));
});

test('the dropdown offers only what was found, and always the stored choice', () => {
  assert.deepEqual(Object.keys(browserOptions('system', undefined)), ['system']);
  assert.deepEqual(Object.keys(browserOptions('system', found({ state: 'installed' }))), ['system', 'internal', 'chrome']);
  assert.deepEqual(Object.keys(browserOptions('system', found({ state: 'not-found' }, false))), ['system']);
  assert.deepEqual(Object.keys(browserOptions('chrome', found({ state: 'not-found' }, false))), ['system', 'chrome'], 'a stored choice stays visible');
  assert.deepEqual(Object.keys(browserOptions('internal', found({ state: 'unknown' }, null))), ['system', 'internal']);
});

/* --------------------------------------------------------------- detection */

test('Chrome\'s helper: only the folders its documentation names are checked', () => {
  assert.deepEqual(chromeHostDirs('darwin', HOME), [MAC_DIR, '/Library/Google/Chrome/NativeMessagingHosts']);
  assert.deepEqual(chromeHostDirs('linux', HOME), [`${HOME}/.config/google-chrome/NativeMessagingHosts`, '/etc/opt/chrome/native-messaging-hosts']);
  assert.equal(chromeHostDirs('win32', 'C:\\Users\\sam'), null, 'Windows keeps it in the registry: not checked');
  assert.equal(chromeHostDirs('other', HOME), null);
});

test('the helper is installed when either manifest is in a Chrome folder', () => {
  for (const name of CHROME_HELPER_MANIFESTS) {
    const r = detectChromeHelper('darwin', HOME, (p) => p === `${MAC_DIR}/${name}`);
    assert.deepEqual(r, { state: 'installed', where: MAC_DIR });
  }
  const system = detectChromeHelper('darwin', HOME, (p) => p === `/Library/Google/Chrome/NativeMessagingHosts/${CHROME_HELPER_MANIFESTS[0]}`);
  assert.equal(system.state, 'installed');
  assert.equal(detectChromeHelper('linux', HOME, (p) => p.endsWith(CHROME_HELPER_MANIFESTS[1])).state, 'installed');
});

test('the helper is not found when no manifest is there, and unknown where it is not checked', () => {
  assert.deepEqual(detectChromeHelper('darwin', HOME, () => false), { state: 'not-found' });
  assert.deepEqual(detectChromeHelper('win32', HOME, () => true), { state: 'unknown' });
  assert.deepEqual(detectChromeHelper('darwin', '', () => true), { state: 'unknown' }, 'no home folder, no guess');
});

test('a disk that throws never throws out of detection', () => {
  assert.deepEqual(detectChromeHelper('darwin', HOME, () => { throw new Error('denied'); }), { state: 'unknown' });
});

test('the Web viewer is read only from the shapes Obsidian is known to have, else absent', () => {
  assert.equal(webViewerState({ plugins: { webviewer: { enabled: true } } }), true);
  assert.equal(webViewerState({ plugins: { webviewer: { enabled: false } } }), false);
  assert.equal(webViewerState({ getPluginById: (id) => (id === 'webviewer' ? { enabled: true } : undefined) }), true);
  assert.equal(webViewerState({ plugins: {} }), null);
  assert.equal(webViewerState({ plugins: { webviewer: { enabled: 'yes' } } }), null);
  assert.equal(webViewerState(undefined), null);
  assert.equal(webViewerState({ getPluginById: () => { throw new Error('x'); } }), null);
});

test('the note says installed, never connected or signed in, and names what it did not check', () => {
  const note = browserNote(found({ state: 'installed', where: MAC_DIR }));
  assert.match(note, /installed/);
  assert.match(note, /does not show the extension is added to Chrome or signed in/);
  assert.doesNotMatch(note, /connected/);
  assert.match(browserNote(found({ state: 'unknown' }, null, 'win32')), /Web viewer: not checked\. .*not checked on this system/);
  assert.match(browserNote(found({ state: 'not-found' }, false)), /Web viewer: off\. Turn it on under Settings, Core plugins/);
  assert.match(browserNote(undefined), /Looking for/);
});

/* ------------------------------------------------------------------ routing */

test('system, always, opens in the system browser', () => {
  assert.deepEqual(routeWebLink('system', true, found({ state: 'installed' })), { opener: 'system' });
  assert.deepEqual(routeWebLink('system', true, undefined), { opener: 'system' });
});

test('the Web viewer is used only while it is on; otherwise the system browser, with a notice', () => {
  assert.deepEqual(routeWebLink('internal', true, found({ state: 'unknown' }, true)), { opener: 'internal' });
  for (const webViewer of [false, null]) {
    const r = routeWebLink('internal', true, found({ state: 'unknown' }, webViewer));
    assert.equal(r.opener, 'system');
    assert.match(r.notice, /Web viewer is off/);
  }
  assert.equal(routeWebLink('internal', true, undefined).opener, 'system');
});

test('Chrome is used on a Mac with the helper installed; otherwise the system browser, with a notice', () => {
  assert.deepEqual(routeWebLink('chrome', true, found({ state: 'installed' })), { opener: 'chrome' });
  for (const state of ['not-found', 'unknown']) {
    const r = routeWebLink('chrome', true, found({ state }));
    assert.equal(r.opener, 'system');
    assert.match(r.notice, /helper was not found/);
  }
  const linux = routeWebLink('chrome', true, found({ state: 'installed' }, true, 'linux'));
  assert.equal(linux.opener, 'system');
  assert.match(linux.notice, /works on a Mac/);
});

test('off the desktop every choice is the system browser, with no notice', () => {
  for (const choice of ['internal', 'system', 'chrome']) {
    assert.deepEqual(routeWebLink(choice, false, found({ state: 'installed' })), { opener: 'system' });
  }
});

/* --------------------------------------------------------------- the links */

test('only web links open: http and https, one line, nothing that starts like a flag', () => {
  assert.equal(webUrl('https://example.com/a?b=1'), 'https://example.com/a?b=1');
  assert.equal(webUrl('  http://example.com  '), 'http://example.com/');
  for (const bad of ['file:///Users/sam/page.html', 'javascript:alert(1)', 'obsidian://open?vault=x', 'mailto:a@b.c', 'data:text/html,hi',
    '-a Calculator', '/Users/sam/x', 'example.com', '', 'https://exa mple.com', 'https://example.com\nhttps://evil.example', '#heading', 'ftp://example.com']) {
    assert.equal(webUrl(bad), null, bad);
  }
  assert.ok(hasControlChar('a\tb') && hasControlChar('a\u007fb') && !hasControlChar('plain text'));
});

/* ----------------------------------------------------------- Open artifact */

test('Open artifact: the page is the note\'s folder plus its entry, index.html by default', () => {
  const note = '04 Notes/Artifacts/Launch dashboard/Launch dashboard.md';
  assert.deepEqual(artifactEntryPath(note, undefined), { ok: true, path: '04 Notes/Artifacts/Launch dashboard/index.html' });
  assert.deepEqual(artifactEntryPath(note, ''), { ok: true, path: '04 Notes/Artifacts/Launch dashboard/index.html' });
  assert.deepEqual(artifactEntryPath(note, ' index.html '), { ok: true, path: '04 Notes/Artifacts/Launch dashboard/index.html' });
  assert.deepEqual(artifactEntryPath(note, 'pages/two.HTML'), { ok: true, path: '04 Notes/Artifacts/Launch dashboard/pages/two.HTML' });
  assert.deepEqual(artifactEntryPath(note, './index.htm'), { ok: true, path: '04 Notes/Artifacts/Launch dashboard/index.htm' });
  assert.deepEqual(artifactEntryPath('Loose.md', 'index.html'), { ok: true, path: 'index.html' }, 'a note at the vault root');
});

test('Open artifact: an entry cannot leave the folder, name an absolute path, or be anything but a web page', () => {
  const note = '04 Notes/Artifacts/X/X.md';
  for (const bad of ['../other/index.html', 'a/../../index.html', '..', '/etc/hosts.html', '\\\\server\\share\\a.html', 'C:\\a.html',
    'file:///x.html', 'https://example.com/index.html', 'run.command', 'Tool.app', 'script.sh', 'index.html.exe', 'notes.md', 'dir/', 'a\nb.html']) {
    const r = artifactEntryPath(note, bad);
    assert.equal(r.ok, false, `${bad} was let through as ${r.path}`);
    assert.ok(r.reason.length > 0);
  }
  for (const odd of [7, true, {}, ['index.html']]) assert.equal(artifactEntryPath(note, odd).ok, false);
});
