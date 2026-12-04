import React, {useLayoutEffect, useRef} from 'react';
import {AbsoluteFill} from 'remotion';
import {poseBody} from './acting';
import {PixelSpec, drawPixelPerson} from './pixelman';
import script from '../videos/akui3/script.json';

/** 代码画人物定妆：所有角色并排，上排全身、下排头部放大 */
const CAST = (script as unknown as {theme: {pixelCast: Record<string, PixelSpec>}}).theme.pixelCast;
const Fig: React.FC<{spec: PixelSpec; x: number; y: number; k: number; crop?: boolean}> = ({spec, x, y, k, crop}) => {
  const ref = useRef<HTMLCanvasElement>(null);
  const r = drawPixelPerson(spec, poseBody('stand', 99));
  useLayoutEffect(() => ref.current!.getContext('2d')!.putImageData(new ImageData(r.data, r.w, r.h), 0, 0));
  return (
    <div style={{position: 'absolute', left: x - (crop ? 40 : r.ax) * k, top: y - (crop ? r.ay - 76 * spec.height : r.ay) * k, width: (crop ? 80 : r.w) * k, height: (crop ? 34 : r.h) * k, overflow: 'hidden'}}>
      <canvas ref={ref} width={r.w} height={r.h} style={{position: 'absolute', left: crop ? -(r.ax - 40) * k : 0, top: 0, width: r.w * k, height: r.h * k, imageRendering: 'pixelated'}} />
    </div>
  );
};
export const CastPixel: React.FC = () => {
  const ids = Object.keys(CAST);
  return (
    <AbsoluteFill style={{background: '#8a9aa8'}}>
      {ids.map((id, i) => <Fig key={id} spec={CAST[id]} x={70 + (i % 5) * 220} y={560 + Math.floor(i / 5) * 460} k={3} />)}
      {ids.slice(0, 5).map((id, i) => <Fig key={`h${id}`} spec={CAST[id]} x={110 + i * 215} y={1880} k={6} />)}
    </AbsoluteFill>
  );
};
