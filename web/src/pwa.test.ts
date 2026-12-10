// Checks the pieces browsers look for before they offer to install the app:
// a linked manifest with the right fields, icons of the sizes it claims, and a service worker
// that never touches requests (so API data is always live).
import { describe, expect, it } from "vitest";
import indexHtml from "../index.html?raw";
import manifestText from "../public/manifest.webmanifest?raw";
import serviceWorker from "../public/sw.js?raw";

const pngs = import.meta.glob<string>("../public/icons/*.png", { query: "?inline", import: "default", eager: true });

type Icon = { src: string; sizes: string; type: string; purpose: string };
const manifest = JSON.parse(manifestText) as {
  name: string;
  short_name: string;
  start_url: string;
  display: string;
  icons: Icon[];
};

/** Reads a PNG's width and height from its header (bytes 16-23). */
function pngSize(dataUrl: string): string {
  const bytes = Uint8Array.from(atob(dataUrl.split(",")[1]), (c) => c.charCodeAt(0));
  const view = new DataView(bytes.buffer);
  return `${view.getUint32(16)}x${view.getUint32(20)}`;
}

function iconFile(src: string): string {
  const data = pngs[`../public${src}`];
  if (!data) throw new Error(`No file for ${src}`);
  return data;
}

describe("web app manifest", () => {
  it("is linked from the page", () => {
    expect(indexHtml).toContain('<link rel="manifest" href="/manifest.webmanifest" />');
  });

  it("names the app and opens it full-screen at the home page", () => {
    expect(manifest.name).toBe("Travel Tabby");
    expect(manifest.short_name).toBe("Travel Tabby");
    expect(manifest.start_url).toBe("/");
    expect(manifest.display).toBe("standalone");
  });

  it("has 192px and 512px icons, plus a maskable one for Android", () => {
    const sizes = manifest.icons.map((icon) => icon.sizes);
    expect(sizes).toContain("192x192");
    expect(sizes).toContain("512x512");
    expect(manifest.icons.some((icon) => icon.purpose === "maskable")).toBe(true);
  });

  it("points at icon files that exist and are the size they claim", () => {
    for (const icon of manifest.icons) {
      expect(pngSize(iconFile(icon.src))).toBe(icon.sizes);
    }
  });
});

describe("iOS home screen", () => {
  it("links a 180px touch icon and asks for full-screen", () => {
    expect(indexHtml).toContain('<link rel="apple-touch-icon" href="/icons/apple-touch-icon.png" />');
    expect(pngSize(iconFile("/icons/apple-touch-icon.png"))).toBe("180x180");
    expect(indexHtml).toContain('<meta name="apple-mobile-web-app-capable" content="yes" />');
  });
});

describe("service worker", () => {
  it("never intercepts requests, so nothing (API data included) is served from a cache", () => {
    expect(serviceWorker).not.toMatch(/addEventListener\(\s*["']fetch["']/);
    expect(serviceWorker).not.toMatch(/\bonfetch\b/);
    expect(serviceWorker).not.toMatch(/\bcaches\b/);
  });
});
