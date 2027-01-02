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

// Answers the version lookup, logs every other command, runs BOOTSTRAP_COMMAND as the bootstrap script and fails the logged command whose position is FAILING_COMMAND_NUMBER.
const npmStub = `#!/bin/zsh
if [[ "$1" == "view" ]]; then
  echo "2.0.0"
  exit
fi
echo "$*" >> "$NPM_LOG"
[[ "$1" == "run" ]] && eval "$BOOTSTRAP_COMMAND"
[[ "$(wc -l < "$NPM_LOG")" -ne "$FAILING_COMMAND_NUMBER" ]]
`;

const installCommand = 'install --no-audit --no-fund --ignore-scripts';

const bootstrapScripts = { scripts: { bootstrap: 'sapphire-bootstrap' } };
const renameProjectCommand = "sed -i '' s/alpha/beta/ package.json";

const formatManifest = (version: string, fields: Record<string, Record<string, string>> = {}) =>
	`${JSON.stringify({ name: 'alpha', ...fields, dependencies: { '@sapphire-sh/utils': version } }, null, '\t')}\n`;

interface RunOptions {
	bootstrapCommand?: string;
	failingCommandNumber?: number;
	scriptArguments?: string[];
}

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

	const writePreviousManifest = (content: string) => {
		writeFileSync(join(parentDirectory, 'alpha', 'package.json.previous'), content);
	};

	const readManifest = () => readFileSync(join(parentDirectory, 'alpha', 'package.json'), 'utf-8');

	const listProjectFiles = () => readdirSync(join(parentDirectory, 'alpha')).toSorted();

	const runScript = ({ bootstrapCommand = '', failingCommandNumber = 0, scriptArguments = [] }: RunOptions = {}) => {
		const logPath = join(parentDirectory, 'npm.log');
		rmSync(logPath, { force: true });

		const { stdout } = spawnSync(
			'/bin/zsh',
			[join(parentDirectory, 'sapphire-utils', 'scripts', 'update-sibling-dependencies.sh'), ...scriptArguments],
			{
				encoding: 'utf-8',
				env: {
					...process.env,
					PATH: [join(parentDirectory, 'bin'), process.env.PATH].join(':'),
					NPM_LOG: logPath,
					BOOTSTRAP_COMMAND: bootstrapCommand,
					FAILING_COMMAND_NUMBER: String(failingCommandNumber),
				},
			},
		);
		const lines = stdout.split('\n');

		return {
			commands: existsSync(logPath) ? readFileSync(logPath, 'utf-8').trimEnd().split('\n') : [],
			// An empty line ends the header, and the last element is what follows the final newline.
			output: lines.slice(lines.indexOf('') + 1, -1),
		};
	};

	it('restores package.json when npm install fails and installs again on the next run', () => {
		writeManifest(formatManifest('^1.0.0'));

		expect(runScript({ failingCommandNumber: 1 })).toEqual({
			commands: [installCommand],
			output: ['alpha: 1.0.0 → 2.0.0', 'alpha: npm install failed, package.json restored'],
		});
		expect(readManifest()).toBe(formatManifest('^1.0.0'));

		expect(runScript()).toEqual({ commands: [installCommand], output: ['alpha: 1.0.0 → 2.0.0'] });
		expect(readManifest()).toBe(formatManifest('^2.0.0'));
	});

	it('installs again after a bootstrap that changes package.json', () => {
		writeManifest(formatManifest('^1.0.0', bootstrapScripts));

		expect(runScript({ bootstrapCommand: renameProjectCommand })).toEqual({
			commands: [installCommand, 'run bootstrap', installCommand],
			output: ['alpha: 1.0.0 → 2.0.0'],
		});
		expect(readManifest()).toBe(formatManifest('^2.0.0', bootstrapScripts).replace('alpha', 'beta'));
		expect(listProjectFiles()).toEqual(['package.json']);
	});

	it('installs once when bootstrap leaves package.json as it was', () => {
		writeManifest(formatManifest('^1.0.0', bootstrapScripts));

		expect(runScript()).toEqual({
			commands: [installCommand, 'run bootstrap'],
			output: ['alpha: 1.0.0 → 2.0.0'],
		});
		expect(listProjectFiles()).toEqual(['package.json']);
	});

	it('restores package.json when bootstrap fails and runs every step again on the next run', () => {
		writeManifest(formatManifest('^1.0.0', bootstrapScripts));

		expect(runScript({ bootstrapCommand: renameProjectCommand, failingCommandNumber: 2 })).toEqual({
			commands: [installCommand, 'run bootstrap'],
			output: ['alpha: 1.0.0 → 2.0.0', 'alpha: bootstrap failed, package.json restored'],
		});
		expect(readManifest()).toBe(formatManifest('^1.0.0', bootstrapScripts));
		expect(listProjectFiles()).toEqual(['package.json']);

		expect(runScript()).toEqual({
			commands: [installCommand, 'run bootstrap'],
			output: ['alpha: 1.0.0 → 2.0.0'],
		});
	});

	it('restores package.json when the install after bootstrap fails and runs every step again on the next run', () => {
		writeManifest(formatManifest('^1.0.0', bootstrapScripts));

		expect(runScript({ bootstrapCommand: renameProjectCommand, failingCommandNumber: 3 })).toEqual({
			commands: [installCommand, 'run bootstrap', installCommand],
			output: ['alpha: 1.0.0 → 2.0.0', 'alpha: npm install after bootstrap failed, package.json restored'],
		});
		expect(readManifest()).toBe(formatManifest('^1.0.0', bootstrapScripts));
		expect(listProjectFiles()).toEqual(['package.json']);

		expect(runScript()).toEqual({
			commands: [installCommand, 'run bootstrap'],
			output: ['alpha: 1.0.0 → 2.0.0'],
		});
	});

	it('restores the package.json.previous of an interrupted run before updating', () => {
		writeManifest(formatManifest('^2.0.0'));
		writePreviousManifest(formatManifest('^1.0.0'));

		expect(runScript()).toEqual({ commands: [installCommand], output: ['alpha: 1.0.0 → 2.0.0'] });
		expect(readManifest()).toBe(formatManifest('^2.0.0'));
		expect(listProjectFiles()).toEqual(['package.json']);
	});

	it('reports the package.json.previous of an interrupted run without restoring it in a dry run', () => {
		writeManifest(formatManifest('^2.0.0'));
		writePreviousManifest(formatManifest('^1.0.0'));

		expect(runScript({ scriptArguments: ['--dry-run'] })).toEqual({
			commands: [],
			output: ['alpha: package.json.previous found, a run without --dry-run restores it', 'alpha: already 2.0.0 ✓'],
		});
		expect(readManifest()).toBe(formatManifest('^2.0.0'));
		expect(listProjectFiles()).toEqual(['package.json', 'package.json.previous']);
	});

	it('changes nothing in a dry run', () => {
		writeManifest(formatManifest('^1.0.0', bootstrapScripts));

		expect(runScript({ scriptArguments: ['--dry-run'] })).toEqual({
			commands: [],
			output: ['alpha: 1.0.0 → 2.0.0'],
		});
		expect(readManifest()).toBe(formatManifest('^1.0.0', bootstrapScripts));
		expect(listProjectFiles()).toEqual(['package.json']);
	});

	it('runs no bootstrap when only a dependency is named bootstrap', () => {
		writeManifest(formatManifest('^1.0.0', { devDependencies: { bootstrap: '^5.0.0' } }));

		expect(runScript()).toEqual({ commands: [installCommand], output: ['alpha: 1.0.0 → 2.0.0'] });
	});

	it('reads the version from the dependency fields alone', () => {
		writeManifest(formatManifest('^1.0.0', { config: { '@sapphire-sh/utils': '2.0.0' } }));

		expect(runScript()).toEqual({ commands: [installCommand], output: ['alpha: 1.0.0 → 2.0.0'] });
	});

	it('skips a project that names the package outside its dependency fields', () => {
		writeManifest('{ "config": { "@sapphire-sh/utils": "1.0.0" } }\n');

		expect(runScript()).toEqual({ commands: [], output: [] });
	});
});
