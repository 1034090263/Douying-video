import React from 'react';
import {AbsoluteFill, Easing, Img, interpolate, random, staticFile, useCurrentFrame} from 'remotion';
import {DISPLAY, PIXEL, PX, SCENE_STARTS, SceneData, TIMELINE, beatPulse, cueFrame, prog, snap} from './lib';
import {Sfx} from './ui';
import {MeshPuppet, meshRig} from './mesh';
import {actorBody} from './acting';
import {PixelSpec, drawPixelPerson} from './pixelman';
import {FocusLines, Glint, Ink, Insert, RgbDefs, Shards, Slam, Whisper, heartK} from './climax';

/**
 * 多层景深舞台：骨骼人偶在插画场景里表演。
 *
 * 由远到近（括号里是视差倍率，镜头移动时越近移动越多）：
 *   背景远景 (0.45) → 背景中景 (0.75) → 背景近地面 (1.0) → 人物后的布景 → 人物 (1.0，带投影/接触阴影/轮廓光)
 *   → 前景遮挡物 (1.3~1.7，放大、虚化、压暗) → 光束、浮尘、雾 → 调色、暗角、颗粒
 *
 * data: {
 *   bg, frame?: [缩放, x, y],                 // 背景图摆放（让地面落在人物脚下）
 *   ground?: y,                               // 人物脚底所在的画面 y
 *   camera?: {from: [缩放, x, y], to: [缩放, x, y]}, cam?: [{cue, to, dur?}], hits?: [cue],
 *   sprites?: [{img, x, y, h, z, flip?, sway?, enter?: cue, fly?: [x1, y1]}],   // y 为底边；z<=1 在人物后，z>1 在前
 *   actors: [{who, x, y?, scale?, facing?, enter?, exit?, steps: [{cue, walk?, to?, dur?, pose?}]}],
 *   light?: {x, y, color?},                   // 主光源位置：决定光束、投影方向、轮廓光
 *   grade?: {color, amount?, bright?, sat?},  // 整体调色
 *   dim?: [{cue, to, dur?}], dimFrom?,        // 压暗（0~1）
 *   fx?: ['rays', 'dust', 'fog', 'flicker'],
 *   slashes?: [cue], split?: cue, title?: {cue?, text, sub?, out?}, sfx?: [...]
 * }
 */

const IMG = (TIMELINE.theme as {images?: string} | undefined)?.images ?? TIMELINE.id;
const src = (f: string) => staticFile(`images/${IMG}/${f}`);
const clamp = {extrapolateLeft: 'clamp', extrapolateRight: 'clamp'} as const;
const ease = Easing.bezier(0.45, 0, 0.25, 1);
const noise = (f: number, s: number) => Math.sin(f / 23 + s) * 0.6 + Math.sin(f / 11.3 + s * 2.1) * 0.3 + Math.sin(f / 5.7 + s * 3.7) * 0.1;

// ---------------------------------------------------------------- 人物
type Step = {cue: string; walk?: number; to?: number; dur?: number; pose?: string; act?: string; after?: string; size?: number};
type Actor = {who: string; x: number; y?: number; scale?: number; facing?: 1 | -1; enter?: string; exit?: string; steps?: Step[]; z?: number; silhouette?: boolean; intro?: {name: string; role: string; cue?: string; dur?: number}};

const RIG_OF: Record<string, string> = {man: 'yosuke', girl: 'yukiho_kid', boy: 'ryoji_kid'};
const RIG_H: Record<string, number> = {man: 560, girl: 430, boy: 445};

type Light = {x: number; y: number; color?: string};

// 连续帧人物（scripts/seqgen.py）：每个动作是一串完整的人物图
type SeqAction = {frames: string[]; keys: number[]; w: number; h: number; ax: number; ay: number; unit: number; loop: boolean};
const SEQS = ((TIMELINE as unknown as {seqs?: Record<string, Record<string, SeqAction>>}).seqs ?? {}) as Record<string, Record<string, SeqAction>>;
const CAST = ((TIMELINE.theme as {cast?: Record<string, {height?: number}>} | undefined)?.cast ?? {}) as Record<string, {height?: number}>;
const HOLD = PIXEL ? 4 : 2; // 一拍二：每张画稿停 2 帧；像素风一拍四（7.5 张/秒，老游戏的节奏）
/** 像素风：图片放大时保持硬边 */
const PXR: React.CSSProperties = PIXEL ? {imageRendering: 'pixelated'} : {};

/** 人物在某一帧的状态（位置、朝向、姿势），镜头跟拍和特效定位都用它 */
const actorState = (scene: SceneData, ac: Actor, frame: number, ground: number, person = 560) => {
  const enterAt = ac.enter ? cueFrame(scene, ac.enter, 0) : -1;
  let x = ac.x;
  let y = ac.y ?? ground;
  let facing = ac.facing ?? 1;
  let walking = false;
  let rot = 0;
  let pose = 'stand';
  let prevPose = 'stand';
  let poseStart = -999;
  // 连续帧动作时间线：显式 act；移动时自动 walk，停下后自动 stand（或 after 指定的动作）
  const acts: [number, string][] = [[-999, 'stand']];
  let size = 1;
  const steps = (ac.steps ?? []).map((s) => ({...s, at: cueFrame(scene, s.cue, 0)})).sort((p, q) => p.at - q.at);
  for (const s of steps) {
    if (frame < s.at) break;
    const p = interpolate(frame, [s.at, s.at + (s.dur ?? 45)], [0, 1], {...clamp, easing: ease});
    if (s.walk !== undefined || s.to !== undefined) {
      acts.push([s.at, s.act ?? 'walk'], [s.at + (s.dur ?? 45), s.after ?? 'stand']);
    } else if (s.act) {
      acts.push([s.at, s.act]);
    }
    if (s.walk !== undefined || s.to !== undefined) {
      const nx = s.walk ?? x;
      if (p < 1) {
        walking = true;
        if (nx !== x) facing = nx > x ? 1 : -1;
      }
      x += (nx - x) * p;
      y += ((s.to ?? y) - y) * p;
      if (s.size !== undefined) size += (s.size - size) * p; // 走向远处时变小
    }
    if (s.pose) {
      prevPose = pose;
      pose = s.pose;
      poseStart = s.at;
      if (s.pose === 'dead') rot = -facing * 90;
      if (s.pose === 'fall') {
        // 先被打得一顿，膝盖一软，越倒越快，落地弹一下
        const k = frame - s.at;
        const a = k < 5 ? -6 * (k / 5) : k < 19 ? -6 + 90 * Easing.in(Easing.quad)((k - 5) / 14) : 84 + 7 * Math.exp(-(k - 19) / 4) * Math.cos((k - 19) * 0.9);
        rot = -facing * a;
      }
    }
  }
  const seq = SEQS[ac.who];
  const code = CODE_CAST[ac.who];
  const h = (code ? person * code.height * (ac.scale ?? 1) : seq ? person * (CAST[ac.who]?.height ?? 1) * (ac.scale ?? 1) : (RIG_H[ac.who] ?? 450) * (ac.scale ?? 1)) * size;
  const cur = acts.filter((a) => a[0] <= frame).sort((p, q) => p[0] - q[0]).pop() ?? [-999, 'stand'];
  const alpha = (enterAt >= 0 ? prog(frame, enterAt, 14) : 1) * (1 - (ac.exit ? prog(frame, cueFrame(scene, ac.exit, 999), 20) : 0));
  return {x, y, facing, walking, rot, pose: seq ? cur[1] : pose, prevPose, poseStart, act: cur[1], actStart: cur[0], h, alpha, visible: frame >= enterAt};
};

/** 人物身上的部位（画面世界坐标） */
const partPos = (st: ReturnType<typeof actorState>, part: string): [number, number] => {
  if (part === 'head') return [st.x + st.facing * st.h * 0.04, st.y - st.h * 0.86];
  if (part === 'hand') return st.pose === 'raise' || st.pose === 'strike' ? [st.x + st.facing * st.h * 0.12, st.y - st.h * 1.05] : [st.x + st.facing * st.h * 0.2, st.y - st.h * 0.5];
  if (part === 'feet') return [st.x, st.y - st.h * 0.05];
  return [st.x, st.y - st.h * 0.5];
};

/** 连续帧人物：按动作取当前画稿（走路循环，其他动作播一遍停在最后一帧），不加任何抖动 */
const SeqActorView: React.FC<{scene: SceneData; ac: Actor; ground: number; person: number; light: Light; tint: string}> = ({scene, ac, ground, person, light, tint}) => {
  const frame = useCurrentFrame();
  const st = actorState(scene, ac, frame, ground, person);
  if (!st.visible) return null;
  const lib = SEQS[ac.who];
  const name = lib[st.act] ? st.act : lib.stand ? 'stand' : Object.keys(lib)[0];
  const sq = lib[name];
  const n = Math.max(0, Math.floor((frame - Math.max(0, st.actStart)) / HOLD));
  const idx = sq.loop ? n % sq.frames.length : Math.min(n, sq.frames.length - 1);
  const k = PIXEL ? Math.max(1, Math.round(st.h / sq.unit)) : st.h / sq.unit; // 像素风：只按整数倍放大
  const src_ = src(`seq_${ac.who}/${name}/${sq.frames[idx]}`);
  const box: React.CSSProperties = {position: 'absolute', left: -sq.ax * k, top: -sq.ay * k, width: sq.w * k, height: sq.h * k};
  // 投影：朝光源的反方向倒在地上
  const dir = st.x > light.x ? 1 : -1;
  const len = Math.min(0.7, Math.max(0.2, 260 / Math.max(80, ground - light.y)));
  const skew = dir * Math.min(50, Math.abs(st.x - light.x) / 12 + 16);
  const look = ac.silhouette ? (PIXEL ? 'brightness(0.06)' : 'brightness(0.06) drop-shadow(0 0 3px rgba(255,170,110,0.55))') : PIXEL ? tint : `${tint} drop-shadow(${(light.x > st.x ? 1 : -1) * 3}px -1px 1px rgba(255,205,150,0.28))`;
  const ax = snap(st.x);
  const ay = snap(st.y);
  return (
    <div style={{position: 'absolute', left: 0, top: 0, opacity: PIXEL ? (st.alpha < 0.5 ? 0 : 1) : st.alpha}}>
      {PIXEL ? (
        <div style={{position: 'absolute', left: snap(ax - st.h * 0.18), top: snap(ground - PX * 2), width: snap(st.h * 0.36), height: PX * 4, background: 'rgba(0,0,0,0.4)'}} />
      ) : (
        <div style={{position: 'absolute', left: st.x - st.h * 0.2, top: ground - st.h * 0.025, width: st.h * 0.4, height: st.h * 0.06, borderRadius: '50%', background: 'radial-gradient(ellipse, rgba(0,0,0,0.55) 0%, rgba(0,0,0,0) 70%)'}} />
      )}
      <div style={{position: 'absolute', left: ax, top: ground, transform: `skewX(${skew}deg) scale(${st.facing}, ${-len})`, transformOrigin: '0 0', opacity: PIXEL ? 0.25 : 0.3, filter: PIXEL ? 'brightness(0)' : 'brightness(0) blur(4px)'}}>
        <Img src={src_} style={{...box, ...PXR}} />
      </div>
      <div style={{position: 'absolute', left: ax, top: ay, transform: `rotate(${st.rot}deg) scaleX(${st.facing})`, transformOrigin: '0 0', filter: look}}>
        <Img src={src_} style={{...box, ...PXR}} />
      </div>
    </div>
  );
};

// 代码画像素人物（src/pixelman.ts）：每帧按姿势逐像素画，原生分辨率画好再按像素格放大
const CODE_CAST = ((TIMELINE.theme as {pixelCast?: Record<string, PixelSpec>} | undefined)?.pixelCast ?? {}) as Record<string, PixelSpec>;

const CodeActorView: React.FC<{scene: SceneData; ac: Actor; ground: number; person: number; tint: string}> = ({scene, ac, ground, person, tint}) => {
  const frame = useCurrentFrame();
  const ref = React.useRef<HTMLCanvasElement>(null);
  const st = actorState(scene, ac, frame, ground, person);
  const spec = CODE_CAST[ac.who];
  const {body} = actorBody(st, frame, ac.x * 0.013, true);
  const seated = st.pose === 'sit' || st.pose === 'write';
  const r = drawPixelPerson({...spec, height: st.h / (100 * PX)}, {...body, face: undefined}, 0, seated);
  // 倒地等旋转：在原生分辨率上转（最近邻），像素格不乱
  const ang = (st.rot * Math.PI) / 180;
  const D = Math.ceil(Math.hypot(r.w, r.h));
  const cw = ang ? D * 2 : r.w;
  const chh = ang ? D * 2 : r.h;
  const ox = ang ? D : r.ax;
  const oy = ang ? D : r.ay;
  React.useLayoutEffect(() => {
    const cv = ref.current;
    if (!cv) return;
    const c = cv.getContext('2d')!;
    c.clearRect(0, 0, cw, chh);
    const tmp = document.createElement('canvas');
    tmp.width = r.w;
    tmp.height = r.h;
    tmp.getContext('2d')!.putImageData(new ImageData(r.data, r.w, r.h), 0, 0);
    c.imageSmoothingEnabled = false;
    c.save();
    c.translate(ox, oy);
    c.rotate(ang);
    c.drawImage(tmp, -r.ax, -r.ay);
    c.restore();
  });
  if (!st.visible) return null;
  const look = ac.silhouette ? 'brightness(0.06)' : tint;
  return (
    <div style={{position: 'absolute', left: 0, top: 0, opacity: st.alpha < 0.5 ? 0 : 1}}>
      <div style={{position: 'absolute', left: snap(st.x - st.h * 0.18), top: snap(ground - PX * 2), width: snap(st.h * 0.36), height: PX * 3, background: 'rgba(0,0,0,0.35)'}} />
      <canvas
        ref={ref}
        width={cw}
        height={chh}
        style={{position: 'absolute', left: snap(st.x) - ox * PX, top: snap(st.y) - oy * PX, width: cw * PX, height: chh * PX, imageRendering: 'pixelated', transform: `scaleX(${st.facing})`, transformOrigin: `${ox * PX}px ${oy * PX}px`, filter: look}}
      />
    </div>
  );
};

const ActorView: React.FC<{scene: SceneData; ac: Actor & {silhouette?: boolean}; ground: number; person?: number; light: Light; tint: string}> = ({scene, ac, ground, person = 560, light, tint}) => {
  const frame = useCurrentFrame();
  if (CODE_CAST[ac.who]) return <CodeActorView scene={scene} ac={ac} ground={ground} person={person} tint={tint} />;
  if (SEQS[ac.who]) return <SeqActorView scene={scene} ac={ac} ground={ground} person={person} light={light} tint={tint} />;
  const st = actorState(scene, ac, frame, ground);
  if (!st.visible) return null;
  const rigId = RIG_OF[ac.who];
  const rig = meshRig(rigId);
  if (!rig) return null;
  const {x, y, facing, rot, h} = st;
  const {body, lift} = actorBody(st, frame, ac.x * 0.013);
  const prop = ac.who === 'boy' && (st.pose === 'raise' || st.pose === 'strike') ? 'prop_scissors.png' : undefined;
  // 投影：朝光源的反方向倒在地上；光源越低影子越长
  const dir = x > light.x ? 1 : -1;
  const len = Math.min(0.75, Math.max(0.22, 260 / Math.max(80, ground - light.y)));
  const skew = dir * Math.min(55, Math.abs(x - light.x) / 12 + 18);
  const look = ac.silhouette ? 'brightness(0.06) drop-shadow(0 0 3px rgba(255,170,110,0.55))' : `${tint} drop-shadow(${(light.x > x ? 1 : -1) * 4}px -1px 1px rgba(255,205,150,0.32))`;
  return (
    <div style={{position: 'absolute', left: 0, top: 0, opacity: st.alpha}}>
      {/* 接触阴影 */}
      <div style={{position: 'absolute', left: x - h * 0.2, top: ground - h * 0.025, width: h * 0.4, height: h * 0.06, borderRadius: '50%', background: 'radial-gradient(ellipse, rgba(0,0,0,0.55) 0%, rgba(0,0,0,0) 70%)'}} />
      <div style={{position: 'absolute', left: x, top: y}}>
        <MeshPuppet id={rigId} body={body} height={h} flip={(facing * rig.facing) as 1 | -1} rot={rot} lift={lift} filter={look} shadow={{skew, len, opacity: 0.32}} prop={prop} frameKey={frame} />
      </div>
    </div>
  );
};

// ---------------------------------------------------------------- 布景贴图（前景/中景）
type Sprite = {img: string; x: number; y: number; h: number; z: number; flip?: boolean; sway?: number; enter?: string; fly?: [number, number]; w?: number};

/** 景深：远处偏雾、偏灰；近处放大、虚化、压暗（像镜头前的遮挡物） */
const depthLook = (z: number) => {
  if (PIXEL) return z > 1.12 ? `brightness(${0.6 - Math.min(1, (z - 1.12) / 0.5) * 0.2})` : 'none';
  if (z > 1.12) {
    const k = Math.min(1, (z - 1.12) / 0.5);
    return `blur(${2 + k * 9}px) brightness(${0.62 - k * 0.22}) saturate(0.85)`;
  }
  if (z < 0.95) {
    const k = Math.min(1, (0.95 - z) / 0.5);
    return `blur(${k * 1.6}px) contrast(${1 - k * 0.25}) brightness(${1 + k * 0.08}) saturate(${1 - k * 0.3})`;
  }
  return 'none';
};

const SpriteView: React.FC<{scene: SceneData; s: Sprite}> = ({scene, s}) => {
  const frame = useCurrentFrame();
  const at = s.enter ? cueFrame(scene, s.enter, 0) : 0;
  if (frame < at) return null;
  let x = s.x;
  let y = s.y;
  let flap = 1;
  if (s.fly) {
    // 乌鸦之类：飞过画面
    const p = interpolate(frame - at, [0, 150], [0, 1], clamp);
    x += (s.fly[0] - s.x) * p;
    y += (s.fly[1] - s.y) * p + Math.sin(frame / 6) * 10;
    flap = 0.55 + 0.45 * Math.abs(Math.sin(frame / 3.2));
  }
  const sway = s.sway ? Math.sin(frame / 18 + s.x) * s.sway : 0;
  return (
    <Img
      src={src(s.img)}
      style={{
        position: 'absolute',
        left: x,
        top: y - s.h,
        height: s.h,
        width: s.w,
        transformOrigin: '50% 100%',
        // 按图片真实宽度居中（布景件有宽有窄，不能按正方形算）
        transform: `translateX(-50%) scaleX(${s.flip ? -1 : 1}) scaleY(${flap}) rotate(${sway}deg)`,
        filter: depthLook(s.z),
        opacity: s.enter ? prog(frame, at, 10) : 1,
        ...PXR,
      }}
    />
  );
};

// ---------------------------------------------------------------- 氛围
const Rays: React.FC<{light: Light; strength: number}> = ({light, strength}) => {
  const frame = useCurrentFrame();
  return (
    <AbsoluteFill style={{mixBlendMode: 'screen', opacity: strength}}>
      {[...Array(6)].map((_, i) => {
        const ang = (light.x > 540 ? 150 : 30) + (i - 2.5) * 9 + Math.sin(frame / 60 + i) * 2;
        return (
          <div
            key={i}
            style={{
              position: 'absolute',
              left: light.x,
              top: light.y,
              width: 2600,
              height: 60 + i * 26,
              transformOrigin: '0 50%',
              transform: `rotate(${ang}deg)`,
              background: `linear-gradient(90deg, ${light.color ?? 'rgba(255,200,140,0.5)'} 0%, rgba(255,200,140,0) 70%)`,
              filter: 'blur(18px)',
              opacity: 0.35 + 0.25 * Math.sin(frame / 25 + i * 1.7),
            }}
          />
        );
      })}
    </AbsoluteFill>
  );
};

const Motes: React.FC<{light: Light}> = ({light}) => {
  const frame = useCurrentFrame();
  return (
    <>
      {[...Array(55)].map((_, i) => {
        const near = random(`mz${i}`) > 0.8;
        const size = near ? 10 + random(`ms${i}`) * 12 : 3 + random(`ms${i}`) * 4;
        return (
          <div
            key={i}
            style={{
              position: 'absolute',
              left: ((random(`mx${i}`) * 1200 + frame * (near ? 1.4 : 0.35) + Math.sin(frame / (40 + i) + i) * 30) % 1200) - 60,
              top: random(`my${i}`) * 1500 + 200 + Math.cos(frame / (50 + i) + i) * 40 - frame * 0.15,
              width: size,
              height: size,
              ...(PIXEL
                ? {width: near ? PX * 2 : PX, height: near ? PX * 2 : PX, background: '#ffe3b8', left: snap(((random(`mx${i}`) * 1200 + frame * (near ? 1.4 : 0.35)) % 1200) - 60), top: snap(random(`my${i}`) * 1500 + 200 - frame * 0.15)}
                : {borderRadius: '50%', background: light.color ?? '#ffe3b8', filter: near ? 'blur(5px)' : 'blur(0.6px)', boxShadow: '0 0 8px #fff3d8'}),
              opacity: (near ? 0.18 : 0.3) + 0.3 * Math.abs(Math.sin(frame / 30 + i)),
            }}
          />
        );
      })}
    </>
  );
};

const GroundFog: React.FC<{y: number}> = ({y}) => {
  const frame = useCurrentFrame();
  return (
    <>
      {[0, 1, 2, 3].map((i) => (
        <div
          key={i}
          style={{
            position: 'absolute',
            left: ((frame * (0.5 + i * 0.25) + i * 520) % 2400) - 1100,
            top: y - 220 + i * 60,
            width: 1500,
            height: 360,
            borderRadius: '50%',
            background: 'radial-gradient(ellipse, rgba(210,220,255,0.32) 0%, rgba(210,220,255,0) 70%)',
            filter: 'blur(24px)',
          }}
        />
      ))}
    </>
  );
};

const Grain: React.FC = () => {
  const frame = useCurrentFrame();
  return (
    <svg width={1080} height={1920} style={{position: 'absolute', inset: 0, opacity: 0.11, mixBlendMode: 'overlay', pointerEvents: 'none'}}>
      <filter id={`grain${frame % 6}`}>
        <feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="2" seed={frame % 6} />
        <feColorMatrix values="0 0 0 0 0.5  0 0 0 0 0.5  0 0 0 0 0.5  0 0 0 1.4 -0.2" />
      </filter>
      <rect width="100%" height="100%" filter={`url(#grain${frame % 6})`} />
    </svg>
  );
};

// ---------------------------------------------------------------- 场景
type Look = {who?: string; part?: string; x?: number; y?: number; s: number; at?: [number, number]; r?: number};
type CamKey = {cue?: string; t?: number; to?: number[]; look?: Look; cut?: boolean; dur?: number};
type Beat = {cue: string; fx: string; who?: string; part?: string; x?: number; y?: number; text?: string; size?: number; color?: string; rot?: number; dur?: number; power?: number};
const O: [number, number] = [540, 1190.4]; // 图层变换原点（50% 62%）

export const PuppetScene: React.FC<{scene: SceneData}> = ({scene}) => {
  const frame = useCurrentFrame();
  const idx = TIMELINE.scenes.indexOf(scene as (typeof TIMELINE.scenes)[number]);
  const gf = frame + (SCENE_STARTS[idx] ?? 0);
  const d = scene.data;
  const dur = scene.durationInFrames;
  const ground: number = d.ground ?? 1330;
  const person: number = d.person ?? 560; // 这个镜头里成年人站在地面线上的身高（像素）
  const light: Light = d.light ?? {x: 980, y: 520};
  const fx = (d.fx ?? []) as string[];
  const actors = (d.actors ?? []) as (Actor & {silhouette?: boolean})[];
  const whoState = (who: string) => {
    const ac = actors.find((q) => q.who === who);
    return ac ? actorState(scene, ac, frame, ground, person) : null;
  };
  const kAt = (k: {cue?: string; t?: number}) => (k.cue ? cueFrame(scene, k.cue, 0) : Math.round((k.t ?? 0) * 30));

  // ---------- 镜头：基础运动 → 剧情镜头（可硬切、可锁定人物部位按构图摆放、可倾斜）→ 重音 → 手持
  const cam = (d.camera ?? {from: [1.1, 40, 0], to: [1.0, -40, 0]}) as {from: number[]; to: number[]};
  // 像素风：镜头不做慢推慢移（4px 网格上只能一格格跳、缩放会让像素闪），整段固定，剧情镜头改为硬切
  const t = PIXEL ? 0 : interpolate(frame, [0, dur], [0, 1], {...clamp, easing: ease});
  let sc = cam.from[0] + (cam.to[0] - cam.from[0]) * t;
  let cx = cam.from[1] + (cam.to[1] - cam.from[1]) * t;
  let cy = cam.from[2] + (cam.to[2] - cam.from[2]) * t;
  let cr = 0;
  const keys = ((d.cam ?? []) as CamKey[]).map((k) => ({...k, at: kAt(k)})).sort((p, q) => p.at - q.at);
  for (const k of keys) {
    if (frame < k.at) break;
    let target: number[];
    if (k.look) {
      const L = k.look;
      const st = L.who ? whoState(L.who) : null;
      const P = st ? partPos(st, L.part ?? 'body') : [L.x ?? 540, L.y ?? 1000];
      const A = L.at ?? [540, 900];
      const r = ((L.r ?? 0) * Math.PI) / 180;
      const vx = P[0] - O[0];
      const vy = P[1] - O[1];
      target = [L.s, A[0] - O[0] - L.s * (vx * Math.cos(r) - vy * Math.sin(r)), A[1] - O[1] - L.s * (vx * Math.sin(r) + vy * Math.cos(r)), L.r ?? 0];
    } else {
      target = [...(k.to ?? [sc, cx, cy]), k.to?.[3] ?? cr];
    }
    const p = k.cut || PIXEL ? 1 : interpolate(frame, [k.at, k.at + (k.dur ?? 18)], [0, 1], {...clamp, easing: ease});
    sc += (target[0] - sc) * p;
    cx += (target[1] - cx) * p;
    cy += (target[2] - cy) * p;
    cr += (target[3] - cr) * p;
  }
  const beats = ((d.beats ?? []) as Beat[]).map((b) => ({...b, at: cueFrame(scene, b.cue, 0)}));
  const hitsAt = [...((d.hits ?? []) as string[]), ...((d.slashes ?? []) as string[])].map((c) => cueFrame(scene, c, 0));
  let hitK = 0;
  let shake = 0;
  for (const a of hitsAt) {
    const k = frame - a;
    if (k >= 0 && k < 40) {
      hitK = Math.max(hitK, Math.exp(-k / 9));
      if (k < 12) shake += Math.sin(k * 2.4) * (12 - k) * 1.8;
    }
  }
  // 心跳：镜头随心跳一胀一缩，四周泛红
  const pulse = d.pulse ? heartK(frame, cueFrame(scene, d.pulse.from, 0), cueFrame(scene, d.pulse.to, dur)) : 0;
  // 像素风不加手持晃动和鼓点缩放：对齐 4px 网格后会变成整格跳动，人物看起来在抖
  sc *= 1 + hitK * 0.07 + (PIXEL ? 0 : beatPulse(gf) * 0.006) + pulse * 0.025;
  cx += (PIXEL ? 0 : noise(frame, 1.3) * 5) + shake;
  cy += PIXEL ? 0 : noise(frame, 4.1) * 3.5;
  if (PIXEL) {
    cx = snap(cx);
    cy = snap(cy);
    cr = 0; // 像素画旋转会走样：不做荷兰角
  }
  const rot = PIXEL ? 0 : cr + noise(frame, 7.7) * 0.12;
  /** 深度 z 的图层变换：越近的层随镜头移动、缩放得越多 */
  const at = (z: number): React.CSSProperties => ({
    transform: `translate(${cx * z}px, ${cy * z}px) scale(${1 + (sc - 1) * z}) rotate(${rot * z}deg)`,
    transformOrigin: '50% 62%',
  });
  /** 世界坐标 → 屏幕坐标（人物所在的 z=1 层） */
  const toScreen = (P: [number, number]): [number, number] => {
    const r = (rot * Math.PI) / 180;
    const vx = P[0] - O[0];
    const vy = P[1] - O[1];
    return [O[0] + cx + sc * (vx * Math.cos(r) - vy * Math.sin(r)), O[1] + cy + sc * (vx * Math.sin(r) + vy * Math.cos(r))];
  };
  const beatPos = (b: Beat): [number, number] => {
    if (b.who) {
      const st = whoState(b.who);
      if (st) return toScreen(partPos(st, b.part ?? 'body'));
    }
    return [b.x ?? 540, b.y ?? 900];
  };

  // 背景三层（同一张图按深度遮罩切开）
  const [fs, fx0, fy0] = (d.frame ?? [1, 0, 0]) as number[];
  const bgStyle: React.CSSProperties = {position: 'absolute', left: (1080 - 1080 * fs) / 2 + fx0, top: fy0, width: 1080 * fs, height: 1890 * fs};
  const masked = (suffix: string, z: number) => {
    const m = `url(${src(d.bg.replace('.png', `${suffix}.png`))})`;
    return (
      <AbsoluteFill style={at(z)}>
        <div style={{...bgStyle, WebkitMaskImage: m, maskImage: m, WebkitMaskSize: '100% 100%', maskSize: '100% 100%'}}>
          <Img src={src(d.bg)} style={{width: '100%', height: '100%', ...PXR}} />
        </div>
      </AbsoluteFill>
    );
  };
  const sprites = (d.sprites ?? []) as Sprite[];
  const back = sprites.filter((q) => q.z <= 1).sort((p, q) => p.z - q.z);
  const front = sprites.filter((q) => q.z > 1).sort((p, q) => p.z - q.z);
  // 人物按深度分层：默认 1；>1 的是镜头前的大剪影
  const actorLayers = [...new Set(actors.map((q) => q.z ?? 1))].sort((p, q) => p - q);
  const grade = (d.grade ?? {color: '#ff9a50', amount: 0.14}) as {color: string; amount?: number; bright?: number; sat?: number};
  let dim: number = d.dimFrom ?? 0;
  for (const l of (d.dim ?? []) as {cue: string; to: number; dur?: number}[]) dim += (l.to - dim) * prog(frame, cueFrame(scene, l.cue, 0), l.dur ?? 24);
  const flick = fx.includes('flicker') && random(`fl${Math.floor(frame / 3)}`) < 0.08 ? 0.25 : 0;
  const tint = `brightness(${grade.bright ?? 1}) saturate(${grade.sat ?? 1})`;
  const slashes = ((d.slashes ?? []) as string[]).map((c) => cueFrame(scene, c, 0));
  const splitAt = d.split ? cueFrame(scene, d.split, 999) : 999999;
  const sp = prog(frame, splitAt, 50);
  // 整个画面的滤镜：冲击帧（黑白反相）、色散、褪色
  let stageFilter = '';
  let rgb = 0;
  let redFlash = 0;
  for (const b of beats) {
    const k = frame - b.at;
    if (k < 0) continue;
    if (b.fx === 'impact' && k < 3) stageFilter += k < 1 ? ' grayscale(1) contrast(4) invert(1)' : ' grayscale(1) contrast(2.2)';
    if (b.fx === 'rgb' && k < 18) rgb = Math.max(rgb, (b.power ?? 1) * 22 * Math.exp(-k / 5));
    if (b.fx === 'redflash' && k < 20) redFlash = Math.max(redFlash, Math.exp(-k / 5));
  }
  const mono = d.mono ? prog(frame, cueFrame(scene, d.mono.from, 999), 20) * (d.mono.to ? 1 - prog(frame, cueFrame(scene, d.mono.to, 999), 30) : 1) : 0;
  if (mono > 0) stageFilter += ` saturate(${1 - mono * 0.85}) contrast(${1 + mono * 0.15})`;
  if (rgb > 0.5) stageFilter += ' url(#rgbsplit)';
  return (
    <>
      {((d.sfx ?? []) as {cue: string; name: string; volume?: number}[]).map((q, i) => (
        <Sfx key={i} at={cueFrame(scene, q.cue, 0)} name={q.name} volume={q.volume ?? 0.6} />
      ))}
      <RgbDefs d={rgb} />
      <AbsoluteFill style={{overflow: 'hidden', background: '#07080d', filter: stageFilter.trim() || undefined}}>
        <AbsoluteFill style={{filter: tint}}>
          {/* 远景：轻微虚化 */}
          <AbsoluteFill style={at(0.45)}>
            <Img src={src(d.bg)} style={{...bgStyle, filter: PIXEL ? undefined : 'blur(1.2px) saturate(0.9)', ...PXR}} />
          </AbsoluteFill>
          {masked('_m1', 0.75)}
          {masked('_m2', 1.0)}
          {back.map((q, i) => (
            <AbsoluteFill key={i} style={at(q.z)}>
              <SpriteView scene={scene} s={q} />
            </AbsoluteFill>
          ))}
          {fx.includes('fog') && !PIXEL && (
            <AbsoluteFill style={at(0.9)}>
              <GroundFog y={ground} />
            </AbsoluteFill>
          )}
        </AbsoluteFill>
        {/* 人物（按深度分层） + 前景遮挡物 */}
        {[...actorLayers.map((z) => ({kind: 'actors' as const, z})), ...front.map((q) => ({kind: 'sprite' as const, z: q.z, q}))]
          .sort((p, q) => p.z - q.z)
          .map((L, i) =>
            L.kind === 'actors' ? (
              <AbsoluteFill key={`a${i}`} style={{...at(L.z), filter: L.z > 1.12 ? depthLook(L.z) : undefined}}>
                {/* 地上晕开的一滩暗色（透视压扁） */}
                {L.z === 1 &&
                  beats
                    .filter((b) => b.fx === 'ink')
                    .map((b, j) => {
                      const st = b.who ? whoState(b.who) : null;
                      const x = st ? st.x - st.facing * st.h * 0.45 : b.x ?? 540;
                      const y = st ? st.y : ground;
                      return (
                        <div key={j} style={{position: 'absolute', inset: 0, transformOrigin: `${x}px ${y}px`, transform: 'scaleY(0.28)'}}>
                          <Ink at={b.at} x={x} y={y} dur={b.dur} r={b.size ?? 560} color="#1a0306" />
                        </div>
                      );
                    })}
                {actors
                  .filter((ac) => (ac.z ?? 1) === L.z)
                  .map((ac, j) => (
                    <ActorView key={j} scene={scene} ac={ac} ground={ground} person={person} light={light} tint={tint} />
                  ))}
              </AbsoluteFill>
            ) : (
              <AbsoluteFill key={`s${i}`} style={at(L.z)}>
                <SpriteView scene={scene} s={L.q} />
              </AbsoluteFill>
            ),
          )}
        {/* 氛围 */}
        {fx.includes('rays') && !PIXEL && <Rays light={light} strength={0.85 * (1 - dim)} />}
        {fx.includes('dust') && <Motes light={light} />}
        <AbsoluteFill style={{background: grade.color, mixBlendMode: 'soft-light', opacity: grade.amount ?? 0.14}} />
        <AbsoluteFill
          style={{background: `radial-gradient(circle at ${light.x}px ${light.y}px, ${light.color ?? 'rgba(255,190,120,0.35)'} 0%, rgba(0,0,0,0) 55%)`, mixBlendMode: 'screen', opacity: 0.6 * (1 - dim)}}
        />
        {sp > 0 && (
          <>
            <AbsoluteFill style={{background: 'linear-gradient(90deg, rgba(8,14,40,0.85) 0%, rgba(8,14,40,0.7) 42%, rgba(8,14,40,0) 56%)', opacity: sp}} />
            <AbsoluteFill style={{background: 'linear-gradient(90deg, rgba(255,246,225,0) 44%, rgba(255,236,205,0.22) 70%, rgba(255,240,220,0.32) 100%)', mixBlendMode: 'screen', opacity: sp}} />
          </>
        )}
        <AbsoluteFill style={{background: '#000', opacity: Math.min(0.92, dim + flick + hitK * 0.2)}} />
        {/* 红色剪痕 */}
        {slashes.map((s0, i) => {
          const k = frame - s0;
          if (k < 0) return null;
          const draw = Math.min(1, k / 5);
          const fade = k > 50 ? Math.max(0, 1 - (k - 50) / 25) : 1;
          const y0 = 620 + i * 300;
          return (
            <svg key={i} width={1080} height={1920} style={{position: 'absolute', opacity: fade}}>
              <path d={`M -40 ${y0} L ${1120 * draw} ${y0 + 260 * draw}`} stroke="#c0160c" strokeWidth={22 - i * 4} strokeLinecap="round" style={{filter: 'drop-shadow(0 0 14px #ff3a1a)'}} />
            </svg>
          );
        })}
        {!PIXEL && <Grain />}
        <AbsoluteFill style={{boxShadow: 'inset 0 0 260px 60px rgba(0,0,0,0.75)'}} />
        <AbsoluteFill style={{background: 'linear-gradient(180deg, rgba(0,0,0,0.72) 0%, rgba(0,0,0,0) 18%, rgba(0,0,0,0) 66%, rgba(0,0,0,0.42) 78%, rgba(0,0,0,0.72) 100%)'}} />
      </AbsoluteFill>
      {/* 高潮特效 */}
      {pulse > 0 && <AbsoluteFill style={{boxShadow: `inset 0 0 ${240 + pulse * 200}px ${60 + pulse * 120}px rgba(150,0,8,${0.35 + pulse * 0.45})`}} />}
      {redFlash > 0 && <AbsoluteFill style={{background: '#c01010', mixBlendMode: 'multiply', opacity: redFlash * 0.45}} />}
      {beats.map((b, i) => {
        const [x, y] = beatPos(b);
        if (b.fx === 'focus') return <FocusLines key={i} at={b.at} x={x} y={y} dur={b.dur} color={b.color} />;
        if (b.fx === 'shards') return <Shards key={i} at={b.at} x={x} y={y} power={b.power} color={b.color} />;
        if (b.fx === 'slam') return <Slam key={i} at={b.at} text={b.text ?? ''} x={x} y={y} size={b.size} color={b.color} rot={b.rot} dur={b.dur} />;
        if (b.fx === 'glint') return <Glint key={i} at={b.at} x={x} y={y} dur={b.dur} />;
        if (b.fx === 'whisper') return <Whisper key={i} at={b.at} text={b.text ?? ''} x={x} y={y} size={b.size} dur={b.dur} />;
        return null;
      })}
      {/* 证物特写：在物品所在的位置弹出放大框，引线连到物品 */}
      {((d.spots ?? []) as Spot[]).map((q, i) => {
        const a0 = cueFrame(scene, q.cue, 0);
        const a1 = q.until ? Math.max(cueFrame(scene, q.until, dur), a0 + 45) : a0 + (q.dur ?? 75);
        if (frame < a0 || frame > a1) return null;
        const [sx, sy] = toScreen([q.x, q.y]);
        return <SpotView key={i} k={frame - a0} left={a1 - frame} sx={sx} sy={sy} img={src(q.img)} label={q.label} side={q.side ?? (sx > 540 ? -1 : 1)} />;
      })}
      {/* 红圈批注：圈出破绽 */}
      {((d.marks ?? []) as {cue: string; x?: number; y?: number; who?: string; part?: string; r?: number; text?: string}[]).map((q, i) => {
        const a0 = cueFrame(scene, q.cue, 0);
        if (frame < a0) return null;
        const st = q.who ? whoState(q.who) : null;
        const [sx, sy] = st ? toScreen(partPos(st, q.part ?? 'head')) : toScreen([q.x ?? 540, q.y ?? 900]);
        return <MarkView key={i} k={frame - a0} sx={sx} sy={sy} r={q.r ?? 90} text={q.text} />;
      })}
      {/* 人物第一次出场：名牌 + 人物关系（同时出现的几个名牌往上叠，互不遮挡） */}
      {(() => {
        const live = actors
          .map((ac) => {
            if (!ac.intro) return null;
            const a0 = ac.intro.cue ? cueFrame(scene, ac.intro.cue, 0) : Math.max(0, ac.enter ? cueFrame(scene, ac.enter, 0) : 6);
            const len = ac.intro.dur ?? 90;
            const k = frame - a0;
            const st = whoState(ac.who);
            if (k < 0 || k > len || !st) return null;
            const [hx, hy] = toScreen(partPos(st, 'head'));
            return {ac, k, len, hx, hy, hs: st.h * sc, a0};
          })
          .filter(Boolean) as {ac: Actor; k: number; len: number; hx: number; hy: number; hs: number; a0: number}[];
        live.sort((p, q) => p.a0 - q.a0);
        return live.map((t, slot) => <IntroTag key={t.ac.who} k={t.k} left={t.len - t.k} hx={t.hx} hy={t.hy} hs={t.hs} slot={slot} name={t.ac.intro!.name} role={t.ac.intro!.role} />);
      })()}
      {/* 叙事视角：野野口的手记（暖、稿纸）/ 加贺的记录（冷） */}
      {d.mode && <ModeTag mode={d.mode} />}
      {d.vhs && <Vhs />}
      {((d.inserts ?? []) as {cue: string; until: string; img: string; caption?: string}[]).map((q, i) => (
        <Insert key={i} at={cueFrame(scene, q.cue, 0)} until={Math.max(cueFrame(scene, q.until, dur), cueFrame(scene, q.cue, 0) + 75)} img={src(q.img)} caption={q.caption} />
      ))}
      {d.title && (
        <div
          style={{
            position: 'absolute',
            left: 0,
            right: 0,
            top: 560,
            textAlign: 'center',
            fontFamily: DISPLAY,
            fontWeight: 900,
            fontSize: PIXEL ? 144 : 170,
            color: '#f4ede2',
            letterSpacing: 34,
            paddingLeft: 34,
            opacity: prog(frame, cueFrame(scene, d.title.cue, 0.3), 26) * (d.title.out ? 1 - prog(frame, cueFrame(scene, d.title.out, 999), 18) : 1),
            transform: `scale(${1.15 - 0.15 * prog(frame, cueFrame(scene, d.title.cue, 0.3), 40)})`,
            textShadow: '0 0 40px rgba(255,170,90,0.55), 0 6px 30px #000',
          }}
        >
          {d.title.text}
          {d.title.sub && <div style={{fontSize: PIXEL ? 48 : 56, letterSpacing: PIXEL ? 8 : 18, marginTop: 10, color: '#f2d9b0'}}>{d.title.sub}</div>}
        </div>
      )}
    </>
  );
};

// ---------------------------------------------------------------- 像素风叠加元素
type Spot = {cue: string; until?: string; dur?: number; img: string; x: number; y: number; label?: string; side?: 1 | -1};
const PXT = '"Fusion Pixel 12px", "Noto Sans CJK SC", sans-serif';
const stepIn = (k: number, n = 6) => Math.min(1, Math.floor(k / 2) / (n / 2)); // 分档出现（像素风不做平滑缩放）

/** 证物特写：放大框（白边黑框），引线连到物品，下方小字说明 */
const SpotView: React.FC<{k: number; left: number; sx: number; sy: number; img: string; label?: string; side: 1 | -1}> = ({k, left, sx, sy, img, label, side}) => {
  const p = stepIn(k) * (left < 6 ? Math.max(0, left / 6) : 1);
  if (p <= 0) return null;
  const S = 360;
  const bx = snap(Math.max(40, Math.min(1080 - S - 40, sx + side * 120 - (side < 0 ? S : 0))));
  const by = snap(Math.max(420, Math.min(780, sy - S - 80))); // 放在画面上半部，不挡字幕和人物脚下
  const cx = bx + S / 2;
  const cy = by + S;
  return (
    <AbsoluteFill>
      <svg width={1080} height={1920} style={{position: 'absolute', inset: 0}}>
        <line x1={sx} y1={sy} x2={cx} y2={cy} stroke="#fff" strokeWidth={PX} strokeDasharray={`${PX * 2} ${PX * 2}`} opacity={p} />
        <rect x={sx - PX * 3} y={sy - PX * 3} width={PX * 6} height={PX * 6} fill="none" stroke="#fff" strokeWidth={PX} opacity={p} />
      </svg>
      <div style={{position: 'absolute', left: bx, top: by, width: S, height: S, transform: `scale(${p})`, transformOrigin: '50% 100%', background: '#141018', border: `${PX * 2}px solid #f2ece0`, boxShadow: `0 0 0 ${PX}px #000, ${PX * 2}px ${PX * 2}px 0 ${PX}px #000`}}>
        <Img src={img} style={{position: 'absolute', inset: PX * 4, width: S - PX * 12, height: S - PX * 12, objectFit: 'contain', imageRendering: 'pixelated'}} />
      </div>
      {label && p >= 1 && (
        <div style={{position: 'absolute', left: bx - 40, width: S + 80, top: by + S + PX * 4, textAlign: 'center', fontFamily: PXT, fontSize: 36, color: '#ffe9a8', textShadow: PIXEL_SHADOW}}>{label}</div>
      )}
    </AbsoluteFill>
  );
};

const PIXEL_SHADOW = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]].map(([x, y]) => `${x * PX}px ${y * PX}px 0 #000`).join(', ');

/** 红圈批注：方块像素圆，一笔画出来，旁边写字 */
const MarkView: React.FC<{k: number; sx: number; sy: number; r: number; text?: string}> = ({k, sx, sy, r, text}) => {
  const draw = Math.min(1, k / 10);
  const pts: [number, number][] = [];
  const n = Math.floor(48 * draw);
  for (let i = 0; i <= n; i++) {
    const a = -Math.PI / 2 + (i / 48) * Math.PI * 2.1;
    pts.push([snap(sx + Math.cos(a) * r * 1.15), snap(sy + Math.sin(a) * r)]);
  }
  return (
    <AbsoluteFill>
      {pts.map(([x, y], i) => (
        <div key={i} style={{position: 'absolute', left: x - PX * 1.5, top: y - PX * 1.5, width: PX * 3, height: PX * 3, background: '#e0281c'}} />
      ))}
      {text && draw >= 1 && <div style={{position: 'absolute', left: snap(sx - 300), width: 600, top: snap(sy + r + 16), textAlign: 'center', fontFamily: PXT, fontSize: 40, color: '#ff5040', textShadow: PIXEL_SHADOW}}>{text}</div>}
    </AbsoluteFill>
  );
};

/** 人物名牌：默认放在头顶上方（留出空隙，不挡人）；头顶放不下才放到身体旁边。slot = 同时出现的第几个，往上叠 */
const IntroTag: React.FC<{k: number; left: number; hx: number; hy: number; hs: number; slot: number; name: string; role: string}> = ({k, left, hx, hy, hs, slot, name, role}) => {
  const on = k >= 2 && left > 2;
  if (!on) return null;
  const typed = Math.min(role.length, Math.floor((k - 2) / 1.5));
  const W = Math.max(name.length * 62, role.length * 35) + 80;
  const BH = 150;
  const headTop = hy - hs * 0.13;
  let by = headTop - 40 - BH - slot * (BH + 20);
  let bx = Math.max(30, Math.min(1080 - W - 30, hx - W / 2));
  if (by < 400) {
    // 头顶放不下：放身体旁边空间大的一侧
    const half = hs * 0.24 + 24;
    bx = 1080 - (hx + half) >= hx - half ? Math.min(1080 - W - 30, hx + half) : Math.max(30, hx - half - W);
    by = Math.max(400, hy - BH / 2 + slot * (BH + 20));
  }
  bx = snap(bx);
  by = snap(by);
  const above = by + BH <= headTop;
  const lx = above ? Math.min(Math.max(hx, bx + 16), bx + W - 16) : bx < hx ? bx + W : bx;
  const ly = above ? by + BH + 8 : by + BH / 2;
  return (
    <AbsoluteFill>
      <svg width={1080} height={1920} style={{position: 'absolute', inset: 0}}>
        <line x1={lx} y1={ly} x2={hx} y2={above ? headTop - 8 : hy} stroke="#fff" strokeWidth={PX} />
      </svg>
      <div style={{position: 'absolute', left: bx, top: by, width: W, padding: '12px 24px', background: 'rgba(12,10,18,0.92)', border: `${PX}px solid #f2ece0`, boxShadow: `${PX * 2}px ${PX * 2}px 0 #000`, fontFamily: PXT}}>
        <div style={{fontSize: 60, color: '#ffe9a8', lineHeight: 1.2, whiteSpace: 'nowrap'}}>{name}</div>
        <div style={{fontSize: 34, color: '#e8e2d6', lineHeight: 1.4, marginTop: 6, whiteSpace: 'nowrap'}}>{role.slice(0, typed)}</div>
      </div>
    </AbsoluteFill>
  );
};

/** 叙事视角标签与调色：note = 野野口的手记（暖色稿纸），record = 加贺的记录（冷色） */
const ModeTag: React.FC<{mode: 'note' | 'record'}> = ({mode}) => {
  const note = mode === 'note';
  return (
    <AbsoluteFill style={{pointerEvents: 'none'}}>
      <AbsoluteFill style={{background: note ? '#ffb060' : '#4070c0', mixBlendMode: 'soft-light', opacity: note ? 0.35 : 0.3}} />
      {note && <AbsoluteFill style={{boxShadow: `inset 0 0 0 ${PX * 6}px rgba(236,216,170,0.55), inset 0 0 0 ${PX * 7}px rgba(60,40,20,0.8)`}} />}
      <div style={{position: 'absolute', left: 48, top: 330, padding: '8px 20px', fontFamily: PXT, fontSize: 36, color: note ? '#3a2814' : '#e8f0ff', background: note ? '#ecd8aa' : '#1c2a48', border: `${PX}px solid ${note ? '#3a2814' : '#8aa8e0'}`}}>
        {note ? '✎ 野野口写的经过（他的说法）' : '■ 警方调查'}
      </div>
    </AbsoluteFill>
  );
};

/** 录像带画面：扫描线、横向抖动条、REC 字样 */
const Vhs: React.FC = () => {
  const f = useCurrentFrame();
  const band = (f * 13) % 1920;
  return (
    <AbsoluteFill style={{pointerEvents: 'none'}}>
      <AbsoluteFill style={{backgroundImage: `repeating-linear-gradient(0deg, rgba(0,0,0,0.25) 0px, rgba(0,0,0,0.25) ${PX}px, transparent ${PX}px, transparent ${PX * 2}px)`}} />
      <div style={{position: 'absolute', left: 0, right: 0, top: snap(band), height: PX * 6, background: 'rgba(255,255,255,0.12)'}} />
      <div style={{position: 'absolute', left: 60, top: 340, fontFamily: PXT, fontSize: 48, color: '#ff4030', opacity: Math.floor(f / 15) % 2 ? 1 : 0.2}}>● REC</div>
      <div style={{position: 'absolute', right: 60, top: 340, fontFamily: PXT, fontSize: 40, color: '#f0f0f0'}}>PLAY ▶</div>
    </AbsoluteFill>
  );
};
