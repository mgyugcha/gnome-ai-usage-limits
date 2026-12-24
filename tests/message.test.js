import {test, assertEqual} from './support.js';
import {fmt} from '../lib/i18n.js';
import {timeLeft, ago, tokens, level} from '../lib/format.js';

test('fmt fills named placeholders and leaves unknown ones alone', () => {
    assertEqual(fmt('Resets in {time}', {time: '2 h'}), 'Resets in 2 h');
    assertEqual(fmt('{a} and {b}', {a: 1}), '1 and {b}');
});

test('timeLeft: short, hours and days', () => {
    assertEqual(
        [timeLeft(30), timeLeft(45 * 60), timeLeft(3 * 3600 + 5 * 60), timeLeft(2 * 86400 + 3 * 3600)],
        ['<1 min', '45 min', '3 h 5 min', '2 d 3 h'],
    );
});

test('ago: relative phrases', () => {
    const now = 10000;
    assertEqual(
        [ago(now - 30, now), ago(now - 600, now), ago(now - 7200, now), ago(now - 2 * 86400, now)],
        ['just now', '10 min ago', '2 h ago', '2 d ago'],
    );
});

test('tokens and levels', () => {
    assertEqual([tokens(999), tokens(1500), tokens(2500000)], ['999', '2k', '2.5M']);
    assertEqual([level(69.9), level(70), level(89.9), level(90)], ['ok', 'warn', 'warn', 'hot']);
});
