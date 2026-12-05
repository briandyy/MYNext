import rest from '@/assets/mascot/tapir-rest.webp';
import worried from '@/assets/mascot/tapir-worried.webp';
import worriedAvatar from '@/assets/mascot/tapir-worried-avatar.webp';
import helloAvatar from '@/assets/mascot/tapir-hello-avatar.webp';
import classes from './Mascot.module.css';

/** The original Malayan tapir artwork (see docs/ASSET_SOURCES.md). Never replaced by an icon or emoji. */
export type MascotState = 'ready' | 'rest' | 'concern' | 'concernFull' | 'success';
const SRC: Record<MascotState, { src: string; w: number; h: number; round: boolean }> = {
  ready: { src: helloAvatar, w: 192, h: 192, round: true },
  success: { src: helloAvatar, w: 192, h: 192, round: true },
  concern: { src: worriedAvatar, w: 192, h: 192, round: true },
  rest: { src: rest, w: 480, h: 395, round: false },
  concernFull: { src: worried, w: 360, h: 470, round: false },
};

export function Mascot({ state, size, alt = '' }: { state: MascotState; size: number; alt?: string }) {
  const s = SRC[state];
  const height = s.round ? size : Math.round((size * s.h) / s.w);
  return (
    <img
      src={s.src}
      width={size}
      height={height}
      alt={alt}
      aria-hidden={alt ? undefined : true}
      className={s.round ? classes.round : classes.free}
      decoding="async"
      loading="lazy"
      draggable={false}
    />
  );
}
