// The stance layer: the whole-body base pose for each stance of the simulation.
//   free, defend, gkReady  -> locomotion (motion library) plus the ready arms
//   jump                   -> procedural flight (the library has no handball jump shot)
//   dive, down             -> procedural goalkeeper dive, landing on the side, getting up
//   celebrate              -> locomotion plus raised arms; dejected -> the captured clip
// Everything is written in model space (x = left, y = up above the feet origin, z = forward).
import { NB, J, fk } from './rig.js';
import { blendBones } from './clips.js';
import { armTo, handAim, legTo, setTrunk, createPoseBuffer, mixPose } from './pose.js';
import { qeuler, qmul, qcopy, clamp01, smooth, lerp, easeOut, sstep, spring } from './math.js';
import { LIMB } from '../../../sim/body.js';

const E = new Float64Array(8);
const UPPER = [J.SPINE1, J.SPINE2, J.SPINE3, J.NECK, J.HEAD, J.CLAV_L, J.UARM_L, J.LARM_L, J.HAND_L, J.CLAV_R, J.UARM_R, J.LARM_R, J.HAND_R];

/**
 * @param {object} ctx shared animation context of one athlete (see animator.js)
 * @param {object} sampler retargeting sampler
 * @param {object} loco locomotion system
 */
export function createStances(ctx, sampler, loco) {
  const { rig, Q, P, hip, base } = ctx;
  const k = rig.scale;
  const H = rig.hipHeight;
  const LEG = rig.legLen;
  const pose = { Q, P, hip };
  const A = createPoseBuffer();
  const B = createPoseBuffer();
  const dejected = sampler.clip('dejected');
  const Qc = new Float64Array(NB * 4), hipC = new Float64Array(3);
  const inp = { phase: 0, vx: 0, vz: 0, period: 0, low: 0, double: false, ready: 0 };
  const state = { dive: 1, foot: false, threw: false, land: new Float64Array(2), lowS: new Float64Array(2), readyS: new Float64Array(2) };

  const refresh = (ps) => fk(rig, ps.Q, ps.hip, ps.P);
  // Ankle relative to the hip joint of that leg (metres for the 1.80 m body), knee towards the pole offset.
  function leg(ps, side, dx, dy, dz, px, py, pz, yaw, pitch) {
    const h = side.TH * 3;
    const x = ps.P[h] + dx * k, y = ps.P[h + 1] + dy * k, z = ps.P[h + 2] + dz * k;
    legTo(rig, ps, side, x, y, z, ps.P[h] + px, ps.P[h + 1] + py, ps.P[h + 2] + pz, yaw, pitch);
  }
  function arm(ps, side, dx, dy, dz, px, py, pz) {
    const s = side.U * 3;
    armTo(rig, ps, side, ps.P[s] + dx * k, ps.P[s + 1] + dy * k, ps.P[s + 2] + dz * k, ps.P[s] + px, ps.P[s + 1] + py, ps.P[s + 2] + pz);
  }
  /** Turns the feet with the body when it is tilted (dives, lying). */
  function rollFeet(ps, roll, pitch) {
    qeuler(0, 0, roll, E, 0);
    qeuler(0, pitch, 0, E, 4);
    qmul(E, 0, E, 4, E, 4);
    for (const side of [rig.L, rig.R]) { qcopy(E, 4, ps.Q, side.FO * 4); qcopy(E, 4, ps.Q, side.BA * 4); }
  }

  function locomotion(low) {
    inp.phase = ctx.phase; inp.vx = ctx.mvx; inp.vz = ctx.mvz; inp.period = ctx.period; inp.low = low; inp.double = ctx.shuffle; inp.ready = state.ready;
    loco.evaluate(inp, base);
    ctx.legs = 'gait';
  }

  /** Ready arms of the defender and the goalkeeper: the hands are where the simulation's colliders are. */
  function readyArms() {
    fk(rig, Q, hip, P);
    for (const side of [rig.L, rig.R]) {
      const s = side.U * 3;
      // Near the place the simulation starts its reaches from, but always clearly in front of the
      // shoulders (the trunk leans in a crouch) and below them: elbows down, forearms up and out.
      const hx = side.sx * LIMB.handReady[2] * k;
      const hy = Math.min(LIMB.handReady[1] * k, P[s + 1] - 0.1 * k);
      const hz = Math.max(LIMB.handReady[0] * k, P[s + 2] + 0.2 * k);
      // The wrist sits below and a little behind the palm.
      armTo(rig, pose, side, hx - side.sx * side.handLen * 0.4, hy - side.handLen * 0.55, hz - side.handLen * 0.4, P[s] + side.sx * 0.7, P[s + 1] - 1, P[s + 2] - 0.05);
      handAim(pose, side, side.sx * 0.5, 0.7, 0.5, 0, -0.35, 0.94);
    }
    ctx.fingerGoal[0] = ctx.fingerGoal[3] = 0.05;
    ctx.fingerGoal[1] = ctx.fingerGoal[4] = 0.9;
  }

  // ---- jump ----------------------------------------------------------------------------------
  function jump() {
    const p = ctx.p;
    const T = ctx.T, O = ctx.O;
    const a = p.stanceDur > 0 ? clamp01(p.stanceT / p.stanceDur) : clamp01(p.stanceT / 0.6);
    const shot = p.arm === 'windup' || p.arm === 'throw' || (p.arm === 'carry' && p.hasBall);
    const down = sstep(0.72, 1, a); // legs come back under the body for the landing
    const rise = easeOut(a / 0.3);
    for (let j = 0; j < NB; j++) { Q[j * 4] = 0; Q[j * 4 + 1] = 0; Q[j * 4 + 2] = 0; Q[j * 4 + 3] = 1; }
    if (shot) {
      // Jump shot: the take-off leg (opposite to the throwing arm) trails, the other knee lifts and
      // opens the hips, kicks down as the arm comes through, then the take-off leg reaches for the floor.
      const kick = smooth(clamp01(ctx.throwS * 0.38 + ctx.throwF * 0.9));
      const land = Math.max(down, smooth(ctx.throwF * 1.3));
      const L0 = LEG / k;
      // (the trunk of a jump shot is the arm layer's: here only the little the legs coming down take it forwards)
      setTrunk(pose, 0, 0.04 + 0.08 * land, 0, 0.5);
      hip[0] = 0; hip[1] = H * 0.985; hip[2] = 0.02 * k;
      fk(rig, Q, hip, P);
      leg(pose, O, -ctx.tx * 0.02, L0 * lerp(lerp(-0.94, -0.86, kick), -0.965, land), lerp(lerp(-0.2 * rise, -0.36, kick), 0.14, land),
        0, -0.3, 1, 0, lerp(0.75, 0.1, land));
      const lift = rise * (1 - kick);
      leg(pose, T, ctx.tx * (0.03 + 0.1 * lift), L0 * lerp(lerp(-0.8, -0.5, lift), -0.8, land), lerp(lerp(-0.05, 0.3, lift), -0.3, land),
        ctx.tx * 0.35 * lift, -0.2, 1, 0, 0.55);
    } else {
      // Block or plain jump: long legs, feet together, toes pointed; knees soften on the way down.
      setTrunk(pose, 0, 0.02, 0, 0.5);
      hip[0] = 0; hip[1] = H * 0.99; hip[2] = 0;
      fk(rig, Q, hip, P);
      // (the knees that softened for the landing are nearly straight again as the feet reach the floor: they met it
      // 13 cm too early, and the feet were then brought down after the body had landed)
      const soft = (0.05 + 0.09 * down) * (down > 0 ? lerp(0.3, 1, clamp01((p.y || 0) / (0.25 * k))) : 1);
      for (const side of [rig.L, rig.R]) {
        const fwd = side === rig.L ? 0.06 : -0.05;
        leg(pose, side, -side.sx * 0.025, -LEG / k * (0.975 - soft), fwd * (1 - down) + 0.04, 0, -0.2, 1, side.sx * 0.1, lerp(0.7, 0.12, down));
      }
      if (p.arm === 'free' && state.threw) {
        // The end of a jump shot: the arms come down beside the body for the landing, the hand of the throw from
        // in front of the other hip. (The arms of a plain jump, elbows out and hands at the chest, showed for the
        // last tenth of a second of the flight.)
        arm(pose, T, ctx.tx * 0.02, -0.46, 0.15, ctx.tx * 0.3, -0.7, -0.7);
        arm(pose, O, -ctx.tx * 0.14, -0.4, 0.12, -ctx.tx * 0.5, -0.4, -0.6);
      } else if (p.arm === 'free') {
        for (const side of [rig.L, rig.R]) { arm(pose, side, side.sx * 0.2, -0.3, 0.18, side.sx * 0.6, -0.4, -0.5); }
      }
    }
    ctx.legs = 'pose';
  }

  // ---- goalkeeper dive ------------------------------------------------------------------------
  function lowSave(ps, e, d) {
    // Low save: the body sinks on the far leg, the near leg slides out along the floor.
    const reach = d > 0 ? rig.L : rig.R;
    const support = d > 0 ? rig.R : rig.L;
    setTrunk(ps, 0, 0.3 * e, -d * 0.22 * e, 0.4);
    ps.hip[0] = d * 0.1 * k * e; ps.hip[1] = lerp(H * 0.93, H * 0.5, e); ps.hip[2] = 0;
    refresh(ps);
    const h = support.TH * 3;
    legTo(rig, ps, support, -d * 0.16 * k, support.ankleY, -0.04 * k, ps.P[h] - d * 0.5, ps.P[h + 1], ps.P[h + 2] + 1, -d * 0.35, 0);
    const r = reach.TH * 3;
    legTo(rig, ps, reach, d * (0.16 + 0.72 * e) * k, reach.ankleY + 0.03 * k * e, 0.1 * k * e, ps.P[r] + d * 0.3, ps.P[r + 1] + 0.3, ps.P[r + 2] + 1, d * 1.0 * e, -0.3 * e);
    for (const side of [rig.L, rig.R]) {
      const near = side === reach ? e : 0;
      arm(ps, side, side.sx * (0.2 + 0.12 * near), -0.25 - 0.4 * near, 0.22, side.sx * 0.6, -0.5, -0.3);
      handAim(ps, side, side.sx * 0.3, 0.5 - 1.3 * near, 0.6, 0, 0, 1);
    }
  }

  function sideDive(ps, e, d, lying) {
    // Dive to the side: the body tips over the near leg, stretches, and lands on its side.
    const theta = 1.5 * e;
    const roll = -d * theta;
    setTrunk(ps, d * 0.2 * e, 0.08 + 0.1 * lying, roll, 0.8);
    ps.hip[0] = d * (0.34 * Math.sin(Math.PI * Math.min(1, e * 1.05)) * (1 - lying) - 0.12 * e) * k;
    ps.hip[1] = lerp(H * 0.95, 0.2 * k, lying > 0 ? 1 : Math.pow(e, 1.6));
    ps.hip[2] = 0;
    refresh(ps);
    const near = d > 0 ? rig.L : rig.R; // the lower side
    const far = d > 0 ? rig.R : rig.L;
    // Down the body axis.
    const ax = -d * Math.sin(theta), ay = -Math.cos(theta);
    const L0 = LEG / k;
    // Lower leg: pushes off, then bends forward a little on the floor. Upper leg: long, scissoring up.
    const bend = 0.1 + 0.25 * lying;
    leg(ps, near, ax * L0 * (0.95 - bend), ay * L0 * (0.95 - bend) + 0.02 * lying, 0.1 + 0.3 * lying, 0, 0, 1, 0, 0);
    leg(ps, far, ax * L0 * 0.96 - 0.12 * ay * e * (1 - lying), ay * L0 * 0.96 + 0.14 * e * Math.sin(theta) * (1 - lying * 0.5), -0.1 - 0.05 * lying, 0, 0, 1, 0, 0);
    rollFeet(ps, roll, 0.5 * e);
    // Arms: stretched past the head along the body axis (the reach layer takes the saving hand).
    for (const side of [rig.L, rig.R]) {
      const low = side === near;
      if (lying > 0 && !low) {
        // Upper arm: hand on the floor in front of the chest.
        armTo(rig, ps, side, d * 0.3 * k, 0.06 * k, 0.36 * k, ps.P[side.U * 3], ps.P[side.U * 3 + 1] + 0.5, ps.P[side.U * 3 + 2] + 0.3);
        handAim(ps, side, d * 0.5, -0.1, 0.85, 0, -1, 0);
      } else {
        arm(ps, side, -ax * 0.5 * e + side.sx * 0.2 * (1 - e), -ay * (low ? 0.5 : 0.42) * e - 0.3 * (1 - e) + (low ? 0 : 0.04), 0.2 + (low ? 0 : 0.1), 0, -0.3, -1);
        // The hands follow the forearms (the reach layer opens the saving hand towards the ball).
      }
    }
  }

  function crouch(ps) {
    // On the feet again, low, hands near the floor: the end of getting up.
    setTrunk(ps, 0, 0.55, 0, 0.45);
    ps.hip[0] = 0; ps.hip[1] = H * 0.56; ps.hip[2] = -0.08 * k;
    refresh(ps);
    for (const side of [rig.L, rig.R]) {
      const h = side.TH * 3;
      legTo(rig, ps, side, side.sx * 0.24 * k, side.ankleY, 0.02 * k, ps.P[h] + side.sx * 0.45, ps.P[h + 1], ps.P[h + 2] + 1, side.sx * 0.3, 0);
      arm(ps, side, side.sx * 0.1, -0.42, 0.3, side.sx * 0.5, -0.2, -0.6);
      handAim(ps, side, side.sx * 0.1, -0.6, 0.8, 0, -0.8, -0.6);
    }
  }

  function dive() {
    const p = ctx.p;
    const u = clamp01(p.stanceDur > 0 ? p.stanceT / p.stanceDur : p.stanceT / 0.4);
    if (state.foot) lowSave(pose, smooth(u), state.dive);
    else sideDive(pose, 1 - Math.pow(1 - u, 1.8), state.dive, 0); // the body tips at once, it does not rise first
    ctx.legs = 'pose';
  }

  function down() {
    const p = ctx.p;
    const u = p.stanceDur > 0 ? clamp01(p.stanceT / p.stanceDur) : clamp01(p.stanceT / 0.8);
    const rise = smooth((u - 0.3) / 0.7);
    if (state.foot) lowSave(A, 1, state.dive);
    else sideDive(A, 1, state.dive, 1);
    crouch(B);
    mixPose(pose, A, B, rise);
    // Half way up the body is over its hands and knees: keep it off the floor.
    hip[1] += Math.sin(Math.PI * rise) * 0.06 * k;
    ctx.legs = 'pose';
  }

  // ---- reactions ------------------------------------------------------------------------------
  function celebrate() {
    const p = ctx.p;
    locomotion(0);
    const t = p.stanceT;
    const up = easeOut(t / 0.3);
    const still = 1 - base.move;
    const variant = ctx.seed % 3;
    // The joy is at its height for a second and a half, then it settles: the match goes on.
    const glow = lerp(1, 0.5, smooth((t - 1.5) / 1.5)) * up;
    // One beat: the knees bend, the legs push the body off the floor as the fists go up, it lands, the fists
    // come back down to the shoulders. (Open arms: a slower, higher jump.) The fist goes up faster than it
    // comes back; everything is made of whole cosine waves, so that nothing starts or stops at once.
    const per = variant === 2 ? 0.78 : 0.54;
    const ph = (t / per + (ctx.seed % 7) * 0.09) % 1;
    const dip = 0.5 + 0.5 * Math.cos(2 * Math.PI * ph); // 1 with the knees bent (start of a beat), 0 at the top
    const fly = Math.sin(Math.PI * clamp01((ph - 0.3) / 0.4)); // off the floor between 0.3 and 0.7 of the beat
    const hop = fly * fly;
    const pump = 0.5 - 0.5 * Math.cos(2 * Math.PI * (ph < 0.4 ? ph * 1.25 : 0.5 + (ph - 0.4) / 1.2)); // 0 down, 1 fist up
    // Standing: a real little jump on each beat. On the run the legs keep running and the fists pump.
    const jump = still * glow * (variant === 2 ? 0.15 : 0.1) * k * hop;
    ctx.hipDrop += still * glow * 0.085 * k * dip - jump;
    base.ball[1] += jump; base.ball[4] += jump;
    fk(rig, Q, hip, P);
    // The trunk opens and arches as the fists go up, and comes back over the knees as they bend.
    const sway = Math.sin(Math.PI * t / per + ctx.seed);
    qeuler(variant === 1 ? -ctx.tx * 0.16 * glow * (pump - 0.4) : 0.05 * glow * sway, (-0.05 - 0.11 * pump + 0.07 * dip * still) * up,
      variant === 2 ? 0.07 * glow * sway : 0, E, 0);
    for (const j of UPPER) qmul(E, 0, Q, j * 4, Q, j * 4);
    fk(rig, Q, hip, P);
    for (const side of [rig.L, rig.R]) {
      const main = side === ctx.T;
      const i = main ? 0 : 3;
      if (variant === 1 && !main) {
        // One fist only: the other arm keeps running, or at a stand is held bent at the side, fist closed.
        if (still < 0.5) continue;
        arm(pose, side, side.sx * 0.2, -0.24 + 0.06 * pump, 0.16 - 0.05 * pump, side.sx * 0.5, -0.6, -0.6);
        ctx.fingerGoal[i] = 1; ctx.fingerGoal[i + 1] = 0; ctx.fingerGoal[i + 2] = 1;
        continue;
      }
      if (variant === 2) {
        // Arms thrown wide open, hands open: they go up with the jump and sink as it lands.
        arm(pose, side, side.sx * lerp(0.56, 0.4, pump * glow) * up, lerp(-0.35, 0.16 + 0.26 * pump * glow, up), 0.04 - 0.08 * pump, side.sx * 0.5, -0.7, -0.5);
        handAim(pose, side, side.sx * 0.5, 0.85, 0.1, 0, 0.2, 1);
        ctx.fingerGoal[i] = -0.05; ctx.fingerGoal[i + 1] = 1; ctx.fingerGoal[i + 2] = 0;
        continue;
      }
      // The fist: from beside the head, the elbow bent, to the end of a straight arm. (Both fists: the second
      // one a little behind the first.)
      const a = main ? pump : 0.5 - 0.5 * Math.cos(2 * Math.PI * (((ph + 0.92) % 1) < 0.4 ? ((ph + 0.92) % 1) * 1.25 : 0.5 + (((ph + 0.92) % 1) - 0.4) / 1.2));
      const reach = lerp(0.2, 0.2 + 0.36 * a, glow);
      arm(pose, side, side.sx * lerp(0.2, 0.12, a) * up, lerp(-0.35, reach, up), 0.14 - 0.1 * a, side.sx * 0.8, -0.3, -0.25);
      handAim(pose, side, side.sx * 0.15, 0.95, 0.1, -side.sx, 0, 0.2);
      ctx.fingerGoal[i] = 1; ctx.fingerGoal[i + 1] = 0; ctx.fingerGoal[i + 2] = 1;
    }
    ctx.lookAhead(0.35 * up);
  }

  function dejection() {
    const p = ctx.p;
    locomotion(0);
    const t = Math.min(0.55 + p.stanceT, dejected.duration - 0.05);
    sampler.sample(dejected, t, Qc, hipC, ctx.tx > 0, false);
    const still = 1 - base.move;
    // Standing: the whole captured reaction. Walking: its head, shoulders and arms on the walk.
    blendBones(Q, Qc, 0.9, UPPER);
    if (still > 0.01) {
      blendBones(Q, Qc, still, [J.PELVIS]);
      hip[1] = lerp(hip[1], hipC[1], still * 0.6);
    }
    ctx.lookW = 0;
  }

  /** Writes the base pose of the current stance into ctx.Q / ctx.hip and the foot targets into ctx.base. */
  function evaluate(dt) {
    const p = ctx.p;
    const st = p.stance;
    // (a defender with the arms up to block stands tall: the hands are at full stretch above the head)
    const lowT = st === 'defend' ? (p.arm === 'block' ? 0 : 0.52) : st === 'gkReady' ? 0.27 : 0;
    if (ctx.snap) { state.lowS[0] = lowT; state.lowS[1] = 0; }
    const low = clamp01(spring(state.lowS, 0, lowT, 0.09, dt));
    const readyT = ctx.live && st === 'free' ? 1 : 0;
    if (ctx.snap) { state.readyS[0] = readyT; state.readyS[1] = 0; }
    state.ready = clamp01(spring(state.readyS, 0, readyT, 0.22, dt));
    if (st === 'dive' && (ctx.stanceChanged || p.stanceT < 0.07)) {
      // Direction of the dive: where the body is thrown, or where the save is.
      const lat = Math.abs(ctx.rawVx) > 0.3 ? ctx.rawVx : ctx.aim[0];
      if (ctx.stanceChanged) state.dive = lat >= 0 ? 1 : -1;
      state.foot = p.arm === 'reach' && ctx.aim[1] < 0.8 * k && !(p.vy > 0.5);
    }
    // (a jump in which the ball was thrown ends as a jump shot does, see jump())
    if (st !== 'jump') state.threw = false; else if (p.arm === 'throw') state.threw = true;
    if (st === 'jump') jump();
    else if (st === 'dive') dive();
    else if (st === 'down') down();
    else if (st === 'celebrate') celebrate();
    else if (st === 'dejected') dejection();
    else {
      locomotion(low);
      if ((st === 'defend' || st === 'gkReady') && (p.arm === 'free' || p.arm === 'reach' || p.arm === 'block')) readyArms();
    }
    return low;
  }

  return { evaluate, state };
}
