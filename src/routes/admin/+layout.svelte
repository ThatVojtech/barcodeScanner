<script lang="ts">
	/** Admin frame: menu on the left (on a phone a scrollable bar on top), the page on the right */
	import { page } from '$app/state';
	let { data, children } = $props();

	const bare = $derived(page.url.pathname === '/admin/login' || page.url.pathname.startsWith('/admin/pozice-qr') || page.url.pathname.startsWith('/admin/tisk-objednavek/print'));
	type Item = { href: string; icon: string; label: string; badge?: () => string | null; tone?: () => string };
	const groups: { title: string; items: Item[] }[] = [
		{ title: '', items: [{ href: '/admin', icon: '🏠', label: 'Přehled' }] },
		{
			title: 'Lidé',
			items: [
				{ href: '/admin/dochazka', icon: '🕘', label: 'Docházka', badge: () => (data.nav?.atWork ? `${data.nav.atWork} v práci` : null), tone: () => 'bg-emerald-700' },
				{ href: '/admin/lide', icon: '👥', label: 'Skladníci a zařízení' },
				{ href: '/admin/aktivita', icon: '📜', label: 'Aktivita' },
				{ href: '/admin/pouzivani', icon: '📊', label: 'Používání čtečky' }
			]
		},
		{
			title: 'Sklad',
			items: [
				{ href: '/admin/popisky', icon: '🏷', label: 'Popisky CZ / SK', badge: () => (data.nav?.labelsToReview ? String(data.nav.labelsToReview) : null), tone: () => 'bg-amber-600 text-black' },
				{ href: '/admin/tisk-objednavek', icon: '📄', label: 'Tisk objednávek', badge: () => (data.nav?.ordersToPrint ? String(data.nav.ordersToPrint) : null), tone: () => 'bg-sky-600' },
				{ href: '/admin/tisk', icon: '🖨', label: 'Tiskárny', badge: () => (data.nav && !data.nav.printerOk ? '!' : null), tone: () => 'bg-red-600' },
				{ href: '/admin/sklad', icon: '📍', label: 'Sklad a ceny' },
				{ href: '/zasilky', icon: '📞', label: 'Kde je zásilka?' }
			]
		},
		{
			title: 'Ostatní',
			items: [
				{ href: '/admin/platby', icon: '💳', label: 'Platební terminál' },
				{ href: '/admin/kontakty', icon: '📇', label: 'Kontakty' },
				{ href: '/admin/zalohy', icon: '💾', label: 'Zálohy a ceník' }
			]
		}
	];
	const active = (href: string) => (href === '/admin' ? page.url.pathname === '/admin' : page.url.pathname === href || page.url.pathname.startsWith(href + '/'));
</script>

{#if bare}
	{@render children()}
{:else}
	<div class="flex min-h-dvh flex-col bg-gray-950 lg:flex-row">
		<!-- menu -->
		<nav class="sticky top-0 z-30 flex shrink-0 flex-col border-gray-800 bg-gray-900 lg:h-dvh lg:w-60 lg:border-r">
			<div class="flex items-center gap-2 px-4 py-3">
				<a href="/admin" class="flex-1 text-lg font-black">📦 WMS <span class="text-gray-400">admin</span></a>
				<form method="POST" action="/admin?/logout" class="lg:hidden"><button class="rounded bg-gray-800 px-2 py-1 text-xs">Odhlásit</button></form>
			</div>
			<div class="flex gap-1 overflow-x-auto px-2 pb-2 lg:flex-1 lg:flex-col lg:gap-0.5 lg:overflow-y-auto lg:pb-0">
				{#each groups as g (g.title)}
					{#if g.title}<div class="mt-3 mb-1 hidden px-2 text-[10px] font-bold tracking-wider text-gray-500 uppercase lg:block">{g.title}</div>{/if}
					{#each g.items as it (it.href)}
						{@const b = it.badge?.()}
						<a
							href={it.href}
							class="flex shrink-0 items-center gap-2 rounded-lg px-2.5 py-1.5 text-sm whitespace-nowrap {active(it.href)
								? 'bg-sky-600 font-black text-white'
								: 'text-gray-300 hover:bg-gray-800'}"
						>
							<span class="w-5 text-center">{it.icon}</span>
							<span class="flex-1">{it.label}</span>
							{#if b}<span class="rounded-full px-1.5 text-[10px] font-black {it.tone?.() ?? 'bg-gray-700'}">{b}</span>{/if}
						</a>
					{/each}
				{/each}
			</div>
			<div class="hidden flex-col gap-1 border-t border-gray-800 p-3 text-xs lg:flex">
				<a href="/" class="text-gray-400 hover:text-white">📱 Aplikace čtečky</a>
				<a href="/faktury" class="text-gray-400 hover:text-white">🧾 Faktury z výdejek</a>
				<a href="/pozice" class="text-gray-400 hover:text-white">🗺 Mapa skladu</a>
				<form method="POST" action="/admin?/logout"><button class="mt-1 text-gray-500 hover:text-white">Odhlásit</button></form>
			</div>
		</nav>
		<main class="min-w-0 flex-1">
			<div class="mx-auto w-full max-w-6xl p-4 lg:p-6">
				{@render children()}
			</div>
		</main>
	</div>
{/if}
