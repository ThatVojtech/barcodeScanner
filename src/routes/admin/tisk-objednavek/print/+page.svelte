<script lang="ts">
	/** A4 order sheets like Shoptet's "Přehled objednávek" – opens the print dialog by itself */
	import { onMount } from 'svelte';
	import { code128Svg } from '$lib/code128';

	let { data } = $props();
	let marked = $state<number | null>(null);
	let printing = $state(false);

	const money = (n: number, cur: string) =>
		`${n.toLocaleString('cs-CZ', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${cur === 'CZK' ? 'Kč' : cur === 'EUR' ? '€' : cur}`;
	const d = (iso: string) => (iso ? new Date(iso + 'T12:00:00').toLocaleDateString('cs-CZ') : '');
	const today = new Date().toLocaleDateString('cs-CZ', { timeZone: 'Europe/Prague' });
	const linesFor = (b2b: boolean) => (b2b ? data.supplierB2b : data.supplier).split('\n');

	async function mark() {
		if (!data.sheets.length) return;
		try {
			const r = await (
				await fetch('/admin/tisk-objednavek/mark', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ids: data.sheets.map((s) => s.id) }) })
			).json();
			marked = r.marked;
		} catch {}
	}
	function print() {
		printing = true;
		window.print();
	}
	onMount(() => {
		const after = () => {
			if (printing) mark();
			printing = false;
		};
		window.addEventListener('afterprint', after);
		if (data.sheets.length) setTimeout(print, 400);
		return () => window.removeEventListener('afterprint', after);
	});
</script>

<svelte:head><title>Tisk objednávek ({data.sheets.length})</title></svelte:head>

<div class="toolbar">
	<a href="/admin/tisk-objednavek">← Zpět</a>
	<b>{data.sheets.length} objednávek</b>
	<button onclick={print}>🖨 Tisknout</button>
	{#if marked != null}<span class="ok">✔ Označeno jako vytištěné ({marked})</span>{/if}
	{#if data.error}<span class="err">⚠ Pohoda: {data.error}</span>{/if}
	{#if data.missing.length}<span class="err">⚠ V Pohodě nenalezeno: {data.missing.join(', ')}</span>{/if}
	<span class="hint">Jedna objednávka = jedna stránka A4. V okně tisku vyber tiskárnu u Pohody.</span>
</div>

<div class="sheets">
	{#each data.sheets as s (s.id)}
		{@const supplierLines = linesFor(s.isB2b)}
		<section class="sheet">
			<header class="top">
				<div class="co">{supplierLines[0]}</div>
				<div class="no">Objednávka č. {s.number}</div>
				<div class="bc">{@html code128Svg(s.number, 34, 1.4)}</div>
			</header>
			<div class="box">
				<div class="row2">
					<div class="cell left">
						<div class="lbl">Dodavatel:</div>
						{#each supplierLines as l, i (i)}
							{#if i === 0}<div class="b">{l}</div>{:else if l.trim() === ''}<div class="gap"></div>{:else}<div class={i < 4 ? 'b' : ''}>{l}</div>{/if}
						{/each}
						<div class="gap"></div>
						<div>Datum vystavení: {today}</div>
					</div>
					<div class="cell right">
						<div class="flex"><span>Objednávka č.: {s.number}</span><span>Ze dne: {d(s.date)}</span></div>
						<div class="cust">
							<div class="lbl">Příjemce:</div>
							{#if s.customer.company}<div class="b">{s.customer.company}</div>{/if}
							{#if s.customer.name}<div class="b">{s.customer.name}</div>{/if}
							<div class="b">{s.customer.street}</div>
							<div class="b">{s.customer.zip} {s.customer.city}</div>
							<div class="b">{s.customer.country}</div>
							{#if s.customer.ico}<div class="gap"></div><div>IČ: {s.customer.ico}{s.customer.dic ? ` · DIČ: ${s.customer.dic}` : ''}</div>{/if}
							<div class="gap"></div>
							{#if s.customer.email}<div class="sm">E-mail: {s.customer.email}</div>{/if}
							{#if s.customer.phone}<div class="sm">Telefon: {s.customer.phone}</div>{/if}
						</div>
						<div class="deliv">
							<div class="lbl">Doručovací adresa:</div>
							{#if s.delivery}
								{#if s.delivery.company}<div>{s.delivery.company}</div>{/if}
								{#if s.delivery.name}<div>{s.delivery.name}</div>{/if}
								<div>{s.delivery.street}</div>
								<div>{s.delivery.zip} {s.delivery.city}</div>
								<div>{s.delivery.country}</div>
							{/if}
						</div>
					</div>
				</div>
				<table>
					<thead>
						<tr>
							<th class="l">Položky dodávky</th><th class="q">Množství</th><th>Cena za m. j.</th><th class="p">Sleva</th><th>Cena po slevě</th><th>Cena</th><th class="p">DPH %</th><th>DPH</th><th>Celková cena vč. DPH</th>
						</tr>
					</thead>
					<tbody>
						{#each s.lines as l, i (i)}
							<tr>
								<td class="l">
									{l.text}
									{#if l.note}<div>Varianta: {l.note}</div>{/if}
									{#if l.code && l.isStock}<div>Kód: {l.code}</div>{/if}
								</td>
								<td>{l.qty.toLocaleString('cs-CZ')}{l.unit ? ` ${l.unit}` : ''}</td>
								<td>{money(l.unitPrice, s.currency)}</td>
								<td>{l.discount.toLocaleString('cs-CZ')} %</td>
								<td>{money(l.unitAfter, s.currency)}</td>
								<td>{money(l.base, s.currency)}</td>
								<td>{l.vatRate} %</td>
								<td>{money(l.vat, s.currency)}</td>
								<td>{money(l.total, s.currency)}</td>
							</tr>
						{/each}
						<tr class="sum">
							<td class="l">Shrnutí</td><td></td><td></td><td></td><td></td><td>{money(s.base, s.currency)}</td><td></td><td>{money(s.vat, s.currency)}</td><td>{money(s.toPay - s.round, s.currency)}</td>
						</tr>
						{#if s.round}
							<tr><td class="l">Zaokrouhlení</td><td colspan="7"></td><td>{money(s.round, s.currency)}</td></tr>
						{/if}
						<tr class="pay"><td class="l" colspan="7">K ZAPLACENÍ</td><td colspan="2">{money(s.toPay, s.currency)}</td></tr>
					</tbody>
				</table>
				<div class="foot">
					{#if s.payment}<div><b>Platba:</b> {s.payment}</div>{/if}
					{#if s.note}<div class="note"><b>Poznámka zákazníka:</b> {s.note}</div>{/if}
					<div class="spacer"></div>
					<div class="made">Vytištěno z WMS · {s.isB2b ? 'B2B' : 'B2C'}</div>
				</div>
			</div>
		</section>
	{:else}
		<p class="empty">Žádné objednávky k tisku.</p>
	{/each}
</div>

<style>
	:global(body) {
		background: #e5e7eb;
	}
	.toolbar {
		position: sticky;
		top: 0;
		z-index: 5;
		display: flex;
		flex-wrap: wrap;
		gap: 12px;
		align-items: center;
		padding: 10px 16px;
		background: #111827;
		color: #fff;
		font: 14px system-ui, sans-serif;
	}
	.toolbar a {
		color: #93c5fd;
	}
	.toolbar button {
		background: #2563eb;
		color: #fff;
		border-radius: 8px;
		padding: 6px 14px;
		font-weight: 800;
	}
	.toolbar .ok {
		color: #6ee7b7;
		font-weight: 700;
	}
	.toolbar .err {
		color: #fca5a5;
		font-weight: 700;
	}
	.toolbar .hint {
		color: #9ca3af;
		font-size: 12px;
	}
	.sheets {
		color: #000;
		font: 9.5pt Arial, Helvetica, sans-serif;
	}
	.sheet {
		width: 210mm;
		min-height: 297mm;
		margin: 12px auto;
		padding: 10mm 8mm;
		background: #fff;
		box-sizing: border-box;
		display: flex;
		flex-direction: column;
	}
	.top {
		display: grid;
		grid-template-columns: 1fr 1fr auto;
		align-items: center;
		gap: 8px;
		margin-bottom: 4mm;
	}
	.co,
	.no {
		font-weight: 700;
		font-size: 10.5pt;
	}
	.box {
		border: 1px solid #000;
		flex: 1;
		display: flex;
		flex-direction: column;
	}
	.row2 {
		display: grid;
		grid-template-columns: 1fr 1fr;
		border-bottom: 1px solid #000;
	}
	.cell {
		padding: 3mm;
	}
	.left {
		border-right: 1px solid #000;
		font-size: 9.5pt;
	}
	.lbl {
		font-size: 8pt;
	}
	.b {
		font-weight: 700;
	}
	.gap {
		height: 3mm;
	}
	.sm {
		font-size: 8.5pt;
	}
	.flex {
		display: flex;
		justify-content: space-between;
		font-size: 8.5pt;
		margin-bottom: 2mm;
	}
	.cust {
		border: 2px solid #000;
		padding: 2.5mm;
		margin: 0 -3mm;
	}
	.deliv {
		padding-top: 2mm;
		font-size: 9pt;
	}
	table {
		width: 100%;
		border-collapse: collapse;
		font-size: 8.5pt;
		table-layout: fixed;
	}
	th {
		font-weight: 700;
		text-align: right;
		border-bottom: 1px solid #000;
		padding: 1.2mm 1.5mm;
		vertical-align: bottom;
	}
	td {
		text-align: right;
		vertical-align: top;
		padding: 1mm 1.5mm;
		white-space: nowrap;
	}
	th.l,
	td.l {
		text-align: left;
		white-space: normal;
	}
	th.l {
		width: 33%;
	}
	th.q {
		width: 7%;
	}
	th.p {
		width: 6%;
	}
	tr.sum td {
		border-top: 1px solid #000;
	}
	tr.pay td {
		font-weight: 800;
		font-size: 11pt;
		border-bottom: 1px solid #000;
	}
	.foot {
		flex: 1;
		display: flex;
		flex-direction: column;
		padding: 3mm;
		font-size: 9pt;
	}
	.note {
		margin-top: 2mm;
		padding: 2mm;
		border: 1px dashed #000;
	}
	.spacer {
		flex: 1;
	}
	.made {
		text-align: center;
		font-size: 7pt;
	}
	.empty {
		text-align: center;
		padding: 40px;
		font: 16px system-ui;
	}
	@page {
		size: A4;
		margin: 0;
	}
	@media print {
		:global(body) {
			background: #fff;
		}
		:global(body *) {
			visibility: hidden;
		}
		.sheets,
		.sheets :global(*) {
			visibility: visible;
		}
		.sheets {
			position: absolute;
			left: 0;
			top: 0;
		}
		.toolbar {
			display: none;
		}
		.sheet {
			margin: 0;
			min-height: 296mm;
			page-break-after: always;
			break-after: page;
		}
	}
</style>
