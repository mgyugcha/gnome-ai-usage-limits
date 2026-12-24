// Builds the real indicator, menu and extension. gjs cannot load St, Clutter or resource:// modules,
// so the test runs a temporary copy of the sources with those imports pointed at shell-fakes.js, and
// with a runner that starts no process. The distributed code is not changed.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {test, assertEqual, assertTrue, tempDir} from './support.js';
import {Label, Main, St} from './shell-fakes.js';
import {barEntries, menuGroups, updatedText} from '../lib/model.js';
import {makeWindow, okReport, spendReport, errorReport} from '../lib/report.js';
import {KEY} from '../lib/scroll-keys.js';
import {PROVIDERS} from '../providers/index.js';

const REPO = Gio.File.new_for_uri(import.meta.url)
    .get_parent()
    .get_parent();
const COPY = tempDir('ui');
const FAKES = REPO.get_child('tests').get_child('shell-fakes.js').get_uri();
const SHELL_IMPORT = /import (?:\* as )?\{?(\w+)\}? from '(?:gi:\/\/(?:St|Clutter|GObject)|resource:\/\/[^']+)';/g;

function write(path, text) {
    GLib.mkdir_with_parents(GLib.path_get_dirname(path), 0o700);
    GLib.file_set_contents(path, text);
}

function copySource(relative) {
    const [, bytes] = REPO.resolve_relative_path(relative).load_contents(null);
    const text = new TextDecoder().decode(bytes);
    write(`${COPY}/${relative}`, text.replace(SHELL_IMPORT, `import {$1} from '${FAKES}';`));
}

for (const dir of ['lib', 'providers', 'ui']) {
    const list = REPO.get_child(dir).enumerate_children('standard::name', Gio.FileQueryInfoFlags.NONE, null);
    for (let info = list.next_file(null); info; info = list.next_file(null)) copySource(`${dir}/${info.get_name()}`);
}
copySource('extension.js');
copySource('prefs.js');
write(`${COPY}/io/runner.js`, 'export const runHelper = async (dir, p) => globalThis.fakeHelper(p);\n');

const load = async path => import(Gio.File.new_for_path(`${COPY}/${path}`).get_uri());

const NOW = Math.floor(Date.now() / 1000);
const prefs = {hiddenProviders: [], hiddenWindows: [], shownWindows: [], showBars: true, showResetTime: true};
const session = makeWindow({id: 'session', long: '5-hour', percent: 75, resetsAt: NOW + 7200, durationSec: 18000});
const weekly = makeWindow({id: 'weekly_all', long: 'Weekly', percent: 95, resetsAt: NOW + 86400, durationSec: 604800});
const good = (report, lastGood = report) => ({report, lastGood, installed: true});

function modelOf(states, over = {}) {
    const p = {...prefs, ...over};
    const groups = menuGroups(PROVIDERS, states, p, NOW);
    return {
        entries: barEntries(PROVIDERS, states, p, NOW),
        groups,
        updatedText: updatedText(groups, NOW),
        theme: 'light',
        refreshEnabled: true,
    };
}

const walk = actor => [actor, ...actor.children.flatMap(walk)];
const texts = actor =>
    walk(actor)
        .filter(a => a instanceof Label && a.visible)
        .map(a => a.text);

// What the layout does once the actors are on screen: every track gets a width.
function allocate(actor) {
    for (const track of walk(actor).filter(a => a.handlers['notify::width'])) {
        track.width = 300;
        track.emit('notify::width');
    }
}

test('ui: the bar and the menu are built for every kind of content, also while the menu is open', async () => {
    const {UsageIndicator} = await load('ui/indicator.js');
    let refreshed = 0;
    const indicator = new UsageIndicator({
        onRefresh: () => refreshed++,
        onPreferences: () => {},
        iconDir: '/icons',
    });
    const {menu} = indicator;
    const show = (states, over) => {
        indicator.update(modelOf(states, over));
        allocate(indicator);
        allocate(menu.box);
        return texts(menu.box);
    };
    const reading = okReport(NOW, [session, weekly], 'pro');
    const items = [...menu.box.children];

    let shown = show({claude: good(reading)});
    for (const text of ['Claude · Pro', '5-hour', '75%', 'Weekly', '95%'])
        assertTrue(shown.includes(text), `${text} in ${shown}`);
    assertEqual(texts(indicator), ['75% · 2 h 0 min', '·', '95%']);

    shown = show({pi: good(spendReport(NOW, 1500, 2000)), opencode: good(spendReport(NOW, 0, 0))});
    assertTrue(shown.includes('Today: 2k tokens · Last 7 days: 2k tokens'), `tokens in ${shown}`);
    assertTrue(shown.includes('No use in the last 7 days'), `idle in ${shown}`);

    menu.isOpen = true;
    shown = show({claude: good(errorReport('boom'), reading)});
    for (const text of ['boom', 'Last reading just now', '75%'])
        assertTrue(shown.includes(text), `${text} in ${shown}`);
    assertTrue(show({}).includes('Loading…'), 'loading');
    assertTrue(show({claude: good(okReport(NOW - 3600, [session]))}).includes('Last reading 1 h ago'), 'old');
    assertTrue(show({claude: good(reading)}, {showBars: false}).includes('75%'), 'no bars');
    shown = show({}, {hiddenProviders: PROVIDERS.map(p => p.userId ?? p.id)});
    assertTrue(shown.includes('No providers with readings yet'), `${shown}`);
    assertEqual(texts(indicator), []);
    assertEqual(
        menu.box.children.filter(a => items.includes(a)),
        items,
        'the items are not recreated',
    );

    const [scroll, , refresh] = items;
    scroll.emit('key-press-event', {get_key_symbol: () => KEY.End});
    scroll.emit('key-press-event', {get_key_symbol: () => KEY.Down});
    assertTrue(refresh.focused, 'Down at the bottom moves to Refresh');
    refresh.emit('activate');
    assertEqual(refreshed, 1);
    indicator.destroy();
});

function fakeSettings(values) {
    const settings = new St.Widget();
    const set = (key, value) => {
        values[key] = value;
        settings.emit('changed', key);
    };
    return Object.assign(settings, {
        get_string: key => values[key],
        get_strv: key => values[key] ?? [],
        get_boolean: () => true,
        get_value: key => values[key],
        set_string: set,
        set_value: set,
        set_strv: set,
    });
}

test('extension: enable() with a saved limit, a read, Refresh, a settings change and disable()', async () => {
    const {default: AIUsageLimits} = await load('extension.js');
    const reply = percent =>
        JSON.stringify({
            type: 'control_response',
            response: {subtype: 'success', response: {rate_limits: {limits: [{kind: 'session', percent}]}}},
        });
    globalThis.fakeHelper = p => (p.id === 'claude' ? {code: 0, stdout: reply(31)} : {code: 127, stdout: ''});
    const settings = fakeSettings({
        'last-readings': JSON.stringify({claude: {observedAt: NOW, plan: 'pro', windows: [session], spend: null}}),
        'known-windows': new GLib.Variant('a(sssb)', []),
    });
    const extension = Object.assign(new AIUsageLimits(), {
        uuid: 'test',
        dir: {get_path: () => COPY},
        getSettings: () => settings,
        openPreferences: () => {},
    });
    const settle = () =>
        new Promise(resolve => GLib.timeout_add(GLib.PRIORITY_DEFAULT, 20, () => (resolve(), GLib.SOURCE_REMOVE)));

    extension.enable();
    const colorHandlers = () => Object.keys(St.Settings.get().handlers);
    assertEqual(colorHandlers(), ['notify::color-scheme']);
    const indicator = Main.indicator;
    try {
        assertTrue(texts(indicator.menu.box).includes('75%'), 'the saved limit is drawn before the first read');
        await settle();
        assertTrue(texts(indicator.menu.box).includes('31%'), 'the read limit is drawn');
        indicator.menu.box.children[2].emit('activate');
        await settle();
        settings.set_strv('hidden-providers', ['claude']);
        assertTrue(!texts(indicator.menu.box).includes('31%'), 'a turned-off provider leaves the menu');
    } finally {
        extension.disable();
        delete globalThis.fakeHelper;
    }
    assertEqual([indicator.destroyed, Object.keys(settings.handlers), colorHandlers()], [true, [], []]);
});

function descendants(widget) {
    const found = [widget];
    for (let child = widget.get_first_child(); child; child = child.get_next_sibling())
        found.push(...descendants(child));
    return found;
}

// Real Adw widgets, because when the notify of a reverted switch arrives is up to them. No window is
// shown, but GTK still needs a display.
test('preferences: a fourth limit is refused with a notice, which goes away once there is room', async () => {
    const {default: Gtk} = await import('gi://Gtk?version=4.0');
    const {default: Adw} = await import('gi://Adw');
    if (!Gtk.init_check()) {
        print('     skipped: no display');
        return;
    }
    Adw.init();
    const source = Gio.SettingsSchemaSource.new_from_directory(
        REPO.get_child('schemas').get_path(),
        Gio.SettingsSchemaSource.get_default(),
        false,
    );
    const settings = new Gio.Settings({
        settings_schema: source.lookup('org.gnome.shell.extensions.ai-usage-limits', true),
        backend: Gio.memory_settings_backend_new(),
    });
    const ids = ['session', 'weekly_all', 'weekly_scoped:Opus', 'weekly_scoped:Sonnet'];
    const known = ids.map(id => ['claude', id, id, id.includes(':')]);
    settings.set_value('known-windows', new GLib.Variant('a(sssb)', known));

    const {default: Preferences} = await load('prefs.js');
    const preferences = Object.assign(new Preferences(), {getSettings: () => settings});
    const pages = [];
    preferences.fillPreferencesWindow({add: page => pages.push(page)});
    const rows = pages.flatMap(descendants).filter(w => w instanceof Adw.SwitchRow);
    const row = title => rows.find(r => r.title === `Claude · ${title}`);
    const [session, opus, sonnet] = [row('5-hour'), row('Weekly · Opus'), row('Weekly · Sonnet')];
    const state = () => [sonnet.active, sonnet.subtitle, settings.get_strv('shown-windows').length];
    const notice = 'The top bar already shows the maximum of three limits for this provider.';

    opus.active = true;
    sonnet.active = true;
    assertEqual(state(), [false, notice, 1]);
    sonnet.active = true;
    assertEqual(state(), [false, notice, 1], 'refused again');
    session.active = false;
    assertEqual(state(), [false, 'Off by default', 1], 'there is room now');
    sonnet.active = true;
    assertEqual(state(), [true, 'Off by default', 2]);
});
