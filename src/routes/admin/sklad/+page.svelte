<script lang="ts">
	import { enhance } from '$app/forms';
	let { data, form } = $props();
</script>

<svelte:head><title>Sklad a ceny – WMS Admin</title></svelte:head>

<div class="flex flex-col gap-4 text-sm">
	<div>
		<h1 class="text-2xl font-black">Sklad a ceny</h1>
		<p class="text-xs text-gray-400">Pozice ve skladu, QR štítky regálů, faktury z výdejek a ceník Nákupka.</p>
	</div>
	{#if form?.error}<div class="rounded-lg bg-red-900/60 px-3 py-2 font-bold text-red-200">{form.error}</div>{/if}
	{#if form?.success}<div class="rounded-lg bg-emerald-900/60 px-3 py-2 font-bold text-emerald-200">{form.success}</div>{/if}
	<section class="flex flex-col gap-2 rounded-2xl bg-gray-900 p-4">
		<h2 class="text-lg font-black">Pozice ve skladu</h2>
		<p class="text-sm text-gray-400">QR štítky na regály (jeden na regál a patro / polici). Po naskenování čtečka ukáže místo na mapě.</p>
		<div class="flex flex-wrap gap-2">
			<a href="/admin/pozice-qr" class="rounded-lg bg-teal-700 px-3 py-2 text-sm font-black text-white">🖨 Vytisknout QR štítky pozic</a>
			<a href="/pozice" class="rounded-lg bg-gray-800 px-3 py-2 text-sm font-black">📍 Mapa skladu</a>
		</div>
		<form method="POST" action="?/askLocation" use:enhance class="flex items-center gap-2 rounded-lg bg-gray-800 px-3 py-2">
			<span class="flex-1">
				<span class="font-black">Vyžadovat pozici po naskenování: {data.askLocation ? 'ZAPNUTO' : 'vypnuto'}</span>
				<span class="block text-xs text-gray-400">
					Když se ve vychystávání, v Info nebo v příjemce pípne produkt bez pozice, vyskočí „Kde je zboží?“. Jde přeskočit
					(stejný produkt se pak 20 s neptá). Pokladna se neptá.
				</span>
			</span>
			<button class="rounded-lg px-3 py-1.5 text-sm font-black {data.askLocation ? 'bg-gray-700' : 'bg-teal-700 text-white'}"
				>{data.askLocation ? 'Vypnout' : 'Zapnout'}</button
			>
		</form>
	</section>

	<section class="flex flex-col gap-2 rounded-2xl bg-gray-900 p-4">
		<h2 class="text-lg font-black">Faktury a ceny</h2>
		<div class="flex flex-wrap gap-2">
			<a href="/faktury" class="rounded-lg bg-indigo-600 px-3 py-2 text-sm font-black text-white">🧾 Faktury z výdejek</a>
		</div>
		<form method="POST" action="?/costMarkup" use:enhance class="flex flex-wrap items-center gap-2 rounded-lg bg-gray-800 px-3 py-2">
			<span class="flex-1">
				<span class="font-black">Ceník „Nákupka“ = nákupní cena + DPH + přirážka</span>
				<span class="block text-xs text-gray-400">
					Pokladna klávesa 9 a tlačítko „Nákupka +“ při úpravě cen objednávky. Nákupní cena je ze skladové karty v Pohodě (poslední naskladnění).
				</span>
			</span>
			<input name="pct" class="w-20 rounded-lg bg-gray-950 px-2 py-1.5 text-right font-black" inputmode="decimal" value={data.costMarkup} />
			<span class="font-bold">%</span>
			<button class="rounded-lg bg-teal-700 px-3 py-1.5 text-sm font-black text-white">Uložit</button>
		</form>
	</section>
</div>
