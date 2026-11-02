<script lang="ts">
	// Small "Kontroly ▾" dropdown linking the data check pages (EANs, purchase prices).
	let { current = '' }: { current?: string } = $props();
	let open = $state(false);
	let root: HTMLDivElement;

	const items = [
		{ href: '/missing-ean', label: 'Bez EANu' },
		{ href: '/suspicious-ean', label: 'Podezřelé EANy' },
		{ href: '/ean-diff', label: 'EAN jiný než e-shop' },
		{ href: '/suspicious-price', label: 'Podezřelé nákupky' },
		{ href: '/price-diff', label: 'Rozdíly cen' }
	];
</script>

<svelte:window
	onpointerdown={(e) => {
		if (open && !root.contains(e.target as Node)) open = false;
	}}
/>

<div class="relative shrink-0" bind:this={root}>
	<button
		type="button"
		class="rounded-lg bg-amber-600 px-2 py-1 text-[11px] font-black text-black"
		onclick={() => (open = !open)}
	>
		Kontroly ▾
	</button>
	{#if open}
		<div class="absolute top-full right-0 z-40 mt-1 w-40 overflow-hidden rounded-lg border border-gray-700 bg-gray-900 shadow-2xl">
			{#each items as it (it.href)}
				<a
					href={it.href}
					class="block border-b border-gray-800 px-3 py-2 text-xs font-bold last:border-0 {current === it.href
						? 'text-amber-400'
						: 'text-white'} active:bg-gray-800"
					onclick={() => (open = false)}
				>
					{it.label}
				</a>
			{/each}
		</div>
	{/if}
</div>
