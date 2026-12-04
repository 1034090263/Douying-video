import React, {useLayoutEffect, useRef} from 'react';
import {AbsoluteFill, Img, staticFile, useCurrentFrame} from 'remotion';
import {actorBody} from './acting';
import {PIXEL_CAST, drawPixelPerson} from './pixelman';
import seqs from '../public/images/byakuya_pixel/seq_ryoji_kid/seq.json';

/** 对比：上 = 代码画像素人物（每帧按姿势实时画，30 帧/秒），下 = AI 逐帧重画的像素人物（7.5 张/秒） */
const TL: [number, string][] = [[0, 'walk'], [72, 'stand'], [100, 'shock'], [150, 'raise'], [182, 'strike'], [215, 'strike'], [260, 'down']];
const at = (f: number) => {
  let i = 0;
  while (i + 1 < TL.length && f >= TL[i + 1][0]) i++;
  return {pose: TL[i][1], prev: i > 0 ? TL[i - 1][1] : 'stand', start: TL[i][0]};
};
const K = 4;

const CodeMan: React.FC<{x: number; ground: number}> = ({x, ground}) => {
  const f = useCurrentFrame();
  const a = at(f);
  const {body, lift} = actorBody({pose: a.pose === 'walk' ? 'stand' : a.pose, prevPose: a.prev === 'walk' ? 'stand' : a.prev, poseStart: a.start, walking: a.pose === 'walk'}, f, 0.7);
  const r = drawPixelPerson(PIXEL_CAST.ryoji_kid, {...body, face: undefined}, Math.round(lift / 4));
  const ref = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => ref.current!.getContext('2d')!.putImageData(new ImageData(r.data, r.w, r.h), 0, 0));
  return <canvas ref={ref} width={r.w} height={r.h} style={{position: 'absolute', left: Math.round((x - r.ax * K) / K) * K, top: ground - r.ay * K, width: r.w * K, height: r.h * K, imageRendering: 'pixelated'}} />;
};

type Sq = {frames: string[]; w: number; h: number; ax: number; ay: number; unit: number; loop: boolean};
const SQ = seqs as unknown as Record<string, Sq>;
const AiMan: React.FC<{x: number; ground: number}> = ({x, ground}) => {
  const f = useCurrentFrame();
  const a = at(f);
  const sq = SQ[a.pose] ?? SQ.stand;
  const n = Math.floor((f - a.start) / 4);
  const idx = sq.loop ? n % sq.frames.length : Math.min(n, sq.frames.length - 1);
  return (
    <Img src={staticFile(`images/byakuya_pixel/seq_ryoji_kid/${a.pose}/${sq.frames[idx]}`)}
      style={{position: 'absolute', left: Math.round((x - sq.ax * K) / K) * K, top: ground - sq.ay * K, width: sq.w * K, height: sq.h * K, imageRendering: 'pixelated'}} />
  );
};

export const PixelManDemo: React.FC = () => {
  const f = useCurrentFrame();
  const x = Math.min(-60 + f * 7, -60 + 72 * 7);
  const bg = (top: number) => (
    <div style={{position: 'absolute', left: 0, top, width: 1080, height: 960, overflow: 'hidden'}}>
      <Img src={staticFile('images/byakuya_pixel/bg_ruins_room.png')} style={{position: 'absolute', left: 0, top: -760, width: 1080, height: 1890, imageRendering: 'pixelated'}} />
    </div>
  );
  return (
    <AbsoluteFill style={{background: '#000'}}>
      {bg(0)}
      {bg(960)}
      <div style={{position: 'absolute', inset: 0, clipPath: 'inset(0 0 960px 0)'}}><CodeMan x={x} ground={820} /></div>
      <div style={{position: 'absolute', inset: 0, clipPath: 'inset(960px 0 0 0)'}}><AiMan x={x} ground={1780} /></div>
      <div style={{position: 'absolute', left: 30, top: 30, color: '#fff', font: '40px sans-serif', background: '#0008', padding: '6px 16px'}}>代码画（30 帧/秒）</div>
      <div style={{position: 'absolute', left: 30, top: 990, color: '#fff', font: '40px sans-serif', background: '#0008', padding: '6px 16px'}}>AI 逐帧重画（7.5 张/秒）</div>
      <div style={{position: 'absolute', left: 0, right: 0, top: 956, height: 8, background: '#000'}} />
    </AbsoluteFill>
  );
};
