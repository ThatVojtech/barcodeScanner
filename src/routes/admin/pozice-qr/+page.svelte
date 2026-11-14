<script lang="ts">
	import { onMount } from 'svelte';
	let { data } = $props();
	const groups = $derived([...new Set(data.labels.map((l) => l.group))]);
	/** racks left out of the print (by rack id, e.g. K3, S1A1, A2) */
	let off = $state<Record<string, boolean>>({});
	const racksOf = (g: string) => [...new Set(data.labels.filter((l) => l.group === g).map((l) => l.rack))];
	const rackOn = (r: string) => !off[r];
	const onCount = (g: string) => racksOf(g).filter(rackOn).length;
	function toggleGroup(g: string) {
		const all = onCount(g) === racksOf(g).length;
		for (const r of racksOf(g)) off[r] = all;
	}
	function setAll(on: boolean) {
		for (const l of data.labels) off[l.rack] = !on;
	}
	// 'roll' = label printer (TJ45), one 60 × 60 mm label per page; 'a4' = office printer, 3 columns
	let fmt = $state<'roll' | 'a4'>('roll');
	let only = $state('');
	const shown = $derived(
		data.labels.filter((l) => rackOn(l.rack) && (!only.trim() || l.code.startsWith(only.trim().toUpperCase())))
	);
	const groupName = (g: string) => (g.length === 1 && /[ABCD]/.test(g) ? `Paletové ${g}` : g === 'K' ? 'Spojovací K' : g === 'E' ? 'Regály E' : `Blok ${g}`);

	onMount(() => {
		try {
			const f = localStorage.getItem('qrFmt');
			if (f === 'a4' || f === 'roll') fmt = f;
		} catch {}
	});
	function setFmt(f: 'roll' | 'a4') {
		fmt = f;
		try {
			localStorage.setItem('qrFmt', f);
		} catch {}
	}
	// the page size must be set globally, @page can't depend on a class
	const pageCss = $derived(
		fmt === 'roll' ? '<style>@page { size: 60mm 60mm; margin: 0; }</style>' : '<style>@page { size: A4; margin: 8mm; }</style>'
	);
</script>

<svelte:head>
	<title>QR štítky pozic</title>
	{@html pageCss}
</svelte:head>

<div class="no-print flex flex-col gap-2 p-4">
	<div class="flex items-center gap-2">
		<a href="/admin" class="rounded-lg bg-gray-800 px-3 py-1.5 font-black">←</a>
		<h1 class="flex-1 text-xl font-black">QR štítky pozic ve skladu</h1>
		<button class="rounded-lg bg-emerald-600 px-4 py-2 font-black text-white" onclick={() => window.print()}>🖨 Tisknout ({shown.length})</button>
	</div>

	<div class="flex flex-wrap items-center gap-1.5">
		<span class="text-sm font-bold text-gray-400">Formát:</span>
		<button
			class="rounded-lg px-3 py-1.5 text-sm font-black {fmt === 'roll' ? 'bg-sky-500 text-black' : 'bg-gray-800 text-gray-300'}"
			onclick={() => setFmt('roll')}>Štítky 6 × 6 cm (TJ45)</button
		>
		<button class="rounded-lg px-3 py-1.5 text-sm font-black {fmt === 'a4' ? 'bg-sky-500 text-black' : 'bg-gray-800 text-gray-300'}" onclick={() => setFmt('a4')}
			>A4, 3 sloupce</button
		>
		<input class="ml-2 w-44 rounded-lg bg-gray-800 px-2.5 py-1.5 text-sm" placeholder="Jen kódy začínající… (S1)" bind:value={only} />
	</div>

	{#if fmt === 'roll'}
		<p class="text-sm text-amber-300">
			V okně tisku zkontroluj: tiskárna TJ45, <b>Okraje: Žádné</b>, <b>Měřítko: Výchozí / 100 %</b>. Každý štítek je jedna stránka 60 × 60 mm.
			Pro zkoušku napiš do pole třeba <b>A1-1</b> a vytiskni jen jeden.
		</p>
	{:else}
		<p class="text-sm text-gray-400">A4 na kancelářskou tiskárnu, 3 sloupce, pak vystřihnout.</p>
	{/if}

	<div class="flex flex-wrap items-center gap-1.5 text-sm">
		<span class="font-bold text-gray-400">Regály:</span>
		<button class="rounded-lg bg-gray-800 px-3 py-1.5 font-bold" onclick={() => setAll(true)}>Vybrat vše</button>
		<button class="rounded-lg bg-gray-800 px-3 py-1.5 font-bold" onclick={() => setAll(false)}>Zrušit vše</button>
		<span class="text-xs text-gray-500">Tip: dej „Zrušit vše" a klikni jen regál, který chceš přetisknout.</span>
	</div>
	<div class="flex flex-col gap-1">
		{#each groups as g (g)}
			{@const n = onCount(g)}
			{@const total = racksOf(g).length}
			<div class="flex flex-wrap items-center gap-1 rounded-lg bg-gray-900 p-1.5">
				<button
					class="w-36 rounded-lg px-2.5 py-1.5 text-left text-sm font-black {n === total ? 'bg-sky-500 text-black' : n ? 'bg-sky-900 text-sky-100' : 'bg-gray-800 text-gray-400'}"
					onclick={() => toggleGroup(g)}>{n === total ? '✓' : n ? '◐' : '○'} {groupName(g)}</button
				>
				{#each racksOf(g) as r (r)}
					<button
						class="rounded-lg px-2 py-1 font-mono text-xs font-black {rackOn(r) ? 'bg-sky-500 text-black' : 'bg-gray-800 text-gray-500'}"
						onclick={() => (off[r] = rackOn(r))}>{r} ({data.labels.filter((l) => l.rack === r).length})</button
					>
				{/each}
			</div>
		{/each}
	</div>
</div>

<div class="sheet {fmt}">
	{#each shown as l (l.code)}
		<div class="lbl">
			<div class="top">
				<div class="qr">{@html l.svg}</div>
				{#if l.pallet}
					<!-- pallet racks: arrows, nobody reads text up there – ↓ floor, ↑ first beam, ↑↑ second beam -->
					{@const ups = l.level - 1}
					<svg class="lv" viewBox="0 0 40 100" aria-hidden="true">
						{#if ups === 0}
							<path d="M20 96 L2 62 H13 V6 H27 V62 H38 Z" fill="#000" />
						{:else}
							{#each Array.from({ length: ups }, (_, i) => i) as i (i)}
								{@const h = 96 / ups}
								{@const y0 = 2 + i * h}
								<path
									d="M20 {y0} L2 {y0 + h * 0.42} H13 V{y0 + h - 3} H27 V{y0 + h * 0.42 + 0} H38 Z"
									fill="#000"
								/>
							{/each}
						{/if}
					</svg>
				{:else}
					<!-- small racks: the whole rack bottom-up, this shelf filled -->
					<svg class="lv" viewBox="0 0 40 100" aria-hidden="true">
						{#each Array.from({ length: l.levels }, (_, i) => i) as i (i)}
							{@const n = i + 1}
							{@const h = 96 / l.levels}
							{@const y = 100 - 2 - n * h}
							<rect
								x="3"
								y={y + 1.5}
								width="34"
								height={h - 3}
								rx="2"
								fill={n === l.level ? '#000' : 'none'}
								stroke="#000"
								stroke-width={n === l.level ? 0 : 1.6}
							/>
							<text
								x="20"
								y={y + h / 2 + 1}
								text-anchor="middle"
								dominant-baseline="middle"
								font-size={Math.min(h * 0.62, 22)}
								font-weight="900"
								fill={n === l.level ? '#fff' : '#000'}>{n}</text
							>
						{/each}
					</svg>
				{/if}
			</div>
			<div class="code">{l.code}</div>
			<div class="desc">{l.label}</div>
		</div>
	{/each}
</div>

<style>
	.sheet {
		background: white;
		color: black;
		font-family: system-ui, sans-serif;
	}
	.lbl {
		display: flex;
		flex-direction: column;
		align-items: center;
		text-align: center;
		break-inside: avoid;
	}
	.qr :global(svg) {
		width: 100%;
		height: 100%;
		display: block;
	}
	.top {
		display: flex;
		align-items: stretch;
		gap: 2mm;
	}
	.lv {
		width: 13mm;
		flex: none;
	}
	.code {
		font-weight: 900;
		letter-spacing: 0.02em;
		line-height: 1;
	}
	.desc {
		color: #222;
		line-height: 1.2;
	}

	/* A4 */
	.a4 {
		display: grid;
		grid-template-columns: repeat(3, 1fr);
		gap: 4mm;
		padding: 4mm;
	}
	.a4 .lbl {
		border: 0.3mm dashed #999;
		padding: 4mm 3mm;
	}
	.a4 .qr {
		width: 38mm;
		height: 38mm;
	}
	.a4 .lv {
		height: 38mm;
	}
	.a4 .code {
		font-size: 22pt;
		margin-top: 2mm;
	}
	.a4 .desc {
		font-size: 7.5pt;
		margin-top: 1.5mm;
	}

	/* label roll: exactly one 60 × 60 mm label per page */
	.roll {
		display: flex;
		flex-wrap: wrap;
		gap: 4mm;
		padding: 4mm;
	}
	.roll .lbl {
		width: 60mm;
		height: 60mm;
		box-sizing: border-box;
		padding: 3mm 2.5mm 2mm;
		justify-content: flex-start;
		overflow: hidden;
		outline: 0.3mm dashed #999;
	}
	.roll .qr {
		width: 36mm;
		height: 36mm;
	}
	.roll .lv {
		height: 36mm;
	}
	.roll .code {
		font-size: 19pt;
		margin-top: 2mm;
	}
	.roll .desc {
		font-size: 6.5pt;
		margin-top: 1.2mm;
	}

	@media print {
		:global(body) {
			background: white !important;
			margin: 0 !important;
		}
		:global(:root) {
			padding: 0 !important;
		}
		.no-print {
			display: none;
		}
		/* the Pohoda status bar of the layout */
		:global(a[href='/sync']) {
			display: none !important;
		}
		.a4 {
			padding: 0;
		}
		.roll {
			display: block;
			padding: 0;
		}
		.roll .lbl {
			outline: none;
			break-after: page;
			page-break-after: always;
		}
		.roll .lbl:last-child {
			break-after: auto;
			page-break-after: auto;
		}
	}
</style>
