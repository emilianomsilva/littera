// Slide deck autoplay + navigation helpers. Rendered slide decks live in the
// preview DOM (.slide-deck-container); these helpers advance them on timers
// or on button/dot clicks.

let slideIntervals: number[] = [];

export function advanceSlide(container: HTMLElement, direction: number) {
  const slides = container.querySelectorAll('.slide');
  const dots = container.querySelectorAll('.slide-dot');
  let currentIndex = 0;

  slides.forEach((slide, index) => {
    if (slide.classList.contains('active')) {
      currentIndex = index;
    }
  });

  const total = slides.length;
  const nextIndex = (currentIndex + direction + total) % total;

  slides.forEach((slide, index) => {
    slide.classList.toggle('active', index === nextIndex);
  });

  dots.forEach((dot, index) => {
    dot.classList.toggle('active', index === nextIndex);
  });
}

export function initSlideshows() {
  slideIntervals.forEach(clearInterval);
  slideIntervals = [];

  const containers = document.querySelectorAll('.slide-deck-container');
  containers.forEach((container) => {
    const autoplay = parseInt(container.getAttribute('data-autoplay') || '0');
    if (autoplay > 0) {
      const intervalId = window.setInterval(() => {
        advanceSlide(container as HTMLElement, 1);
      }, autoplay * 1000);
      slideIntervals.push(intervalId);
    }
  });
}

export function stopSlideshows() {
  slideIntervals.forEach(clearInterval);
  slideIntervals = [];
}
