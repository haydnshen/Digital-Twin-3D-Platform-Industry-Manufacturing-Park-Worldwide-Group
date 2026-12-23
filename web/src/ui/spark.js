let uid = 0;
export function sparkSvg(values, color = 'currentColor') {
  if (values.length < 2) return '';
  const min = Math.min(...values);
  const span = Math.max(...values) - min || 1;
  const pts = values.map((v, i) => `${((i / (values.length - 1)) * 100).toFixed(2)},${(27 - ((v - min) / span) * 22).toFixed(2)}`).join(' ');
  uid += 1;
  return `<svg class="spark" viewBox="0 0 100 32" preserveAspectRatio="none" style="color:${color}" aria-hidden="true">
    <defs><linearGradient id="sp${uid}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="currentColor" stop-opacity=".28"/><stop offset="1" stop-color="currentColor" stop-opacity="0"/></linearGradient></defs>
    <polygon points="${pts} 100,32 0,32" fill="url(#sp${uid})"/>
    <polyline points="${pts}" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>
  </svg>`;
}
