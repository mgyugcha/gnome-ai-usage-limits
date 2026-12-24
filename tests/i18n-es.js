// Run with LANGUAGE=es and AI_USAGE_LIMITS_LOCALE=<dir with es/LC_MESSAGES/ai-usage-limits.mo>
// (make test-es builds that catalog from po/es.po). The other tests expect English, so this
// file runs in its own process.
import GLib from 'gi://GLib';
import System from 'system';

import {test, assertEqual, runAll} from './support.js';
import {_} from '../lib/i18n.js';
import {labelOf} from '../lib/labels.js';
import {knownLimits, limitTitle} from '../lib/prefs.js';
import {restoreReadings} from '../lib/persist.js';
import {PROVIDERS} from '../providers/index.js';

const dir = GLib.getenv('AI_USAGE_LIMITS_LOCALE');
if (dir) globalThis.imports.gettext.bindtextdomain('ai-usage-limits', dir);

const NOW = 1798000000;
const HOUR = 3600;
const WEEK = 7 * 24 * HOUR;

test('the Spanish catalog is in effect (LANGUAGE=es)', () => {
    assertEqual([_('5-hour'), _('Weekly'), _('others')], ['5 horas', 'Semanal', 'otros']);
});

test('labels: Antigravity third-party and own limits are built in Spanish from the id', () => {
    assertEqual(labelOf('agy', {id: '3p-5h', durationSec: null}), '5 horas · otros');
    assertEqual(labelOf('agy', {id: 'gemini-weekly', durationSec: null}), 'Semanal');
});

test('labels: Claude, OpenCode Go and Codex default limits are built in Spanish', () => {
    assertEqual(labelOf('claude', {id: 'weekly_scoped:Opus', durationSec: WEEK}), 'Semanal · Opus');
    assertEqual(labelOf('opencode-go', {id: 'monthly', durationSec: null}), 'Mensual');
    assertEqual(labelOf('codex', {id: 'codex:primary', durationSec: 5 * HOUR}), '5 horas');
});

test('restore: a label saved in English is shown in Spanish', () => {
    const saved = JSON.stringify({
        codex: {
            plan: null,
            observedAt: NOW,
            spend: null,
            windows: [
                {
                    id: 'codex:primary',
                    long: 'Limit of 5 hours',
                    percent: 10,
                    resetsAt: NOW + HOUR,
                    durationSec: 5 * HOUR,
                },
            ],
        },
        agy: {
            plan: null,
            observedAt: NOW,
            spend: null,
            windows: [
                {
                    id: '3p-weekly',
                    long: 'Weekly · others',
                    percent: 30,
                    resetsAt: NOW + HOUR,
                    durationSec: WEEK,
                },
            ],
        },
    });
    const restored = restoreReadings(saved, PROVIDERS);
    assertEqual(restored.codex.lastGood.windows[0].long, '5 horas');
    assertEqual(restored.agy.lastGood.windows[0].long, 'Semanal · otros');
});

test('preferences: a row of a provider that is turned off has a Spanish title', () => {
    const [item] = knownLimits([['agy', '3p-5h', 'Antigravity · 5-hour · others', false]], {});
    assertEqual(limitTitle(PROVIDERS, 'agy', item.label), 'Antigravity · 5 horas · otros');
    assertEqual(limitTitle(PROVIDERS, 'opencode-go', 'Mensual'), 'OpenCode · Mensual');
});

test('menu: the status, error and "updated" lines are in Spanish', () => {
    const [go, spend] = ['opencode-go', 'opencode'].map(id => PROVIDERS.find(p => p.id === id));
    assertEqual(
        [go.failedText(), spend.failedText()],
        ['No se pudieron leer los límites', 'No se pudieron leer los tokens'],
    );
    assertEqual([_('Last reading {ago}'), _('updated {ago}')], ['Última lectura {ago}', 'actualizado {ago}']);
});

const code = await runAll();
System.exit(code === 0 ? 0 : 1);
