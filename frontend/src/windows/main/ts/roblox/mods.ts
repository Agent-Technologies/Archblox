import { events, filesystem, os } from '@neutralinojs/lib';
import path from 'path-browserify';
import { toast } from 'svelte-sonner';
import Roblox from '.';
import { getValue } from '../../components/settings';
import { Notification } from '../tools/notifications';
import { shell } from '../tools/shell';
import shellFS from '../tools/shellfs';
import Logger from '../utils/logger';
import { getDataDir, getModsDir, getModsCacheDir, getFontsCacheDir, getCacheDir } from '../utils/paths';
import { detectRobloxPath } from './path';
import { getIconColorCacheDir, iconColorCacheExists } from './font-colorizer';
import { isLinux } from '../platform';
import {
	applyOverlayFiles,
	extractApkEntries,
	findSoberBaseApk,
	listApkEntries,
	restoreOverlayFeature,
	type OverlayFileSpec,
} from './sober';

const logger = Logger.withContext('Mods');

export class RobloxMods {
	/** Load mods from the AppleBlox/mods folder */
	static async loadMods(): Promise<{ filename: string; path: string; state: boolean }[]> {
		const modsFolder = await getModsDir();
		if (!(await shellFS.exists(modsFolder))) return [];
		const entries = await filesystem.readDirectory(modsFolder, {
			recursive: false,
		});
		const mods = entries.filter((entry) => entry.type === 'DIRECTORY');
		return mods
			.map((mod) => ({
				filename: mod.entry.replace(/\.disabled$/, ''),
				path: mod.path,
				state: !path.basename(mod.path).endsWith('.disabled'),
			}))
			.sort((a, b) => `${a}`.localeCompare(b.filename, undefined, { numeric: true }))
			.reverse(); // Alphabetical order
	}

	/** Creates a backup of the roblox Resources folder */
	static async createBackup(force = false) {
		if (isLinux()) {
			logger.debug('Sober overlay restoration is tracked per feature; skipping Resources folder backup.');
			return;
		}
		const robloxPath = Roblox.path;
		if (!robloxPath) {
			throw new Error('Roblox installation not found. Cannot create backup.');
		}
		const modsCacheFolder = await getModsCacheDir();
		await shellFS.createDirectory(modsCacheFolder);
		const resBackupFolder = path.join(modsCacheFolder, 'Resources');
		if (await shellFS.exists(resBackupFolder)) {
			if (!force) return;
			logger.info('Replacing old backup with a new one.');
		}
		const robloxResFolder = path.join(robloxPath, 'Contents', 'Resources');
		await shellFS.copy(robloxResFolder, modsCacheFolder, true);
	}

	private static mapModRelativePath(relativePath: string): string | null {
		let normalized = relativePath.replace(/\\/g, '/').replace(/^\/+/, '');
		const resourceMarkers = ['Roblox.app/Contents/Resources/', 'Contents/Resources/'];
		for (const marker of resourceMarkers) {
			if (normalized.startsWith(marker)) {
				normalized = normalized.slice(marker.length);
				break;
			}
			if (normalized === marker.slice(0, -1)) return null;
		}
		if (!normalized || normalized === '.DS_Store' || normalized.endsWith('/.DS_Store')) return null;
		if (normalized.startsWith('__MACOSX/')) return null;
		return normalized;
	}

	/** Copy the mods to Roblox's files */
	static async copyToFiles() {
		const robloxPath = Roblox.path;
		if (!robloxPath) {
			throw new Error('Roblox installation not found. Cannot apply mods.');
		}
		// Load the mods.
		const mods = (await RobloxMods.loadMods()).filter((m) => m.state);
		logger.info('Loading mods:', mods);
		if (mods.length < 1) {
			logger.info('No mods to apply.');
			return;
		}

		// Remove mesh files, as they are used by mods going against the Roblox TOS
		for (const mod of mods) {
			const files = await filesystem.readDirectory(mod.path, { recursive: true });
			for (const file of files) {
				if (file.type !== 'DIRECTORY' && path.extname(file.entry).endsWith('mesh')) {
					await filesystem.remove(file.path);
				}
			}
		}

		if (isLinux()) {
			const specs: OverlayFileSpec[] = [];
			for (const mod of mods) {
				const files = await filesystem.readDirectory(mod.path, { recursive: true });
				for (const file of files) {
					if (file.type === 'DIRECTORY') continue;
					const relative = file.path.startsWith(mod.path)
						? file.path.slice(mod.path.length).replace(/^\/+/, '')
						: file.entry;
					const mapped = RobloxMods.mapModRelativePath(relative);
					if (!mapped) continue;
					specs.push({ relativePath: mapped, sourcePath: file.path });
				}
			}

			if (specs.length < 1) {
				logger.info('No mod files found to apply to Sober overlay.');
				return;
			}

			await applyOverlayFiles('mods', specs);
			logger.info(`Applied ${specs.length} mod file(s) to Sober asset overlay.`);
			return;
		}

		await this.createBackup();
		const resourcesFolder = path.join(robloxPath, 'Contents/Resources/');
		for (const mod of mods) {
			const subs = (await filesystem.readDirectory(mod.path, { recursive: false })).filter((s) => s.entry !== '.DS_Store');
			for (const sub of subs) {
				// Merge mod subfolder with roblox files
				await shellFS.merge(sub.path, resourcesFolder);
			}
		}
	}

	/** Restore original roblox folders */
	static async restoreRobloxFolders(areModsEnabled = true) {
		if (isLinux()) {
			events.broadcast('mods:restoring', true);
			try {
				await this.removeCustomFont();
				const restored = await restoreOverlayFeature('mods');
				if (restored) {
					new Notification({
						title: 'Mods restored',
						content: 'Roblox has been cleaned of any mods.',
						timeout: 7,
					}).show();
				}
			} finally {
				events.broadcast('mods:restoring', false);
			}
			return;
		}
		const robloxPath = Roblox.path;
		if (!robloxPath) {
			throw new Error('Roblox installation not found. Cannot restore folders.');
		}
		events.broadcast('mods:restoring', true);

		await this.removeCustomFont();

		const resourcesFolder = path.join(robloxPath, 'Contents/Resources');
		const resBackupFolder = path.join(await getModsCacheDir(), 'Resources');
		if (!(await shellFS.exists(resBackupFolder))) {
			// No backup exists - this is fine if no mods were actually applied
			// (e.g., mods enabled but no individual mods selected)
			events.broadcast('mods:restoring', false);
			return;
		}

		await shellFS.remove(resourcesFolder);
		await shellFS.copy(resBackupFolder, resourcesFolder, true);
		await shellFS.remove(resBackupFolder);
		new Notification({
			title: 'Resources restored',
			content: 'Roblox has been cleaned of any mods.',
			timeout: 7,
			sound: 'pop',
		}).show();
		events.broadcast('mods:restoring', false);
	}

	private static async applyCustomFontLinux(fontExt: string, fontPath: string): Promise<void> {
		const apk = await findSoberBaseApk();
		if (!apk) {
			logger.error('Could not find the Sober base APK to read original Roblox font definitions.');
			return;
		}

		const apkEntries = await listApkEntries(apk);
		const familiesPrefix = 'assets/content/fonts/families/';
		const familyEntries = apkEntries.filter(
			(entry) => entry.startsWith(familiesPrefix) && entry.endsWith('.json')
		);
		if (familyEntries.length < 1) {
			logger.error('No font family definitions found in Sober base APK.');
			return;
		}

		const sourceDir = path.join(await getCacheDir(), 'custom-font-source');
		if (await shellFS.exists(sourceDir)) {
			await shellFS.remove(sourceDir);
		}

		try {
			await extractApkEntries(apk, familyEntries, sourceDir);
			const specs: OverlayFileSpec[] = [
				{ relativePath: `content/fonts/CustomFont${fontExt}`, sourcePath: fontPath },
			];

			for (const entry of familyEntries) {
				const extractedPath = path.join(sourceDir, entry);
				try {
					const jsonContent = JSON.parse(await filesystem.readFile(extractedPath));
					if (!jsonContent || typeof jsonContent !== 'object' || !jsonContent.faces) continue;
					for (const key of Object.keys(jsonContent.faces)) {
						jsonContent.faces[key].assetId = `rbxasset://fonts/CustomFont${fontExt}`;
					}
					specs.push({
						relativePath: `content/fonts/families/${path.basename(entry)}`,
						content: JSON.stringify(jsonContent),
					});
				} catch (err) {
					logger.warn(`Skipping invalid font family definition ${entry}:`, err);
				}
			}

			await applyOverlayFiles('custom-font', specs);
			logger.info(`Applied custom font to Sober overlay (${familyEntries.length} font families).`);
		} finally {
			try {
				if (await shellFS.exists(sourceDir)) {
					await shellFS.remove(sourceDir);
				}
			} catch (err) {
				logger.debug('Failed to clean custom font extraction directory:', err);
			}
		}
	}

	/** Applies the custom font */
	static async applyCustomFont() {
		// Exit if set to null
		const fontValue = (await getValue('mods.builtin.custom_font')) as string | null;
		if (!fontValue) return;

		logger.info('Applying custom font...');

		const fontExt = path.extname(fontValue);
		const fontPath = path.join(await getFontsCacheDir(), `CustomFont${fontExt}`);
		if (!(await shellFS.exists(fontPath))) {
			logger.error('Could not find the path to the custom font file.');
			return;
		}

		if (isLinux()) {
			await RobloxMods.applyCustomFontLinux(fontExt, fontPath);
			return;
		}

		const robloxPath = Roblox.path;
		if (!robloxPath) {
			throw new Error('Roblox installation not found. Cannot apply custom font.');
		}
		const robloxFontsPath = path.join(robloxPath, 'Contents/Resources/content/fonts');
		if (!(await shellFS.exists(robloxFontsPath))) {
			logger.error('Could not find the roblox fonts folder.');
			return;
		}
		const fontFamiliesPath = path.join(robloxFontsPath, 'families');

		// Copy CustomFont.* file and make a backup
		const fontsCacheDir = path.join(await getFontsCacheDir(), 'families');
		if (!(await shellFS.exists(fontsCacheDir))) {
			await shellFS.copy(fontPath, robloxFontsPath);
			await shellFS.createDirectory(path.dirname(fontsCacheDir));
			await shellFS.copy(fontFamiliesPath, fontsCacheDir, true);
		}

		// Apply to every files
		const entries = await filesystem.readDirectory(fontFamiliesPath);
		for (const file of entries) {
			try {
				const content = await filesystem.readFile(file.path);
				const jsonContent = JSON.parse(content);
				for (const [key] of Object.keys(jsonContent.faces)) {
					jsonContent.faces[key].assetId = `rbxasset://fonts/CustomFont${fontExt}`;
				}
				await filesystem.writeFile(file.path, JSON.stringify(jsonContent));
			} catch (err) {
				logger.error(`Error when applying custom font to: "${file.path}"`);
			}
		}

		logger.info('Added custom font');
	}

	/** Removes the custom font */
	static async removeCustomFont() {
		if (isLinux()) {
			const restored = await restoreOverlayFeature('custom-font');
			if (restored) {
				logger.info('Removed custom font from Sober overlay.');
				new Notification({
					title: 'Removed custom font',
					content: "Restored Roblox's default fonts.",
					timeout: 5,
				}).show();
			}
			return;
		}
		const robloxPath = Roblox.path;
		if (!robloxPath) {
			throw new Error('Roblox installation not found. Cannot remove custom font.');
		}
		// Exit if set to null
		const customFont = (await getValue('mods.builtin.custom_font')) as string | null;
		let fontValue = customFont;
		if (!fontValue) {
			const fontsCachePath = await getFontsCacheDir();
			const lastFontPath = await shell(
				`files=(${fontsCachePath}/LastCustomFont*.ttf ${fontsCachePath}/LastCustomFont*.otf ${fontsCachePath}/LastCustomFont*.ttc); real_files=(); for f in "\${files[@]}"; do [ -f "$f" ] && real_files+=("$f"); done; [ "\${#real_files[@]}" -gt 1 ] && echo "too_many" || [ "\${#real_files[@]}" -eq 1 ] && echo "$(basename "\${real_files[0]}")" || echo "null"`,
				[],
				{ completeCommand: true }
			);
			if (lastFontPath.stdOut.includes('null')) {
				return;
			} else if (lastFontPath.stdOut.includes('too_many')) {
				await shellFS.remove(await getFontsCacheDir());
				new Notification({
					title: "Couldn't remove custom font",
					content: 'Too many backups were found.',
					sound: 'sosumi',
					timeout: 10,
				}).show();
				return;
			} else {
				const basename = path.basename(lastFontPath.stdOut.trim());
				fontValue = basename;
			}
		}

		const fontExt = path.extname(fontValue);
		const fontsFolderPath = path.join(robloxPath, 'Contents/Resources/content/fonts');
		const customFontPath = path.join(robloxPath, fontsFolderPath, `CustomFont${fontExt}`);
		const familiesPath = path.join(robloxPath, fontsFolderPath, 'families');
		const cacheDir = path.join(await getFontsCacheDir(), 'families');
		if (!(await shellFS.exists(cacheDir))) {
			if (await shellFS.exists(customFontPath)) {
				new Notification({
					title: "Couldn't remove font",
					content: "An error occured and fonts weren't restored.",
					timeout: 10,
					sound: 'sosumi',
				}).show();
			}
			return;
		}

		await shellFS.remove(customFontPath);
		await shellFS.remove(familiesPath);
		await shellFS.copy(cacheDir, fontsFolderPath, true);
		await shellFS.remove(cacheDir);

		logger.info('Removed custom font');
		if (customFont) {
			new Notification({
				title: 'Removed custom font',
				content: "Restored Roblox's default fonts.",
				timeout: 5,
			}).show();
		}
	}

	/**
	 * Toggle NSHighResolutionCapable in Roblox's plist file
	 * @deprecated This method is no longer used. Legacy resolution is now handled via -AppleMagnifiedMode launch argument in RobloxInstance.start()
	 */
	static async toggleHighRes(state: boolean) {
		if (isLinux()) {
			logger.info('NSHighResolutionCapable is macOS-only and has no effect on Linux.');
			return;
		}
		// Get the path to Roblox's Info.plist file
		const robloxPath = await detectRobloxPath();
		if (!robloxPath) {
			throw new Error('Roblox installation not found. Cannot toggle high resolution.');
		}
		const plistPath = path.join(robloxPath, 'Contents/Info.plist');
		await shell(`/usr/libexec/PlistBuddy -c "Set :NSHighResolutionCapable ${state}" "${plistPath}"`, [], {
			completeCommand: true,
		});
		logger.info(`Set NSHighResolutionCapable to ${state}`);
	}

	/** Applies the custom icon color */
	static async applyIconColor() {
		// Check if icon color is enabled
		let iconColorEnabled = false;
		try {
			iconColorEnabled = (await getValue('mods.builtin.icon_color_enabled')) === true;
		} catch {
			// Setting doesn't exist
		}

		if (!iconColorEnabled) return;

		if (isLinux()) {
			if (!(await iconColorCacheExists())) {
				logger.warn('Icon color is enabled but cache does not exist');
				return;
			}
			const cacheDir = await getIconColorCacheDir();
			const cacheFontPath = path.join(cacheDir, 'Font');
			const overlayBase =
				'ExtraContent/LuaPackages/Packages/_Index/BuilderIcons/BuilderIcons';
			const specs: OverlayFileSpec[] = [];
			for (const fontFile of ['BuilderIcons-Regular.otf', 'BuilderIcons-Filled.otf']) {
				const sourcePath = path.join(cacheFontPath, fontFile);
				if (await shellFS.exists(sourcePath)) {
					specs.push({ relativePath: `${overlayBase}/Font/${fontFile}`, sourcePath });
				}
			}
			const cacheJsonPath = path.join(cacheDir, 'BuilderIcons.json');
			if (await shellFS.exists(cacheJsonPath)) {
				specs.push({
					relativePath: `${overlayBase}/BuilderIcons.json`,
					content: await filesystem.readFile(cacheJsonPath),
				});
			}
			if (specs.length < 1) {
				logger.warn('Icon color cache is empty; skipping.');
				return;
			}
			logger.info('Applying custom icon color...');
			await applyOverlayFiles('icon-color', specs);
			logger.info('Applied custom icon color');
			return;
		}

		const robloxPath = Roblox.path;
		if (!robloxPath) {
			throw new Error('Roblox installation not found. Cannot apply icon color.');
		}

		// Check if cache exists
		if (!(await iconColorCacheExists())) {
			logger.warn('Icon color is enabled but cache does not exist');
			return;
		}

		logger.info('Applying custom icon color...');

		const cacheDir = await getIconColorCacheDir();
		const robloxBuilderIconsPath = path.join(
			robloxPath,
			'Contents/Resources/ExtraContent/LuaPackages/Packages/_Index/BuilderIcons/BuilderIcons'
		);

		// Copy cached colorized font files to Roblox
		const cacheFontPath = path.join(cacheDir, 'Font');
		const robloxFontPath = path.join(robloxBuilderIconsPath, 'Font');
		if (await shellFS.exists(cacheFontPath)) {
			await shellFS.merge(cacheFontPath + '/', robloxFontPath + '/');
		}

		// Copy the JSON file that references .otf files
		const cacheJsonPath = path.join(cacheDir, 'BuilderIcons.json');
		if (await shellFS.exists(cacheJsonPath)) {
			await shellFS.copy(cacheJsonPath, path.join(robloxBuilderIconsPath, 'BuilderIcons.json'));
		}

		logger.info('Applied custom icon color');
	}

	/** Creates backup of BuilderIcons before any mods are applied */
	static async createIconColorBackup() {
		if (isLinux()) {
			logger.debug('Icon color restoration is tracked by the Sober overlay manifest; skipping backup.');
			return;
		}
		const robloxPath = Roblox.path;
		if (!robloxPath) {
			throw new Error('Roblox installation not found. Cannot create icon color backup.');
		}

		const iconColorBackupDir = path.join(await getCacheDir(), 'icon-color-backup');
		if (await shellFS.exists(iconColorBackupDir)) {
			// Backup already exists
			return;
		}

		const robloxBuilderIconsPath = path.join(
			robloxPath,
			'Contents/Resources/ExtraContent/LuaPackages/Packages/_Index/BuilderIcons/BuilderIcons'
		);

		// Only create backup if BuilderIcons exists
		if (!(await shellFS.exists(robloxBuilderIconsPath))) {
			return;
		}

		logger.info('Creating backup of original BuilderIcons...');
		await shellFS.createDirectory(iconColorBackupDir);
		await shellFS.copy(path.join(robloxBuilderIconsPath, 'Font'), path.join(iconColorBackupDir, 'Font'), true);
		await shellFS.copy(
			path.join(robloxBuilderIconsPath, 'BuilderIcons.json'),
			path.join(iconColorBackupDir, 'BuilderIcons.json')
		);
		logger.info('Created backup of original BuilderIcons');
	}

	/** Removes the custom icon color and restores original files */
	static async removeIconColor(restoreFiles = true) {
		if (isLinux()) {
			if (!restoreFiles) return;
			const restored = await restoreOverlayFeature('icon-color');
			if (restored) {
				logger.info('Removed custom icon color');
			}
			return;
		}
		const robloxPath = Roblox.path;
		if (!robloxPath) {
			throw new Error('Roblox installation not found. Cannot remove icon color.');
		}

		const iconColorBackupDir = path.join(await getCacheDir(), 'icon-color-backup');
		if (!(await shellFS.exists(iconColorBackupDir))) {
			// No backup exists, nothing to restore
			return;
		}

		logger.info('Removing custom icon color...');

		if (restoreFiles) {
			const robloxBuilderIconsPath = path.join(
				robloxPath,
				'Contents/Resources/ExtraContent/LuaPackages/Packages/_Index/BuilderIcons/BuilderIcons'
			);

			// Restore font files from backup
			const backupFontPath = path.join(iconColorBackupDir, 'Font');
			const robloxFontPath = path.join(robloxBuilderIconsPath, 'Font');

			if (await shellFS.exists(backupFontPath)) {
				// Remove modified font files and restore originals
				await shellFS.remove(robloxFontPath);
				await shellFS.copy(backupFontPath, robloxFontPath, true);
			}

			// Restore JSON file from backup
			const backupJsonPath = path.join(iconColorBackupDir, 'BuilderIcons.json');
			if (await shellFS.exists(backupJsonPath)) {
				await shellFS.copy(backupJsonPath, path.join(robloxBuilderIconsPath, 'BuilderIcons.json'));
			}
		}

		// Remove backup
		await shellFS.remove(iconColorBackupDir);

		logger.info('Removed custom icon color');
	}
}
