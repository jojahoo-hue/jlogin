// Fingers: three channels per hand (curl of the four fingers, spread, thumb) drive the 15 finger
// bones of each hand about hinges measured on the rest pose.
import { qaxis, qmul } from './math.js';

/** Channels per hand: curl (0 = rest, 1 = fist, negative = stretched), spread (0..1), thumb curl. */
export const FINGER_CHANNELS = 3;

const CURL = [0, 1.15, 1.45, 1.0]; // radians at curl = 1 for the three segments of a finger
const THUMB = [0, 0.55, 0.6, 0.7];
const T = new Float64Array(12);

/**
 * @param {object} rig
 * @param {Object<string, object>} bones body.bones (three.js bones or stand-ins with quaternion.set)
 */
export function createHands(rig, bones) {
  const hands = [rig.L, rig.R].map((side) => side.fingers.map((f) => ({ ...f, bone: bones[f.name] })).filter((f) => f.bone));
  const last = new Float64Array(FINGER_CHANNELS * 2).fill(NaN);
  return {
    /** @param {ArrayLike<number>} ch left curl, spread, thumb, right curl, spread, thumb */
    apply(ch) {
      for (let h = 0; h < 2; h++) {
        const o = h * FINGER_CHANNELS;
        const curl = ch[o], spread = ch[o + 1], thumb = ch[o + 2];
        if (Math.abs(curl - last[o]) < 1e-4 && Math.abs(spread - last[o + 1]) < 1e-4 && Math.abs(thumb - last[o + 2]) < 1e-4) continue;
        last[o] = curl; last[o + 1] = spread; last[o + 2] = thumb;
        for (const f of hands[h]) {
          const isThumb = f.finger === 'thumb';
          const a = isThumb ? thumb * THUMB[f.seg] : curl * CURL[f.seg] * (f.finger === 'pinky' ? 1.08 : f.finger === 'index' ? 0.92 : 1);
          qaxis(f.axis[0], f.axis[1], f.axis[2], a, T, 0);
          if (f.seg === 1 && spread !== 0 && f.spread !== 0) {
            qaxis(f.spreadAxis[0], f.spreadAxis[1], f.spreadAxis[2], spread * f.spread * 0.22 * rig.sides[h === 0 ? 'l' : 'r'].sx, T, 4);
            qmul(T, 4, T, 0, T, 0);
          }
          f.bone.quaternion.set(T[0], T[1], T[2], T[3]);
        }
      }
    },
  };
}
