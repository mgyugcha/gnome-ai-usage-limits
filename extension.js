import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import St from 'gi://St';

import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {PROVIDERS} from './providers/index.js';
import {createContext, readProvider} from './io/readers.js';
import {crashedState, fetchedState} from './lib/fetch-state.js';
import {barEntries, menuGroups, themeOf, updatedText} from './lib/model.js';
import {enabledProviders, newlyEnabled, readPrefs} from './lib/prefs.js';
import {mergeKnownWindows, restoreReadings, serializeReadings} from './lib/persist.js';
import {
    REFRESH_COOLDOWN_S,
    beginRead,
    createRun,
    dueReads,
    finishRead,
    refreshCoolingDown,
    stopRun,
} from './lib/run.js';
import {UsageIndicator} from './ui/indicator.js';

const TICK_S = 60;
const KNOWN_WINDOWS = 'known-windows';
const KNOWN_WINDOWS_TYPE = 'a(sssb)';
const READINGS = 'last-readings';

const nowS = () => Math.floor(Date.now() / 1000);

export default class AIUsageLimitsExtension extends Extension {
    enable() {
        this._settings = this.getSettings();
        this._context = createContext(this.dir.get_path());
        this._stSettings = St.Settings.get();
        this._knownJson = JSON.stringify(this._settings.get_value(KNOWN_WINDOWS).deep_unpack());
        this._readingsJson = this._settings.get_string(READINGS);
        this._lastManualAtS = null;
        this._cooldownSource = 0;
        this._refreshing = false;
        this._reads = new Map();
        this._enabledIds = new Set(this._enabled().map(p => p.id));

        this._indicator = new UsageIndicator({
            onRefresh: () => this._refreshNow(),
            onPreferences: () => this.openPreferences(),
            iconDir: `${this.dir.get_path()}/icons`,
        });
        Main.panel.addToStatusArea(this.uuid, this._indicator, 0, 'right');

        const restored = restoreReadings(this._readingsJson, PROVIDERS);
        this._run = createRun(restored, new Gio.Cancellable(), PROVIDERS, nowS());

        // The two keys the extension writes itself need no new render.
        this._settingsSignal = this._settings.connect('changed', (_settings, key) => {
            if (key !== READINGS && key !== KNOWN_WINDOWS) this._onSettingsChanged();
        });
        this._colorSignal = this._stSettings.connect('notify::color-scheme', () => this._render());
        this._tickSource = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, TICK_S, () => {
            this._fetchDue();
            this._render();
            return GLib.SOURCE_CONTINUE;
        });

        // Rendered before returning, so the menu has its content before any click.
        this._render();
        this._fetchDue();
    }

    disable() {
        if (this._tickSource) {
            GLib.source_remove(this._tickSource);
            this._tickSource = 0;
        }
        if (this._cooldownSource) {
            GLib.source_remove(this._cooldownSource);
            this._cooldownSource = 0;
        }
        this._settings.disconnect(this._settingsSignal);
        this._stSettings.disconnect(this._colorSignal);
        stopRun(this._run);
        this._run = null;
        this._indicator.destroy();
        this._indicator = null;
        this._settings = null;
        this._context = null;
        this._stSettings = null;
        this._enabledIds = null;
        this._reads = null;
        this._refreshing = false;
        this._knownJson = null;
        this._readingsJson = null;
        this._lastManualAtS = null;
    }

    _fetchDue() {
        const run = this._run;
        for (const p of dueReads(run, this._enabled(), nowS())) this._fetch(run, p);
    }

    _enabled() {
        return enabledProviders(PROVIDERS, readPrefs(this._settings));
    }

    _onSettingsChanged() {
        const run = this._run;
        const enabled = this._enabled();
        for (const p of newlyEnabled([...this._enabledIds], enabled)) this._fetch(run, p);
        this._enabledIds = new Set(enabled.map(p => p.id));
        this._storeReadings(run.states);
        this._render();
    }

    _refreshNow() {
        const run = this._run;
        if (this._refreshing || refreshCoolingDown(this._lastManualAtS, nowS())) return;
        this._lastManualAtS = nowS();
        this._refreshing = true;
        const reads = this._enabled().map(p => this._fetch(run, p));
        Promise.allSettled(reads).then(() => {
            if (run !== this._run) return;
            this._refreshing = false;
            this._render();
        });
        if (this._cooldownSource) GLib.source_remove(this._cooldownSource);
        this._cooldownSource = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, REFRESH_COOLDOWN_S, () => {
            this._cooldownSource = 0;
            // The timer can fire up to a second early, which would leave Refresh off until the next tick.
            this._lastManualAtS = null;
            this._render();
            return GLib.SOURCE_REMOVE;
        });
        this._render();
    }

    // Resolves when the provider's read ends, also when one was already under way.
    _fetch(run, p) {
        const begun = beginRead(run, p, nowS());
        if (!begun) return this._reads.get(p.id);
        const read = readProvider(this._context, p, run.cancellable)
            .then(result => fetchedState(begun.prev, p, result, nowS()))
            .catch(error => {
                console.error(error);
                return crashedState(begun.prev, p);
            })
            .then(next => {
                if (finishRead(run, p, next)) this._applied(run);
            });
        this._reads.set(p.id, read);
        return read;
    }

    _applied(run) {
        this._storeKnownWindows(run.states);
        this._storeReadings(run.states);
        this._render();
    }

    _storeReadings(states) {
        const json = serializeReadings(states, this._enabled());
        if (json === this._readingsJson) return;
        this._readingsJson = json;
        this._settings.set_string(READINGS, json);
    }

    _storeKnownWindows(states) {
        const stored = this._settings.get_value(KNOWN_WINDOWS).deep_unpack();
        const merged = mergeKnownWindows(stored, states, PROVIDERS);
        const json = JSON.stringify(merged);
        if (json === this._knownJson) return;
        this._knownJson = json;
        this._settings.set_value(KNOWN_WINDOWS, new GLib.Variant(KNOWN_WINDOWS_TYPE, merged));
    }

    _render() {
        const prefs = readPrefs(this._settings);
        const now = nowS();
        const states = this._run.states;
        const groups = menuGroups(PROVIDERS, states, prefs, now);
        this._indicator.update({
            entries: barEntries(PROVIDERS, states, prefs, now),
            groups,
            updatedText: updatedText(groups, now),
            theme: themeOf(Main.getStyleVariant()),
            refreshEnabled: !this._refreshing && !refreshCoolingDown(this._lastManualAtS, now),
            refreshing: this._refreshing,
        });
    }
}
