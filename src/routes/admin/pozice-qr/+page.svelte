<script lang="ts">
	let { data } = $props();
	const groups = $derived([...new Set(data.labels.map((l) => l.group))]);
	let picked = $state<Record<string, boolean>>({});
	const isOn = (g: string) => picked[g] !== false;
	const shown = $derived(data.labels.filter((l) => isOn(l.group)));
	const groupName = (g: string) => (g.length === 1 && /[ABCD]/.test(g) ? `Paletové ${g}` : g === 'K' ? 'Spojovací K' : g === 'E' ? 'Regály E' : `Blok ${g}`);
</script>

<svelte:head><title>QR štítky pozic</title></svelte:head>

<div class="no-print flex flex-col gap-2 p-4">
	<div class="flex items-center gap-2">
		<a href="/admin" class="rounded-lg bg-gray-800 px-3 py-1.5 font-black">←</a>
		<h1 class="flex-1 text-xl font-black">QR štítky pozic ve skladu</h1>
		<button class="rounded-lg bg-emerald-600 px-4 py-2 font-black text-white" onclick={() => window.print()}>🖨 Tisknout ({shown.length})</button>
	</div>
	<p class="text-sm text-gray-400">
		Jeden štítek = jeden regál a jedno patro / police. A4, 3 sloupce. V QR je jen kód pozice – čtečka po naskenování ukáže místo na mapě.
	</p>
	<div class="flex flex-wrap gap-1.5">
		{#each groups as g (g)}
			<label class="flex items-center gap-1.5 rounded-lg bg-gray-800 px-2.5 py-1.5 text-sm font-bold">
				<input type="checkbox" checked={isOn(g)} onchange={(e) => (picked[g] = e.currentTarget.checked)} />{groupName(g)} ({data.labels.filter((l) => l.group === g).length})
			</label>
		{/each}
	</div>
</div>

<div class="sheet">
	{#each shown as l (l.code)}
		<div class="lbl">
			<div class="qr">{@html l.svg}</div>
			<div class="code">{l.code}</div>
			<div class="desc">{l.label}</div>
		</div>
	{/each}
</div>

<style>
	.sheet {
		display: grid;
		grid-template-columns: repeat(3, 1fr);
		gap: 4mm;
		padding: 4mm;
		background: white;
		color: black;
	}
	.lbl {
		border: 0.3mm dashed #999;
		padding: 4mm 3mm;
		display: flex;
		flex-direction: column;
		align-items: center;
		text-align: center;
		break-inside: avoid;
		font-family: system-ui, sans-serif;
	}
	.qr {
		width: 38mm;
		height: 38mm;
	}
	.qr :global(svg) {
		width: 100%;
		height: 100%;
	}
	.code {
		font-size: 22pt;
		font-weight: 900;
		letter-spacing: 0.02em;
		margin-top: 2mm;
		line-height: 1;
	}
	.desc {
		font-size: 7.5pt;
		color: #333;
		margin-top: 1.5mm;
		line-height: 1.25;
	}
	@media print {
		@page {
			size: A4;
			margin: 8mm;
		}
		:global(body) {
			background: white !important;
		}
		.no-print {
			display: none;
		}
		/* the Pohoda status bar of the layout */
		:global(a[href='/sync']) {
			display: none !important;
		}
		.sheet {
			padding: 0;
		}
	}
</style>
