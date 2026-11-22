<script lang="ts" module>
	// Line icons of the home screen, drawn on a 24 px grid (stroke only, colour = currentColor).
	const PATHS = {
		pick: '<path d="M3.5 8 12 3.5 20.5 8v8L12 20.5 3.5 16z"/><path d="M3.5 8 12 12.5 20.5 8M12 12.5v8"/>',
		recv: '<path d="M12 3.5v10M8 9.5l4 4 4-4"/><path d="M4 14.5v5h16v-5"/>',
		info: '<path d="M4 8V5h3M17 5h3v3M20 16v3h-3M7 19H4v-3"/><path d="M8 9v6M11 9v6M14 9v6M16.5 9v6"/>',
		pos: '<rect x="3" y="6" width="18" height="12" rx="2"/><path d="M3 10.5h18M7 14.5h3"/>',
		map: '<path d="M4.5 3.5v17M19.5 3.5v17M4.5 9h15M4.5 15h15"/><path d="M8 9V6h4v3M12.5 15v-3h4v3"/>',
		more: '<rect x="4.5" y="4.5" width="6" height="6" rx="1.5"/><rect x="13.5" y="4.5" width="6" height="6" rx="1.5"/><rect x="4.5" y="13.5" width="6" height="6" rx="1.5"/><rect x="13.5" y="13.5" width="6" height="6" rx="1.5"/>',
		zas: '<path d="M2.5 6.5h11v10h-11zM13.5 9.5h4l4 4v3h-8"/><circle cx="7" cy="17.5" r="2"/><circle cx="17.5" cy="17.5" r="2"/>',
		inv: '<path d="M6 3.5h9l4 4v13H6z"/><path d="M15 3.5v4h4M9 12h7M9 16h4.5"/>',
		sync: '<path d="M19.5 10.5a7.6 7.6 0 0 0-14-3M5 4v4h4"/><path d="M4.5 13.5a7.6 7.6 0 0 0 14 3M19 20v-4h-4"/>',
		ean: '<path d="M12 4 21 19.5H3z"/><path d="M12 10v4.5M12 17v.4"/>',
		gym: '<path d="M3 10v4M6.5 7v10M17.5 7v10M21 10v4M6.5 12h11"/>',
		bank: '<path d="M3.5 9.5 12 4l8.5 5.5M5.5 10v8M10 10v8M14 10v8M18.5 10v8M3.5 20h17"/>',
		done: '<path d="M3.5 8 12 3.5 20.5 8v8L12 20.5 3.5 16z"/><path d="m8 12 3 3 5.5-6"/>',
		chev: '<path d="m9 5 7 7-7 7"/>'
	} as const;
	export type HomeIconName = keyof typeof PATHS;
</script>

<script lang="ts">
	let { name, size = 24, stroke = 1.7 }: { name: HomeIconName; size?: number; stroke?: number } = $props();
</script>

<svg
	width={size}
	height={size}
	viewBox="0 0 24 24"
	fill="none"
	stroke="currentColor"
	stroke-width={stroke}
	stroke-linecap="round"
	stroke-linejoin="round"
	aria-hidden="true"
	style="display:block;flex:none"
>
	<!-- eslint-disable-next-line svelte/no-at-html-tags -- fixed strings from PATHS above -->
	{@html PATHS[name]}
</svg>
