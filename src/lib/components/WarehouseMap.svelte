<script lang="ts">
	/**
	 * 3D map of the warehouse (three.js, loaded only when a map is shown).
	 * - goods are drawn only where products are placed, in their brand colours
	 *   (single packages = tubs with a lid, boxes = cartons, pallet levels/floor = pallets)
	 * - highlight: everything except the highlighted racks fades, the level gets a green frame
	 * - tapping a level calls onpick(code)
	 * Renders only when something changes (saves the scanner's battery).
	 */
	import { onMount } from 'svelte';
	import { HALL, PROPS, RACKS, getLocation, frontDir, toWorld, type Rack, type Level } from '$lib/warehouse/layout';
	import type { BrandColor } from '$lib/warehouse/brands';

	type Item = { location: string; unit: 'kus' | 'krabice'; brand: string; productId: number };
	let {
		items = [],
		brands = {},
		highlight = [],
		onpick,
		class: cls = ''
	}: {
		items?: Item[];
		brands?: Record<string, BrandColor>;
		highlight?: string[];
		onpick?: (code: string) => void;
		class?: string;
	} = $props();

	let host: HTMLDivElement;
	let failed = $state(false);
	let ready = $state(false);
	let topView = $state(false);

	// three objects live outside Svelte's reactivity
	/* eslint-disable @typescript-eslint/no-explicit-any */
	let T: any = null;
	let api: {
		setGoods: (items: Item[], brands: Record<string, BrandColor>) => void;
		setHighlight: (codes: string[]) => void;
		overview: (top?: boolean) => void;
		zoom: (factor: number) => void;
		home: () => void;
	} | null = null;

	onMount(() => {
		let disposed = false;
		let cleanup = () => {};
		(async () => {
			try {
				T = await import('three');
				const { OrbitControls } = await import('three/examples/jsm/controls/OrbitControls.js');
				if (disposed) return;
				cleanup = build(OrbitControls);
				ready = true;
			} catch (e) {
				console.error(e);
				failed = true;
			}
		})();
		return () => {
			disposed = true;
			cleanup();
		};
	});

	$effect(() => {
		const its = items;
		const br = brands;
		if (ready && api) api.setGoods(its, br);
	});
	$effect(() => {
		const h = highlight;
		if (ready && api) api.setHighlight(h);
	});

	function build(OrbitControls: any) {
		const THREE = T;
		const renderer = new THREE.WebGLRenderer({ antialias: true });
		renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
		host.appendChild(renderer.domElement);
		const scene = new THREE.Scene();
		scene.background = new THREE.Color(0x111827);
		const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 200);
		const controls = new OrbitControls(camera, renderer.domElement);
		controls.maxPolarAngle = Math.PI / 2.05;
		controls.minDistance = 1.5;
		controls.maxDistance = 70;
		scene.add(new THREE.HemisphereLight(0xffffff, 0x8a8f96, 0.95));
		const sun = new THREE.DirectionalLight(0xffffff, 0.6);
		sun.position.set(-10, 20, 8);
		scene.add(sun);

		const CENTER = new THREE.Vector3(HALL.w / 2, 0, HALL.d / 2);

		// ---------- shared geometry + materials
		const BOX = new THREE.BoxGeometry(1, 1, 1);
		const CYL = new THREE.CylinderGeometry(1, 1, 1, 14);
		const mats = new Map<string, any>();
		const mat = (c: number, o?: object) => {
			const k = c + '|' + (o ? JSON.stringify(o) : '');
			let m = mats.get(k);
			if (!m) mats.set(k, (m = new THREE.MeshLambertMaterial({ color: c, emissive: c, emissiveIntensity: 0.28, ...(o || {}) })));
			return m;
		};
		const faded = new Map<string, any>();
		const fadeOf = (m: any, goods: boolean) => {
			const k = m.uuid + (goods ? 'g' : 's');
			let f = faded.get(k);
			if (!f) {
				f = m.clone();
				f.transparent = true;
				f.opacity = Math.min(m.opacity ?? 1, goods ? 0.07 : 0.16);
				f.depthWrite = false;
				faded.set(k, f);
			}
			return f;
		};
		const OUTLINE = new THREE.LineBasicMaterial({ color: 0x94a3b8, transparent: true, opacity: 0.55 });
		function box(p: any, cx: number, cy: number, cz: number, sx: number, sy: number, sz: number, c: number, o?: object) {
			const m = new THREE.Mesh(BOX, mat(c, o));
			m.scale.set(sx, sy, sz);
			m.position.set(cx, cy, cz);
			m.userData.base = m.material;
			m.matrixAutoUpdate = false;
			m.updateMatrix();
			p.add(m);
			return m;
		}
		function cyl(p: any, cx: number, cy: number, cz: number, r: number, h: number, c: number) {
			const m = new THREE.Mesh(CYL, mat(c));
			m.scale.set(r, h, r);
			m.position.set(cx, cy, cz);
			m.userData.base = m.material;
			m.matrixAutoUpdate = false;
			m.updateMatrix();
			p.add(m);
			return m;
		}
		function label(text: string, parent: any, x: number, y: number, z: number, scale = 1) {
			const cv = document.createElement('canvas');
			cv.width = 256;
			cv.height = 112;
			const g = cv.getContext('2d')!;
			g.fillStyle = 'rgba(17,24,39,0.9)';
			g.beginPath();
			g.roundRect(8, 10, 240, 92, 22);
			g.fill();
			g.fillStyle = '#ffffff';
			g.font = `800 ${text.length > 4 ? 50 : 60}px system-ui, sans-serif`;
			g.textAlign = 'center';
			g.textBaseline = 'middle';
			g.fillText(text, 128, 58);
			const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(cv), depthTest: false, transparent: true }));
			sp.scale.set(1.15 * scale, 0.5 * scale, 1);
			sp.position.set(x, y, z);
			sp.renderOrder = 10;
			parent.add(sp);
			return sp;
		}

		// ---------- hall
		box(scene, HALL.w / 2, -0.02, HALL.d / 2, HALL.w, 0.04, HALL.d, 0x3a4250);
		const wall = { transparent: true, opacity: 0.12 };
		box(scene, HALL.w / 2, HALL.h / 2, -0.05, HALL.w, HALL.h, 0.1, 0x9aa3ad, wall);
		box(scene, -0.05, HALL.h / 2, HALL.d / 2, 0.1, HALL.h, HALL.d, 0x9aa3ad, wall);
		box(scene, HALL.w + 0.05, HALL.h / 2, HALL.d / 2, 0.1, HALL.h, HALL.d, 0x9aa3ad, wall);
		const { x0: g0, x1: g1 } = HALL.gate;
		box(scene, g0 / 2, HALL.h / 2, HALL.d + 0.05, g0, HALL.h, 0.1, 0x9aa3ad, wall);
		box(scene, (g1 + HALL.w) / 2, HALL.h / 2, HALL.d + 0.05, HALL.w - g1, HALL.h, 0.1, 0x9aa3ad, wall);
		box(scene, (g0 + g1) / 2, 0.02, HALL.d + 0.05, g1 - g0, 0.04, 0.3, 0xf2a316);
		box(scene, g0, 1.8, HALL.d + 0.05, 0.12, 3.6, 0.12, 0xf2a316);
		box(scene, g1, 1.8, HALL.d + 0.05, 0.12, 3.6, 0.12, 0xf2a316);
		label('Brána', scene, (g0 + g1) / 2, 2.6, HALL.d - 0.3);

		const groups: { id: string; g: any }[] = [];
		const propsGroup = new THREE.Group();
		for (const p of PROPS) box(propsGroup, p.x + p.w / 2, p.h / 2, p.z + p.d / 2, p.w, p.h, p.d, p.color);
		scene.add(propsGroup);
		groups.push({ id: '#props', g: propsGroup });

		// ---------- racks (local coords: x = along the length, z = across the depth)
		const rackGroup = new Map<string, { g: any; goods: any; rack: Rack }>();
		const hits: any[] = [];
		const BLUE = 0x2a5ba8,
			YELLOW = 0xf2c230,
			BOARD = 0xd9bd8c,
			WOOD = 0xc49a63;

		for (const rack of RACKS) {
			const g = new THREE.Group();
			const goods = new THREE.Group();
			goods.userData.isGoods = true;
			g.add(goods);
			const L = rack.length,
				D = rack.depth;
			// outline shown while the rack is faded, so you can still count the racks
			if (rack.type !== 'zone') {
				const ol = new THREE.LineSegments(new THREE.EdgesGeometry(BOX), OUTLINE);
				ol.scale.set(L, rack.height, D);
				ol.position.set(L / 2, rack.height / 2, D / 2);
				ol.visible = false;
				ol.userData.outline = true;
				g.add(ol);
			}
			if (rack.type === 'pallet') {
				for (const x of [0, L]) {
					for (const z of [0.04, D - 0.04]) box(g, x, rack.height / 2, z, 0.08, rack.height, 0.08, BLUE);
					for (const y of [0.5, 1.8, 3.1]) box(g, x, y, D / 2, 0.05, 0.05, D - 0.08, BLUE);
				}
				for (const h of rack.beams ?? []) {
					box(g, L / 2, h, 0.04, L, 0.12, 0.06, YELLOW);
					box(g, L / 2, h, D - 0.04, L, 0.12, 0.06, YELLOW);
				}
				if (rack.deck && rack.beams) box(g, L / 2, rack.beams[0] + 0.08, D / 2, L - 0.1, 0.04, D - 0.1, BOARD);
				label(rack.id, g, L / 2, rack.height + 0.45, D / 2);
			} else if (rack.type === 'shelf') {
				const H = rack.height;
				for (const [px, pz] of [
					[0, 0.02],
					[0, D - 0.02],
					[L, 0.02],
					[L, D - 0.02]
				])
					box(g, px, H / 2, pz, 0.04, H, 0.04, rack.color);
				for (const lv of rack.levels) {
					box(g, L / 2, lv.y, D / 2, L - 0.03, 0.025, D - 0.03, BOARD);
					box(g, L / 2, lv.y, rack.front === 'far' ? D - 0.02 : 0.02, L, 0.05, 0.03, rack.color);
				}
				// label sits on the aisle side so sides A and B don't overlap
				const lz = rack.front === 'far' ? D + 0.15 : -0.15;
				label(rack.id, g, L / 2, H + 0.3, lz, 0.5);
			} else {
				box(g, L / 2, 0.005, D / 2, L, 0.01, D, 0x8f969e, { transparent: true, opacity: 0.35 });
				label(rack.id, g, Math.min(L / 2, 0.6), 0.5, Math.min(D / 2, 0.6), 0.45);
			}
			// invisible tap volumes, one per position
			for (const lv of rack.levels) {
				const hm = new THREE.Mesh(BOX, new THREE.MeshBasicMaterial({ visible: false }));
				hm.scale.set(L, lv.h, D);
				hm.position.set(L / 2, lv.y + lv.h / 2, D / 2);
				hm.userData.hit = lv.code;
				g.add(hm);
				hits.push(hm);
			}
			if (rack.axis === 'z') {
				g.rotation.y = -Math.PI / 2;
				g.position.set(rack.x + rack.depth, 0, rack.z);
			} else g.position.set(rack.x, 0, rack.z);
			scene.add(g);
			rackGroup.set(rack.id, { g, goods, rack });
			groups.push({ id: rack.id, g });
		}

		// ---------- goods
		function clearGroup(g: any) {
			for (const c of [...g.children]) g.remove(c);
		}
		const colorOf = (brs: Record<string, BrandColor>, b: string) => brs[b] ?? { key: b, name: b, body: 0xb08a5a, top: 0xb08a5a };

		function drawPallets(goods: any, rack: Rack, lv: Level, its: Item[], brs: Record<string, BrandColor>) {
			const L = rack.length,
				D = rack.depth;
			let slots: { x: number; z: number; w: number; d: number }[] = [];
			if (rack.type === 'zone') {
				const cols = Math.max(1, Math.floor(L / 1.15)),
					rows = Math.max(1, Math.floor(D / 1.15));
				for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) slots.push({ x: ((c + 0.5) * L) / cols, z: ((r + 0.5) * D) / rows, w: 1.0, d: 1.0 });
			} else for (let p = 0; p < 3; p++) slots.push({ x: ((p + 0.5) * L) / 3, z: D / 2, w: L / 3 - 0.12, d: D - 0.15 });
			slots = slots.slice(0, Math.max(1, Math.min(slots.length, its.length)));
			const per: Item[][] = slots.map(() => []);
			its.forEach((it, i) => per[i % slots.length].push(it));
			const h = Math.max(0.35, Math.min(lv.h - 0.25, 1.3));
			slots.forEach((s, i) => {
				box(goods, s.x, lv.y + 0.07, s.z, s.w, 0.14, s.d, WOOD);
				const layer = h / per[i].length;
				per[i].forEach((it, k) => {
					const c = colorOf(brs, it.brand);
					const y0 = lv.y + 0.14 + k * layer;
					box(goods, s.x, y0 + layer / 2, s.z, s.w - 0.05, layer - 0.02, s.d - 0.08, c.body);
					if (c.top !== c.body) box(goods, s.x, y0 + layer - 0.04, s.z, s.w - 0.03, 0.06, s.d - 0.06, c.top);
				});
			});
		}

		function drawLoose(goods: any, rack: Rack, lv: Level, its: Item[], brs: Record<string, BrandColor>) {
			const L = rack.length - 0.06,
				D = rack.depth;
			const room = Math.max(0.1, lv.h - 0.05);
			const n = its.length;
			// one thing per product; when they don't fit in a row, go two (three on deep pallet beams) rows deep
			const maxRows = D > 0.8 ? 3 : 2;
			let rows = 1;
			while (rows < maxRows && L / Math.ceil(n / rows) < 0.13) rows++;
			const perRow = Math.ceil(n / rows);
			const cell = Math.min(0.42, L / perRow);
			const x0 = 0.03 + (L - perRow * cell) / 2;
			const rowD = Math.min(0.36, (D - 0.08) / rows);
			const front = rack.front === 'far';
			its.forEach((it, i) => {
				const c = colorOf(brs, it.brand);
				const col = i % perRow,
					row = Math.floor(i / perRow);
				const cx = x0 + (col + 0.5) * cell;
				const off = 0.05 + (row + 0.5) * rowD;
				const cz = front ? D - off : off;
				if (it.unit === 'krabice') {
					const w = Math.max(0.05, Math.min(0.34, cell - 0.03));
					const d = Math.max(0.05, rowD - 0.03);
					const hh = Math.min(room, 0.1 + w * 0.6);
					box(goods, cx, lv.y + 0.013 + hh / 2, cz, w, hh, d, c.body);
					box(goods, cx, lv.y + 0.013 + hh - 0.015, cz, w + 0.004, 0.03, d + 0.004, c.top === c.body ? 0xd9c49a : c.top);
				} else {
					const r = Math.max(0.02, Math.min(0.075, cell / 2 - 0.012, rowD / 2 - 0.01));
					const hh = Math.min(room - 0.03, 0.06 + r * 2.4);
					cyl(goods, cx, lv.y + 0.013 + hh / 2, cz, r, hh, c.body);
					cyl(goods, cx, lv.y + 0.013 + hh + 0.012, cz, r * 1.04, Math.max(0.015, r * 0.35), c.top === c.body ? (c.body === 0xf2f2ee ? 0xdcdcd8 : 0x222222) : c.top);
				}
			});
		}

		function setGoods(its: Item[], brs: Record<string, BrandColor>) {
			for (const { goods } of rackGroup.values()) clearGroup(goods);
			const by = new Map<string, Item[]>();
			for (const it of its) {
				if (!by.has(it.location)) by.set(it.location, []);
				by.get(it.location)!.push(it);
			}
			for (const [code, list] of by) {
				const loc = getLocation(code);
				if (!loc) continue;
				const rg = rackGroup.get(loc.rack.id);
				if (!rg) continue;
				if (loc.level.kind === 'pallet' || loc.level.kind === 'floor') drawPallets(rg.goods, loc.rack, loc.level, list, brs);
				else drawLoose(rg.goods, loc.rack, loc.level, list, brs);
			}
			applyFade();
			render();
		}

		// ---------- highlight
		let hl: string[] = [];
		const frames = new THREE.Group();
		scene.add(frames);
		function applyFade() {
			const racks = new Set(hl.map((c) => getLocation(c)?.rack.id).filter(Boolean));
			for (const { id, g } of groups) {
				const fade = racks.size > 0 && !racks.has(id);
				g.traverse((o: any) => {
					if (o.userData.outline) o.visible = fade;
					else if (o.isMesh && o.userData.base) o.material = fade ? fadeOf(o.userData.base, Boolean(o.parent?.userData.isGoods)) : o.userData.base;
					else if (o.isSprite) o.material.opacity = fade ? 0.45 : 1;
				});
			}
		}
		function setHighlight(codes: string[]) {
			hl = codes.filter((c) => getLocation(c));
			clearGroup(frames);
			for (const code of hl) {
				const loc = getLocation(code)!;
				const { rack, level } = loc;
				const rg = rackGroup.get(rack.id)!;
				const f = new THREE.Group();
				const m = new THREE.Mesh(BOX, new THREE.MeshBasicMaterial({ color: 0x22c55e, transparent: true, opacity: 0.18, depthWrite: false }));
				m.scale.set(rack.length + 0.06, level.h, rack.depth + 0.06);
				m.position.set(rack.length / 2, level.y + level.h / 2, rack.depth / 2);
				const e = new THREE.LineSegments(new THREE.EdgesGeometry(BOX), new THREE.LineBasicMaterial({ color: 0x4ade80 }));
				e.scale.copy(m.scale);
				e.position.copy(m.position);
				f.add(m, e);
				f.position.copy(rg.g.position);
				f.rotation.copy(rg.g.rotation);
				frames.add(f);
			}
			applyFade();
			if (hl.length) focus(hl);
			else overview(topView);
		}

		// ---------- camera
		let anim = 0;
		function flyTo(pos: any, target: any, ms = 1100) {
			cancelAnimationFrame(anim);
			const p0 = camera.position.clone(),
				t0 = controls.target.clone();
			// rise while flying, so you see where in the hall it goes
			const lift = Math.min(10, t0.distanceTo(target) * 0.45);
			const start = performance.now();
			const step = (now: number) => {
				const k = Math.min(1, (now - start) / ms);
				const e = k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2;
				camera.position.lerpVectors(p0, pos, e);
				camera.position.y += Math.sin(Math.PI * e) * lift;
				controls.target.lerpVectors(t0, target, e);
				controls.update();
				renderer.render(scene, camera);
				if (k < 1) anim = requestAnimationFrame(step);
			};
			anim = requestAnimationFrame(step);
		}
		function focus(codes: string[]) {
			const pts = codes.map((c) => {
				const { rack, level } = getLocation(c)!;
				const w = toWorld(rack, rack.length / 2, rack.depth / 2);
				return { rack, v: new THREE.Vector3(w.x, level.y + Math.min(level.h, 1.2) / 2, w.z) };
			});
			const target = pts.reduce((a, p) => a.add(p.v), new THREE.Vector3()).multiplyScalar(1 / pts.length);
			let spread = 0;
			for (const p of pts) spread = Math.max(spread, p.v.distanceTo(target));
			const { rack } = pts[0];
			if (rack.type === 'zone' || pts.length > 1) {
				const d = 9 + spread * 1.6;
				flyTo(new THREE.Vector3(target.x + d * 0.35, d, target.z + d * 0.75), target);
				return;
			}
			// from the aisle, a bit to the side and above, far enough to see the neighbours
			const f = frontDir(rack);
			const d = rack.type === 'pallet' ? 8.5 : 6.0;
			flyTo(new THREE.Vector3(target.x + f.x * d + f.z * 2.2, target.y + d * 0.75, target.z + f.z * d - f.x * 2.2), target);
		}
		function zoom(factor: number) {
			const t = controls.target;
			const v = camera.position.clone().sub(t).multiplyScalar(factor);
			const len = Math.min(controls.maxDistance, Math.max(controls.minDistance, v.length()));
			flyTo(t.clone().add(v.setLength(len)), t.clone(), 350);
		}
		function home() {
			if (hl.length) focus(hl);
			else overview(topView);
		}
		function overview(top = false) {
			const aspect = Math.max(0.3, camera.aspect);
			const tan = Math.tan((camera.fov * Math.PI) / 360);
			// portrait screen (scanner): look along the hall from the gate/PC end, so the long side runs up the screen
			const portrait = aspect < 0.9;
			const long = HALL.w / 2 + 1,
				short = HALL.d / 2 + 1;
			const d = portrait ? Math.max(long / tan, short / (tan * aspect)) : Math.max(short / tan, long / (tan * aspect));
			if (top) {
				const off = portrait ? new THREE.Vector3(0.01, d, 0) : new THREE.Vector3(0, d, 0.01);
				flyTo(CENTER.clone().add(off), CENTER.clone());
			} else if (portrait) flyTo(new THREE.Vector3(CENTER.x + d * 0.5, d * 0.85, CENTER.z), CENTER.clone());
			else flyTo(new THREE.Vector3(CENTER.x, d * 0.75, CENTER.z + d * 0.62), CENTER.clone());
		}

		// ---------- rendering on demand
		let raf = 0;
		function render() {
			if (raf) return;
			raf = requestAnimationFrame(() => {
				raf = 0;
				renderer.render(scene, camera);
			});
		}
		controls.addEventListener('change', render);
		function resize() {
			const w = host.clientWidth,
				h = host.clientHeight;
			if (!w || !h) return;
			renderer.setSize(w, h, false);
			camera.aspect = w / h;
			camera.updateProjectionMatrix();
			render();
		}
		const ro = new ResizeObserver(resize);
		ro.observe(host);
		resize();
		camera.position.set(CENTER.x, 30, CENTER.z + 25);
		controls.target.copy(CENTER);
		controls.update();

		// ---------- tap = pick a position
		const ray = new THREE.Raycaster(),
			ndc = new THREE.Vector2();
		let downX = 0,
			downY = 0,
			downAt = 0;
		const el = renderer.domElement;
		const onDown = (e: PointerEvent) => {
			downX = e.clientX;
			downY = e.clientY;
			downAt = performance.now();
		};
		const onUp = (e: PointerEvent) => {
			if (!onpick || Math.hypot(e.clientX - downX, e.clientY - downY) > 10 || performance.now() - downAt > 600) return;
			const r = el.getBoundingClientRect();
			ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
			ray.setFromCamera(ndc, camera);
			const hit = ray.intersectObjects(hits, false)[0];
			if (hit) onpick(hit.object.userData.hit);
		};
		el.addEventListener('pointerdown', onDown);
		el.addEventListener('pointerup', onUp);

		api = { setGoods, setHighlight, overview, zoom, home };
		setGoods(items, brands);
		overview(topView);
		cancelAnimationFrame(anim);
		{
			const aspect = Math.max(0.3, camera.aspect);
			const tan = Math.tan((camera.fov * Math.PI) / 360);
			const portrait = aspect < 0.9;
			const d = portrait ? Math.max((HALL.w / 2 + 1) / tan, (HALL.d / 2 + 1) / (tan * aspect)) : Math.max((HALL.d / 2 + 1) / tan, (HALL.w / 2 + 1) / (tan * aspect));
			camera.position.copy(portrait ? new THREE.Vector3(CENTER.x + d * 0.5, d * 0.85, CENTER.z) : new THREE.Vector3(CENTER.x, d * 0.75, CENTER.z + d * 0.62));
			controls.target.copy(CENTER);
			controls.update();
			render();
		}
		// the highlight $effect runs right after this and flies from the overview to the position

		return () => {
			api = null;
			cancelAnimationFrame(anim);
			cancelAnimationFrame(raf);
			ro.disconnect();
			el.removeEventListener('pointerdown', onDown);
			el.removeEventListener('pointerup', onUp);
			controls.dispose();
			// free GPU memory and the WebGL context itself – the scanner's WebView allows only a few
			// contexts, every "Kde je zboží?" window opens a new map
			scene.traverse((o: any) => {
				o.geometry?.dispose?.();
				const ms = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
				for (const m of ms) {
					m.map?.dispose?.();
					m.dispose?.();
				}
			});
			renderer.dispose();
			renderer.forceContextLoss();
			el.remove();
		};
	}
</script>

<div class="relative overflow-hidden rounded-xl bg-gray-900 {cls}" style="touch-action: none">
	<div bind:this={host} class="absolute inset-0 [&>canvas]:block [&>canvas]:h-full [&>canvas]:w-full"></div>
	{#if failed}
		<div class="absolute inset-0 flex items-center justify-center p-4 text-center text-sm text-gray-400">Mapu se nepodařilo načíst.</div>
	{:else if !ready}
		<div class="absolute inset-0 flex items-center justify-center text-sm text-gray-500">Načítám mapu…</div>
	{:else}
		<div class="absolute top-1.5 right-1.5 flex gap-1">
			<button
				type="button"
				class="rounded-full bg-gray-800/90 px-2.5 py-1 text-[11px] font-black text-gray-100"
				onclick={() => {
					topView = !topView;
					api?.overview(topView);
				}}>{topView ? '3D' : 'Shora'}</button
			>
			<button type="button" class="rounded-full bg-gray-800/90 px-2.5 py-1 text-[11px] font-black text-gray-100" onclick={() => api?.overview(topView)}
				>⤢ Celý sklad</button
			>
		</div>
		<div class="absolute right-1.5 bottom-1.5 flex flex-col gap-1">
			<button type="button" class="h-10 w-10 rounded-full bg-gray-800/90 text-xl font-black text-gray-100" onclick={() => api?.zoom(0.65)} aria-label="Přiblížit">+</button>
			<button type="button" class="h-10 w-10 rounded-full bg-gray-800/90 text-xl font-black text-gray-100" onclick={() => api?.zoom(1.5)} aria-label="Oddálit">−</button>
			<button type="button" class="h-10 w-10 rounded-full bg-gray-800/90 text-base font-black text-gray-100" onclick={() => api?.home()} aria-label="Výchozí pohled">◎</button>
		</div>
	{/if}
</div>
