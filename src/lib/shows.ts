import type { Show } from "@/components/ShowTile";

/**
 * Thematic show tiles for the marketing pages.
 * - Each tile keeps a CSS gradient as the base so it never looks broken
 *   if a remote image fails to load.
 * - Images come from Unsplash (free hotlinking license) and are sized
 *   small to keep the page fast.
 */

const u = (id: string, w = 600, h = 800) =>
  `https://images.unsplash.com/photo-${id}?auto=format&fit=crop&w=${w}&h=${h}&q=70`;

export const HERO_SHOWS: Show[] = [
  {
    title: "From",
    subtitle: "StreamCo Exclusive",
    badge: "S4",
    background:
      "linear-gradient(135deg, #4a2810 0%, #1a0a04 70%), radial-gradient(circle at 70% 30%, #b86b3a, transparent 60%)",
    imageUrl: u("1502134249126-9f3755a50d78", 600, 800), // misty forest at night
  },
  {
    title: "StreamCo Sport",
    subtitle: "UEFA Champions League",
    badge: "Live",
    background:
      "linear-gradient(180deg, #001f4d 0%, #000814 100%), radial-gradient(ellipse at 50% 30%, #1a4d99, transparent 60%)",
    imageUrl: u("1522778119026-d647f0596c20", 600, 800), // football stadium under lights
  },
  {
    title: "Half Man",
    subtitle: "StreamCo Original",
    badge: "New",
    background:
      "linear-gradient(135deg, #2d1b3d 0%, #0a0410 70%), radial-gradient(circle at 30% 70%, #6b2d8a, transparent 60%)",
    imageUrl: u("1531259683007-016a7b628fc3", 600, 800), // dramatic dark portrait
  },
];

export const ORIGINAL_SHOWS: Show[] = [
  {
    title: "From",
    subtitle: "StreamCo Exclusive",
    background:
      "linear-gradient(135deg, #5a3120 0%, #1a0904 100%)",
    imageUrl: u("1502134249126-9f3755a50d78", 400, 600),
  },
  {
    title: "Half Man",
    subtitle: "StreamCo Original",
    background:
      "linear-gradient(135deg, #3a2148 0%, #0a0410 100%)",
    imageUrl: u("1531259683007-016a7b628fc3", 400, 600),
  },
  {
    title: "Hacks",
    subtitle: "StreamCo Exclusive",
    background:
      "linear-gradient(135deg, #6b1d3a 0%, #1a0a14 100%)",
    imageUrl: u("1485846234645-a62644f84728", 400, 600), // cinema seats
  },
  {
    title: "Sullivan's Crossing",
    subtitle: "StreamCo Exclusive",
    background:
      "linear-gradient(135deg, #1d4a6b 0%, #04101a 100%)",
    imageUrl: u("1469474968028-56623f02e42e", 400, 600), // misty mountains
  },
  {
    title: "The Quintano Son",
    background:
      "linear-gradient(135deg, #1a3d2a 0%, #04100a 100%)",
    imageUrl: u("1518709268805-4e9042af2176", 400, 600), // moody figure
  },
  {
    title: "The Miniature Wife",
    subtitle: "StreamCo Exclusive",
    background:
      "linear-gradient(135deg, #4a3a1a 0%, #1a1004 100%)",
    imageUrl: u("1574267432553-4b4628081c31", 400, 600), // moody portrait
  },
  {
    title: "Keeper",
    background:
      "linear-gradient(135deg, #2a1d4a 0%, #04040f 100%)",
    imageUrl: u("1493514789931-586cb221d7a7", 400, 600), // dark city night
  },
];

export const SPORT_TILES: Show[] = [
  {
    title: "UEFA Champions League",
    subtitle: "Knockout stage · Live",
    badge: "Live",
    background:
      "linear-gradient(135deg, #001f6b 0%, #000414 100%)",
    imageUrl: u("1522778119026-d647f0596c20", 800, 500),
  },
  {
    title: "Super Rugby Pacific",
    subtitle: "Live & on demand",
    badge: "Live",
    background:
      "linear-gradient(135deg, #2d6b1a 0%, #04140a 100%)",
    imageUrl: u("1574629810360-7efbbe195018", 800, 500), // rugby/football pitch
  },
  {
    title: "MotoGP",
    subtitle: "Every race live",
    badge: "Live",
    background:
      "linear-gradient(135deg, #6b1a2a 0%, #1a0408 100%)",
    imageUrl: u("1568772585407-9361f9bf3a87", 800, 500), // motorbike
  },
  {
    title: "Roland-Garros",
    subtitle: "Tennis · Paris",
    background:
      "linear-gradient(135deg, #8a4a1d 0%, #1a0a04 100%)",
    imageUrl: u("1542144612-1b3641ec3459", 800, 500),
  },
  {
    title: "The Ashes",
    subtitle: "Cricket · Test series",
    background:
      "linear-gradient(135deg, #4a1d1d 0%, #100404 100%)",
    imageUrl: u("1531415074968-036ba1b575da", 800, 500), // cricket pitch
  },
  {
    title: "Bundesliga",
    subtitle: "Every match live",
    background:
      "linear-gradient(135deg, #1a4d6b 0%, #04141a 100%)",
    imageUrl: u("1543326727-cf6c39e8f84c", 800, 500), // football
  },
  {
    title: "World Surf League",
    subtitle: "Championship Tour",
    background:
      "linear-gradient(135deg, #1d6b8a 0%, #04101a 100%)",
    imageUrl: u("1502933691298-84fc14542831", 800, 500), // surfing
  },
  {
    title: "Premiership Rugby",
    subtitle: "England · Live",
    badge: "Live",
    background:
      "linear-gradient(135deg, #4a2d6b 0%, #100a1a 100%)",
    imageUrl: u("1495555687398-3f50d6e79e1e", 800, 500), // rugby
  },
];
