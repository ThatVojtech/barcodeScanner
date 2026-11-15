<script lang="ts">
	import { enhance } from '$app/forms';
	let { data, form } = $props();
</script>

<svelte:head><title>Zálohy a ceník – WMS Admin</title></svelte:head>

<div class="flex flex-col gap-4 text-sm">
	<div>
		<h1 class="text-2xl font-black">Zálohy a ceník</h1>
		<p class="text-xs text-gray-400">Zálohy databáze WMS a stažení ceníku e-shopu.</p>
	</div>
	{#if form?.error}<div class="rounded-lg bg-red-900/60 px-3 py-2 font-bold text-red-200">{form.error}</div>{/if}
	{#if form?.success}<div class="rounded-lg bg-emerald-900/60 px-3 py-2 font-bold text-emerald-200">{form.success}</div>{/if}
	<!-- Backups -->
	<section class="flex flex-col gap-2 rounded-2xl bg-gray-900 p-4">
		<div class="flex items-center gap-3">
			<h2 class="flex-1 text-lg font-black">Zálohy databáze</h2>
			<form method="POST" action="?/backup" use:enhance>
				<button class="btn bg-blue-700 px-3 py-1.5 text-xs">Zálohovat teď</button>
			</form>
			<form method="POST" action="?/catalog" use:enhance>
				<button class="btn bg-emerald-700 px-3 py-1.5 text-xs">Stáhnout ceník e-shopu</button>
			</form>
		</div>
		<p class="text-xs text-gray-400">
			Automaticky jednou denně (při běžícím serveru), drží se posledních 30. Složka: <span class="font-mono">{data.backupDir}</span>
		</p>
		{#each data.backups as b}
			<div class="flex items-center gap-3 border-t border-gray-800 py-1 text-xs">
				<span class="flex-1 font-mono">{b.name}</span>
				<span class="text-gray-400">{b.time}</span>
				<span class="w-16 text-right text-gray-400">{b.sizeMb} MB</span>
				<a class="rounded bg-gray-800 px-2 py-0.5" href="/admin/backups/{b.name}">Stáhnout</a>
			</div>
		{:else}
			<div class="text-xs text-amber-400">Zatím žádná záloha.</div>
		{/each}
	</section>
</div>
