export const terminalThemes = {
  dark: {
    background: '#282c34', foreground: '#c7cdd7', cursor: '#ebc369', cursorAccent: '#282c34',
    selectionBackground: '#53546b', selectionInactiveBackground: '#404555',
    black: '#282c34', red: '#e06c75', green: '#98c379', yellow: '#e5c07b',
    blue: '#61afef', magenta: '#c678dd', cyan: '#56b6c2', white: '#abb2bf',
    brightBlack: '#828997', brightRed: '#e9959e', brightGreen: '#b4d99c', brightYellow: '#edd4a1',
    brightBlue: '#8bc4f2', brightMagenta: '#d7a1e6', brightCyan: '#87ccd4', brightWhite: '#f0f1f4'
  },
  light: {
    background: '#ffffff', foreground: '#383042', cursor: '#7952c4', cursorAccent: '#ffffff',
    selectionBackground: '#dfcff4', selectionInactiveBackground: '#ece5f5',
    black: '#383042', red: '#b32945', green: '#28733e', yellow: '#86640c',
    blue: '#285db3', magenta: '#8342ae', cyan: '#176c78', white: '#5e5769',
    brightBlack: '#756b85', brightRed: '#c5354b', brightGreen: '#2b8043', brightYellow: '#976b09',
    brightBlue: '#326ace', brightMagenta: '#9551bf', brightCyan: '#197e8a', brightWhite: '#4a435b'
  }
};

export const recommendedFont = () => matchMedia('(max-width: 700px), (pointer: coarse) and (max-width: 1100px)').matches ? 12 : 13;

export function applyTheme(value) {
  const theme = value === 'light' ? 'light' : 'dark';
  document.documentElement.dataset.theme = theme;
  localStorage.setItem('connection-theme', theme);
  document.querySelector('meta[name="theme-color"]').content = terminalThemes[theme].background;
  for(const [name,color] of Object.entries(terminalThemes[theme]))document.documentElement.style.setProperty('--ansi-'+name,color);
  window.NativeBridge?.setTheme?.(theme);
  return theme;
}

// Use public xterm dimensions and the rendered screen, without private _core APIs.
// A read-only terminal keeps the owner's rows/columns and remains scrollable.
export function measureTerminal(term, pane, mode) {
  const screen = pane.querySelector('.xterm-screen')?.getBoundingClientRect();
  if (!screen?.width || !screen.height) return null;
  const cellWidth = screen.width / term.cols;
  const cellHeight = screen.height / term.rows;
  const style = getComputedStyle(pane);
  const rect = pane.getBoundingClientRect();
  const width = rect.width - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight) - 12;
  const height = rect.height - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom) - 12;
  if (width <= 0 || height <= 0) return null;
  return {
    cols: mode === 'auto' ? Math.max(20, Math.min(300, Math.floor((width - 16) / cellWidth))) : Number(mode),
    rows: Math.max(5, Math.min(120, Math.floor(height / cellHeight))),
    cellWidth, cellHeight, width, height
  };
}

export function preserveTerminalExtent(term, host, metrics) {
  host.style.width = `${Math.ceil(Math.max(metrics.width, term.cols * metrics.cellWidth + 16))}px`;
  host.style.height = `${Math.ceil(Math.max(metrics.height, term.rows * metrics.cellHeight))}px`;
}

export function terminalText(term) {
  if (!term) return '';
  const buffer = term.buffer.active;
  let text = '';
  for (let i = 0; i < buffer.length; i++) {
    const line = buffer.getLine(i);
    if (!line) continue;
    const continues = !!buffer.getLine(i + 1)?.isWrapped;
    text += line.translateToString(!continues) + (continues ? '' : '\n');
  }
  return text.replace(/\n+$/, '');
}

// xterm owns vertical scrollback. The outer pane only pans horizontally when
// fixed-width terminal rows extend beyond the phone viewport.
export function enableTerminalPanning(pane) {
  let gesture;
  pane.addEventListener('touchstart', event => {
    if (event.touches.length !== 1) { gesture = null; return; }
    const touch = event.touches[0];
    gesture = { x: touch.clientX, y: touch.clientY, left: pane.scrollLeft, axis: null };
  }, { capture: true, passive: true });
  pane.addEventListener('touchmove', event => {
    if (!gesture || event.touches.length !== 1) { gesture = null; return; }
    const dx = event.touches[0].clientX - gesture.x;
    const dy = event.touches[0].clientY - gesture.y;
    if (!gesture.axis && Math.max(Math.abs(dx), Math.abs(dy)) > 8) {
      gesture.axis = Math.abs(dx) > Math.abs(dy) && pane.scrollWidth > pane.clientWidth + 2 ? 'x' : 'inner';
    }
    if (gesture.axis !== 'x') return;
    pane.scrollLeft = gesture.left - dx;
    if (event.cancelable) event.preventDefault();
    event.stopImmediatePropagation();
  }, { capture: true, passive: false });
  for (const name of ['touchend', 'touchcancel']) pane.addEventListener(name, () => { gesture = null; }, { capture: true, passive: true });
}

export function trackViewport(onChange) {
  let baseline = 0;
  let previousWidth = 0;
  let frame;
  function update() {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => {
      const viewport = window.visualViewport;
      // Pinch zoom should magnify the existing terminal, not resize the remote shell.
      if (viewport && viewport.scale > 1.05) return;
      const height = Math.round(viewport?.height || innerHeight);
      const width = Math.round(viewport?.width || innerWidth);
      if (Math.abs(width - previousWidth) > 80) baseline = height;
      baseline = Math.max(baseline, height);
      previousWidth = width;
      const mobile = matchMedia('(max-width: 700px), (pointer: coarse)').matches;
      const focused = /^(INPUT|TEXTAREA)$/.test(document.activeElement?.tagName || '') || document.activeElement?.isContentEditable;
      const compact = mobile && focused && (height < 500 || baseline - height > 120);
      document.documentElement.style.setProperty('--app-height', `${height}px`);
      document.documentElement.style.setProperty('--viewport-top', `${Math.round(viewport?.offsetTop || 0)}px`);
      document.body.classList.toggle('keyboard-open', compact);
      onChange();
    });
  }
  window.addEventListener('resize', update);
  window.visualViewport?.addEventListener('resize', update);
  window.visualViewport?.addEventListener('scroll', update);
  document.addEventListener('focusin', update);
  document.addEventListener('focusout', update);
  update();
  return update;
}
