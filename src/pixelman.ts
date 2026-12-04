import type {Body, Limb} from './mesh';

/**
 * 代码画像素人物（侧面朝右）：按姿势参数在原生分辨率上逐像素画出来，每个部件单独描 1px 深色边再叠起来。
 * 姿势参数和 acting.ts 一样（正值 = 往前；bend = 肘/膝弯曲），所以 poseBody / walkBody 可以直接用。
 * 尺寸以成年人身高 100 像素为基准，按 spec.height 缩放。
 */

export type Hair = 'short' | 'messy' | 'long' | 'bob' | 'bald' | 'bun' | 'slick' | 'ponytail';
export type Bottom = 'shorts' | 'trousers' | 'skirt' | 'dress' | 'longskirt';
export type PixelSpec = {
  height: number; // 相对成年人（1 = 100 像素）
  skin: string;
  hair: string;
  hairStyle: Hair;
  top: string; // 上衣
  sleeve?: string; // 袖子（默认同上衣）
  bottom: string; // 裤/裙
  bottomType: Bottom;
  socks?: string; // 袜子（短裤、裙子露腿时）
  shoes: string;
  coat?: string; // 长外套（盖到膝盖）
  glasses?: boolean;
  hat?: string; // 帽子颜色
  collar?: string; // 领口/衬衫
  tie?: string; // 领带
  build?: number; // 胖瘦（1 = 正常）
  face?: keyof typeof FACES; // 脸型
};

type RGB = [number, number, number];

/** 脸型：long 脸长、jaw 下颌宽方、chin 下巴前突、nose 鼻子大小、brow 眉毛粗细 */
export const FACES = {
  oval: {long: 1.0, jaw: 0, chin: 0, nose: 0.3, brow: 1},
  thin: {long: 1.1, jaw: -0.6, chin: 0.6, nose: 0.5, brow: 0.8},
  square: {long: 1.02, jaw: 1, chin: 0.3, nose: 0.8, brow: 1.3},
  long: {long: 1.16, jaw: 0.6, chin: 0.5, nose: 0.7, brow: 1.4},
  round: {long: 0.92, jaw: 0.3, chin: -0.3, nose: 0.2, brow: 1},
  soft: {long: 0.98, jaw: -0.3, chin: 0, nose: 0, brow: 0.7},
  sharp: {long: 1.08, jaw: -0.5, chin: 0.8, nose: 0.4, brow: 0.8},
  heavy: {long: 1.0, jaw: 1.4, chin: 0.2, nose: 0.9, brow: 1.6},
};
const hex = (h: string): RGB => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
const shade = (c: RGB, k: number): RGB => [Math.round(c[0] * k), Math.round(c[1] * k), Math.round(c[2] * k)];
const rad = (d: number) => (d * Math.PI) / 180;
const dirOf = (a: number): [number, number] => [Math.sin(rad(a)), Math.cos(rad(a))]; // 0 = 向下，正 = 向前（右）

/** 一层像素（每个部件一层，描边后按顺序叠） */
class Layer {
  w: number;
  h: number;
  px: (RGB | null)[];
  constructor(w: number, h: number) {
    this.w = w;
    this.h = h;
    this.px = new Array(w * h).fill(null);
  }
  set(x: number, y: number, c: RGB) {
    x = Math.round(x);
    y = Math.round(y);
    if (x >= 0 && y >= 0 && x < this.w && y < this.h) this.px[y * this.w + x] = c;
  }
  get(x: number, y: number) {
    return x >= 0 && y >= 0 && x < this.w && y < this.h ? this.px[y * this.w + x] : null;
  }
  disk(cx: number, cy: number, r: number, c: RGB) {
    for (let y = Math.floor(cy - r); y <= Math.ceil(cy + r); y++)
      for (let x = Math.floor(cx - r); x <= Math.ceil(cx + r); x++) if ((x - cx) ** 2 + (y - cy) ** 2 <= r * r + 0.3) this.set(x, y, c);
  }
  /** 粗线段（圆头），r0→r1 渐变粗细；color 可以按 t（0~1）取 */
  seg(a: [number, number], b: [number, number], r0: number, r1: number, color: (t: number) => RGB) {
    const n = Math.max(2, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) * 2));
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      this.disk(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, r0 + (r1 - r0) * t, color(t));
    }
  }
  poly(pts: [number, number][], c: RGB) {
    const ys = pts.map((p) => p[1]);
    for (let y = Math.floor(Math.min(...ys)); y <= Math.ceil(Math.max(...ys)); y++) {
      const xs: number[] = [];
      for (let i = 0; i < pts.length; i++) {
        const [x1, y1] = pts[i];
        const [x2, y2] = pts[(i + 1) % pts.length];
        if ((y1 <= y + 0.5 && y2 > y + 0.5) || (y2 <= y + 0.5 && y1 > y + 0.5)) xs.push(x1 + ((y + 0.5 - y1) / (y2 - y1)) * (x2 - x1));
      }
      xs.sort((p, q) => p - q);
      for (let k = 0; k + 1 < xs.length; k += 2) for (let x = Math.round(xs[k]); x <= Math.round(xs[k + 1]); x++) this.set(x, y, c);
    }
  }
  /** 背光一侧（左边缘往里 1 像素）压暗，做出体积 */
  shadeLeft(k = 0.78) {
    const out = this.px.slice();
    for (let y = 0; y < this.h; y++)
      for (let x = 0; x < this.w; x++) {
        const c = this.get(x, y);
        if (c && !this.get(x - 1, y)) out[y * this.w + x] = shade(c, k);
      }
    this.px = out;
  }
  /** 受光一侧（右边缘）提亮 */
  lightRight(k = 1.18) {
    const out = this.px.slice();
    for (let y = 0; y < this.h; y++)
      for (let x = 0; x < this.w; x++) {
        const c = this.get(x, y);
        if (c && !this.get(x + 1, y)) out[y * this.w + x] = [Math.min(255, c[0] * k + 12), Math.min(255, c[1] * k + 12), Math.min(255, c[2] * k + 12)] as RGB;
      }
    this.px = out;
  }
  /** 1px 深色描边 */
  outline(c: RGB) {
    const out = this.px.slice();
    for (let y = 0; y < this.h; y++)
      for (let x = 0; x < this.w; x++) {
        if (this.get(x, y)) continue;
        if (this.get(x + 1, y) || this.get(x - 1, y) || this.get(x, y + 1) || this.get(x, y - 1)) out[y * this.w + x] = c;
      }
    this.px = out;
  }
}

/**
 * 画一帧：返回原生分辨率的 RGBA 像素（宽 w、高 h），脚底锚点在 (ax, ay)。
 * body：poseBody / walkBody 的结果；lift：身体上下起伏（像素）。
 */
export const drawPixelPerson = (spec: PixelSpec, body: Body, lift = 0, chair = false) => {
  const S = spec.height; // 比例
  const W = Math.ceil(110 * S);
  const H = Math.ceil(130 * S);
  const ax = W / 2;
  const ay = H - 6 * S;
  const B = spec.build ?? 1;
  const skin = hex(spec.skin);
  const hair = hex(spec.hair);
  const top = hex(spec.top);
  const sleeve = hex(spec.sleeve ?? spec.top);
  const bottom = hex(spec.bottom);
  const socks = spec.socks ? hex(spec.socks) : skin;
  const shoes = hex(spec.shoes);
  const coat = spec.coat ? hex(spec.coat) : null;
  const ink: RGB = [22, 18, 26];
  // 比例（成年人 100 像素）
  const thigh = 20 * S;
  const shin = 20 * S;
  const torso = 28 * S;
  const upper = 15 * S;
  const fore = 14 * S;
  const headR = 7.6 * S * (S < 0.9 ? 1.12 : 1);
  const legR = 4.3 * S * B;
  const armR = 3.3 * S * B;
  // 胯部高度：按两条腿的姿势算，让较低的那只脚正好踩在地上（坐下时由椅子托住）
  const legDrop = (L?: Limb) => thigh * Math.cos(rad(L?.swing ?? 0)) + shin * Math.cos(rad((L?.swing ?? 0) - (L?.bend ?? 0)));
  const drop = Math.max(legDrop(body.leg_near), legDrop(body.leg_far));
  const hip: [number, number] = [ax, ay - drop - 1.5 * S - lift];
  const lean = (body.lean ?? 0) + (body.chest ?? 0) * 0.6;
  const [ldx, ldy] = dirOf(180 - lean); // 躯干朝上
  const neck: [number, number] = [hip[0] + ldx * torso, hip[1] + ldy * torso];
  const chest: [number, number] = [hip[0] + ldx * torso * 0.55, hip[1] + ldy * torso * 0.55];
  const shoulder: [number, number] = [neck[0] - 0.5 * S, neck[1] + 3 * S];
  const ha = (body.head ?? 0) + lean;
  const [hdx, hdy] = dirOf(180 - ha);
  const headC: [number, number] = [neck[0] + hdx * (headR + 1.5 * S) + 0.6 * S, neck[1] + hdy * (headR + 1.5 * S)];

  const limb = (L: Limb | undefined, root: [number, number], l1: number, l2: number, leg: boolean): [[number, number], [number, number], number, number] => {
    const sw = L?.swing ?? 0;
    const bd = L?.bend ?? 0;
    const a1 = sw;
    const a2 = leg ? sw - bd : sw + bd;
    const [x1, y1] = dirOf(a1);
    const [x2, y2] = dirOf(a2);
    const j: [number, number] = [root[0] + x1 * l1, root[1] + y1 * l1];
    const e: [number, number] = [j[0] + x2 * l2, j[1] + y2 * l2];
    return [j, e, a1, a2];
  };

  const bare = spec.bottomType === 'shorts' || spec.bottomType === 'skirt' || spec.bottomType === 'dress';
  const drawLeg = (L: Limb | undefined, far: boolean) => {
    const k = far ? 0.72 : 1;
    const ly = new Layer(W, H);
    const root: [number, number] = [hip[0] + (far ? -1 : 1) * 0.6 * S, hip[1]];
    const [knee, ankle, , a2] = limb(L, root, thigh, shin, true);
    const cover = spec.bottomType === 'shorts' ? 0.55 : spec.bottomType === 'skirt' || spec.bottomType === 'dress' ? 0.2 : 2;
    const legCol = (t: number, part: 0 | 1): RGB => {
      const tt = part === 0 ? t * 0.5 : 0.5 + t * 0.5; // 整条腿上的位置
      if (!bare) return shade(bottom, k);
      if (tt < cover * 0.5) return shade(bottom, k);
      if (tt > 0.86) return shade(socks, k);
      return shade(skin, k);
    };
    ly.seg(root, knee, legR * 1.15, legR, (t) => legCol(t, 0));
    ly.seg(knee, ankle, legR, legR * 0.8, (t) => legCol(t, 1));
    // 鞋：沿脚底方向往前伸
    const f = dirOf(a2 + 90);
    const toe: [number, number] = [ankle[0] + Math.abs(f[0]) * 6 * S + 1 * S, ankle[1] + 1.4 * S];
    ly.seg([ankle[0] - 1.5 * S, ankle[1] + 1 * S], toe, legR * 0.95, legR * 0.8, () => shade(shoes, k));
    ly.shadeLeft();
    ly.lightRight();
    ly.outline(ink);
    return ly;
  };
  const drawArm = (L: Limb | undefined, far: boolean) => {
    const k = far ? 0.72 : 1;
    const ly = new Layer(W, H);
    const [elbow, wrist] = limb(L, shoulder, upper, fore, false);
    const sl = coat ? shade(coat, k) : shade(sleeve, k);
    ly.seg(shoulder, elbow, armR * 1.15, armR, () => sl);
    ly.seg(elbow, wrist, armR, armR * 0.85, (t) => (t > 0.82 ? shade(sl, 0.8) : sl));
    const [dx, dy] = [wrist[0] - elbow[0], wrist[1] - elbow[1]];
    const n = Math.hypot(dx, dy) || 1;
    ly.disk(wrist[0] + (dx / n) * 1.6 * S, wrist[1] + (dy / n) * 1.6 * S, armR * 0.95, shade(skin, k));
    ly.shadeLeft();
    ly.lightRight();
    ly.outline(ink);
    return {ly, hand: [wrist[0] + (dx / n) * 2 * S, wrist[1] + (dy / n) * 2 * S] as [number, number], ang: Math.atan2(dy, dx)};
  };
  const drawTorso = () => {
    const ly = new Layer(W, H);
    const tw = 6.6 * S * B;
    const [px, py] = [-ldy, ldx]; // 躯干的法线
    const P = (c: [number, number], o: number): [number, number] => [c[0] + px * o, c[1] + py * o];
    // 上衣
    ly.poly([P(neck, -tw * 0.9), P(neck, tw * 0.8), P(hip, tw * 0.95), P(hip, -tw * 1.05)], top);
    // 下装（腰部到胯）
    const waist: [number, number] = [hip[0] + ldx * torso * 0.18, hip[1] + ldy * torso * 0.18];
    ly.poly([P(waist, -tw * 1.05), P(waist, tw), P([hip[0], hip[1] + 2 * S], tw * 1.05), P([hip[0], hip[1] + 2 * S], -tw * 1.1)], bottom);
    if (spec.bottomType === 'skirt' || spec.bottomType === 'dress' || spec.bottomType === 'longskirt') {
      const len = spec.bottomType === 'longskirt' ? 0.85 : 0.5;
      const c = spec.bottomType === 'dress' ? top : bottom;
      const hem = hip[1] + (thigh + shin) * len;
      ly.poly([P(waist, -tw * 1.05), P(waist, tw), [hip[0] + tw * 1.9, hem], [hip[0] - tw * 2.0, hem]], c);
    }
    if (!coat && spec.bottomType !== 'dress') {
      // 上衣下摆一道深色罗纹
      const h1: [number, number] = [hip[0] + ldx * torso * 0.2, hip[1] + ldy * torso * 0.2];
      const h2: [number, number] = [hip[0] + ldx * torso * 0.1, hip[1] + ldy * torso * 0.1];
      ly.poly([P(h1, -tw * 1.0), P(h1, tw * 0.95), P(h2, tw * 0.97), P(h2, -tw * 1.02)], shade(top, 0.8));
    }
    if (coat) {
      const hem = hip[1] + thigh * 0.95;
      const c2 = coat;
      ly.poly([P(neck, -tw * 1.05), P(neck, tw * 0.95), [hip[0] + tw * 1.45, hem], [hip[0] - tw * 1.6, hem]], c2);
      // 门襟和纽扣
      for (let t = 0.15; t < 1; t += 0.28) {
        const q = [neck[0] + (hip[0] - neck[0]) * t + tw * 0.8, neck[1] + (hip[1] - neck[1]) * t] as [number, number];
        ly.set(q[0], q[1], shade(c2, 0.6));
      }
      for (let y = Math.round(neck[1] + 2); y < hem; y++) ly.set(neck[0] + tw * 0.55 + ((y - neck[1]) / (hem - neck[1])) * tw * 0.7, y, shade(c2, 0.78));
    }
    if (spec.tie) {
      for (let t = 0.05; t < 0.6; t += 0.04) ly.disk(neck[0] + (hip[0] - neck[0]) * t + tw * 0.62, neck[1] + (hip[1] - neck[1]) * t + 1, 0.7 * S, hex(spec.tie));
    }
    if (spec.collar) ly.poly([P(neck, tw * 0.1), P(neck, tw * 0.8), P([neck[0] - ldx * -3 * S, neck[1] - ldy * -3 * S], tw * 0.4)], hex(spec.collar));
    // 脖子
    ly.seg(neck, [neck[0] + hdx * 2.5 * S, neck[1] + hdy * 2.5 * S], 1.8 * S, 1.8 * S, () => skin);
    ly.shadeLeft();
    ly.lightRight();
    ly.outline(ink);
    return ly;
  };
  const drawHead = () => {
    const ly = new Layer(W, H);
    const [cx, cy] = headC;
    const r = headR;
    const F = {...FACES[spec.face ?? 'oval']};
    const kid = S < 0.9;
    // 侧脸轮廓（u 向前、v 向下，单位 = r）：后脑 → 头顶 → 额头 → 眉骨 → 鼻 → 嘴 → 下巴 → 下颌 → 后颈
    const prof: [number, number][] = [
      [-0.98, 0.05], [-0.95, -0.42], [-0.72, -0.82], [-0.25, -1.02], [0.25, -1.0], [0.62, -0.78],
      [0.8, -0.42], [0.86, -0.22], [0.8, -0.1],
      [0.82 + F.nose * 0.12, 0.08], [0.92 + F.nose * 0.22, 0.22], [0.84, 0.3],
      [0.88, 0.4], [0.83, 0.47], [0.86, 0.56], [0.78, 0.63],
      [0.8 + F.chin * 0.1, 0.78], [0.66 + F.chin * 0.05, 0.9],
      [0.3 + F.jaw * 0.12, 0.86 + F.jaw * 0.04], [-0.1 + F.jaw * 0.12, 0.66 + F.jaw * 0.1], [-0.42, 0.52], [-0.78, 0.36],
    ];
    const kv = kid ? 0.88 : F.long; // 孩子脸短
    const kn = kid ? 0.5 : 1; // 孩子鼻子小
    const pt = ([u, v]: [number, number]): [number, number] => {
      const isNose = v > -0.05 && v < 0.32 && u > 0.8;
      return [cx + (isNose ? 0.8 + (u - 0.8) * kn : u) * r, cy + v * r * kv];
    };
    const outline = prof.map(pt);
    ly.poly(outline, skin);
    // 耳朵
    ly.poly([pt([-0.18, -0.12]), pt([-0.05, -0.1]), pt([-0.02, 0.18]), pt([-0.16, 0.24]), pt([-0.26, 0.08])], shade(skin, 0.86));
    // 头发：在「放大一圈的头型」里，按发型划出区域
    const inPoly = (x: number, y: number, P: [number, number][]) => {
      let ins = false;
      for (let i = 0, j = P.length - 1; i < P.length; j = i++) {
        if (P[i][1] > y !== P[j][1] > y && x < ((P[j][0] - P[i][0]) * (y - P[i][1])) / (P[j][1] - P[i][1]) + P[i][0]) ins = !ins;
      }
      return ins;
    };
    const grow = (k: number) => prof.map(([u, v]) => pt([u * k, v * k - (k - 1) * 0.15]));
    const shell = grow(1.13);
    const hs = spec.hairStyle;
    const region = (u: number, v: number) => {
      switch (hs) {
        case 'bald':
          return u < -0.25 && v > -0.45 && v < 0.3;
        case 'slick':
          return v < -0.52 + Math.max(0, -u - 0.2) * 0.7 || (u < -0.4 && v < 0.2);
        case 'short':
          return (v < -0.5 && u < 0.66) || (u < -0.32 && v < 0.28);
        case 'messy':
          return (v < -0.38 && u < 0.8) || (u < -0.3 && v < 0.35) || (u > 0.35 && u < 0.85 && v < -0.2 && v > -0.6 && (Math.round(u * 10) % 2 === 0 || v < -0.32));
        case 'bob':
          return (v < -0.42 && u < 0.75) || (u < -0.2 && v < 0.82) || (u > 0.35 && u < 0.78 && v < -0.3);
        case 'long':
          return (v < -0.42 && u < 0.75) || (u < -0.25 && v < 0.6) || (u > 0.35 && u < 0.78 && v < -0.3);
        case 'bun':
        case 'ponytail':
          return v < -0.45 || (u < -0.3 && v < 0.2);
      }
      return false;
    };
    for (let y = Math.floor(cy - r * 1.4); y <= Math.ceil(cy + r * 3); y++)
      for (let x = Math.floor(cx - r * 1.6); x <= Math.ceil(cx + r * 1.3); x++) {
        const u = (x - cx) / r;
        const v = (y - cy) / (r * kv);
        let h = inPoly(x, y, shell) && region(u, v);
        if (hs === 'long' && u > -1.12 && u < -0.3 && v >= 0 && v < 2.5 - Math.max(0, -u - 0.9) * 2) h = true; // 长发垂到背后
        if (hs === 'bob' && u > -1.1 && u < -0.25 && v >= 0 && v < 0.95) h = true;
        if (hs === 'bun' && (u + 0.82) ** 2 + (v + 0.55) ** 2 < 0.13) h = true;
        if (hs === 'ponytail' && u < -0.85 && u > -1.35 && v > -0.4 && v < 1.4) h = true;
        if (hs === 'messy' && v < -0.85 && v > -1.3 && inPoly(x, y, grow(1.28)) && (Math.floor(u * 6) + Math.floor(v * 3)) % 2 === 0) h = true; // 乱发尖
        if (h) ly.set(x, y, ((x * 3 + y * 5) % 9 === 0 ? shade(hair, 1.55) : v < -0.62 && u > -0.4 && u < 0.3 ? shade(hair, 1.3) : hair));
      }
    if (spec.hat) {
      const hc = hex(spec.hat);
      ly.poly(grow(1.14).filter((q, i) => i < 7).concat([pt([0.7, -0.5]), pt([-0.95, -0.3])]), hc);
      ly.poly([pt([0.4, -0.52]), pt([1.25, -0.48]), pt([1.25, -0.38]), pt([0.4, -0.4])], shade(hc, 0.8));
    }
    // 五官
    const [ex, ey] = pt([0.55, -0.16]);
    const eh = Math.max(2, Math.round(S * 1.7));
    const ew = Math.max(1, Math.round(S * 1.0));
    for (let yy = 0; yy < eh; yy++) for (let xx = 0; xx < ew; xx++) ly.set(ex + xx, ey + yy - Math.floor(eh / 2), ink);
    if (S > 1.3) ly.set(ex + ew - 1, ey - Math.floor(eh / 2), [235, 235, 240]);
    const bw = Math.max(2, Math.round(S * (F.brow ?? 1) * 1.6));
    for (let xx = 0; xx < bw; xx++) for (let yy = 0; yy < Math.max(1, Math.round(S * 0.6 * (F.brow ?? 1))); yy++) ly.set(ex - 1 + xx, ey - Math.floor(eh / 2) - Math.max(2, Math.round(S * 1.3)) + yy, shade(hair, 0.75));
    const [mx, my] = pt([0.78, 0.47]);
    for (let xx = 0; xx < Math.max(1, Math.round(S)); xx++) ly.set(mx - xx, my, shade(skin, 0.62));
    const [nx, ny] = pt([0.8, 0.2]);
    ly.set(nx, ny, shade(skin, 0.8));
    if (spec.glasses) {
      const gw = Math.max(3, Math.round(S * 2.6));
      const gh = Math.max(3, Math.round(S * 2.2));
      const gx = ex - Math.round(gw / 3);
      const gy = ey - Math.round(gh / 2) - 1;
      for (let xx = 0; xx <= gw; xx++) {
        ly.set(gx + xx, gy, ink);
        ly.set(gx + xx, gy + gh, ink);
      }
      for (let yy = 0; yy <= gh; yy++) {
        ly.set(gx, gy + yy, ink);
        ly.set(gx + gw, gy + yy, ink);
      }
      const [tx] = pt([-0.12, 0]);
      for (let x = Math.round(tx); x < gx; x++) ly.set(x, gy + 1, ink);
    }
    ly.shadeLeft(0.85);
    ly.lightRight(1.1);
    ly.outline(ink);
    return ly;
  };

  // 叠放：（椅子）远臂、远腿 → 躯干 → 近腿 → 头 → 近臂
  const layers: Layer[] = [];
  if (chair) {
    const ch = new Layer(W, H);
    const wood: RGB = [96, 70, 48];
    const seatY = hip[1] + legR;
    ch.poly([[hip[0] - 7 * S, seatY], [hip[0] + 9 * S, seatY], [hip[0] + 9 * S, seatY + 2.5 * S], [hip[0] - 7 * S, seatY + 2.5 * S]], wood);
    ch.poly([[hip[0] - 8 * S, seatY - 22 * S], [hip[0] - 5.5 * S, seatY - 22 * S], [hip[0] - 5.5 * S, ay], [hip[0] - 8 * S, ay]], shade(wood, 0.85));
    ch.poly([[hip[0] + 6.5 * S, seatY], [hip[0] + 8.5 * S, seatY], [hip[0] + 8.5 * S, ay], [hip[0] + 6.5 * S, ay]], shade(wood, 0.7));
    ch.outline(ink);
    layers.push(ch);
  }
  const farArm = drawArm(body.arm_far, true);
  layers.push(farArm.ly, drawLeg(body.leg_far, true));
  if (spec.bottomType === 'skirt' || spec.bottomType === 'dress' || spec.bottomType === 'longskirt') {
    layers.push(drawLeg(body.leg_near, false), drawTorso());
  } else {
    layers.push(drawTorso(), drawLeg(body.leg_near, false));
  }
  layers.push(drawHead());
  const nearArm = drawArm(body.arm, false);
  layers.push(nearArm.ly);
  const data = new Uint8ClampedArray(W * H * 4);
  for (const ly of layers)
    for (let i = 0; i < W * H; i++) {
      const c = ly.px[i];
      if (c) {
        data[i * 4] = c[0];
        data[i * 4 + 1] = c[1];
        data[i * 4 + 2] = c[2];
        data[i * 4 + 3] = 255;
      }
    }
  return {w: W, h: H, ax, ay, data, hand: nearArm.hand, handAng: nearArm.ang};
};

// ---------------------------------------------------------------- 角色表
export const PIXEL_CAST: Record<string, PixelSpec> = {
  ryoji_kid: {height: 0.82, skin: '#f0c8a8', hair: '#1c1a24', hairStyle: 'messy', top: '#4a4c58', bottom: '#2a3058', bottomType: 'shorts', socks: '#e8e8ea', shoes: '#1e1e24', build: 0.9},
  yukiho_kid: {height: 0.8, skin: '#f4d2b8', hair: '#16141e', hairStyle: 'long', top: '#e6e8ee', bottom: '#e6e8ee', bottomType: 'dress', socks: '#ffffff', shoes: '#1e1e24', build: 0.85},
  yosuke: {height: 1.0, skin: '#e8b898', hair: '#c8c8cc', hairStyle: 'bald', top: '#6a6c74', collar: '#f0f0f0', bottom: '#2a2c38', bottomType: 'trousers', shoes: '#1a1a1e', glasses: true, build: 1.2},
  sasagaki: {height: 1.0, skin: '#e2b490', hair: '#8a8a90', hairStyle: 'short', top: '#e8e8e8', bottom: '#5a5a62', bottomType: 'trousers', shoes: '#2a2018', coat: '#6e5440'},
};
