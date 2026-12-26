#!/usr/bin/env node

import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const START_MARKER = '# @sapphire-sh/utils:start';
const END_MARKER = '# @sapphire-sh/utils:end';

const selfPackageName = '@sapphire-sh/utils';
const obsoleteFiles = new Set([
	join('.github', 'workflows', 'utils-update.yml'),
	join('.github', 'workflows', 'npm-audit-fix.yml'),
	join('.github', 'workflows', 'shared-config-update.yml'),
]);

const workflowsDir = join('.github', 'workflows');
const workflowValuesPath = join('.github', 'sapphire-workflows.json');
const withLinePattern = /^[ \t]*with:[ \t\r]*$/m;
const pushPathsIgnoreListPattern = /^( {2}push:\n(?: {4}.*\n)*?) {4}paths-ignore:\n((?: {6}- .*\n)*)/m;
const pushBlockPattern = /^on:\n(?:[ \t].*\n|\n)*? {2}push:\n((?: {4}.*\n|\n)*)/m;
const branchesListPattern = /^ {2}push:\n {4}branches:\n(?: {6}- .*\n)*/m;
const entryKeys = new Set(['push', 'with']);
const pushKeys = new Set(['paths', 'paths-ignore']);
const npmPublishPath = join(workflowsDir, 'npm-publish.yml');
const startupFailureNotifyPath = join(workflowsDir, 'workflow-startup-failure-notify.yml');

// Keyed by template name. A template without an entry is written to every project as it is.
// - skippedInSelf: not written to @sapphire-sh/utils itself
// - requiredFile, requiredDependency, requiresEntry: written only when the project has it
// - excludedByFile, excludedByEntry: not written when the project has it
// - requiredWithKeys: the with: keys its entry in sapphire-workflows.json has to set
// - codeOwnerWithKey: the with: key that takes the CODEOWNERS users
const workflowRules = new Map([
	['dependabot-review-request', { codeOwnerWithKey: 'reviewers' }],
	['desktop-publish', { requiresEntry: true, requiredWithKeys: ['assets'] }],
	['docker-publish', { requiredFile: 'Dockerfile' }],
	['node-audit-fix', { codeOwnerWithKey: 'assignee' }],
	['node-shared-config-update', { skippedInSelf: true, codeOwnerWithKey: 'assignee' }],
	['node-ui-update', { requiredDependency: '@sapphire-sh/ui', codeOwnerWithKey: 'assignee' }],
	['node-utils-update', { skippedInSelf: true, codeOwnerWithKey: 'assignee' }],
	['node-verify', { skippedInSelf: true, excludedByFile: npmPublishPath, excludedByEntry: 'userscript-publish' }],
	['userscript-publish', { requiresEntry: true, requiredWithKeys: ['assets'] }],
]);

const sectioned = new Set(['.gitignore', '.prettierignore']);
const renameMap = new Map([
	['editorconfig.template', '.editorconfig'],
	['gitignore.template', '.gitignore'],
	['prettierignore.template', '.prettierignore'],
]);

const templatesDirectoryOverride = process.env.SAPPHIRE_BOOTSTRAP_TEMPLATES_DIRECTORY;
const templatesDir =
	templatesDirectoryOverride === undefined || templatesDirectoryOverride === ''
		? join(fileURLToPath(import.meta.url), '..', '..', 'templates')
		: templatesDirectoryOverride;
const cwd = process.cwd();

const fail = (message) => {
	console.error(`error: ${message}`);
	process.exit(1);
};

const readFile = (filepath) => (existsSync(filepath) ? readFileSync(filepath, 'utf-8') : null);

const readJson = (relativePath) => {
	const content = readFile(join(cwd, relativePath));

	if (content === null) {
		return null;
	}

	try {
		return { content, value: JSON.parse(content) };
	} catch (error) {
		return fail(`${relativePath} is not valid JSON: ${error.message}`);
	}
};

const codeOwnersPath = join('.github', 'CODEOWNERS');

const readCodeOwnerUsers = () => {
	const content = readFile(join(cwd, codeOwnersPath)) ?? '';
	let assignees = [];

	for (const line of content.split('\n')) {
		const tokens = line.trim().split(/\s+/);
		const commentIndex = tokens.findIndex((token) => token.startsWith('#'));
		const [pattern, ...owners] = commentIndex === -1 ? tokens : tokens.slice(0, commentIndex);

		if (pattern === '*') {
			assignees = owners
				.filter((owner) => owner.startsWith('@') && owner.includes('/') === false)
				.map((owner) => owner.slice(1));
		}
	}

	return assignees;
};

const repositoryOwnerPattern = /github\.com[:/]([^/]+)\//;

const readRepositoryOwner = () => {
	const remoteUrl = spawnSync('git', ['remote', 'get-url', 'origin'], { cwd, encoding: 'utf-8' });

	if (remoteUrl.status !== 0) {
		return null;
	}

	return repositoryOwnerPattern.exec(remoteUrl.stdout)?.[1] ?? null;
};

const writeOutput = (outputName, content) => {
	const filepath = join(cwd, outputName);
	mkdirSync(dirname(filepath), { recursive: true });
	writeFileSync(filepath, content);
	console.log(`wrote ${outputName}`);
};

const rootManifest = readJson('package.json');
const isSelf = rootManifest?.value.name === selfPackageName;
const workflowValues = readJson(workflowValuesPath)?.value ?? {};
const newCodeOwner = existsSync(join(cwd, codeOwnersPath)) ? null : readRepositoryOwner();
const codeOwnerUsers = newCodeOwner === null ? readCodeOwnerUsers() : [newCodeOwner];

const createSectionedContent = (outputName, template) => {
	const existing = readFile(join(cwd, outputName));
	const section = `${START_MARKER}\n${template}${END_MARKER}`;

	if (existing === null) {
		return `${section}\n`;
	}

	const startIndex = existing.indexOf(START_MARKER);

	if (startIndex === -1) {
		return `${section}\n\n${existing}`;
	}

	const before = existing.slice(0, startIndex);
	const after = existing.slice(existing.indexOf(END_MARKER) + END_MARKER.length);
	return `${before}${section}${after}`;
};

const replaceOrFail = (content, pattern, replacement, message) => {
	const replaced = content.replace(pattern, replacement);

	if (replaced === content) {
		fail(message);
	}

	return replaced;
};

const formatYamlValue = (value) =>
	typeof value === 'string' && value.includes("'") === false ? `'${value}'` : JSON.stringify(value);

const readWithLines = (content) => {
	const withLine = withLinePattern.exec(content);

	return withLine === null
		? []
		: content
				.slice(withLine.index + withLine[0].length)
				.split('\n')
				.filter((line) => line !== '');
};

const readPathsIgnoreLines = (content) => {
	const pathsIgnoreList = pushPathsIgnoreListPattern.exec(content);

	return pathsIgnoreList === null ? [] : pathsIgnoreList[2].split('\n').filter((line) => line !== '');
};

const appendWithLines = (content, entries) => {
	const withLine = withLinePattern.test(content) ? '' : '    with:\n';
	const valueLines = entries.map(([key, value]) => `      ${key}: ${formatYamlValue(value)}\n`).join('');

	return `${content}${withLine}${valueLines}`;
};

const createYamlListLines = (values) => values.map((value) => `      - ${formatYamlValue(value)}\n`).join('');

const applyWorkflowValues = (outputName, template, values) => {
	const { push = {}, with: withValues } = values;
	let content = template;

	if (Object.keys(push).length > 0) {
		content = content.replace(pushPathsIgnoreListPattern, '$1');
	}

	for (const [key, patterns] of Object.entries(push)) {
		const patternLines = createYamlListLines(patterns);
		content = replaceOrFail(
			content,
			branchesListPattern,
			(branchesList) => `${branchesList}    ${key}:\n${patternLines}`,
			`${outputName} template has no push branches list for push.${key}`,
		);
	}

	return withValues === undefined ? content : appendWithLines(content, Object.entries(withValues));
};

const warnUnlistedCallerValues = (outputName, content, hasWithValues) => {
	const existing = readFile(join(cwd, outputName));

	if (existing === null) {
		return;
	}

	const contentWithLines = new Set(readWithLines(content));
	const contentPathsIgnoreLines = new Set(readPathsIgnoreLines(content));

	if (
		hasWithValues === false &&
		readWithLines(existing).some((line) => contentWithLines.has(line) === false) === true
	) {
		console.log(`warning: ${outputName} had with: values that are not in ${workflowValuesPath}`);
	}

	if (readPathsIgnoreLines(existing).some((line) => contentPathsIgnoreLines.has(line) === false)) {
		console.log(`warning: ${outputName} had paths-ignore values that are not in ${workflowValuesPath}`);
	}
};

const createWorkflowContent = (outputName, template) => {
	const name = basename(outputName, '.yml');
	const values = workflowValues[name];
	let content = values === undefined ? template : applyWorkflowValues(outputName, template, values);

	const { codeOwnerWithKey } = workflowRules.get(name) ?? {};

	if (codeOwnerWithKey !== undefined && codeOwnerUsers.length > 0) {
		content = appendWithLines(content, [[codeOwnerWithKey, codeOwnerUsers.join(' ')]]);
	}

	warnUnlistedCallerValues(outputName, content, values?.with !== undefined);

	return content;
};

const findManifestDirectoriesByWalk = () => {
	const manifestDirectories = [];
	const pendingDirectories = [''];

	while (pendingDirectories.length > 0) {
		const relativeDirectory = pendingDirectories.pop();

		for (const entry of readdirSync(join(cwd, relativeDirectory), { withFileTypes: true })) {
			if (entry.isDirectory() && entry.name !== 'node_modules' && entry.name !== '.git') {
				pendingDirectories.push(relativeDirectory === '' ? entry.name : `${relativeDirectory}/${entry.name}`);
			} else if (entry.isFile() && entry.name === 'package.json' && relativeDirectory !== '') {
				manifestDirectories.push(`/${relativeDirectory}`);
			}
		}
	}

	return manifestDirectories;
};

const findManifestDirectories = () => {
	const trackedManifests = spawnSync('git', ['ls-files', '-z', '--', ':(glob)**/package.json'], {
		cwd,
		encoding: 'utf-8',
	});

	if (trackedManifests.status !== 0) {
		return findManifestDirectoriesByWalk();
	}

	return trackedManifests.stdout
		.split('\0')
		.map((path) => dirname(path))
		.filter((directory) => directory !== '.')
		.map((directory) => `/${directory}`);
};

const manifestDirectories = findManifestDirectories();
const dependencyFields = ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies'];

const manifests = [
	rootManifest,
	...manifestDirectories.map((directory) => readJson(`${directory.slice(1)}/package.json`)),
]
	.filter((manifest) => manifest !== null)
	.map(({ value }) => value);

const hasDependency = (packageName) =>
	manifests.some((manifest) => dependencyFields.some((field) => Object.hasOwn(manifest[field] ?? {}, packageName)));

const compareStrings = (a, b) => (a < b ? -1 : Number(a > b));

const createDependabotConfigContent = (outputName, template) => {
	let content = template;

	if (manifestDirectories.length > 0) {
		const directoryLines = createYamlListLines(['/', ...manifestDirectories].toSorted(compareStrings));
		content = replaceOrFail(
			template,
			'  - package-ecosystem: npm\n    directory: /\n',
			`  - package-ecosystem: npm\n    directories:\n${directoryLines}`,
			`${outputName} template has no npm entry with directory: /`,
		);
	}

	if (codeOwnerUsers.length > 0) {
		const assigneeLines = createYamlListLines(codeOwnerUsers);
		content = content
			.split(/(?=^ {2}- package-ecosystem: )/m)
			.map((entry) =>
				entry.startsWith('  - package-ecosystem: ') === true ? `${entry}    assignees:\n${assigneeLines}` : entry,
			)
			.join('');
	}

	return content;
};

const selfManifestPath = join(fileURLToPath(import.meta.url), '..', '..', 'package.json');
const prettierConfigNames = ['prettier.config.js', 'prettier.config.mjs', 'prettier.config.cjs', 'prettier.config.ts'];
const prettierPackageNames = ['prettier', 'prettier-plugin-organize-imports'];

const hasInstalledDependency = (manifest, packageName) =>
	Object.hasOwn(manifest.dependencies ?? {}, packageName) || Object.hasOwn(manifest.devDependencies ?? {}, packageName);

const addPrettierDependencies = (manifest) => {
	const usesSharedConfig = prettierConfigNames.some(
		(name) => readFile(join(cwd, name))?.includes('@sapphire-sh/utils/prettier') === true,
	);

	if (usesSharedConfig === false) {
		return manifest;
	}

	const missingNames = prettierPackageNames.filter((name) => hasInstalledDependency(manifest, name) === false);

	if (missingNames.length === 0) {
		return manifest;
	}

	const { devDependencies: selfDevDependencies } = JSON.parse(readFile(selfManifestPath));
	const devDependencies = { ...manifest.devDependencies };

	for (const name of missingNames) {
		devDependencies[name] = selfDevDependencies[name];
	}

	return {
		...manifest,
		devDependencies: Object.fromEntries(
			Object.keys(devDependencies)
				.toSorted(compareStrings)
				.map((name) => [name, devDependencies[name]]),
		),
	};
};

const eslintOverridePluginNames = ['eslint-plugin-import', 'eslint-plugin-jsx-a11y', 'eslint-plugin-react'];

const addEslintOverrides = (manifest) => {
	if (hasDependency('eslint-config-next') === false || hasInstalledDependency(manifest, 'eslint') === false) {
		return manifest;
	}

	const missingNames = eslintOverridePluginNames.filter(
		(name) => Object.hasOwn(manifest.overrides ?? {}, name) === false,
	);

	if (missingNames.length === 0) {
		return manifest;
	}

	const overrides = { ...manifest.overrides };

	for (const name of missingNames) {
		overrides[name] = { eslint: '$eslint' };
	}

	return { ...manifest, overrides };
};

const createUpdatedManifestContent = () => {
	if (rootManifest === null) {
		return null;
	}

	const { content, value: manifest } = rootManifest;
	const updated = addEslintOverrides(addPrettierDependencies(manifest));

	if (updated === manifest) {
		return null;
	}

	const indent = /^[ \t]+/m.exec(content)?.[0] ?? '\t';
	return `${JSON.stringify(updated, null, indent)}\n`;
};

const collectTemplates = (directory, prefix) => {
	const relativePaths = [];

	for (const entry of readdirSync(directory, { withFileTypes: true })) {
		const relativePath = prefix === '' ? entry.name : join(prefix, entry.name);

		if (entry.isDirectory()) {
			relativePaths.push(...collectTemplates(join(directory, entry.name), relativePath));
		} else {
			relativePaths.push(relativePath);
		}
	}

	return relativePaths;
};

for (const [name, values] of Object.entries(workflowValues)) {
	const callerPath = join(workflowsDir, `${name}.yml`);
	const template = readFile(join(templatesDir, callerPath));

	if (template === null) {
		fail(`${workflowValuesPath} ${name} names no workflow template`);
	}

	for (const key of Object.keys(values)) {
		if (entryKeys.has(key) === false) {
			fail(`${workflowValuesPath} ${name} has unknown key ${key}`);
		}
	}

	const templateWithKeys = new Set(readWithLines(template).map((line) => line.trim().split(':')[0]));

	for (const key of Object.keys(values.with ?? {})) {
		if (templateWithKeys.has(key)) {
			fail(`${workflowValuesPath} ${name}.with.${key} is already set by the workflow template`);
		}
	}

	const { codeOwnerWithKey, requiredWithKeys = [] } = workflowRules.get(name) ?? {};

	if (
		codeOwnerWithKey !== undefined &&
		Object.hasOwn(values.with ?? {}, codeOwnerWithKey) &&
		codeOwnerUsers.length > 0
	) {
		const codeOwnerSource = newCodeOwner === null ? codeOwnersPath : 'the owner of the origin remote';
		fail(`${workflowValuesPath} ${name}.with.${codeOwnerWithKey} is already set by ${codeOwnerSource}`);
	}

	for (const key of requiredWithKeys) {
		if (values.with?.[key] === undefined) {
			fail(`${workflowValuesPath} ${name} has no with.${key}`);
		}
	}

	if (values.push === undefined) {
		continue;
	}

	for (const key of Object.keys(values.push)) {
		if (pushKeys.has(key) === false) {
			fail(`${workflowValuesPath} ${name}.push has unknown key ${key}`);
		}
	}

	if (Object.hasOwn(values.push, 'paths') && Object.hasOwn(values.push, 'paths-ignore')) {
		fail(`${workflowValuesPath} ${name}.push sets both paths and paths-ignore`);
	}

	if (Object.keys(values.push).length === 0) {
		continue;
	}

	const [pushKey] = Object.keys(values.push);
	const pushBlock = pushBlockPattern.exec(template);

	if (pushBlock === null || /^ {4}paths:/m.test(pushBlock[1])) {
		fail(
			`${workflowValuesPath} sets push.${pushKey} for ${callerPath}, whose template has no push trigger without paths`,
		);
	}
}

for (const outputName of sectioned) {
	const existing = readFile(join(cwd, outputName));

	if (existing === null) {
		continue;
	}

	const startCount = existing.split(START_MARKER).length - 1;
	const endCount = existing.split(END_MARKER).length - 1;

	if ((startCount === 0) !== (endCount === 0)) {
		fail(`${outputName} has only one of the ${START_MARKER} and ${END_MARKER} lines`);
	}

	if (startCount > 1 || endCount > 1 || existing.indexOf(START_MARKER) > existing.indexOf(END_MARKER)) {
		fail(`${outputName} has reversed or repeated ${START_MARKER} and ${END_MARKER} lines`);
	}
}

const shouldSkipWorkflow = (name) => {
	const { skippedInSelf, requiredFile, requiredDependency, requiresEntry, excludedByFile, excludedByEntry } =
		workflowRules.get(name) ?? {};

	return (
		(skippedInSelf === true && isSelf) ||
		(requiredFile !== undefined && existsSync(join(cwd, requiredFile)) === false) ||
		(requiredDependency !== undefined && hasDependency(requiredDependency) === false) ||
		(requiresEntry === true && Object.hasOwn(workflowValues, name) === false) ||
		(excludedByFile !== undefined && existsSync(join(cwd, excludedByFile))) ||
		(excludedByEntry !== undefined && Object.hasOwn(workflowValues, excludedByEntry))
	);
};

const createContent = (outputName, template) => {
	if (dirname(outputName) === workflowsDir) {
		return createWorkflowContent(outputName, template);
	}

	if (outputName === join('.github', 'dependabot.yml')) {
		return createDependabotConfigContent(outputName, template);
	}

	return sectioned.has(outputName) ? createSectionedContent(outputName, template) : template;
};

const parseYamlString = (value) => {
	const [singleQuoted] = /^'(?:[^']|'')*'/.exec(value) ?? [];

	if (singleQuoted !== undefined) {
		return singleQuoted.slice(1, -1).replaceAll("''", "'");
	}

	const [doubleQuoted] = /^"(?:[^"\\]|\\["\\/bfnrt]|\\u[\da-fA-F]{4})*"/.exec(value) ?? [];

	if (doubleQuoted !== undefined) {
		return JSON.parse(doubleQuoted);
	}

	// A plain value cannot open with one of these characters: they start a quoted, block or flow value, an alias or a tag.
	return /^['"|>&*!%@`{[]/.test(value) ? null : value.replace(/(?:^|[ \t]+)#.*$/, '');
};

// GitHub shows a workflow that has no name by its path.
const readWorkflowName = (path, content) => {
	const [, value = ''] = /^name:[ \t]+(.*)$/m.exec(content) ?? [];
	const name = parseYamlString(value.trim());

	if (name === null) {
		fail(`${path} has a name: that is not a one-line string`);
	}

	return name === '' ? path : name;
};

const workflowFilePattern = /\.ya?ml$/;

const readExistingWorkflows = () => {
	const directory = join(cwd, workflowsDir);

	if (existsSync(directory) === false) {
		return [];
	}

	return readdirSync(directory, { withFileTypes: true })
		.filter((entry) => entry.isFile() && workflowFilePattern.test(entry.name))
		.map((entry) => join(workflowsDir, entry.name))
		.filter((path) => obsoleteFiles.has(path) === false)
		.map((path) => [path, readFile(join(cwd, path))]);
};

// The workflows: list takes glob patterns, so a name is matched literally only with its special characters escaped.
const escapeGlobPattern = (name) => name.replaceAll(/[*?+![\]\\]/g, String.raw`\$&`);

const addWatchedWorkflows = (template, workflows) => {
	const watchedNames = new Set(
		[...workflows]
			.filter(([path]) => path !== startupFailureNotifyPath)
			.map(([path, content]) => readWorkflowName(path, content)),
	);
	const watchedLines = createYamlListLines([...watchedNames].toSorted(compareStrings).map(escapeGlobPattern));

	return replaceOrFail(
		template,
		'    workflows:\n',
		(workflowsLine) => `${workflowsLine}${watchedLines}`,
		`${startupFailureNotifyPath} template has no workflows: line to list the watched names under`,
	);
};

// Every content is created before the first write, so a run that fails on one leaves no file changed.
const outputs = new Map(newCodeOwner === null ? [] : [[codeOwnersPath, `* @${newCodeOwner}\n`]]);

for (const relativePath of collectTemplates(templatesDir, '')) {
	const outputName = renameMap.get(relativePath) ?? relativePath;
	const workflowName = basename(outputName, '.yml');

	if (dirname(outputName) === workflowsDir && shouldSkipWorkflow(workflowName)) {
		console.log(`skipped ${outputName}`);

		if (existsSync(join(cwd, outputName))) {
			console.log(`warning: ${outputName} exists in a project that does not take it`);
		}

		if (Object.hasOwn(workflowValues, workflowName)) {
			console.log(`warning: ${workflowValuesPath} ${workflowName} is set in a project that does not take it`);
		}

		continue;
	}

	outputs.set(outputName, createContent(outputName, readFile(join(templatesDir, relativePath))));
}

const writtenWorkflows = [...outputs].filter(([outputName]) => dirname(outputName) === workflowsDir);
outputs.set(
	startupFailureNotifyPath,
	addWatchedWorkflows(
		outputs.get(startupFailureNotifyPath),
		new Map([...readExistingWorkflows(), ...writtenWorkflows]),
	),
);

const updatedManifestContent = createUpdatedManifestContent();

for (const [outputName, content] of outputs) {
	writeOutput(outputName, content);
}

for (const relativePath of obsoleteFiles) {
	const filepath = join(cwd, relativePath);

	if (existsSync(filepath)) {
		rmSync(filepath);
		console.log(`removed ${relativePath}`);
	}
}

if (updatedManifestContent !== null) {
	writeOutput('package.json', updatedManifestContent);
}
