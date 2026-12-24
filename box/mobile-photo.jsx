import { useLayoutEffect, useMemo, useRef } from "preact/hooks";
import { photoBounds, boundPhoto, zoomPhoto } from "./photo-geometry.ts";

const fit = {scale: 1, x: 0, y: 0};
const midpoint = (a, b) => ({x: (a.x + b.x) / 2, y: (a.y + b.y) / 2});
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
export function MobilePhoto({page, files, open, Tool}) {
  const frame = useRef(), image = useRef();
  const parent = page.path.slice(0, page.path.lastIndexOf("/") + 1);
  const paths = useMemo(() => files.map(f => f.path).filter(path =>
    path.startsWith(parent) && !path.slice(parent.length).includes("/") &&
    /\.(jpg|jpeg|png|gif|webp)$/i.test(path)
  ).sort((a, b) => a.localeCompare(b, undefined, {numeric:true})), [files, parent]);
  const index = paths.indexOf(page.path);
  const previous = paths[index - 1], next = paths[index + 1];
  useLayoutEffect(() => {
    const viewport = frame.current, photo = image.current;
    const pointers = new Map();
    let transform = fit, start = null, tap = null;
    const bounds = () => photoBounds(viewport.clientWidth, viewport.clientHeight, 0,
      {width: photo.naturalWidth, height: photo.naturalHeight});
    const position = event => {
      const rect = viewport.getBoundingClientRect();
      return {x:event.clientX - rect.left, y:event.clientY - rect.top};
    };
    const draw = value => {
      transform = value;
      photo.style.transform = "translate(" + value.x + "px," + value.y + "px) scale(" + value.scale + ")";
    };
    function down(event) {
      if (event.button !== 0) return;
      const point = position(event);
      viewport.setPointerCapture(event.pointerId);
      pointers.set(event.pointerId, point);
      start = pointers.size === 1 ? point : null;
      if (pointers.size > 1) tap = null;
    }
    function move(event) {
      const old = pointers.get(event.pointerId);
      if (!old) return;
      const point = position(event);
      const before = [...pointers.values()];
      pointers.set(event.pointerId, point);
      const after = [...pointers.values()];
      if (after.length === 2) {
        const length = distance(...before);
        if (length > 0) draw(zoomPhoto(bounds(), transform, distance(...after)/length,
          midpoint(...before), midpoint(...after)));
      } else if (after.length === 1 && transform.scale > 1) {
        draw(boundPhoto(bounds(), {scale: transform.scale, x: transform.x + point.x - old.x, y: transform.y + point.y - old.y}));
      }
    }
    function up(event) {
      if (!pointers.delete(event.pointerId) || pointers.size || !start) return;
      const point = position(event);
      const dx = point.x - start.x, dy = point.y - start.y;
      start = null;
      if (transform.scale === 1 && Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) {
        const path = dx < 0 ? next : previous;
        if (path) open(path);
      } else if (Math.hypot(dx, dy) < 12) {
        const now = performance.now();
        if (tap && now - tap.time < 300 && distance(point,tap) < 24) {
          draw(transform.scale > 1 ? fit : zoomPhoto(bounds(), fit, 2.5, point));
          tap = null;
        } else tap = {...point, time: now};
      }
    }
    function cancel(event) { pointers.delete(event.pointerId); start = tap = null; }
    const resize = new ResizeObserver(() => draw(fit));
    resize.observe(viewport);
    const listeners = {pointerdown: down, pointermove: move, pointerup: up, pointercancel: cancel};
    for (const [type, listener] of Object.entries(listeners)) viewport.addEventListener(type, listener);
    return () => {
      resize.disconnect();
      for (const [type, listener] of Object.entries(listeners)) viewport.removeEventListener(type, listener);
    };
  }, [page.url, previous, next, open]);
  return <section class="phone-gallery">
    <div class="phone-photo" ref={frame}><img ref={image} src={page.url} alt={page.path} draggable={false}/></div>
    {paths.length > 1 && <footer>
      <Tool icon="chevron-left" label="Previous photo" action={() => open(previous)} disabled={!previous}/>
      <span>{index + 1} / {paths.length}</span>
      <Tool icon="chevron-right" label="Next photo" action={() => open(next)} disabled={!next}/>
    </footer>}
  </section>;
}
