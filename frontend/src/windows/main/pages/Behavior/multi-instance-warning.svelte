<script lang="ts">
	import Alert from '../../components/alert.svelte';
	import { isLinux } from '../../ts/platform';
</script>

<div class="mb-5">
	<Alert
		variant="warning"
		title="Unstable feature ahead"
		description={isLinux()
			? "Multi-instance on Linux depends on Sober/Flatpak behavior and is not guaranteed. AppleBlox can reset Sober's running state and launch another instance, but results may vary. Please do not report issues on the GitHub or Discord server."
			: "AppleBlox's implementation of multi instance is not considered stable and may not work at all. By using this feature, you accept the risks that your instances could abrubtly close or not even launch. Please do not report issues on the GitHub or Discord server."}
	/>
</div>
