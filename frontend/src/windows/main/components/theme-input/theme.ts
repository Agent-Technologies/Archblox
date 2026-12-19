import shellFS from '../../ts/tools/shellfs';
import { getThemeFilePath } from '../../ts/utils/paths';
import Logger from '@/windows/main/ts/utils/logger';

export async function readCssFile(): Promise<string> {
	const cssFilePath = await getThemeFilePath();
	if (!(await shellFS.exists(cssFilePath))) {
		await shellFS.writeFile(cssFilePath, '');
	}
	return await shellFS.readFile(cssFilePath);
}

export async function revealCssFile() {
	const cssFilePath = await getThemeFilePath();
	await shellFS.open(cssFilePath, { reveal: true });
}

export async function loadTheme() {
	try {
		const cssContent = await readCssFile();
		let styleElement = document.getElementById('theme-global-css');
		if (!styleElement) {
			styleElement = document.createElement('style');
			styleElement.id = 'theme-global-css';
			document.head.appendChild(styleElement);
		}
		styleElement.innerHTML = cssContent;
	} catch (err) {
		Logger.error("Couldn't load CSS theme:", err);
	}
}

export async function setTheme(css: string) {
	const cssFilePath = await getThemeFilePath();
	await shellFS.writeFile(cssFilePath, css);
	await loadTheme();
}
