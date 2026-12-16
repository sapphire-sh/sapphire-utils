import { spawnSync } from 'node:child_process';
import {
	copyFileSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	readdirSync,
	rmSync,
	writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const scriptPath = fileURLToPath(new URL('update-sibling-dependencies.sh', import.meta.url));

// Answers the version lookup, logs every other command and fails the one named in FAILING_NPM_COMMAND.
const npmStub = `#!/bin/zsh
if [[ "$1" == "view" ]]; then
  echo "2.0.0"
  exit
fi
echo "$*" >> "$NPM_LOG"
[[ "$1" != "$FAILING_NPM_COMMAND" ]]
`;

const installCommand = 'install --no-audit --no-fund --ignore-scripts';

const formatManifest = (version: string, scripts: Record<string, string> = {}) =>
	`${JSON.stringify({ name: 'alpha', scripts, dependencies: { '@sapphire-sh/utils': version } }, null, '\t')}\n`;

// The script passes sed -i its suffix as a separate argument, the form the macOS sed takes.
describe.runIf(process.platform === 'darwin')('update-sibling-dependencies', () => {
	let parentDirectory = '';

	beforeEach(() => {
		parentDirectory = mkdtempSync(join(tmpdir(), 'update-sibling-dependencies-'));
		mkdirSync(join(parentDirectory, 'bin'));
		writeFileSync(join(parentDirectory, 'bin', 'npm'), npmStub, { mode: 0o755 });
		mkdirSync(join(parentDirectory, 'sapphire-utils', 'scripts'), { recursive: true });
		writeFileSync(join(parentDirectory, 'sapphire-utils', 'package.json'), '{ "version": "2.0.0" }\n');
		copyFileSync(scriptPath, join(parentDirectory, 'sapphire-utils', 'scripts', 'update-sibling-dependencies.sh'));
		mkdirSync(join(parentDirectory, 'alpha'));
	});

	afterEach(() => {
		rmSync(parentDirectory, { recursive: true, force: true });
	});

	const writeManifest = (content: string) => {
		writeFileSync(join(parentDirectory, 'alpha', 'package.json'), content);
	};

	const readManifest = () => readFileSync(join(parentDirectory, 'alpha', 'package.json'), 'utf-8');

	const runScript = (failingNpmCommand = '') => {
		const logPath = join(parentDirectory, 'npm.log');
		rmSync(logPath, { force: true });

		const { stdout } = spawnSync(
			'/bin/zsh',
			[join(parentDirectory, 'sapphire-utils', 'scripts', 'update-sibling-dependencies.sh')],
			{
				encoding: 'utf-8',
				env: {
					...process.env,
					PATH: [join(parentDirectory, 'bin'), process.env.PATH].join(':'),
					NPM_LOG: logPath,
					FAILING_NPM_COMMAND: failingNpmCommand,
				},
			},
		);

		return {
			commands: existsSync(logPath) ? readFileSync(logPath, 'utf-8').trimEnd().split('\n') : [],
			output: stdout.trimEnd().split('\n').slice(2),
		};
	};

	it('restores package.json when npm install fails and installs again on the next run', () => {
		writeManifest(formatManifest('^1.0.0'));

		expect(runScript('install')).toEqual({
			commands: [installCommand],
			output: ['alpha: 1.0.0 → 2.0.0', 'alpha: npm install failed, package.json restored'],
		});
		expect(readManifest()).toBe(formatManifest('^1.0.0'));

		expect(runScript()).toEqual({ commands: [installCommand], output: ['alpha: 1.0.0 → 2.0.0'] });
		expect(readManifest()).toBe(formatManifest('^2.0.0'));
	});

	it('installs, bootstraps and installs again when the project has a bootstrap script', () => {
		writeManifest(formatManifest('^1.0.0', { bootstrap: 'sapphire-bootstrap' }));

		expect(runScript()).toEqual({
			commands: [installCommand, 'run bootstrap', installCommand],
			output: ['alpha: 1.0.0 → 2.0.0'],
		});
		expect(readdirSync(join(parentDirectory, 'alpha'))).toEqual(['package.json']);
	});

	it('reports a failed bootstrap without installing again', () => {
		writeManifest(formatManifest('^1.0.0', { bootstrap: 'sapphire-bootstrap' }));

		expect(runScript('run')).toEqual({
			commands: [installCommand, 'run bootstrap'],
			output: ['alpha: 1.0.0 → 2.0.0', 'alpha: bootstrap failed (manual fix needed)'],
		});
	});
});
