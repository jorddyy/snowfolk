const svg = (body: string) =>
  `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;

export const icons = {
  sky: svg('<path d="M12 3v2M4.6 6.6 6 8M3 14h2M19.4 6.6 18 8M21 14h-2M7.5 14a4.5 4.5 0 0 1 9 0M2.5 18.5h19M7 21.5h10"/>'),
  soundOn: svg('<path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5zM15.5 9a4.2 4.2 0 0 1 0 6M18.3 6.5a7.8 7.8 0 0 1 0 11"/>'),
  soundOff: svg('<path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5zM16 9.5l5 5M21 9.5l-5 5"/>'),
  camera: svg('<path d="M4 8h3.2L9 5.5h6L16.8 8H20a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1z"/><circle cx="12" cy="13.2" r="3.4"/>'),
  undo: svg('<path d="M8.5 5 4 9.5 8.5 14M4.5 9.5H14a5.2 5.2 0 0 1 0 10.4H9"/>'),
  menu: svg('<path d="M4 7h16M4 12h16M4 17h16"/>'),
  trash: svg('<path d="M4.5 7h15M9.5 7V4.5h5V7M6.5 7l.8 12.5h9.4L17.5 7M10.2 10.5v5.5M13.8 10.5v5.5"/>'),
  mirror: svg('<path d="M12 3v18M8.5 7.5 3 17h5.5zM15.5 7.5 21 17h-5.5z"/>'),
  mouse: svg('<rect x="6" y="3" width="12" height="18" rx="6"/><path d="M12 3v7M6 10h12"/>'),
  touch: svg('<path d="M9 11.5V5.2a1.7 1.7 0 0 1 3.4 0v5l4.7 1a2.4 2.4 0 0 1 1.9 2.700l-.7 4.100a3.6 3.6 0 0 1-3.5 3h-2.600a4 4 0 0 1-3.2-1.600L5.3 14.600a1.5 1.5 0 0 1 2.3-1.900z"/>'),
  turnLeft: svg('<path d="M4.5 5v5h5M5 9.700A7.5 7.5 0 1 1 4.8 14.5"/>'),
  turnRight: svg('<path d="M19.5 5v5h-5M19 9.700a7.5 7.5 0 1 0 .2 4.8"/>'),
  smaller: svg('<path d="M6 12h12"/>'),
  bigger: svg('<path d="M12 6v12M6 12h12"/>'),
  expand: svg('<path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5"/>'),
  shrink: svg('<path d="M9 4v5H4M20 9h-5V4M15 20v-5h5M4 15h5v5"/>'),
  down: svg('<path d="M12 4v14M5.5 12 12 18.5 18.5 12"/>'),
  close: svg('<path d="M6 6l12 12M18 6 6 18"/>'),
  back: svg('<path d="M14.5 5.5 8 12l6.5 6.5"/>'),
};
