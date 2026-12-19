import { filesystem } from '@neutralinojs/lib';
import path from 'path-browserify';
import { libraryPath } from '../libraries';
import { shell, spawn } from './shell';
import shellFS from './shellfs';
import Logger from '@/windows/main/ts/utils/logger';
import { isLinux } from '../platform';
import { getConfigDir } from '../utils/paths';

const logger = Logger.withContext('Keychain');

const SERVICE_NAME = 'ch.origaming.appleblox';

async function getFallbackCredentialsPath(): Promise<string> {
	return path.join(await getConfigDir(), 'credentials.json');
}

async function readFallbackCredentials(): Promise<Record<string, string>> {
	try {
		const filePath = await getFallbackCredentialsPath();
		if (!(await shellFS.exists(filePath))) return {};
		const parsed = JSON.parse(await filesystem.readFile(filePath));
		if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
		return parsed as Record<string, string>;
	} catch (err) {
		logger.warn('Could not read fallback credential store:', err);
		return {};
	}
}

async function writeFallbackCredentials(credentials: Record<string, string>): Promise<void> {
	const filePath = await getFallbackCredentialsPath();
	await shellFS.createDirectory(path.dirname(filePath));
	await filesystem.writeFile(filePath, JSON.stringify(credentials));
	try {
		await shellFS.chmod(filePath, '600', { numeric: true, skipStderrCheck: true });
	} catch (err) {
		logger.warn('Could not restrict fallback credential file permissions:', err);
	}
}

function fallbackKey(account: string, service: string): string {
	return `${service}:${account}`;
}

async function secretToolStore(account: string, credential: string, service: string): Promise<boolean> {
	try {
		const proc = await spawn('secret-tool', ['store', '--label', 'AppleBlox', 'service', service, 'account', account], {
			skipStderrCheck: true,
		});
		const exitPromise = new Promise<boolean>((resolve) => {
			let resolved = false;
			proc.on('exit', (code) => {
				if (resolved) return;
				resolved = true;
				resolve(code === 0);
			});
			setTimeout(() => {
				if (resolved) return;
				resolved = true;
				resolve(false);
			}, 10000);
		});
		await proc.writeStdin(credential);
		await proc.endStdin();
		return await exitPromise;
	} catch (err) {
		logger.debug('secret-tool store unavailable:', err);
		return false;
	}
}

async function secretToolLookup(account: string, service: string): Promise<string | null> {
	try {
		const result = await shell('secret-tool', ['lookup', 'service', service, 'account', account], {
			skipStderrCheck: true,
			timeoutMs: 5000,
		});
		if (result.exitCode === 0 && result.stdOut.length > 0) {
			return result.stdOut.replace(/\r?\n$/, '');
		}
	} catch (err) {
		logger.debug('secret-tool lookup unavailable:', err);
	}
	return null;
}

async function secretToolClear(account: string, service: string): Promise<boolean> {
	try {
		const result = await shell('secret-tool', ['clear', 'service', service, 'account', account], {
			skipStderrCheck: true,
			timeoutMs: 5000,
		});
		return result.exitCode === 0;
	} catch (err) {
		logger.debug('secret-tool clear unavailable:', err);
		return false;
	}
}

/**
 * Store a credential in the system keyring (macOS Keychain or freedesktop Secret Service).
 * On Linux, honours the Secret Service via secret-tool and falls back to a 0600 file when needed.
 * @param account - The account name (identifier for this credential)
 * @param credential - The credential to store (password, token, etc.)
 * @param service - Optional service name (defaults to AppleBlox)
 * @returns true if successful, false otherwise
 */
export async function storeCredential(account: string, credential: string, service: string = SERVICE_NAME): Promise<boolean> {
	if (isLinux()) {
		const secretStored = await secretToolStore(account, credential, service);
		try {
			const credentials = await readFallbackCredentials();
			const key = fallbackKey(account, service);
			if (secretStored) {
				if (key in credentials) {
					delete credentials[key];
					await writeFallbackCredentials(credentials);
				}
				logger.info(`Credential stored successfully for account: ${account}`);
				return true;
			}
			credentials[key] = credential;
			await writeFallbackCredentials(credentials);
			logger.warn(`Secret Service unavailable; stored credential in fallback file for account: ${account}`);
			return true;
		} catch (err) {
			logger.error('Error storing credential in fallback file:', err);
			return secretStored;
		}
	}

	try {
		const keychainPath = libraryPath('keychain');

		const process = await spawn(keychainPath, ['store', service, account]);

		// Register the exit listener BEFORE writing stdin to avoid a race
		// where the process exits before we start listening
		const exitPromise = new Promise<boolean>((resolve) => {
			let resolved = false;

			process.on('exit', (exitCode) => {
				if (resolved) return;
				resolved = true;
				if (exitCode === 0) {
					logger.info(`Credential stored successfully for account: ${account}`);
					resolve(true);
				} else {
					logger.error(`Failed to store credential for account: ${account}, exit code: ${exitCode}`);
					resolve(false);
				}
			});

			setTimeout(() => {
				if (resolved) return;
				resolved = true;
				logger.error('Keychain store operation timed out');
				resolve(false);
			}, 10000);
		});

		await process.writeStdin(credential);
		await process.endStdin();

		return exitPromise;
	} catch (error) {
		logger.error('Error storing credential:', error);
		return false;
	}
}

/**
 * Retrieve a credential from the system keyring.
 * @param account - The account name (identifier for this credential)
 * @param service - Optional service name (defaults to AppleBlox)
 * @returns The credential if found, null otherwise
 */
export async function retrieveCredential(account: string, service: string = SERVICE_NAME): Promise<string | null> {
	if (isLinux()) {
		const fromSecretService = await secretToolLookup(account, service);
		if (fromSecretService) return fromSecretService;
		const credentials = await readFallbackCredentials();
		return credentials[fallbackKey(account, service)] ?? null;
	}

	try {
		const keychainPath = libraryPath('keychain');
		const result = await shell(keychainPath, ['retrieve', service, account], { skipStderrCheck: true });

		if (result.exitCode === 0 && result.stdOut.length > 0) {
			return result.stdOut;
		} else if (result.exitCode === 2) {
			return null;
		} else {
			logger.warn(`Failed to retrieve credential for account: ${account}, exit code: ${result.exitCode}`);
			return null;
		}
	} catch (error) {
		logger.error('Error retrieving credential:', error);
		return null;
	}
}

/**
 * Delete a credential from the system keyring.
 * @param account - The account name (identifier for this credential)
 * @param service - Optional service name (defaults to AppleBlox)
 * @returns true if successful or not found, false on error
 */
export async function deleteCredential(account: string, service: string = SERVICE_NAME): Promise<boolean> {
	if (isLinux()) {
		let removedFromSecretService = false;
		try {
			removedFromSecretService = await secretToolClear(account, service);
		} catch {}
		try {
			const credentials = await readFallbackCredentials();
			const key = fallbackKey(account, service);
			if (key in credentials) {
				delete credentials[key];
				await writeFallbackCredentials(credentials);
			}
			return true;
		} catch (err) {
			logger.error('Error deleting credential from fallback store:', err);
			return removedFromSecretService;
		}
	}

	try {
		const keychainPath = libraryPath('keychain');
		const result = await shell(keychainPath, ['delete', service, account], { skipStderrCheck: true });

		if (result.exitCode === 0) {
			logger.info(`Credential deleted for account: ${account}`);
			return true;
		} else {
			logger.warn(`Failed to delete credential for account: ${account}, exit code: ${result.exitCode}`);
			return false;
		}
	} catch (error) {
		logger.error('Error deleting credential:', error);
		return false;
	}
}

/**
 * Check if a credential exists in the system keyring.
 * @param account - The account name (identifier for this credential)
 * @param service - Optional service name (defaults to AppleBlox)
 * @returns true if exists, false otherwise
 */
export async function hasCredential(account: string, service: string = SERVICE_NAME): Promise<boolean> {
	if (isLinux()) {
		return (await retrieveCredential(account, service)) !== null;
	}

	try {
		const keychainPath = libraryPath('keychain');
		const result = await shell(keychainPath, ['exists', service, account], { skipStderrCheck: true });

		return result.exitCode === 0;
	} catch (error) {
		logger.error('Error checking credential existence:', error);
		return false;
	}
}

let _keychainConsentGiven = false;

export function hasKeychainConsent(): boolean {
	return _keychainConsentGiven;
}

export function grantKeychainConsent(): void {
	_keychainConsentGiven = true;
}

export default {
	storeCredential,
	retrieveCredential,
	deleteCredential,
	hasCredential,
	hasKeychainConsent,
	grantKeychainConsent,
};
