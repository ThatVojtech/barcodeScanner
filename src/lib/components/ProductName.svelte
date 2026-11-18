<script lang="ts">
	/** Product picture + whole name + the flavour/variant big (lists in Pozice and Pokladna) */
	import { splitName } from '$lib/productName';
	let { name, code, thumb = undefined, size = 'md' }: { name: string; code: string; thumb?: string | null; size?: 'sm' | 'md' } = $props();
	const parts = $derived(splitName(name));
	const src = $derived(thumb === undefined ? `/api/thumb/${encodeURIComponent(code)}` : thumb);
	let broken = $state(false);
</script>

<div class="flex min-w-0 flex-1 items-center gap-2">
	<div class="{size === 'sm' ? 'h-10 w-10' : 'h-14 w-14'} flex shrink-0 items-center justify-center overflow-hidden rounded-lg bg-white">
		{#if src && !broken}
			<img {src} alt="" loading="lazy" class="h-full w-full object-contain" onerror={() => (broken = true)} />
		{:else}
			<span class="text-lg text-gray-400">📦</span>
		{/if}
	</div>
	<div class="min-w-0 flex-1">
		<div class="text-xs leading-tight font-bold break-words text-white">{parts.base}</div>
		{#if parts.variant}
			<div class="mt-0.5 text-sm leading-tight font-black break-words text-amber-300">{parts.variant}</div>
		{/if}
	</div>
</div>
