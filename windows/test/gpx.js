export const gpx = () => `<?xml version="1.0"?><gpx><trk><name>a &amp; b</name><trkseg>${
  Array.from({ length: 300 }, (_, i) => `<trkpt lat="${(49 + i * 0.0001).toFixed(6)}" lon="-123.0"><ele>${(100 + Math.min(i, 150) * 0.6).toFixed(1)}</ele></trkpt>`).join('')
}</trkseg></trk></gpx>`;
