<script lang="ts">
	import { enhance } from '$app/forms';
	let { data, form } = $props();
	const msg = $derived(form as { error?: string; success?: string } | null);
</script>

<svelte:head><title>Tiskárny – WMS Admin</title></svelte:head>

<div class="flex flex-col gap-4 text-sm">
	<div>
		<h1 class="text-2xl font-black">Tiskárny</h1>
		<p class="text-xs text-gray-400">Zebra (štítky GLS / Zásilkovna) a TJ45 (české popisky) na skladovém PC přes tiskového pomocníka.</p>
	</div>
	{#if msg?.error}<div class="rounded-lg bg-red-900/60 px-3 py-2 font-bold text-red-200">{msg.error}</div>{/if}
	{#if form?.success}<div class="rounded-lg bg-emerald-900/60 px-3 py-2 font-bold text-emerald-200">{form.success}</div>{/if}
	<section class="flex flex-col gap-2 rounded-2xl bg-gray-900 p-4">
		<h2 class="text-lg font-black">Tiskový pomocník na skladovém PC</h2>
		{#if data.printing.agent && data.printing.agent.ago < 30}
			<p class="text-xs font-bold text-emerald-300">
				✔ Tiskový pomocník běží na PC {data.printing.agent.host ?? ''} · Zebra: {data.printing.agent.printer || '⚠ nenalezena'}
				· popisky (TJ45): {data.printing.agent.png
					? data.printing.agent.labelPrinter
						? `${data.printing.agent.labelPrinter} (${data.printing.agent.labelDpi ?? '?'} dpi)`
						: '⚠ tiskárna nenalezena'
					: '⚠ starý pomocník – stáhni a nainstaluj znovu (1. a 2. níže)'}
			</p>
		{:else}
			<p class="text-xs font-bold text-amber-300">
				⚠ Tiskový pomocník se {data.printing.agent ? `neozval ${Math.round(data.printing.agent.ago / 60)} min` : 'zatím neozval'} – je zapnuté skladové PC?
			</p>
		{/if}
		<p class="text-xs text-gray-400">
			Instalace na skladovém PC (se Zebrou): na tom PC otevři tuhle stránku, stáhni oba soubory do stejné složky a spusť
			<span class="font-mono">install-wms-tisk.cmd</span>. Pomocník pak běží sám i po restartu.
		</p>
		<div class="flex flex-wrap items-center gap-2">
			<a class="btn bg-gray-700 px-3 py-1.5 text-xs" href="/admin/print-agent/wms-tisk.ps1" download>1. Stáhnout wms-tisk.ps1</a>
			<a class="btn bg-gray-700 px-3 py-1.5 text-xs" href="/admin/print-agent/install-wms-tisk.cmd" download>2. Stáhnout install-wms-tisk.cmd</a>
			<form method="POST" action="?/printTest" use:enhance>
				<button class="btn bg-indigo-600 px-3 py-1.5 text-xs">Testovací štítek</button>
			</form>
		</div>
		{#if data.printing.jobs.length}
			<div class="overflow-x-auto">
				<table class="w-full text-left text-xs">
					<tbody>
						{#each data.printing.jobs as j (j.id)}
							<tr class="border-t border-gray-800">
								<td class="py-1 pr-2 whitespace-nowrap">{j.time}</td>
								<td class="pr-2">{j.title}</td>
								<td class="pr-2 font-bold {j.status === 'done' ? 'text-emerald-300' : j.status === 'failed' ? 'text-red-300' : 'text-amber-300'}">
									{({ queued: 'čeká', taken: 'tiskne se', done: 'vytištěno', failed: 'chyba' } as Record<string, string>)[j.status] ?? j.status}
									{#if j.error}<div class="text-[10px] font-normal">{j.error}</div>{/if}
								</td>
								<td class="py-1">
									<form method="POST" action="?/reprint" use:enhance>
										<input type="hidden" name="id" value={j.id} />
										<button class="btn bg-gray-700 px-2 py-1 text-[11px]">Tisknout znovu</button>
									</form>
								</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
		{/if}
	</section>
</div>
