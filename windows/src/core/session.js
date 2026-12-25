// Port of RideSession.swift. `ble` supplies readings and trainer control; `say` speaks a cue.
import { uuid, isoDate, targetWatts, startWatts, totalSeconds, isTest, isWork, formatTime, SEGMENT_KINDS,
  normalizedPower, tss as tssOf, bestAverage, mean, intMean, sum } from './models.js';
import { sampleAt, coordinateAt, speed, ascent } from './route.js';
import { score } from './scoring.js';

const MESSAGES = {
  general: ["You're doing great. Keep it smooth.", 'Strong work. Stay relaxed in the shoulders.', 'Every pedal stroke is building a faster you.',
    'This is where fitness is made. Keep going.', 'Breathe deep, loose hands, quiet upper body.', "Consistency beats heroics. You're right on it.",
    "Nice and steady. You've got this."],
  hard: ["It's supposed to feel hard. That's the work paying off.", 'Stay tall, breathe out slowly. One minute at a time.',
    'Your future self is thanking you right now.', "Dig in. You've done harder than this.", "Don't negotiate with the interval. Just turn the pedals.",
    'Strong legs, calm mind. Stay on target.'],
  easy: ['Easy now. Spin loose, sip some fluid.', 'Recover well. The next one is easier if you let this one work.', 'Shake out your arms, relax your grip, breathe.'],
};
function randomMessage(kind) {
  const list = ['recovery', 'warmup', 'cooldown'].includes(kind) ? MESSAGES.easy
    : ['threshold', 'vo2', 'anaerobic', 'test'].includes(kind) ? MESSAGES.hard : MESSAGES.general;
  return list[Math.floor(Math.random() * list.length)];
}

export class RideSession {
  state = 'ready'; // ready | waiting | running | paused | finished
  elapsed = 0; segIndex = 0; segElapsed = 0;
  power = 0; hr; cadence; targetPower;
  message = 'Ready when you are. Start pedalling to begin.';
  countdown = null;
  intensityScale = 1;
  samples = [];
  np = 0; tss = 0; kj = 0; avgPower = 0;
  waitingPower = 0; waitingCadence;
  waitForPedal = true; autoPause = true; autoPaused = false;
  route; distanceM = 0; routeGrade = 0; routeEle = 0; speedKmh = 0;
  onChange = () => {}; onFinish;

  #tickTimer; #pollTimer; #stopped = 0; #polls = 0; #lastSent = -1;
  #lowCad = 0; #highHR = 0; #cadWarned = -100; #hrWarned = -100;
  #lastGrade; #lastGradeAt = -100; #cues = new Set(); #start = new Date();

  constructor({ workout, planned, ble, ftp, maxHR, voice, speak = () => {}, timers = globalThis }) {
    Object.assign(this, { workout, planned, ble, ftp, maxHR, voice, speak, timers });
  }

  get segment() { return this.workout.segments[Math.min(this.segIndex, this.workout.segments.length - 1)]; }
  get totalSeconds() { return totalSeconds(this.workout); }
  get intervalRemaining() { return this.segment.seconds - this.segElapsed; }
  get nextSegment() { return this.workout.segments[this.segIndex + 1]; }
  get routeRemaining() { return Math.max(0, (this.route ? this.route.endM - this.route.startM : 0) - this.distanceM); }
  get avgSpeedKmh() { return this.elapsed > 0 ? (this.distanceM / this.elapsed) * 3.6 : 0; }
  get routeClimbed() { return this.route ? ascent(this.route.route, this.route.startM, this.route.startM + this.distanceM) : 0; }
  get endTime() {
    const seconds = this.route
      ? this.routeRemaining / Math.max(3, this.elapsed >= 30 ? this.distanceM / this.elapsed : 8)
      : this.totalSeconds - this.elapsed;
    return new Date(Date.now() + seconds * 1000);
  }
  get intervalLabel() {
    const s = this.segment;
    return s.group && s.groupTotal && isWork(s.kind) ? `${SEGMENT_KINDS[s.kind].title} ${s.group} of ${s.groupTotal}` : s.label;
  }
  get intervalStats() {
    const s = this.samples.filter((x) => x.seg === this.segIndex);
    return { power: intMean(s.map((x) => x.power)) ?? 0, hr: intMean(s.filter((x) => x.hr != null).map((x) => x.hr)),
      cadence: intMean(s.filter((x) => x.cad != null).map((x) => x.cad)) };
  }

  // ----- Control

  armStart() {
    if (this.state !== 'ready') return;
    if (this.ble.demoMode || !this.waitForPedal) return this.begin();
    this.state = 'waiting';
    this.#polls = 0;
    this.waitingPower = 0;
    this.waitingCadence = undefined;
    this.#say('Start pedalling whenever you\'re ready. The workout begins when you do.');
    this.message = 'Start pedalling to begin.';
    this.#pollTimer = this.timers.setInterval(() => {
      const r = this.ble.snapshot();
      this.waitingPower = r.power ?? 0;
      this.waitingCadence = r.cadence;
      if (this.#pedalling(r)) this.begin(); else this.onChange();
    }, 500);
    this.onChange();
  }

  /** Real power (20 W+) or a cadence of 30 rpm+, three checks in a row, so one bump of the pedals doesn't count. */
  #pedalling(r) {
    this.#polls = (r.power ?? 0) >= 20 || (r.cadence ?? 0) >= 30 ? this.#polls + 1 : 0;
    return this.#polls >= 3;
  }

  #stopTimers() {
    this.timers.clearInterval(this.#tickTimer);
    this.timers.clearInterval(this.#pollTimer);
  }

  #run() {
    this.#tickTimer = this.timers.setInterval(() => this.tick(), 1000);
  }

  begin() {
    if (this.state !== 'ready' && this.state !== 'waiting') return;
    this.#stopTimers();
    this.state = 'running';
    this.#start = new Date();
    this.ble.startWorkout();
    this.#onSegmentStart(true);
    this.#applyTarget(true);
    this.#run();
    this.onChange();
  }

  togglePause() {
    if (this.state === 'running') {
      this.#pause(false);
      this.#say("Paused. Take a breath. Press resume when you're ready.");
    } else if (this.state === 'paused') {
      this.#resume();
      this.#say("Back at it. Let's go!");
    }
    this.onChange();
  }

  #pause(auto) {
    if (this.state !== 'running') return;
    this.state = 'paused';
    this.autoPaused = auto;
    this.#stopped = 0;
    this.#stopTimers();
    this.ble.pauseWorkout();
    this.ble.setTargetPower(50);
    if (!auto) { this.message = "Paused. Press Resume when you're ready."; return; }
    this.message = 'Paused: you stopped pedalling. Start pedalling to carry on.';
    this.#polls = 0;
    this.#pollTimer = this.timers.setInterval(() => {
      if (this.state === 'paused' && this.autoPaused && this.#pedalling(this.ble.snapshot())) {
        this.#resume();
        this.#say("Back at it. Let's go!");
        this.onChange();
      }
    }, 500);
  }

  #resume() {
    if (this.state !== 'paused') return;
    this.#stopTimers();
    this.state = 'running';
    this.autoPaused = false;
    this.#stopped = 0;
    this.message = 'Back at it.';
    this.ble.startWorkout();
    this.#applyTarget(true);
    this.#run();
  }

  /** Route rides (coasting is normal) and the ramp test (it ends when you can't keep going) don't auto-pause. */
  #checkStopped() {
    if (!this.autoPause || this.route || this.workout.kind === 'ftpRamp') return false;
    this.#stopped = this.power < 10 && (this.cadence ?? 0) < 10 ? this.#stopped + 1 : 0;
    return this.#stopped >= 5;
  }

  skipInterval() {
    if (this.state === 'running' || this.state === 'paused') this.#advance();
    this.onChange();
  }

  adjustIntensity(delta) {
    this.intensityScale = Math.max(0.5, Math.min(1.5, this.intensityScale + delta));
    this.#applyTarget(true);
    this.#say(`Intensity ${Math.round(this.intensityScale * 100)} percent`);
    this.onChange();
  }

  end() {
    this.#stopTimers();
    if (this.state === 'finished') return;
    this.state = 'finished';
    this.ble.setTargetPower(0);
    this.ble.stopWorkout();
    this.onFinish?.(this.#summary());
  }

  // ----- Tick

  tick() {
    if (this.state !== 'running') return;
    if (this.route) this.#routeTick(); else this.#workoutTick();
    this.onChange();
  }

  #workoutTick() {
    const seg = this.segment;
    const r = this.ble.snapshot();
    this.power = r.power ?? 0;
    this.hr = r.hr;
    this.cadence = r.cadence;
    if (this.#checkStopped()) {
      this.#pause(true);
      this.#say('Paused: you stopped pedalling. Start pedalling to carry on.');
      return;
    }
    const base = seg.erg ? Math.round(targetWatts(seg, this.ftp, this.segElapsed)) : undefined;
    this.targetPower = base === undefined ? undefined : Math.round(base * this.intensityScale);
    // Ad-hoc rides are scored against the intensity the rider chose; plan rides keep the planned target.
    const recorded = this.workout.kind === 'adhoc' ? this.targetPower : base;
    this.samples.push({ t: this.elapsed, power: this.power, hr: this.hr, cad: this.cadence, target: recorded, kind: seg.kind, seg: this.segIndex, speed: r.speed });
    this.#metrics();
    this.elapsed++;
    this.segElapsed++;
    this.#applyTarget(false);
    this.#coach(seg);
    if (this.workout.kind === 'ftpRamp' && seg.kind === 'test' && this.#rampFailed(base ?? 0)) {
      this.#say("That's it. Great effort. Test complete.");
      this.end();
      return;
    }
    if (this.segElapsed >= seg.seconds) this.#advance();
  }

  #metrics() {
    const p = this.samples.map((s) => s.power);
    this.avgPower = mean(p);
    this.np = normalizedPower(p);
    this.kj = sum(p) / 1000;
    this.tss = tssOf(this.np, this.ftp, p.length);
  }

  #rampFailed(target) {
    if (this.segElapsed < 15 || this.samples.length < 10 || target <= 0) return false;
    const last = this.samples.slice(-10);
    const cads = last.filter((s) => s.cad != null).map((s) => s.cad);
    return mean(last.map((s) => s.power)) < target * 0.75 || (cads.length >= 8 && intMean(cads) < 45);
  }

  #routeTick() {
    const rr = this.route;
    const r = this.ble.snapshot();
    this.power = r.power ?? 0;
    this.hr = r.hr;
    this.cadence = r.cadence;
    const here = sampleAt(rr.route, rr.startM + this.distanceM);
    this.routeGrade = here.grade;
    this.routeEle = here.ele;
    const v = speed(this.power, here.grade, rr.mass);
    this.speedKmh = v * 3.6;
    const at = coordinateAt(rr.route, rr.startM + this.distanceM);
    this.samples.push({ t: this.elapsed, power: this.power, hr: this.hr, cad: this.cadence, kind: 'endurance', seg: 0,
      speed: this.speedKmh, alt: here.ele, grade: here.grade, lat: at?.lat, lon: at?.lon });
    this.#metrics();
    this.elapsed++;
    this.segElapsed++;
    this.distanceM += v;
    this.#sendGrade(false);
    this.#routeCue();
    if (this.distanceM >= rr.endM - rr.startM) {
      this.#say('Route complete. Great ride!');
      this.end();
    }
  }

  #sendGrade(force) {
    const g = sampleAt(this.route.route, this.route.startM + this.distanceM).grade;
    if (force || this.#lastGrade === undefined || Math.abs(g - this.#lastGrade) >= 0.3 || this.elapsed - this.#lastGradeAt >= 10) {
      this.#lastGrade = g;
      this.#lastGradeAt = this.elapsed;
      this.ble.setGrade(g);
    }
  }

  #routeCue() {
    const length = this.route.endM - this.route.startM;
    for (const pct of [25, 50, 75]) {
      if (this.distanceM / Math.max(1, length) >= pct / 100 && !this.#cues.has(pct)) {
        this.#cues.add(pct);
        this.#say(`${pct} percent done. ${(this.routeRemaining / 1000).toFixed(1)} kilometres to go.`);
      }
    }
    if (this.routeRemaining <= 1000 && length > 3000 && !this.#cues.has(1000)) {
      this.#cues.add(1000);
      this.#say('One kilometre to go.');
    }
  }

  #applyTarget(force) {
    if (this.route) return this.#sendGrade(force);
    const seg = this.segment;
    if (seg.erg) {
      const t = Math.round(targetWatts(seg, this.ftp, this.segElapsed) * this.intensityScale);
      if (force || t !== this.#lastSent) {
        this.#lastSent = t;
        this.ble.setTargetPower(t);
      }
    } else if (force || this.#lastSent !== -2) {
      this.#lastSent = -2;
      this.ble.setGrade(2.0);
    }
  }

  #advance() {
    this.segIndex++;
    this.segElapsed = 0;
    this.countdown = null;
    if (this.segIndex >= this.workout.segments.length) {
      this.segIndex = this.workout.segments.length - 1;
      this.#say('Workout complete. Outstanding effort!');
      this.end();
      return;
    }
    this.#onSegmentStart(false);
    this.#applyTarget(true);
  }

  // ----- Coaching cues

  #say(text) {
    this.message = text;
    if (this.voice) this.speak(text);
  }

  #onSegmentStart(first) {
    const s = this.segment;
    const dur = formatTime(s.seconds);
    const watts = Math.round(startWatts(s, this.ftp));
    if (first) {
      this.#say(isTest(this.workout.kind) ? "Let's find your FTP. Start easy and let the effort build. Ride honestly."
        : `Let's go! ${this.workout.name}. Warm up smoothly, and settle into your rhythm.`);
    } else if (s.kind === 'recovery') this.#say(`Recover. Spin easy for ${dur}. Breathe and drink.`);
    else if (s.kind === 'cooldown') this.#say('Cool-down time. Spin easy, you earned it.');
    else if (s.kind === 'test' && this.workout.kind === 'ftpRamp') {
      if (this.segIndex === 1) this.#say('The ramp starts now. The trainer raises the power every minute. Keep spinning and stay relaxed.');
      else if (this.segIndex % 5 === 0) this.#say(`Step up to ${Math.trunc(s.startPct)} watts. Keep spinning, stay relaxed.`);
    } else if (s.kind === 'test') this.#say('All-out 20 minutes! Pace it evenly. Start at a strong but sustainable effort, and empty the tank in the last 5.');
    else if (s.group && s.groupTotal > 1 && isWork(s.kind)) {
      this.#say(s.group === s.groupTotal ? `Final interval, ${s.group} of ${s.groupTotal}. ${watts} watts for ${dur}. Finish strong!`
        : `Interval ${s.group} of ${s.groupTotal}. ${watts} watts for ${dur}. You've got this.`);
    } else this.#say(`${s.label}: ${watts} watts for ${dur}.`);
  }

  #coach(seg) {
    const rem = seg.seconds - this.segElapsed;
    const total = this.totalSeconds;
    const totalRem = total - this.elapsed;
    const next = this.nextSegment;
    const quarter = (n) => this.elapsed === Math.trunc((total * n) / 4);

    this.countdown = rem <= 5 && rem > 0 && seg.seconds >= 20 ? rem : totalRem <= 5 && totalRem > 0 ? totalRem : null;
    if (this.workout.kind === 'ftpRamp' && seg.kind === 'test') return;

    if (seg.seconds >= 150 && rem === 60) this.#say(`One minute to go. ${randomMessage(seg.kind)}`);
    else if (seg.seconds >= 90 && rem === 30) {
      this.#say(next && (next.kind === 'recovery' || next.kind === 'cooldown')
        ? "30 seconds left. Almost done with this one, you're doing great." : '30 seconds left. Hold your form.');
    } else if (rem === 10 && seg.seconds >= 30) {
      if (this.workout.kind === 'ftpRamp' && seg.kind === 'warmup') this.#say('The ramp starts in 10 seconds. The trainer will raise the power every minute. Just keep pedalling.');
      else if (next) this.#say(`10 seconds. Next up: ${next.label} at ${Math.round(startWatts(next, this.ftp))} watts.`);
      else this.#say('10 seconds to the finish. Give it everything!');
    } else if (seg.seconds >= 240 && this.segElapsed === Math.trunc(seg.seconds / 2) && isWork(seg.kind)) {
      this.#say(`Halfway through this interval (${formatTime(rem)} to go). Strong work.`);
    } else if (seg.seconds >= 300 && this.segElapsed > 0 && this.segElapsed % 150 === 0 && rem > 75) this.#say(randomMessage(seg.kind));
    else if (quarter(1)) this.#say('A quarter of the workout is done. Nice rhythm.');
    else if (quarter(2)) this.#say("Halfway through the workout. You're doing great, keep it up.");
    else if (quarter(3)) this.#say(`Three quarters done. Only ${formatTime(totalRem)} left. Finish it off.`);
    else this.#cueFeedback(seg);
  }

  #cueFeedback(seg) {
    if (!isWork(seg.kind) || this.segElapsed <= 20) { this.#lowCad = 0; this.#highHR = 0; return; }
    const { cad, hr } = SEGMENT_KINDS[seg.kind];
    if (cad && this.cadence != null) {
      this.#lowCad = this.cadence < cad[0] - 5 ? this.#lowCad + 1 : 0;
      if (this.#lowCad >= 20 && this.elapsed - this.#cadWarned > 90) {
        this.#cadWarned = this.elapsed;
        this.#say(`Cadence is a bit low at ${this.cadence}. Spin up toward ${cad[0] + 5} or more.`);
        return;
      }
    }
    if (this.hr != null && hr) {
      this.#highHR = this.hr / this.maxHR > hr[1] + 0.05 ? this.#highHR + 1 : 0;
      if (this.#highHR >= 45 && this.elapsed - this.#hrWarned > 180) {
        this.#hrWarned = this.elapsed;
        this.#say('Heart rate is running high. Relax, breathe, sip some water, and keep the cadence smooth.');
      }
    }
  }

  // ----- Summary

  #summary() {
    const { samples, workout, ftp } = this;
    const p = samples.map((s) => s.power);
    const np = normalizedPower(p);
    const hrs = samples.filter((s) => s.hr != null).map((s) => s.hr);
    const cads = samples.filter((s) => s.cad > 0).map((s) => s.cad);
    const testPower = samples.filter((s) => s.kind === 'test').map((s) => s.power);
    let ftpResult;
    if (workout.kind === 'ftpRamp') {
      const best = bestAverage(testPower, 60);
      if (best > 0) ftpResult = Math.round(best * 0.75);
    } else if (workout.kind === 'ftp20' && testPower.length >= 15 * 60) ftpResult = Math.round(mean(testPower) * 0.95);
    return {
      id: uuid(), date: isoDate(this.#start), workoutName: workout.name, workoutKind: workout.kind, plannedID: this.planned?.id,
      ftp, plannedSeconds: this.totalSeconds, durationSeconds: samples.length, avgPower: mean(p), np,
      intensityFactor: ftp > 0 ? np / ftp : 0, tss: tssOf(np, ftp, samples.length), kj: sum(p) / 1000,
      avgHR: intMean(hrs), maxHR: hrs.length ? Math.max(...hrs) : undefined, avgCadence: intMean(cads),
      score: score(workout, samples, this.maxHR), feedback: [], ftpResult, samples,
    };
  }
}
