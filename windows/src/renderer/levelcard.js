// Draws the shareable "Athlete Levels" picture (LevelViews.swift) on a 2000×1333 canvas.
import { ZONES, levelChange } from '../core/levels.js';
import { formatTime } from '../core/models.js';

const W = 2000, H = 1333;
const font = (size, weight = 400, italic = false) => `${italic ? 'italic ' : ''}${weight} ${size}px "Segoe UI", -apple-system, sans-serif`;

export async function levelCardPNG(ride, rides, ftp, native) {
  const { before, after } = levelChange(ride, rides, ftp);
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const ctx = c.getContext('2d');
  const rect = (x, y, w, h, color) => { ctx.fillStyle = color; ctx.fillRect(x, y, w, h); };
  const text = (s, x, y, f, color, align = 'left') => {
    ctx.font = f; ctx.fillStyle = color; ctx.textAlign = align; ctx.textBaseline = 'middle'; ctx.fillText(s, x, y);
  };
  rect(0, 0, W, H, '#000');

  // The same ride always gets the same photo.
  const bytes = await native.invoke('background', parseInt(ride.id.slice(0, 2), 16) || 0);
  if (bytes) {
    try {
      const img = await createImageBitmap(new Blob([bytes]));
      const scale = Math.max(W / img.width, H / img.height);
      ctx.save();
      ctx.filter = 'grayscale(1)';
      ctx.globalAlpha = 0.38;
      ctx.drawImage(img, (W - img.width * scale) / 2, (H - img.height * scale) / 2, img.width * scale, img.height * scale);
      ctx.restore();
    } catch { /* an unreadable photo just leaves the black background */ }
  }
  const shade = ctx.createLinearGradient(0, H / 2, 0, H);
  shade.addColorStop(0, 'rgba(0,0,0,0)');
  shade.addColorStop(1, 'rgba(0,0,0,.55)');
  rect(0, 0, W, H, shade);

  text('SUMMIT', 90, 85, font(40, 800, true), '#9e52f2');
  const brand = ctx.measureText('SUMMIT').width;
  text('ROAD', 90 + brand, 85, font(40, 300, true), '#fff');
  text('Athlete Levels', W / 2, 160, font(76, 700), '#fff', 'center');
  const date = new Date(ride.date).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  text(`${ride.workoutName} · ${date} · ${formatTime(ride.durationSeconds)} · NP ${Math.round(ride.np)} W · TSS ${Math.round(ride.tss)}`,
    W / 2, 232, font(34), 'rgba(255,255,255,.7)', 'center');

  const barX = 720, barW = 1180;
  ZONES.forEach((z, i) => {
    const y = 370 + i * 108;
    const v = after[z.name], gain = v - before[z.name];
    text(z.name, 190, y, font(54, 500), '#fff');
    text(v.toFixed(1), 590, y, font(54, 500), 'rgba(255,255,255,.85)');
    for (let k = 0; k < 6; k++) rect(barX + (barW * k) / 5, y - 42, 2, 84, `rgba(255,255,255,${k ? 0.22 : 0.5})`);
    const end = barX + (barW * v) / 10;
    rect(barX, y - 20, (barW * v) / 10, 40, '#db261a');
    rect(end - 3, y - 30, 6, 60, '#fff');
    if (gain >= 0.05) {
      const inside = v > 8.6; // near the right edge the label goes inside the bar
      text(`+${gain.toFixed(1)}`, inside ? end - 130 : end + 24, y, font(40, 700), inside ? '#fff' : '#59e666');
    }
  });

  drawStrip(ctx, ride.samples, H - 330, W, 330);
  rect(0, H - 330, W, 2, 'rgba(255,255,255,.7)');
  const blob = await new Promise((r) => c.toBlob(r, 'image/png'));
  return new Uint8Array(await blob.arrayBuffer());
}

function drawStrip(ctx, samples, top, W, H) {
  if (samples.length < 2) return;
  const n = samples.length - 1;
  const maxP = samples.reduce((m, s) => Math.max(m, s.power, s.target ?? 0), 100) * 1.1;
  const hrMax = samples.reduce((m, s) => Math.max(m, s.hr ?? 0), 100) * 1.05;
  const x = (i) => (i / n) * W, py = (w) => top + H - (w / maxP) * H * 0.92;
  const smooth = (i) => {
    const s = samples.slice(Math.max(0, i - 2), i + 3);
    return s.reduce((a, b) => a + b.power, 0) / s.length;
  };
  ctx.beginPath();
  ctx.moveTo(0, top + H);
  samples.forEach((s, i) => ctx.lineTo(x(i), py(s.target ?? smooth(i))));
  ctx.lineTo(W, top + H);
  ctx.fillStyle = '#29a6e6';
  ctx.fill();
  const line = (points, color) => {
    ctx.beginPath();
    points.forEach(([a, b], i) => (i ? ctx.lineTo(a, b) : ctx.moveTo(a, b)));
    ctx.strokeStyle = color; ctx.lineWidth = 4; ctx.stroke();
  };
  line(samples.map((_, i) => [x(i), py(smooth(i))]), '#ffff00');
  line(samples.flatMap((s, i) => (s.hr != null ? [[x(i), top + H - (s.hr / hrMax) * H * 0.6]] : [])), '#e62626');
}
