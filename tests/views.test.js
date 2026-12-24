import Gio from 'gi://Gio';

import {test, assertEqual} from './support.js';
import {KEY, STEP_PX, scrollKeyStep} from '../lib/scroll-keys.js';

const REPO = Gio.File.new_for_uri(import.meta.url)
    .get_parent()
    .get_parent()
    .get_path();

const area = (value, upper, pageSize = 100) => ({value, lower: 0, upper, pageSize});

test('scroll keys: content shorter than the area does not scroll, and Down leaves at once', () => {
    const short = area(0, 50);
    assertEqual(scrollKeyStep(KEY.Down, short), {value: 0, leave: true});
    assertEqual(scrollKeyStep(KEY.Up, short), {value: 0, leave: false});
    assertEqual(scrollKeyStep(KEY.PageDown, short), {value: 0, leave: false});
    assertEqual(scrollKeyStep(KEY.End, short), {value: 0, leave: false});
});

test('scroll keys: Down steps by STEP_PX and leaves only at the bottom', () => {
    const a = area(0, 500);
    assertEqual(scrollKeyStep(KEY.Down, a), {value: STEP_PX, leave: false});
    assertEqual(scrollKeyStep(KEY.Down, area(400, 500)), {value: 400, leave: true});
    assertEqual(scrollKeyStep(KEY.Down, area(390, 500)), {value: 400, leave: false});
});

test('scroll keys: Up steps by STEP_PX and stops at the top', () => {
    assertEqual(scrollKeyStep(KEY.Up, area(80, 500)), {value: 40, leave: false});
    assertEqual(scrollKeyStep(KEY.Up, area(0, 500)), {value: 0, leave: false});
    assertEqual(scrollKeyStep(KEY.Up, area(10, 500)), {value: 0, leave: false});
});

test('scroll keys: page keys move by a page and stop at the extremes', () => {
    assertEqual(scrollKeyStep(KEY.PageDown, area(0, 500)).value, 100);
    assertEqual(scrollKeyStep(KEY.PageDown, area(350, 500)).value, 400);
    assertEqual(scrollKeyStep(KEY.PageUp, area(150, 500)).value, 50);
    assertEqual(scrollKeyStep(KEY.PageUp, area(20, 500)).value, 0);
});

test('scroll keys: Home and End go to the extremes without leaving the area', () => {
    assertEqual(scrollKeyStep(KEY.End, area(0, 500)), {value: 400, leave: false});
    assertEqual(scrollKeyStep(KEY.Home, area(300, 500)), {value: 0, leave: false});
});

test('scroll keys: other keys are not ours', () => {
    assertEqual(scrollKeyStep(0xff0d, area(0, 500)), null);
});

test('stylesheet: the bar fills and the elapsed-time tick are styled', () => {
    const [, bytes] = Gio.File.new_for_path(`${REPO}/stylesheet.css`).load_contents(null);
    const css = new TextDecoder().decode(bytes).replace(/\/\*[\s\S]*?\*\//g, '');
    const styled = (selector, property) =>
        new RegExp(`(?:^|\\n)${selector.replace(/\./g, '\\.')}\\s*\\{[^}]*\\b${property}:`).test(css);
    // A fill or a tick without a size measures 0 and never shows.
    const needed = [
        ['.ai-usage-fill', 'background-color'],
        ['.ai-usage-fill-warn', 'background-color'],
        ['.ai-usage-fill-hot', 'background-color'],
        ['.ai-usage-track-mini .ai-usage-fill', 'height'],
        ['.ai-usage-track-row .ai-usage-fill', 'height'],
        ['.ai-usage-tick', 'width'],
        ['.ai-usage-tick', 'height'],
        ['.ai-usage-tick', 'background-color'],
    ];
    assertEqual(
        needed.filter(([selector, property]) => !styled(selector, property)),
        [],
    );
});
