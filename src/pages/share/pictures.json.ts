// The share pictures this build still has to draw (lib/share-picture.js): written with the
// pages, read by the step after them, and removed before the pages are served.
import type { APIRoute } from 'astro';
import { shareList } from '../../lib/share';

export const GET: APIRoute = () => new Response(JSON.stringify(shareList), { headers: { 'Content-Type': 'application/json' } });
