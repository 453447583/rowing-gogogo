// Optional background movie. The still stays underneath until a frame is playing.
const menu = document.getElementById('menu-main');
const film = document.getElementById('menu-film');
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const visible = () => !document.hidden && !menu.classList.contains('hidden') && !reduced.matches;
function syncFilm() {
  if (!visible()) {
    film.pause();
    film.classList.remove('playing');
  } else if (film.src && !film.error) {
    film.play().catch(() => film.classList.remove('playing'));
  }
}
film.muted = true;
film.onplaying = () => film.classList.toggle('playing', visible());
film.onerror = () => film.classList.remove('playing');
new MutationObserver(syncFilm).observe(menu, { attributes: true, attributeFilter: ['class'] });
document.addEventListener('visibilitychange', syncFilm);
reduced.addEventListener('change', syncFilm);
const url = new URL('ui/menu-loop.mp4', document.baseURI);
fetch(url, { method: 'HEAD' }).then(res => {
  if (res.ok && res.headers.get('content-type')?.startsWith('video/')) {
    film.src = url.href;
    syncFilm();
  }
}).catch(() => {});
