import { filesystem, os } from '@neutralinojs/lib';
import path from 'path-browserify';
import { getLinuxCacheDir, getLinuxConfigDir, getLinuxDataDir, getLinuxLogsDir, isLinux, getHomeDir as getPlatformHomeDir } from '../platform';
import shellFS from '../tools/shellfs';

/**
 * Global data directory override for testing purposes.
 * Can be set via environment variable APPLEBLOX_DATA_DIR or CLI argument --data-dir
 */
let dataDirectoryOverride: string | null = null;

/**
 * Initialize the data directory from environment variables or CLI arguments.
 * This should be called early in the application lifecycle.
 */
export async function initializeDataDirectory(): Promise<void> {
	// Check for CLI argument first
	if (window.NL_ARGS) {
		const dataDirArg = window.NL_ARGS.find((arg) => arg.startsWith('--data-dir='));
		if (dataDirArg) {
			dataDirectoryOverride = dataDirArg.split('=')[1];
			return;
		}
	}

	// Check for environment variable
	try {
		const envDataDir = await os.getEnv('APPLEBLOX_DATA_DIR');
		if (envDataDir) {
			dataDirectoryOverride = envDataDir;
			return;
		}
	} catch (e) {
		// Environment variable not set, use default
	}
}

/**
 * Get the base data directory for AppleBlox.
 * Returns the configured test directory or the default user data directory.
 * On Linux this follows the XDG Base Directory specification.
 *
 * @returns The absolute path to the AppleBlox data directory
 */
export async function getDataDir(): Promise<string> {
	if (dataDirectoryOverride) {
		return dataDirectoryOverride;
	}
	if (isLinux()) {
		return getLinuxDataDir();
	}
	const home = await os.getEnv('HOME');
	return path.join(home, 'Library/Application Support/AppleBlox');
}

/**
 * Get the mods directory path.
 *
 * @returns The absolute path to the mods directory
 */
export async function getModsDir(): Promise<string> {
	return path.join(await getDataDir(), 'mods');
}

/**
 * Get the cache directory path.
 *
 * @returns The absolute path to the cache directory
 */
export async function getCacheDir(): Promise<string> {
	if (!dataDirectoryOverride && isLinux()) {
		return getLinuxCacheDir();
	}
	return path.join(await getDataDir(), 'cache');
}

/**
 * Get the mods cache directory (for backups).
 *
 * @returns The absolute path to the mods cache directory
 */
export async function getModsCacheDir(): Promise<string> {
	return path.join(await getCacheDir(), 'mods');
}

/**
 * Get the fonts cache directory.
 *
 * @returns The absolute path to the fonts cache directory
 */
export async function getFontsCacheDir(): Promise<string> {
	return path.join(await getCacheDir(), 'fonts');
}

/**
 * Get the config directory path (for settings files).
 * On Linux this follows XDG_CONFIG_HOME.
 *
 * @returns The absolute path to the config directory
 */
export async function getConfigDir(): Promise<string> {
	if (!dataDirectoryOverride && isLinux()) {
		return getLinuxConfigDir();
	}
	return await getDataDir();
}

/**
 * Get the logs directory path.
 * On Linux this follows XDG_STATE_HOME.
 *
 * @returns The absolute path to the logs directory
 */
export async function getLogsDir(): Promise<string> {
	if (!dataDirectoryOverride && isLinux()) {
		return getLinuxLogsDir();
	}
	return path.join(await getDataDir(), 'logs');
}

/**
 * Get the path to the user's custom theme CSS file.
 *
 * @returns The absolute path to theme.css
 */
export async function getThemeFilePath(): Promise<string> {
	return path.join(await getDataDir(), 'theme.css');
}

/**
 * Ensure all essential data directories exist.
 * Call this on app startup to recover from a reset or first launch.
 */
export async function ensureDataDirs(): Promise<void> {
	const dataDir = await getDataDir();
	const cacheDir = await getCacheDir();
	const configDir = await getConfigDir();
	const logsDir = await getLogsDir();
	const dirs = [...new Set([dataDir, cacheDir, configDir, logsDir, path.join(dataDir, 'mods')])];
	for (const dir of dirs) {
		try {
			if (!(await shellFS.exists(dir))) {
				await shellFS.createDirectory(dir);
			}
		} catch {
			// Directory may already exist or filesystem API is unavailable in tests
			try {
				await filesystem.createDirectory(dir);
			} catch {}
		}
	}
}

/** Returns the user's home directory, respecting Flatpak sandbox host home. */
export async function getHomeDir(): Promise<string> {
	return getPlatformHomeDir();
}

/**
 * Set the data directory override for testing.
 * This should only be used in tests.
 *
 * @param dir The directory path to use for test data
 */
export function setTestDataDirectory(dir: string): void {
	dataDirectoryOverride = dir;
}

/**
 * Clear the data directory override (restore default behavior).
 * This should only be used in tests.
 */
export function clearTestDataDirectory(): void {
	dataDirectoryOverride = null;
}
