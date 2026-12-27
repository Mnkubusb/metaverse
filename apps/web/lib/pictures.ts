// The 2D pictures of a place: loading them, and what has to be loaded before the place is shown.
// Pure (the DOM comes in through `make`), so it can be tested in Node.

/** Loads each picture once into `cache`. Broken ones resolve too: they draw nothing instead of blocking the space. */
export function pictureLoader(cache: Map<string, HTMLImageElement>, make: () => HTMLImageElement = () => new Image()) {
  return (src: string): Promise<HTMLImageElement> => {
    const cached = cache.get(src);
    if (cached?.complete) return Promise.resolve(cached);
    return new Promise((resolve) => {
      const img = cached ?? make();
      cache.set(src, img);
      // (listeners, not onload: someone else may be waiting for the same picture)
      img.addEventListener('load', () => resolve(img), { once: true });
      img.addEventListener('error', () => resolve(img), { once: true });
      if (!cached) img.src = src;
    });
  };
}

/** Whether the waiting screen stays up. The 3D view outdoors draws only a few flat props from pictures
 *  (`propsReady`), so it needn't wait for the hundreds of road and roof tiles; its rooms and the 2D
 *  map are drawn from all of the area's pictures (`artReady`). */
export function waitsForPictures(s: { view3d: boolean; indoors: boolean; artReady: boolean; propsReady: boolean }) {
  return !s.artReady && !(s.view3d && !s.indoors && s.propsReady);
}

/** Whether the 2D map's pictures wait for the lookup of a 3D scene (which decides if they are needed
 *  first). Someone who chose 2D, or has no WebGL, needs them whatever it finds. */
export function waitsForScene(s: { sceneChecked: boolean; glOk: boolean; prefer3d: boolean }) {
  return !s.sceneChecked && s.glOk && s.prefer3d;
}

/** The landing and sign-in pages' backdrop: the 3D one, or `flat` where it isn't wanted or its code
 *  doesn't load (offline, or a tab from before a deploy). It must never take the page down with it. */
export async function backdrop<T>(wantsFlat: boolean, load3d: () => Promise<T>, flat: T): Promise<T> {
  if (wantsFlat) return flat;
  try { return await load3d(); } catch (err) {
    console.warn('3D backdrop did not load, using the flat map', err);
    return flat;
  }
}
