import Gio from 'gi://Gio';
import GObject from 'gi://GObject';
import St from 'gi://St';
import Clutter from 'gi://Clutter';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import {_, fmt} from '../lib/i18n.js';
import {scrollKeyStep} from '../lib/scroll-keys.js';
import {placeBar} from './bars.js';

// St has no CSS opacity, so dimming is set on the actor. Secondary text is always DETAIL, so an
// old detail is never brighter than a fresh one. Errors and percentages are never dimmed.
const OPACITY = {DETAIL: 190, STALE: 230};
const THEME_CLASSES = ['ai-usage-dark', 'ai-usage-light'];

export function setTheme(actor, theme) {
    for (const cls of THEME_CLASSES) actor.remove_style_class_name(cls);
    actor.add_style_class_name(`ai-usage-${theme}`);
}

function label(text, styleClass = '', extra = {}) {
    return new St.Label({text, style_class: styleClass, x_expand: true, ...extra});
}

const withOpacity = (actor, value) => {
    actor.opacity = value;
    return actor;
};

const secondary = actor => withOpacity(actor, OPACITY.DETAIL);

export function providerIcon(iconDir, file) {
    return new St.Icon({
        gicon: Gio.FileIcon.new(Gio.File.new_for_path(`${iconDir}/${file}`)),
        style_class: 'ai-usage-provider-icon',
    });
}

function progressBar(row) {
    const track = new St.Widget({
        style_class: 'ai-usage-track ai-usage-track-row',
        x_expand: true,
        clip_to_allocation: false,
    });
    const fill = new St.Widget({style_class: `ai-usage-fill ai-usage-fill-${row.level}`});
    track.add_child(fill);
    const parts = {fill};
    if (row.tick != null) {
        parts.tick = new St.Widget({style_class: 'ai-usage-tick'});
        track.add_child(parts.tick);
    }
    track.connect('notify::width', () => placeBar(track, parts, {fill: row.fill, tick: row.tick}));
    return track;
}

function limitRow(row, stale) {
    const box = new St.BoxLayout({
        orientation: Clutter.Orientation.VERTICAL,
        x_expand: true,
        style_class: 'ai-usage-row',
    });
    const head = new St.BoxLayout({x_expand: true});
    const name = label(row.label);
    head.add_child(stale ? withOpacity(name, OPACITY.STALE) : name);
    head.add_child(label(row.percentText, `ai-usage-percent ai-usage-${row.level}`, {x_align: Clutter.ActorAlign.END}));
    box.add_child(head);
    if (row.showBar) {
        const bar = progressBar(row);
        box.add_child(stale ? withOpacity(bar, OPACITY.STALE) : bar);
    }
    if (row.detail) box.add_child(secondary(label(row.detail, 'ai-usage-detail')));
    return box;
}

function spendLine(group) {
    if (group.idle) return _('No use in the last 7 days');
    if (!group.spend) return null;
    return fmt(_('Today: {today} tokens · Last 7 days: {week} tokens'), group.spend);
}

function statusBox(s) {
    const box = new St.BoxLayout({orientation: Clutter.Orientation.VERTICAL, x_expand: true});
    const line = label(s.text, s.failed ? 'ai-usage-error' : '');
    box.add_child(s.stale ? withOpacity(line, OPACITY.STALE) : line);
    if (s.lastGoodText) box.add_child(secondary(label(s.lastGoodText, 'ai-usage-detail')));
    return box;
}

function groupBox(group, iconDir) {
    const box = new St.BoxLayout({
        orientation: Clutter.Orientation.VERTICAL,
        x_expand: true,
    });
    const head = new St.BoxLayout({x_expand: true, style_class: 'ai-usage-head'});
    head.add_child(providerIcon(iconDir, group.iconFile));
    const title = group.plan ? `${group.name} · ${group.plan}` : group.name;
    head.add_child(label(title, 'ai-usage-title'));
    box.add_child(head);
    for (const s of group.status) box.add_child(statusBox(s));
    for (const row of group.rows) box.add_child(limitRow(row, group.dimRows));
    const spend = spendLine(group);
    if (spend) box.add_child(secondary(label(spend, 'ai-usage-detail')));
    // A limit row has its own bottom padding. Any other last line gets it here, so the gap to the
    // separator does not depend on what the group ends with.
    const endsWithRow = group.rows.length > 0 && !spend;
    if (!endsWithRow) box.add_style_class_name('ai-usage-group-end');
    return box;
}

function separator() {
    return new St.Widget({style_class: 'ai-usage-separator', x_expand: true});
}

function groupsInto(body, groups, iconDir) {
    body.destroy_all_children();
    if (groups.length === 0) body.add_child(secondary(label(_('No providers with readings yet'), 'ai-usage-detail')));
    groups.forEach((group, i) => {
        if (i > 0) body.add_child(separator());
        body.add_child(groupBox(group, iconDir));
    });
}

// The menu closes on an item's "activate" signal. Refresh runs its action without emitting it, as
// the shell's own PopupSwitchMenuItem does to keep the menu open.
const RefreshItem = GObject.registerClass(
    class AIUsageRefreshItem extends PopupMenu.PopupMenuItem {
        _init(onRefresh) {
            super._init(_('Refresh'));
            this._onRefresh = onRefresh;
        }

        activate(_event) {
            if (this.sensitive) this._onRefresh();
        }
    },
);

// The menu items are created once and never destroyed: an activate handler never destroys its own
// item, and focus survives live updates. The groups are not a menu item, because a non-reactive
// item is styled as insensitive. Their scroll area has no height of its own: the shell limits the
// menu to the work area, and only this area can shrink, so the items below stay visible.
export function createMenu(menu, actions, iconDir) {
    const body = new St.BoxLayout({
        orientation: Clutter.Orientation.VERTICAL,
        x_expand: true,
        style_class: 'ai-usage-body',
    });
    const scroll = new St.ScrollView({
        style_class: 'ai-usage-scroll',
        reactive: true,
        can_focus: true,
        hscrollbar_policy: St.PolicyType.NEVER,
        vscrollbar_policy: St.PolicyType.AUTOMATIC,
        // The bar sits in the body's right padding instead of taking width from the content.
        overlay_scrollbars: true,
        x_expand: true,
        child: body,
    });
    const parts = {menu, body, scroll, iconDir};
    scroll.connect('key-press-event', (actor, event) => {
        const adjustment = actor.vadjustment;
        const step = scrollKeyStep(event.get_key_symbol(), {
            value: adjustment.value,
            lower: adjustment.lower,
            upper: adjustment.upper,
            pageSize: adjustment.page_size,
        });
        if (!step) return Clutter.EVENT_PROPAGATE;
        adjustment.value = step.value;
        if (step.leave) (parts.refresh.reactive ? parts.refresh : parts.prefs).actor.grab_key_focus();
        return Clutter.EVENT_STOP;
    });
    menu.box.add_child(scroll);
    menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
    parts.refresh = new RefreshItem(() => actions.onRefresh());
    menu.addMenuItem(parts.refresh);
    parts.prefs = new PopupMenu.PopupMenuItem(_('Preferences'));
    parts.prefs.connect('activate', () => actions.onPreferences());
    menu.addMenuItem(parts.prefs);
    parts.updated = secondary(label('', 'ai-usage-detail ai-usage-updated', {visible: false}));
    menu.box.add_child(parts.updated);
    return parts;
}

export function renderMenu(parts, model) {
    const adjustment = parts.scroll.vadjustment;
    const position = adjustment.value;
    setTheme(parts.menu.actor, model.theme);
    groupsInto(parts.body, model.groups, parts.iconDir);
    adjustment.value = position;
    const leavingRefresh = !model.refreshEnabled && parts.refresh.has_key_focus();
    parts.refresh.label.text = model.refreshing ? _('Refreshing…') : _('Refresh');
    parts.refresh.setSensitive(model.refreshEnabled);
    // To the list, where Enter does nothing: the shell would leave it on Preferences, and a second
    // Enter would open them.
    if (leavingRefresh) parts.scroll.grab_key_focus();
    parts.updated.text = model.updatedText ?? '';
    parts.updated.visible = model.updatedText != null;
}
