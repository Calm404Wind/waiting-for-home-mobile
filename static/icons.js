export const ICONS = Object.freeze({
  bulb: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8.8 15.8c0-2-2.6-2.9-2.6-6.7a5.8 5.8 0 1 1 11.6 0c0 3.8-2.6 4.7-2.6 6.7Z"/><path d="M9.3 18.5h5.4M10.8 21h2.4m-2.9-11 1.7 2 1.7-2m-1.7 2v3.8"/></svg>',
  upRight: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 18 18 6M7.5 6H18v10.5"/></svg>',
  clock: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="8.5"/><path d="M12 7v5l3.5 2"/></svg>',
  bars: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M4 5v14h16M8 7h11M8 11h7M8 15h4"/></svg>',
  trend: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m3 17 6-7 4 3 7-8m-5 0h5v5"/></svg>',
  flow: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 12h5c4 0 4-6 8-6h5m-3-3 3 3-3 3M8 12c4 0 4 6 8 6h5m-3-3 3 3-3 3"/></svg>',
  close: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.7" stroke-linecap="round" aria-hidden="true"><path d="m6.5 6.5 11 11m0-11-11 11"/></svg>',
  paw: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><ellipse cx="12" cy="15.3" rx="5.2" ry="4.3"/><ellipse cx="5.5" cy="10" rx="2.1" ry="2.7"/><ellipse cx="18.5" cy="10" rx="2.1" ry="2.7"/><ellipse cx="9.2" cy="5.7" rx="2" ry="2.6"/><ellipse cx="14.8" cy="5.7" rx="2" ry="2.6"/></svg>',
  cat: `<svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
    <g stroke="currentColor" stroke-linecap="round" stroke-linejoin="round">
      <path stroke-width="1.7" d="M4.8 10.3 4.4 4.1l5 3a11.4 11.4 0 0 1 5.5-.1L19.5 4l-.2 6.4c.8 1 .9 2.2.8 3.6-.3 4-3.9 6.4-8.1 6.4-4.5 0-7.9-2.6-8.1-6.4-.1-1.4.2-2.7.9-3.7Z"/>
      <path stroke-width="1.45" d="m1.5 12.7 4.7 1m-4.3 3.1 4.5-1.3m11.5-1.8 4.5-1.3m-4.6 3.2 4.5.9"/>
    </g>
    <g fill="currentColor">
      <circle cx="8.9" cy="12.1" r="1.05"/><circle cx="15.1" cy="12.1" r="1.05"/>
      <path d="M10.3 14.6c-.2-.3 0-.6.4-.6h2.6c.4 0 .6.3.4.6l-1.3 1.5c-.2.2-.6.2-.8 0Z"/>
    </g>
  </svg>`,
  dog: `<svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
    <g stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">
      <path d="M7.3 6.4a8.4 8.4 0 0 1 9.4-.2M5.9 12.8c-.2 3.7 1.3 5.8 4.4 6.5m3.4 0c3-.6 4.7-2.7 4.5-6.5"/>
      <path d="M6.9 5.1C4.8 4.8 2.4 8.4 2.1 11.3c-.4 2.8 1.2 3.9 2.8 2.1 1.5-1.7 2.5-4.8 2.7-7 0-.7-.2-1.2-.7-1.3Zm10.2-.2c2.2 0 4.4 3.6 4.8 6.4.3 2.8-1.3 3.8-2.8 2.1-1.6-1.8-2.6-4.9-2.8-7.1 0-.7.3-1.2.8-1.4Z" fill="currentColor" stroke-width=".85"/>
      <path d="M10.2 17.6v1.7c0 2.4 3.6 2.4 3.6 0v-1.7"/>
    </g>
    <g fill="currentColor">
      <circle cx="9.1" cy="11.3" r="1.05"/><circle cx="14.9" cy="11.3" r="1.05"/>
      <ellipse cx="12" cy="14.7" rx="2" ry="1.45"/>
    </g>
  </svg>`,
  doublePaw: `<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
    <g transform="translate(2 11) rotate(-12 5 5)"><path d="M1.8 7.5c0-1 1-1.6 1.6-2.6.8-1.2 2.3-1.3 3.1-.1C7.2 5.8 8.3 6.4 8.3 7.5c0 1.4-1.2 2.1-2.5 1.7a2.6 2.6 0 0 0-1.5 0C3 9.6 1.8 8.9 1.8 7.5Z"/><ellipse cx="1.35" cy="4.2" rx="1" ry="1.4"/><ellipse cx="3.8" cy="1.9" rx="1.05" ry="1.5"/><ellipse cx="6.5" cy="1.8" rx="1.05" ry="1.5"/><ellipse cx="8.9" cy="4" rx="1" ry="1.4"/></g>
    <g transform="translate(12 2) rotate(12 5 5)"><path d="M1.8 7.5c0-1 1-1.6 1.6-2.6.8-1.2 2.3-1.3 3.1-.1C7.2 5.8 8.3 6.4 8.3 7.5c0 1.4-1.2 2.1-2.5 1.7a2.6 2.6 0 0 0-1.5 0C3 9.6 1.8 8.9 1.8 7.5Z"/><ellipse cx="1.35" cy="4.2" rx="1" ry="1.4"/><ellipse cx="3.8" cy="1.9" rx="1.05" ry="1.5"/><ellipse cx="6.5" cy="1.8" rx="1.05" ry="1.5"/><ellipse cx="8.9" cy="4" rx="1" ry="1.4"/></g>
  </svg>`,
  brandLogo: `<svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
    <path d="M2 10c4.3-1.4 6.5-6.7 10-6.7s5.7 5.3 10 6.7M3.5 14.6c.7 4.1 4 6.5 8.4 6.5s7.8-2.5 8.6-6.5" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>
    <g fill="currentColor">
      <path d="M8.4 15.8c0-1 .8-1.4 1.4-2.2.6-.9 1-1.6 2.2-1.6s1.6.7 2.2 1.6c.6.8 1.4 1.2 1.4 2.2 0 1.4-1.3 2-2.5 1.6a3.5 3.5 0 0 0-2.2 0c-1.2.4-2.5-.2-2.5-1.6Z"/>
      <ellipse cx="7.5" cy="11.9" rx="1" ry="1.4" transform="rotate(-28 7.5 11.9)"/>
      <ellipse cx="10.3" cy="9.4" rx="1.1" ry="1.5"/><ellipse cx="13.7" cy="9.4" rx="1.1" ry="1.5"/>
      <ellipse cx="16.5" cy="11.9" rx="1" ry="1.4" transform="rotate(28 16.5 11.9)"/>
    </g>
  </svg>`,
  bookmark: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6.5 3.5h11v17L12 17l-5.5 3.5Z"/></svg>',
  heart: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20.8 5.8c-2.1-2.2-5.6-2.2-7.7 0L12 6.9l-1.1-1.1a5.3 5.3 0 0 0-7.7 0 5.7 5.7 0 0 0 0 7.9L12 22l8.8-8.3a5.7 5.7 0 0 0 0-7.9Z"/></svg>',
  share: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 12v7a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-7"/><path d="m16 6-4-4-4 4"/><path d="M12 2v13"/></svg>',
  search: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>',
  guide: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 3.5h9l3 3V21H6Z"/><path d="M14.8 3.5v4h3.1M9 12.5c1.4-1.5 4.6-1.5 6 0-1.3 2-3 3.1-3 3.1S10.3 14.5 9 12.5Z"/></svg>',
  undo: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 14 4 9l5-5"/><path d="M20 19v-4a6 6 0 0 0-6-6H4"/></svg>',
  deck: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="6" width="13" height="15" rx="2.5"/><path d="M9 3h10a2 2 0 0 1 2 2v12"/></svg>',
  grid: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3.5" y="3.5" width="7" height="7" rx="1.6"/><rect x="13.5" y="3.5" width="7" height="7" rx="1.6"/><rect x="3.5" y="13.5" width="7" height="7" rx="1.6"/><rect x="13.5" y="13.5" width="7" height="7" rx="1.6"/></svg>',
  pin: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 21s6-5.2 6-11a6 6 0 1 0-12 0c0 5.8 6 11 6 11Z"/><circle cx="12" cy="10" r="2"/></svg>',
  arrow: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14m-5-5 5 5-5 5"/></svg>',
  google: '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="#EA4335" d="M12 10.2v3.9h5.5c-.2 1.2-.9 2.3-2 3l3.2 2.5c1.9-1.7 3-4.3 3-7.4 0-.7-.1-1.4-.2-2H12z"/><path fill="#34A853" d="M12 22c2.7 0 5-.9 6.7-2.4l-3.2-2.5c-.9.6-2.1 1-3.5 1-2.7 0-4.9-1.8-5.7-4.2l-3.3 2.6C4.7 19.8 8.1 22 12 22z"/><path fill="#4A90E2" d="M6.3 13.9c-.2-.6-.3-1.2-.3-1.9s.1-1.3.3-1.9L3 7.5C2.4 8.9 2 10.4 2 12s.4 3.1 1 4.5l3.3-2.6z"/><path fill="#FBBC05" d="M12 5.9c1.5 0 2.8.5 3.9 1.5l2.9-2.9C17 2.9 14.7 2 12 2 8.1 2 4.7 4.2 3 7.5l3.3 2.6c.8-2.4 3-4.2 5.7-4.2z"/></svg>',
  apple: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M16.6 12.7c0-2.1 1.7-3.2 1.8-3.2-1-1.4-2.5-1.6-3.1-1.7-1.3-.1-2.5.8-3.2.8-.7 0-1.7-.8-2.8-.7-1.4 0-2.8.8-3.5 2.1-1.5 2.6-.4 6.5 1.1 8.6.7 1 1.6 2.2 2.7 2.1 1.1 0 1.5-.7 2.8-.7 1.3 0 1.7.7 2.8.7 1.2 0 1.9-1 2.6-2.1.8-1.2 1.2-2.4 1.2-2.5-.1 0-2.4-.9-2.4-3.4ZM14.4 6.4c.6-.7 1-1.7.9-2.7-.9 0-1.9.6-2.5 1.3-.5.6-1 1.6-.9 2.6 1 .1 1.9-.5 2.5-1.2Z"/></svg>',
});
