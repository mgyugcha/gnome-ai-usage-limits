import Gio from 'gi://Gio';
import Adw from 'gi://Adw';

import {ExtensionPreferences} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

import {PROVIDERS} from './providers/index.js';
import {
    canTurnOnLimit,
    userIdOf,
    userNameOf,
    withProviderEnabled,
    isProviderEnabled,
    knownLimits,
    limitTitle,
    isWindowOnBar,
    limitRowWrite,
} from './lib/prefs.js';
import {restoreReadings} from './lib/persist.js';
import {_} from './lib/i18n.js';

const REPO_URL = 'https://github.com/mgyugcha/gnome-ai-usage-limits';

const USER_PROVIDERS = PROVIDERS.filter((p, i) => PROVIDERS.findIndex(q => userIdOf(q) === userIdOf(p)) === i);

function providersGroup(settings) {
    const group = new Adw.PreferencesGroup({
        title: _('Providers'),
        description: _(
            'Turn a provider off to stop reading it. It then disappears from the top bar and the menu. Providers that are not installed never appear.',
        ),
    });
    for (const p of USER_PROVIDERS) {
        const userId = userIdOf(p);
        const row = new Adw.SwitchRow({title: userNameOf(p)});
        row.set_active(isProviderEnabled({hiddenProviders: settings.get_strv('hidden-providers')}, userId));
        row.connect('notify::active', () => {
            const hidden = settings.get_strv('hidden-providers');
            settings.set_strv('hidden-providers', withProviderEnabled(hidden, userId, row.get_active()));
        });
        group.add(row);
    }
    return group;
}

function limitRow(settings, limits, item, resets) {
    const row = new Adw.SwitchRow({title: limitTitle(PROVIDERS, item.providerId, item.label)});
    const knownOf = limits.filter(e => e.providerId === item.providerId);
    const current = () => ({
        hiddenWindows: settings.get_strv('hidden-windows'),
        shownWindows: settings.get_strv('shown-windows'),
    });
    const subtitle = item.offBarByDefault ? _('Off by default') : '';
    row.set_subtitle(subtitle);
    row.set_active(isWindowOnBar(current(), item.providerId, item));
    resets.push(() => row.set_subtitle(subtitle));
    row.connect('notify::active', () => {
        const prefs = current();
        const wanted = row.get_active();
        // Nothing to write: this is the switch going back after a refusal. Its notify can arrive
        // after set_active() returns, so it is told apart by the stored value, not by a flag.
        if (wanted === isWindowOnBar(prefs, item.providerId, item)) return;
        if (wanted && !canTurnOnLimit(prefs, item.providerId, knownOf, item.id)) {
            row.set_subtitle(_('The top bar already shows the maximum of three limits for this provider.'));
            row.set_active(false);
            return;
        }
        const {setting, value} = limitRowWrite(item, prefs, wanted);
        settings.set_strv(setting, value);
        // A change can make room, so no row keeps an earlier refusal.
        for (const reset of resets) reset();
    });
    return row;
}

function limitsGroup(settings) {
    const restored = restoreReadings(settings.get_string('last-readings'), PROVIDERS);
    const limits = knownLimits(settings.get_value('known-windows').deep_unpack(), restored);
    const group = new Adw.PreferencesGroup({
        title: _('Limits that count in the top bar'),
        description:
            limits.length === 0
                ? _('Limits appear here after the first reading of each provider.')
                : _('The top bar shows each limit turned on here, shortest first. At most three per provider.'),
    });
    const resets = [];
    for (const item of limits) group.add(limitRow(settings, limits, item, resets));
    return group;
}

function appearanceGroup(settings) {
    const group = new Adw.PreferencesGroup({title: _('Appearance')});
    const bars = new Adw.SwitchRow({title: _('Usage bars in the menu')});
    settings.bind('show-bars', bars, 'active', Gio.SettingsBindFlags.DEFAULT);
    const reset = new Adw.SwitchRow({
        title: _('Reset time in the top bar'),
        subtitle: _('Adds the time until the first limit shown resets.'),
    });
    settings.bind('show-reset-time', reset, 'active', Gio.SettingsBindFlags.DEFAULT);
    group.add(bars);
    group.add(reset);
    return group;
}

function link(title, subtitle, url) {
    const row = new Adw.ActionRow({title, subtitle, activatable: true});
    row.connect('activated', () => Gio.AppInfo.launch_default_for_uri(url, null));
    return row;
}

function aboutGroup() {
    const group = new Adw.PreferencesGroup({title: _('About')});
    group.add(link(_('Author'), 'Michael Yugcha', REPO_URL));
    group.add(link(_('Project'), REPO_URL, REPO_URL));
    group.add(
        new Adw.ActionRow({
            title: _('Credits'),
            subtitle: _('Based on herdr-usage-limits by Anton Nozikov, MIT License. See THIRD-PARTY-NOTICES.md.'),
        }),
    );
    return group;
}

export default class AIUsageLimitsPreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const settings = this.getSettings();

        const bar = new Adw.PreferencesPage({title: _('Top bar'), icon_name: 'view-dual-symbolic'});
        bar.add(providersGroup(settings));
        bar.add(limitsGroup(settings));
        bar.add(appearanceGroup(settings));
        window.add(bar);

        const about = new Adw.PreferencesPage({title: _('About'), icon_name: 'dialog-information-symbolic'});
        about.add(aboutGroup());
        window.add(about);
    }
}
