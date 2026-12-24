// Run with: gjs -m tests/run.js
import System from 'system';
import {runAll, removeTempDirs} from './support.js';

// Imported here, not statically, so the temporary files are removed even if a test file fails to load.
let failed;
try {
    await import('./model.test.js');
    await import('./providers.test.js');
    await import('./runtime.test.js');
    await import('./helpers.test.js');
    await import('./message.test.js');
    await import('./review.test.js');
    await import('./views.test.js');
    await import('./rules.test.js');
    await import('./bars.test.js');
    await import('./ui.test.js');
    failed = await runAll();
} finally {
    removeTempDirs();
}
System.exit(failed === 0 ? 0 : 1);
