// Stand-ins for the shell modules, which gjs cannot load outside GNOME Shell. As GJS does, they
// reject undefined: as a constructor property, as a later assignment and as a child.
export function defined(what, value) {
    if (value === undefined) throw new Error(`Invalid value 'undefined' for ${what}`);
    return value;
}

const stage = {focus: null};

// Enter goes to whatever has the focus, and does something only on a menu item.
export const pressEnter = () => stage.focus?.activate?.();

export class Actor {
    constructor(...args) {
        this._init(...args);
    }

    _init(props = {}) {
        this.children = [];
        this.classes = new Set();
        this.handlers = {};
        this.visible = true;
        this.width = 0;
        this.height = 6;
        for (const [key, value] of Object.entries(props))
            this[key] = defined(`property ${key} in object initializer`, value);
        for (const cls of (this.style_class ?? '').split(' ').filter(Boolean)) this.classes.add(cls);
        if (this.child) this.children.push(this.child);
    }

    add_child(child) {
        this.children.push(defined('argument child', child));
    }
    destroy_all_children() {
        this.children = [];
    }
    add_style_class_name(cls) {
        this.classes.add(defined('argument style_class', cls));
    }
    remove_style_class_name(cls) {
        this.classes.delete(defined('argument style_class', cls));
    }
    connect(signal, handler) {
        this.handlers[signal] = handler;
        return signal;
    }
    disconnect(signal) {
        delete this.handlers[signal];
    }
    emit(signal, ...args) {
        return this.handlers[signal]?.(this, ...args);
    }
    set_width(value) {
        this.width = defined('argument width', value);
    }
    set_x(value) {
        this.x = defined('argument x', value);
    }
    set_y(value) {
        this.y = defined('argument y', value);
    }
    get_preferred_width() {
        return [2, 2];
    }
    get_preferred_height() {
        return [6, 6];
    }
    get_text_direction() {
        return Clutter.TextDirection.LTR;
    }
    grab_key_focus() {
        stage.focus = this;
    }
    has_key_focus() {
        return stage.focus === this;
    }
    get focused() {
        return this.has_key_focus();
    }
    destroy() {
        this.destroyed = true;
    }
}

for (const name of ['text', 'opacity', 'visible', 'accessible_name', 'reactive']) {
    Object.defineProperty(Actor.prototype, name, {
        get() {
            return this[`_${name}`];
        },
        set(value) {
            this[`_${name}`] = defined(`property ${name}`, value);
        },
    });
}

export class Label extends Actor {}

class ScrollView extends Actor {
    _init(props) {
        super._init(props);
        this.vadjustment = {value: 0, lower: 0, upper: 500, page_size: 100};
    }
}

const colorSettings = new Actor();

export const St = {
    Widget: Actor,
    BoxLayout: Actor,
    Icon: Actor,
    Label,
    ScrollView,
    PolicyType: {NEVER: 2, AUTOMATIC: 1},
    Settings: {get: () => colorSettings},
};

export const Clutter = {
    ActorAlign: {START: 1, CENTER: 2, END: 3},
    Orientation: {VERTICAL: 1},
    TextDirection: {LTR: 1, RTL: 2},
    EVENT_PROPAGATE: false,
    EVENT_STOP: true,
};

export const GObject = {registerClass: cls => cls};

class Menu {
    constructor() {
        this.box = new Actor();
        this.actor = new Actor();
    }
    setSourceAlignment(value) {
        defined('argument alignment', value);
    }
    addMenuItem(item) {
        // Not enumerable: the tests compare actors as JSON.
        Object.defineProperty(item, 'topMenu', {value: this});
        this.box.add_child(item);
    }
    after(item) {
        return this.box.children[this.box.children.indexOf(item) + 1];
    }
    close() {
        this.isOpen = false;
    }
}

export const PanelMenu = {
    Button: class extends Actor {
        _init(alignment, name) {
            super._init({accessible_name: name});
            this.menu = new Menu();
        }
    },
};

export const PopupMenu = {
    PopupSeparatorMenuItem: class extends Actor {},
    PopupMenuItem: class extends Actor {
        _init(text) {
            super._init({reactive: true});
            this.label = new Label({text});
            this.add_child(this.label);
        }
        // As in the shell: the menu closes after an item's "activate" signal.
        activate(event) {
            this.emit('activate', event);
            this.topMenu.close();
        }
        get sensitive() {
            return this.reactive;
        }
        get actor() {
            return this;
        }
        setSensitive(sensitive) {
            this.reactive = sensitive;
            if (!sensitive && this.has_key_focus()) this.topMenu.after(this)?.grab_key_focus();
        }
    },
};

export const Main = {
    indicator: null,
    panel: {
        addToStatusArea(uuid, indicator) {
            Main.indicator = defined('argument indicator', indicator);
        },
    },
    getStyleVariant: () => 'dark',
};

export class Extension {}
export class ExtensionPreferences {}
