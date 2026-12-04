import React, {useLayoutEffect, useRef} from 'react';
import {AbsoluteFill, useCurrentFrame} from 'remotion';
import {poseBody, walkBody} from './acting';
import {PIXEL_CAST, drawPixelPerson} from './pixelman';
import type {Body} from './mesh';

/** 代码画像素人物测试：每个角色一行，走路 4 相位 + 惊吓 / 举起 / 刺下 / 低头 / 后仰 */
const POSES = (f: number): Body[] => [
  walkBody(0).body, walkBody(Math.PI / 2).body, walkBody(Math.PI).body, walkBody((3 * Math.PI) / 2).body,
  poseBody('shock', 20), poseBody('raise', 99), poseBody('strike', 14), poseBody('down', 99), poseBody('recoil', 30), walkBody(f / 4.5).body,
];
const Cell: React.FC<{id: string; body: Body; x: number; y: number}> = ({id, body, x, y}) => {
  const ref = useRef<HTMLCanvasElement>(null);
  const r = drawPixelPerson(PIXEL_CAST[id], body);
  useLayoutEffect(() => {
    const c = ref.current!.getContext('2d')!;
    c.putImageData(new ImageData(r.data, r.w, r.h), 0, 0);
  });
  const k = 2;
  return <canvas ref={ref} width={r.w} height={r.h} style={{position: 'absolute', left: x - r.ax * k, top: y - r.ay * k, width: r.w * k, height: r.h * k, imageRendering: 'pixelated'}} />;
};
export const PixelManTest: React.FC = () => {
  const f = useCurrentFrame();
  const ids = Object.keys(PIXEL_CAST);
  return (
    <AbsoluteFill style={{background: '#7a9a8a'}}>
      {ids.map((id, r) => POSES(f).map((b, i) => <Cell key={`${id}${i}`} id={id} body={b} x={110 + (i % 5) * 215} y={300 + (r * 2 + Math.floor(i / 5)) * 205} />))}
    </AbsoluteFill>
  );
};
