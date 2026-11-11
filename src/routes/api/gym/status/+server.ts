import { json } from '@sveltejs/kit';
import { gymEnabled } from '$lib/server/gym/api';
import { gymCardsInfo } from '$lib/server/gym/cards';

export const GET = () => json({ enabled: gymEnabled(), cards: gymCardsInfo() });
