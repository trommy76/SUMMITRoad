// Builds the Windows installer, taking the version from the repository's VERSION file.
import { readFileSync } from 'node:fs';
import { build, Platform } from 'electron-builder';

const version = readFileSync(new URL('../../VERSION', import.meta.url), 'utf8').trim();
await build({ targets: Platform.WINDOWS.createTarget(), publish: 'never', config: { extraMetadata: { version } } });
