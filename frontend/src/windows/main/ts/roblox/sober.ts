import { filesystem } from '@neutralinojs/lib';
import path from 'path-browserify';
import Logger from '@/windows/main/ts/utils/logger';
import {
	SOBER_APP_ID,
	getSoberApkCandidates,
	getSoberConfigDir,
	getSoberConfigPath,
	getSoberCookiesPath,
	getSoberDataDir,
	getSoberOverlayDir,
	getSoberPackagesDir,
	getSoberRootDir,
} from '../platform';
import { hostShell, hostSpawn } from '../tools/host';
import shellFS from '../tools/shellfs';
import { getCacheDir } from '../utils/paths';

const logger = Logger.withContext('Sober');

const DEFAULT_SOBER_CONFIG: Record<string, any> = {
	allow_gamepad_permission: false,
	close_on_leave: false,
	discord_rpc_enabled: false,
	discord_rpc_show_join_button: false,
	enable_gamemode: true,
	enable_hidpi: false,
	enable_mobile_home_screen: false,
	fflags: {},
	graphics_optimization_mode: 'balanced',
	server_location_indicator_enabled: false,
	touch_mode: 'off',
	use_console_experience: false,
	use_libsecret: false,
	use_opengl: false,
};

/** Checks whether Sober is installed on the host. */
export async function isSoberInstalled(): Promise<boolean> {
	try {
		const result = await hostShell('flatpak', ['info', SOBER_APP_ID], { skipStderrCheck: true });
		if (result.exitCode === 0) return true;
	} catch (err) {
		logger.debug('flatpak info check failed:', err);
	}
	try {
		const stats = await filesystem.getStats(await getSoberRootDir());
		return !!stats;
	} catch {
		return false;
	}
}

/** Returns the Sober flatpak root directory used as the Roblox installation path on Linux. */
export async function getSoberInstallationPath(): Promise<string> {
	return getSoberRootDir();
}

/** Finds Sober's downloaded Roblox base APK. */
export async function findSoberBaseApk(): Promise<string | null> {
	for (const candidate of await getSoberApkCandidates()) {
		try {
			const stats = await filesystem.getStats(candidate);
			if (stats && !(stats as any).isDirectory) return candidate;
		} catch {}
	}
	try {
		const result = await hostShell(
			'find',
			[await getSoberPackagesDir(), '-path', '*/com.roblox.client/base.apk', '-type', 'f'],
			{ skipStderrCheck: true }
		);
		const found = result.stdOut
			.split('\n')
			.map((line) => line.trim())
			.find((line) => line.length > 0);
		if (found) return found;
	} catch (err) {
		logger.debug('Unable to search Sober packages directory:', err);
	}
	return null;
}

function splitConfigHeader(raw: string): { header: string; body: string } {
	const firstBrace = raw.indexOf('{');
	if (firstBrace === -1) {
		throw new Error('Sober config.json does not contain a JSON object.');
	}
	return { header: raw.slice(0, firstBrace), body: raw.slice(firstBrace) };
}

function parseJsonWithLineComments(body: string): Record<string, any> {
	const stripped = body.replace(/^\s*\/\/.*$/gm, '');
	const parsed = JSON.parse(stripped);
	if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
		throw new Error('Sober config.json must contain a JSON object.');
	}
	return parsed;
}

/** Reads the Sober config file, tolerating its leading `//` comment block. */
export async function readSoberConfig(): Promise<Record<string, any>> {
	const configPath = await getSoberConfigPath();
	try {
		const raw = await filesystem.readFile(configPath);
		const { body } = splitConfigHeader(raw);
		return parseJsonWithLineComments(body);
	} catch (err) {
		if (await shellFS.exists(configPath)) {
			throw new Error(`Sober config.json could not be parsed: ${(err as Error).message}`);
		}
		return { ...DEFAULT_SOBER_CONFIG, fflags: {} };
	}
}

async function writeFileAtomically(targetPath: string, content: string): Promise<void> {
	const dir = path.dirname(targetPath);
	await shellFS.createDirectory(dir);
	const tempPath = `${targetPath}.appleblox-${Date.now()}.tmp`;
	await filesystem.writeFile(tempPath, content);
	try {
		await shellFS.move(tempPath, targetPath);
	} catch (err) {
		try {
			await filesystem.remove(tempPath);
		} catch {}
		throw err;
	}
}

/** Updates Sober's config.json while preserving its header comments and validating JSON first. */
export async function updateSoberConfig(mutator: (config: Record<string, any>) => void): Promise<string> {
	const configPath = await getSoberConfigPath();
	let header = '';
	let config: Record<string, any>;

	let exists = false;
	try {
		exists = await shellFS.exists(configPath);
	} catch {}

	if (exists) {
		const raw = await filesystem.readFile(configPath);
		const split = splitConfigHeader(raw);
		header = split.header;
		try {
			config = parseJsonWithLineComments(split.body);
		} catch (err) {
			throw new Error(`Sober config.json is invalid and was left untouched: ${(err as Error).message}`);
		}
	} else {
		config = { ...DEFAULT_SOBER_CONFIG, fflags: {} };
	}

	const original = JSON.stringify(config);
	mutator(config);
	if (JSON.stringify(config) === original && exists) {
		return configPath;
	}

	const body = JSON.stringify(config, null, 4) + '\n';
	const output = header ? `${header}${body}` : body;
	const parsedOutput = parseJsonWithLineComments(body);
	if (!parsedOutput || typeof parsedOutput !== 'object') {
		throw new Error('Refusing to write invalid Sober config.');
	}
	await writeFileAtomically(configPath, output);
	return configPath;
}

/** Writes AppleBlox's FastFlags into Sober's config.json. */
export async function writeSoberFFlags(flags: Record<string, any>): Promise<string> {
	const configPath = await updateSoberConfig((config) => {
		config.fflags = { ...flags };
	});
	logger.info(`Wrote ${Object.keys(flags).length} FastFlags to Sober config: ${configPath}`);
	return configPath;
}

/** Removes AppleBlox-managed FastFlags from Sober's config.json. */
export async function clearSoberFFlags(): Promise<string> {
	return updateSoberConfig((config) => {
		config.fflags = {};
	});
}

function parseCookieString(raw: string): Map<string, string> {
	const cookies = new Map<string, string>();
	for (const part of raw.split(';')) {
		const trimmed = part.trim();
		if (!trimmed) continue;
		const eq = trimmed.indexOf('=');
		if (eq <= 0) continue;
		cookies.set(trimmed.slice(0, eq).trim(), trimmed.slice(eq + 1).trim());
	}
	return cookies;
}

function serializeCookies(cookies: Map<string, string>): string {
	return [...cookies.entries()].map(([key, value]) => `${key}=${value}`).join('; ');
}

/** Reads Sober's semicolon-separated cookies file. */
export async function readSoberCookies(): Promise<Map<string, string>> {
	const cookiePath = await getSoberCookiesPath();
	try {
		return parseCookieString(await filesystem.readFile(cookiePath));
	} catch {
		return new Map();
	}
}

/** Returns the `.ROBLOSECURITY` cookie stored by Sober, if any. */
export async function getSoberRoblosecurity(): Promise<string | null> {
	const cookies = await readSoberCookies();
	return cookies.get('.ROBLOSECURITY') ?? null;
}

/** Replaces the `.ROBLOSECURITY` cookie in Sober's cookies file while preserving all other cookies. */
export async function setSoberRoblosecurity(cookie: string): Promise<string> {
	const cookiePath = await getSoberCookiesPath();
	const cookies = await readSoberCookies();
	cookies.set('.ROBLOSECURITY', cookie);
	await writeFileAtomically(cookiePath, serializeCookies(cookies));
	logger.info(`Updated Sober account cookie at ${cookiePath}`);
	return cookiePath;
}

/** Removes Sober's `.ROBLOSECURITY` cookie. */
export async function removeSoberRoblosecurity(): Promise<void> {
	const cookiePath = await getSoberCookiesPath();
	if (!(await shellFS.exists(cookiePath))) return;
	const cookies = await readSoberCookies();
	if (!cookies.has('.ROBLOSECURITY')) return;
	cookies.delete('.ROBLOSECURITY');
	await writeFileAtomically(cookiePath, serializeCookies(cookies));
}

/** Launches Sober through Flatpak on the host with an optional Roblox URI. */
export async function launchSober(uri?: string): Promise<void> {
	const target = uri || 'roblox-player:';
	const proc = await hostSpawn(
		'flatpak',
		['run', '--command=sober', SOBER_APP_ID, target],
		{ skipStderrCheck: true }
	);
	proc.on('stdErr', (data) => {
		const text = data.trim();
		if (text) logger.warn('[Sober]', text);
	});
}

/** Finds the PID of the running Sober Flatpak instance. */
export async function getSoberPid(): Promise<number | null> {
	try {
		const result = await hostShell('flatpak', ['ps', '--columns=pid,application'], { skipStderrCheck: true });
		for (const line of result.stdOut.split('\n')) {
			if (!line.includes(SOBER_APP_ID)) continue;
			const match = line.match(/\b(\d+)\b/);
			if (match) return parseInt(match[1], 10);
		}
	} catch (err) {
		logger.debug('Unable to query flatpak processes:', err);
	}
	return null;
}

export async function isSoberRunning(): Promise<boolean> {
	return (await getSoberPid()) !== null;
}

/** Terminates all running Sober Flatpak instances. */
export async function killSober(): Promise<boolean> {
	try {
		const result = await hostShell('flatpak', ['kill', SOBER_APP_ID], { skipStderrCheck: true });
		return result.exitCode === 0;
	} catch (err) {
		logger.debug('Failed to kill Sober:', err);
		return false;
	}
}

/** Lists entries inside the downloaded Roblox base APK. */
export async function listApkEntries(apk: string): Promise<string[]> {
	const result = await hostShell('unzip', ['-Z1', apk], { skipStderrCheck: true });
	if (result.exitCode !== 0) {
		throw new Error(result.stdErr.trim() || 'Failed to inspect Sober base APK');
	}
	return result.stdOut.split('\n').map((line) => line.trim()).filter(Boolean);
}

/** Extracts APK entries to a destination directory using host unzip. */
export async function extractApkEntries(apk: string, entries: string[], destination: string): Promise<void> {
	await shellFS.createDirectory(destination);
	const result = await hostShell('unzip', ['-oq', apk, ...entries, '-d', destination], { skipStderrCheck: true });
	if (result.exitCode !== 0) {
		throw new Error(result.stdErr.trim() || 'Failed to extract files from Sober base APK');
	}
}

/** Writes a text file with newline normalization, used for generated overlay assets. */
export async function writeOverlayText(relativePath: string, content: string): Promise<string> {
	const target = path.join(await getSoberOverlayDir(), relativePath);
	await shellFS.createDirectory(path.dirname(target));
	await filesystem.writeFile(target, content);
	return target;
}

interface OverlayManifestEntry {
	relativePath: string;
	hadBackup: boolean;
}

interface OverlayManifest {
	version: 1;
	feature: string;
	entries: OverlayManifestEntry[];
}

export type OverlayFileSpec =
	| { relativePath: string; sourcePath: string }
	| { relativePath: string; content: string }
	| { relativePath: string; binary: ArrayBuffer | Uint8Array };

function normalizeOverlayRelativePath(relativePath: string): string {
	const segments = relativePath.replace(/\\/g, '/').split('/').filter((segment) => segment.length > 0 && segment !== '.');
	if (segments.length === 0 || segments.some((segment) => segment === '..')) {
		throw new Error(`Invalid overlay path: ${relativePath}`);
	}
	return segments.join('/');
}

function validateFeatureName(feature: string): string {
	if (!/^[a-zA-Z0-9._-]+$/.test(feature)) {
		throw new Error(`Invalid overlay feature name: ${feature}`);
	}
	return feature;
}

async function getOverlayStateDir(feature: string): Promise<string> {
	return path.join(await getCacheDir(), 'overlay-state', validateFeatureName(feature));
}

async function readOverlayManifest(feature: string): Promise<OverlayManifest | null> {
	try {
		const manifestPath = path.join(await getOverlayStateDir(feature), 'manifest.json');
		if (!(await shellFS.exists(manifestPath))) return null;
		const parsed = JSON.parse(await filesystem.readFile(manifestPath));
		if (!parsed || !Array.isArray(parsed.entries)) return null;
		const entries: OverlayManifestEntry[] = [];
		for (const entry of parsed.entries) {
			if (!entry || typeof entry.relativePath !== 'string') continue;
			entries.push({
				relativePath: normalizeOverlayRelativePath(entry.relativePath),
				hadBackup: entry.hadBackup === true,
			});
		}
		return { version: 1, feature, entries };
	} catch (err) {
		logger.warn(`Failed to read overlay manifest for "${feature}":`, err);
		return null;
	}
}

async function writeOverlayManifest(feature: string, manifest: OverlayManifest): Promise<void> {
	const manifestPath = path.join(await getOverlayStateDir(feature), 'manifest.json');
	await filesystem.writeFile(manifestPath, JSON.stringify(manifest, null, 2));
}

async function copyBinaryFile(sourcePath: string, destinationPath: string): Promise<void> {
	await shellFS.createDirectory(path.dirname(destinationPath));
	const data = await filesystem.readBinaryFile(sourcePath);
	await filesystem.writeBinaryFile(destinationPath, data);
}

/**
 * Applies a set of files into Sober's asset_overlay directory while tracking originals.
 * Existing overlay files are backed up under AppleBlox's cache so restoration is lossless.
 */
export async function applyOverlayFiles(
	feature: string,
	files: OverlayFileSpec[],
	replaceExisting = true
): Promise<void> {
	const overlayDir = await getSoberOverlayDir();
	const stateDir = await getOverlayStateDir(feature);

	if (replaceExisting && (await readOverlayManifest(feature))) {
		await restoreOverlayFeature(feature);
	}

	await shellFS.createDirectory(stateDir);
	const manifest = (await readOverlayManifest(feature)) ?? { version: 1 as const, feature, entries: [] };
	const existingEntries = new Map(manifest.entries.map((entry) => [entry.relativePath, entry]));

	for (const file of files) {
		const relativePath = normalizeOverlayRelativePath(file.relativePath);
		const targetPath = path.join(overlayDir, relativePath);
		let entry = existingEntries.get(relativePath);

		if (!entry) {
			const targetExists = await shellFS.exists(targetPath);
			if (targetExists) {
				await copyBinaryFile(targetPath, path.join(stateDir, 'backups', relativePath));
			}
			entry = { relativePath, hadBackup: targetExists };
			manifest.entries.push(entry);
			existingEntries.set(relativePath, entry);
		}

		await shellFS.createDirectory(path.dirname(targetPath));
		if ('sourcePath' in file) {
			await copyBinaryFile(file.sourcePath, targetPath);
		} else if ('content' in file) {
			await filesystem.writeFile(targetPath, file.content);
		} else {
			const binary = file.binary instanceof Uint8Array ? file.binary : new Uint8Array(file.binary);
			await filesystem.writeBinaryFile(
				targetPath,
				binary.buffer.slice(binary.byteOffset, binary.byteOffset + binary.byteLength) as ArrayBuffer
			);
		}
	}

	await writeOverlayManifest(feature, manifest);
}

/** Restores files previously applied to Sober's asset_overlay for a feature. */
export async function restoreOverlayFeature(feature: string): Promise<boolean> {
	const manifest = await readOverlayManifest(feature);
	if (!manifest) return false;

	const overlayDir = await getSoberOverlayDir();
	const stateDir = await getOverlayStateDir(feature);

	for (const entry of [...manifest.entries].reverse()) {
		const targetPath = path.join(overlayDir, entry.relativePath);
		try {
			if (entry.hadBackup) {
				const backupPath = path.join(stateDir, 'backups', entry.relativePath);
				if (await shellFS.exists(backupPath)) {
					await copyBinaryFile(backupPath, targetPath);
				}
			} else if (await shellFS.exists(targetPath)) {
				await shellFS.remove(targetPath);
			}
		} catch (err) {
			logger.warn(`Failed to restore overlay file "${entry.relativePath}":`, err);
		}
	}

	try {
		if (await shellFS.exists(stateDir)) {
			await shellFS.remove(stateDir);
		}
	} catch (err) {
		logger.warn(`Failed to clean overlay state for "${feature}":`, err);
	}
	return true;
}

/** Returns the relative paths currently managed in the overlay by a feature. */
export async function getAppliedOverlayPaths(feature: string): Promise<string[]> {
	const manifest = await readOverlayManifest(feature);
	return manifest?.entries.map((entry) => entry.relativePath) ?? [];
}

export async function getOverlayPath(relativePath: string): Promise<string> {
	return path.join(await getSoberOverlayDir(), normalizeOverlayRelativePath(relativePath));
}

export {
	getSoberConfigDir,
	getSoberConfigPath,
	getSoberCookiesPath,
	getSoberDataDir,
	getSoberOverlayDir,
	getSoberPackagesDir,
	getSoberRootDir,
};

/** Path to Sober's Roblox GlobalBasicSettings XML (framerate cap, graphics, etc.). */
export async function getSoberGlobalSettingsPath(): Promise<string> {
	return path.join(await getSoberDataDir(), 'appData', 'GlobalBasicSettings_13.xml');
}

/**
 * Sets the FramerateCap value in Sober's GlobalBasicSettings_13.xml.
 * Roblox stores this as `<int name="FramerateCap">N</int>`.
 * Use 0 for unlimited/no cap (as supported by the client), or a specific FPS value.
 */
export async function setSoberFramerateCap(cap: number): Promise<boolean> {
	const settingsPath = await getSoberGlobalSettingsPath();
	let xml = '';
	try {
		xml = await filesystem.readFile(settingsPath);
	} catch {
		// Fallback to host read (Flatpak sandbox case)
		try {
			const result = await hostShell('cat', [settingsPath], { skipStderrCheck: true });
			if (result.exitCode !== 0 || !result.stdOut.trim()) return false;
			xml = result.stdOut;
		} catch {
			return false;
		}
	}

	const pattern = /<int name="FramerateCap">\s*-?\d+\s*<\/int>/;
	if (!pattern.test(xml)) {
		logger.warn(`Could not find FramerateCap in ${settingsPath}`);
		return false;
	}

	const next = xml.replace(pattern, `<int name="FramerateCap">${Math.round(cap)}</int>`);
	if (next === xml) return true;

	try {
		await writeFileAtomically(settingsPath, next);
		logger.info(`Set Sober FramerateCap to ${cap} in ${settingsPath}`);
		return true;
	} catch (err) {
		logger.error('Failed to write Sober GlobalBasicSettings_13.xml:', err);
		return false;
	}
}
