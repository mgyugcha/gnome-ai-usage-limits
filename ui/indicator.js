import GObject from 'gi://GObject';
import St from 'gi://St';
import Clutter from 'gi://Clutter';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import {_} from '../lib/i18n.js';
import {createMenu, providerIcon, renderMenu, setTheme} from './menu.js';
import {placeBar} from './bars.js';

const GAUGE_ICON = 'view-dual-symbolic';
const STALE_ICON_OPACITY = 110;

function miniBar(limit) {
    const track = new St.Widget({
        style_class: 'ai-usage-track ai-usage-track-mini',
        x_expand: false,
        y_expand: false,
        x_align: Clutter.ActorAlign.CENTER,
        y_align: Clutter.ActorAlign.CENTER,
    });
    const fill = new St.Widget({
        style_class: `ai-usage-fill ai-usage-fill-${limit.level}`,
        x_expand: false,
        x_align: Clutter.ActorAlign.START,
    });
    track.add_child(fill);
    track.connect('notify::width', () => placeBar(track, {fill}, {fill: limit.fill}));
    return track;
}

function barsColumn(limits) {
    const column = new St.BoxLayout({
        orientation: Clutter.Orientation.VERTICAL,
        x_expand: false,
        y_expand: false,
        y_align: Clutter.ActorAlign.CENTER,
        style_class: 'ai-usage-bars',
    });
    for (const limit of limits) column.add_child(miniBar(limit));
    return column;
}

function numbersLine(limits) {
    const line = new St.BoxLayout({y_align: Clutter.ActorAlign.CENTER, style_class: 'ai-usage-numbers'});
    limits.forEach((limit, i) => {
        if (i > 0) line.add_child(new St.Label({text: '·', y_align: Clutter.ActorAlign.CENTER}));
        line.add_child(
            new St.Label({
                text: limit.text,
                style_class: `ai-usage-${limit.level}`,
                y_align: Clutter.ActorAlign.CENTER,
            }),
        );
    });
    return line;
}

const UsageIndicator = GObject.registerClass(
    class UsageIndicator extends PanelMenu.Button {
        _init({onRefresh, onPreferences, iconDir}) {
            super._init(1.0, _('AI usage limits'), false);
            // The menu ends where the button ends and grows towards the start. In RTL the shell
            // mirrors the arrow alignment (1.0 above) but not the source one, so it is mirrored here.
            this.menu.setSourceAlignment(this.menu.actor.get_text_direction() === Clutter.TextDirection.RTL ? 0 : 1);
            this._iconDir = iconDir;
            this._bar = new St.BoxLayout({y_align: Clutter.ActorAlign.CENTER, style_class: 'ai-usage-bar'});
            this.add_child(this._bar);
            this._parts = createMenu(this.menu, {onRefresh, onPreferences}, iconDir);
        }

        update(model) {
            this._renderBar(model.entries);
            setTheme(this, model.theme);
            renderMenu(this._parts, model);
        }

        _renderBar(entries) {
            this._bar.destroy_all_children();
            if (entries.length === 0) {
                this._bar.add_child(new St.Icon({icon_name: GAUGE_ICON, style_class: 'system-status-icon'}));
                this.accessible_name = _('AI usage limits');
                return;
            }
            for (const entry of entries) {
                const item = new St.BoxLayout({y_align: Clutter.ActorAlign.CENTER, style_class: 'ai-usage-entry'});
                item.accessible_name = entry.accessibleName;
                const icon = providerIcon(this._iconDir, entry.iconFile);
                if (entry.stale) icon.opacity = STALE_ICON_OPACITY;
                item.add_child(icon);
                item.add_child(barsColumn(entry.limits));
                item.add_child(numbersLine(entry.limits));
                this._bar.add_child(item);
            }
            this.accessible_name = entries.map(e => e.accessibleName).join('. ');
        }
    },
);

export {UsageIndicator};
