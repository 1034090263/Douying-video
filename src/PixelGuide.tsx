import React, {useLayoutEffect, useRef} from 'react';
import {AbsoluteFill} from 'remotion';
import {mixBody, poseBody, walkBody} from './acting';
import {PixelSpec, drawPixelPerson} from './pixelman';

/**
 * 像素人物姿势草稿：代码画的人物按指定姿势画在 1024×1024 浅灰底上（放大 7 倍，脚底在 (512, 990)），
 * 给模型当姿势参考重画成精致像素画（scripts/pixelchar.py）。lie = 躺倒（整个人转 90°）。
 */
export const GUIDE_SCALE = 7;
export const PixelGuide: React.FC<{spec: PixelSpec; pose: string; k?: number; phase?: number; lie?: boolean; from?: string; t?: number}> = ({spec, pose, k = 99, phase = 0, lie, from, t = 1}) => {
  const ref = useRef<HTMLCanvasElement>(null);
  const target = pose === 'walk' ? walkBody(phase).body : poseBody(pose, k);
  const body = from ? mixBody(poseBody(from, 99), target, t) : target;
  const r = drawPixelPerson(spec, {...body, face: undefined}, 0, pose === 'sit' || pose === 'write');
  useLayoutEffect(() => ref.current!.getContext('2d')!.putImageData(new ImageData(r.data, r.w, r.h), 0, 0));
  const S = GUIDE_SCALE;
  const ax = 512;
  const ay = lie ? 760 : 990;
  return (
    <AbsoluteFill style={{background: '#d9dadc'}}>
      <canvas
        ref={ref}
        width={r.w}
        height={r.h}
        style={{
          position: 'absolute',
          left: ax - r.ax * S,
          top: ay - r.ay * S,
          width: r.w * S,
          height: r.h * S,
          imageRendering: 'pixelated',
          transformOrigin: `${r.ax * S}px ${(r.ay - 50 * spec.height) * S}px`,
          transform: lie ? `translateY(${(-50 * spec.height + 230) * S / 7}px) rotate(-90deg)` : undefined,
        }}
      />
    </AbsoluteFill>
  );
};
