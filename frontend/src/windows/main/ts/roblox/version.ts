import path from 'path-browserify';
import { filesystem } from '@neutralinojs/lib';
import shellFS from '../tools/shellfs';
import { detectRobloxPath } from './path';
import Logger from '@/windows/main/ts/utils/logger';
import { getSoberDataDir, getSoberLogsDir, isLinux } from '../platform';
import { hostShell } from '../tools/host';

export let version: string | null = null;

export async function getVersion(): Promise<string | null> {
	await loadVersion();
	return version;
}

function extractVersion(plistString: string): string | null {
	const regex = /<key>CFBundleVersion<\/key>\s*<string>(\d+)<\/string>/;
	const match = plistString.match(regex);
	if (!match) return null;
	const version = match ? match[1] : '';
	return version.slice(0, 3);
}

async function detectSoberVersion(): Promise<string | null> {
	const logsDir = await getSoberLogsDir();
	const candidates: string[] = [path.join(logsDir, 'latest.log')];

	try {
		const result = await hostShell('ls', ['-1t', logsDir], { skipStderrCheck: true });
		if (result.exitCode === 0) {
			for (const entry of result.stdOut.split('\n')) {
				const name = entry.trim();
				if (name && name.endsWith('.log')) candidates.push(path.join(logsDir, name));
			}
		}
	} catch (err) {
		Logger.debug('Unable to list Sober log directory:', err);
	}

	for (const candidate of [...new Set(candidates)]) {
		try {
			const content = await filesystem.readFile(candidate);
			const match = content.match(/android-binaries\/(\d+\.\d+\.\d+)/);
			if (match) return match[1];
		} catch {}
	}

	try {
		const statePath = path.join(await getSoberDataDir(), 'state');
		const state = JSON.parse(await filesystem.readFile(statePath));
		const appVersion = state?.v1?.app_version;
		if (typeof appVersion === 'string' && appVersion.length > 0) return appVersion;
	} catch (err) {
		Logger.debug('Unable to read Sober state version:', err);
	}

	return null;
}

async function loadVersion() {
	if (version) return;
	if (isLinux()) {
		version = await detectSoberVersion();
		if (version) {
			Logger.info(`Found Roblox version "${version}" from Sober`);
		} else {
			Logger.warn('Unable to determine Roblox client version from Sober logs.');
		}
		return;
	}
	const robloxPath = await detectRobloxPath();
	if (!robloxPath) {
		Logger.warn('Roblox installation not found. Cannot load version.');
		return;
	}
	const plistPath = path.join(robloxPath, 'Contents/Info.plist');
	const content = await shellFS.readFile(plistPath);
	version = extractVersion(content);
	Logger.info(`Found Roblox version "${version}"`);
}

loadVersion().catch(Logger.error);
