// Adapted from herdr-usage-limits (MIT, Anton Nozikov), providers/index.js @ cfa2583.
// Differs from upstream: a fixed list, without per-account Claude providers.
import claude from './claude.js';
import codex from './codex.js';
import agy from './agy.js';
import opencode from './opencode.js';
import opencodeGo from './opencode-go.js';
import pi from './pi.js';

export const PROVIDERS = [claude, codex, agy, opencode, opencodeGo, pi];
