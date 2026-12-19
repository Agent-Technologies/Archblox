import { filesystem, os } from '@neutralinojs/lib';
import path from 'path-browserify';

export type Platform = 'darwin' | 'linux' | 'windows';

export const SOBER_APP_ID = 'org.vinegarhq.Sober';
export const SOBER_DESKTOP_ID = 'org.vinegarhq.Sober.desktop';
export const APP_DESKTOP_ID = 'org.origaming.AppleBlox.desktop';

/** Returns the current Neutralino host platform normalized to a small set. */
export function getPlatform(): Platform {
	const value = typeof window !== 'undefined' && window.NL_OS ? String(window.NL_OS).toLowerCase() : 'darwin';
	if (value === 'linux') return 'linux';
	if (value === 'windows' || value === 'win32') return 'windows';
	return 'darwin';
}

export function isLinux(): boolean {
	return getPlatform() === 'linux';
}

export function isMac(): boolean {
	return getPlatform() === 'darwin';
}

async function detectFlatpakSandboxRaw(): Promise<boolean> {
	const envId = await getEnvValue('FLATPAK_ID');
	if (envId) return true;
	try {
		await filesystem.getStats('/.flatpak-info');
		return true;
	} catch {
		return false;
	}
}

let hostHomeCache: string | null = null;

async function getHostHomeDir(): Promise<string> {
	if (hostHomeCache) return hostHomeCache;
	try {
		const result = await os.execCommand(`flatpak-spawn --host sh -c 'printf %s "$HOME"'`);
		const home = result.stdOut.trim();
		if (result.exitCode === 0 && home) {
			hostHomeCache = home;
			return home;
		}
	} catch {}
	return '';
}

export async function getHomeDir(): Promise<string> {
	if (await detectFlatpakSandboxRaw()) {
		const hostHome = await getHostHomeDir();
		if (hostHome) return hostHome;
	}
	try {
		const home = await os.getEnv('HOME');
		if (home) return home;
	} catch {}
	const proc = (globalThis as any).process;
	return proc?.env?.HOME ?? '';
}

async function getEnvValue(name: string): Promise<string> {
	try {
		const value = await os.getEnv(name);
		if (value) return value;
	} catch {}
	const proc = (globalThis as any).process;
	return proc?.env?.[name] ?? '';
}

async function getXdgBase(envVar: string, fallbackSuffix: string): Promise<string> {
	const configured = await getEnvValue(envVar);
	if (configured) return configured;
	return path.join(await getHomeDir(), fallbackSuffix);
}

/** Returns the root of the Linux XDG data directory used by AppleBlox. */
export async function getLinuxDataDir(): Promise<string> {
	return path.join(await getXdgBase('XDG_DATA_HOME', '.local/share'), 'appleblox');
}

/** Returns the root of the Linux XDG config directory used by AppleBlox. */
export async function getLinuxConfigDir(): Promise<string> {
	return path.join(await getXdgBase('XDG_CONFIG_HOME', '.config'), 'appleblox');
}

/** Returns the root of the Linux XDG cache directory used by AppleBlox. */
export async function getLinuxCacheDir(): Promise<string> {
	return path.join(await getXdgBase('XDG_CACHE_HOME', '.cache'), 'appleblox');
}

/** Returns the Linux XDG state/log directory used by AppleBlox. */
export async function getLinuxLogsDir(): Promise<string> {
	return path.join(await getXdgBase('XDG_STATE_HOME', '.local/state'), 'appleblox', 'logs');
}

/** Root directory of the Sober Flatpak application's persistent data on the host. */
export async function getSoberRootDir(): Promise<string> {
	return path.join(await getHomeDir(), '.var/app', SOBER_APP_ID);
}

export async function getSoberConfigDir(): Promise<string> {
	return path.join(await getSoberRootDir(), 'config', 'sober');
}

export async function getSoberConfigPath(): Promise<string> {
	return path.join(await getSoberConfigDir(), 'config.json');
}

export async function getSoberDataDir(): Promise<string> {
	return path.join(await getSoberRootDir(), 'data', 'sober');
}

export async function getSoberCookiesPath(): Promise<string> {
	return path.join(await getSoberDataDir(), 'cookies');
}

export async function getSoberLogsDir(): Promise<string> {
	return path.join(await getSoberDataDir(), 'sober_logs');
}

export async function getSoberOverlayDir(): Promise<string> {
	return path.join(await getSoberDataDir(), 'asset_overlay');
}

export async function getSoberPackagesDir(): Promise<string> {
	return path.join(await getSoberDataDir(), 'packages');
}

/** Maps the Neutralino architecture name to Sober's package directory name. */
export function getSoberArchName(): string {
	const arch = String(typeof window !== 'undefined' ? window.NL_ARCH ?? '' : '').toLowerCase();
	if (arch === 'arm64' || arch === 'aarch64') return 'arm64-v8a';
	if (arch === 'ia32' || arch === 'armhf' || arch === 'arm') return 'armeabi-v7a';
	return 'x86_64';
}

/** Candidate locations for Sober's base Roblox APK. */
export async function getSoberApkCandidates(): Promise<string[]> {
	const packages = await getSoberPackagesDir();
	const arch = getSoberArchName();
	const arches = new Set([arch, 'x86_64', 'arm64-v8a', 'armeabi-v7a']);
	return [...arches].map((a) => path.join(packages, a, 'com.roblox.client', 'base.apk'));
}

let flatpakSandboxCache: boolean | null = null;

/** True when AppleBlox itself is running inside a Flatpak sandbox. */
export async function isFlatpakSandbox(): Promise<boolean> {
	if (flatpakSandboxCache !== null) return flatpakSandboxCache;
	flatpakSandboxCache = await detectFlatpakSandboxRaw();
	return flatpakSandboxCache;
}

/** Detects the host desktop environment from standard session environment variables. */
export async function getDesktopEnvironment(): Promise<string> {
	const current = (await getEnvValue('XDG_CURRENT_DESKTOP')).toLowerCase();
	const session = (await getEnvValue('XDG_SESSION_DESKTOP')).toLowerCase();
	const hyprland = await getEnvValue('HYPRLAND_INSTANCE_SIGNATURE');
	const sway = await getEnvValue('SWAYSOCK');
	const value = `${current} ${session}`;
	if (hyprland || value.includes('hyprland')) return 'hyprland';
	if (sway || value.includes('sway')) return 'sway';
	if (value.includes('kde') || (await getEnvValue('KDE_FULL_SESSION'))) return 'kde';
	if (value.includes('gnome') || value.includes('unity') || value.includes('cinnamon') || value.includes('pantheon')) return 'gnome';
	if (value.includes('xfce')) return 'xfce';
	if (value.includes('lxqt')) return 'lxqt';
	if (value.includes('mate')) return 'mate';
	return current.split(';')[0].trim() || 'unknown';
}
