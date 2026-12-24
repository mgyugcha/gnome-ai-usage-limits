// X keysyms, as Clutter uses them: no Clutter import, so this can be tested without a shell.
export const KEY = {Home: 0xff50, Up: 0xff52, Down: 0xff54, PageUp: 0xff55, PageDown: 0xff56, End: 0xff57};
export const STEP_PX = 40;

// Returns {value, leave}, or null for a key that is not ours. `leave` is true for Down at the
// bottom, so the caller can move focus on to the controls below.
export function scrollKeyStep(symbol, {value, lower, upper, pageSize}) {
    const top = lower;
    const bottom = Math.max(top, upper - pageSize);
    const clamp = v => Math.min(bottom, Math.max(top, v));
    switch (symbol) {
        case KEY.Down:
            return value < bottom ? {value: clamp(value + STEP_PX), leave: false} : {value, leave: true};
        case KEY.Up:
            return value > top ? {value: clamp(value - STEP_PX), leave: false} : {value, leave: false};
        case KEY.PageDown:
            return {value: clamp(value + pageSize), leave: false};
        case KEY.PageUp:
            return {value: clamp(value - pageSize), leave: false};
        case KEY.Home:
            return {value: top, leave: false};
        case KEY.End:
            return {value: bottom, leave: false};
        default:
            return null;
    }
}
