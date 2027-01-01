// Replays from a pose tape. The tape is a ring buffer of time-stamped frames; a frame holds the ball
// and, for each of the 14 athletes, the floats written by athlete.capturePose(). Playing it back
// with athlete.applyPose() shows any past instant, at any speed, without touching the simulation.
// No DOM and no three.js here (unit-tested in Node with fake athletes).

const HEAD = 16; // time, ball x y z, ball vx vy vz, radius, holder, spin x y z w, 3 spare

/**
 * @param {object} options
 * @param {number} options.poseSize floats per athlete pose (factory.poseSize)
 * @param {number} [options.athletes] athletes per frame (14)
 * @param {number} [options.seconds] length of the tape
 * @param {number} [options.rate] frames recorded per second at most
 */
export function createTape({ poseSize, athletes = 14, seconds = 7, rate = 60 }) {
  const stride = HEAD + athletes * poseSize;
  const capacity = Math.max(8, Math.ceil(seconds * rate));
  const data = new Float32Array(capacity * stride);
  const minGap = 1 / (rate * 1.08);
  let count = 0;
  let head = 0; // index of the next frame to write
  let lastTime = -Infinity;
  let marks = []; // { time, event }

  const index = (i) => ((head - count + i) % capacity + capacity) % capacity; // i-th oldest frame
  const timeAt = (i) => data[index(i) * stride];

  /** Finds the two frames around `time`: offsets into `data` and the blend factor. */
  function locate(time, out) {
    if (count === 0) return null;
    let lo = 0;
    let hi = count - 1;
    if (time <= timeAt(0)) { hi = 0; } else if (time >= timeAt(hi)) { lo = hi; } else {
      while (hi - lo > 1) {
        const mid = (lo + hi) >> 1;
        if (timeAt(mid) <= time) lo = mid; else hi = mid;
      }
    }
    if (time <= timeAt(0)) lo = 0;
    const ta = timeAt(lo);
    const tb = timeAt(hi);
    out.a = index(lo) * stride;
    out.b = index(hi) * stride;
    out.alpha = tb > ta ? Math.min(1, Math.max(0, (time - ta) / (tb - ta))) : 0;
    return out;
  }

  const _loc = { a: 0, b: 0, alpha: 0 };
  const _ball = { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, wx: 0, wy: 0, wz: 0, radius: 0.09, holder: -1, state: 'flight' };

  const tape = {
    stride,
    capacity,
    get count() { return count; },
    clear() { count = 0; head = 0; lastTime = -Infinity; marks = []; },
    /**
     * Records the state just shown.
     * @param {number} time presented simulation time, seconds
     * @param {object[]} list athletes (capturePose)
     * @param {object} ball BallSnap being shown
     * @param {{x: number, y: number, z: number, w: number}} [spin] accumulated orientation of the ball
     * @returns {boolean} false when the frame was skipped (too close to the previous one)
     */
    record(time, list, ball, spin) {
      if (time < lastTime - 2) tape.clear(); // a new match
      if (time - lastTime < minGap) return false; // too close to the previous frame, or slightly back in time
      const o = head * stride;
      data[o] = time;
      data[o + 1] = ball.x; data[o + 2] = ball.y; data[o + 3] = ball.z;
      data[o + 4] = ball.vx; data[o + 5] = ball.vy; data[o + 6] = ball.vz;
      data[o + 7] = ball.radius;
      data[o + 8] = ball.holder;
      if (spin) { data[o + 9] = spin.x; data[o + 10] = spin.y; data[o + 11] = spin.z; data[o + 12] = spin.w; } else { data[o + 9] = 0; data[o + 10] = 0; data[o + 11] = 0; data[o + 12] = 1; }
      for (let i = 0; i < athletes; i++) list[i].capturePose(data, o + HEAD + i * poseSize);
      head = (head + 1) % capacity;
      if (count < capacity) count++;
      lastTime = time;
      const oldest = timeAt(0);
      if (marks.length && marks[0].time < oldest) marks = marks.filter((m) => m.time >= oldest);
      return true;
    },
    /** Remembers an event (net impact...) so that a replay can fire it again. */
    mark(time, event) { marks.push({ time, event }); },
    /** Events with from < time <= to, oldest first. */
    marksBetween(from, to) { return marks.filter((m) => m.time > from && m.time <= to); },
    /** @returns {{start: number, end: number}} the span of time on the tape */
    range() { return count ? { start: timeAt(0), end: timeAt(count - 1) } : { start: 0, end: 0 }; },
    /** Ball at `time` (position, velocity, radius, holder), interpolated. */
    ballAt(time, out = _ball) {
      const l = locate(time, _loc);
      if (!l) return null;
      const { a, b, alpha } = l;
      out.x = data[a + 1] + (data[b + 1] - data[a + 1]) * alpha;
      out.y = data[a + 2] + (data[b + 2] - data[a + 2]) * alpha;
      out.z = data[a + 3] + (data[b + 3] - data[a + 3]) * alpha;
      out.vx = data[a + 4]; out.vy = data[a + 5]; out.vz = data[a + 6];
      out.radius = data[a + 7];
      out.holder = data[a + 8];
      out.state = out.holder >= 0 ? 'held' : 'flight';
      return out;
    },
    /**
     * Shows the instant `time`: poses every athlete and places the ball.
     * @param {number} time
     * @param {object[]} list athletes (applyPose)
     * @param {{spin?: object, update: Function}} [ball] the rendered ball
     * @returns {boolean} false when the tape is empty
     */
    apply(time, list, ball) {
      const l = locate(time, _loc);
      if (!l) return false;
      const { a, b, alpha } = l;
      for (let i = 0; i < athletes; i++) list[i].applyPose(data, a + HEAD + i * poseSize, data, b + HEAD + i * poseSize, alpha);
      if (ball) {
        tape.ballAt(time, _ball);
        if (ball.spin && ball.spin.set) {
          // nlerp of the two recorded orientations
          let dot = data[a + 9] * data[b + 9] + data[a + 10] * data[b + 10] + data[a + 11] * data[b + 11] + data[a + 12] * data[b + 12];
          const s = dot < 0 ? -1 : 1;
          const x = data[a + 9] + (s * data[b + 9] - data[a + 9]) * alpha;
          const y = data[a + 10] + (s * data[b + 10] - data[a + 10]) * alpha;
          const z = data[a + 11] + (s * data[b + 11] - data[a + 11]) * alpha;
          const w = data[a + 12] + (s * data[b + 12] - data[a + 12]) * alpha;
          dot = Math.hypot(x, y, z, w) || 1;
          ball.spin.set(x / dot, y / dot, z / dot, w / dot);
        }
        ball.update(_ball, 0);
      }
      return true;
    },
  };
  return tape;
}

/**
 * Playback clock of one replay: normal-ish speed up to `slowFrom`, slow motion after it.
 * @param {object} o
 * @param {number} o.from tape time where the replay starts
 * @param {number} o.to tape time where it ends
 * @param {number} [o.slowFrom] tape time from which the slow motion applies (default: from)
 * @param {number} [o.speed] playback speed before slowFrom (default 0.7)
 * @param {number} [o.slowSpeed] playback speed after slowFrom (default 0.3)
 */
export function createReplayClock({ from, to, slowFrom = from, speed = 0.7, slowSpeed = 0.3 }) {
  let time = from;
  let done = to <= from;
  return {
    from,
    to,
    get time() { return time; },
    get done() { return done; },
    /** Current playback speed (for the animation of everything that is not on the tape). */
    get rate() { return time < slowFrom ? speed : slowSpeed; },
    /** 0..1 through the replay, in tape time. */
    get progress() { return to > from ? (time - from) / (to - from) : 1; },
    /** @param {number} dt real seconds @returns {number} tape time before the step */
    advance(dt) {
      const before = time;
      if (done) return before;
      // ease between the two speeds over a quarter of a second of tape time
      const k = Math.min(1, Math.max(0, (time - (slowFrom - 0.25)) / 0.25));
      time += dt * (speed + (slowSpeed - speed) * k);
      if (time >= to) { time = to; done = true; }
      return before;
    },
    /** Real seconds the whole replay lasts (approximation used for the progress bar). */
    duration() { return Math.max(0, slowFrom - from) / speed + Math.max(0, to - Math.max(from, slowFrom)) / slowSpeed; },
  };
}

/**
 * The pictures a replay will show, as the camera chooser needs them: one entry per `step` seconds
 * of real time along the replay's own clock, each pointing at the tick of the track shown then.
 * @param {{time: number, ball: object, players: object[]}[]} track ticks, oldest first (session.takeReplay)
 * @param {object} clockOptions what createReplayClock takes
 * @param {number} [step] real seconds between two pictures (default 1/30)
 * @returns {{dt: number, time: number, ball: object, players: object[]}[]}
 */
export function replayShots(track, clockOptions, step = 1 / 30) {
  const shots = [];
  if (!track || !track.length) return shots;
  const clock = createReplayClock(clockOptions);
  let i = 0;
  for (let guard = 0; guard < 2000; guard++) {
    while (i < track.length - 1 && track[i + 1].time <= clock.time) i++;
    // the nearer of the two ticks around the clock (ticks are 1/60 s apart: closer than a picture)
    const k = i < track.length - 1 && track[i + 1].time - clock.time < clock.time - track[i].time ? i + 1 : i;
    shots.push({ dt: step, time: clock.time, ball: track[k].ball, players: track[k].players });
    if (clock.done) break;
    clock.advance(step);
  }
  return shots;
}
