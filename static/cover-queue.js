// Concurrency-limited cover loader with IntersectionObserver and automatic retry.
// Prevents flooding Render Free Tier (JM_WORKERS=2) when rendering 20-80 cards.

const MAX_CONCURRENT_COVERS = 3;
const MAX_RETRIES = 2;

let activeCount = 0;
const queue = [];

function pumpQueue() {
  while (activeCount < MAX_CONCURRENT_COVERS && queue.length > 0) {
    const img = queue.shift();
    if (!img || !img.isConnected) continue;
    const src = img.dataset.src;
    if (!src || img.dataset.loaded === "1") continue;

    activeCount++;
    const attempt = Number(img.dataset.attempt || "0");

    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      activeCount = Math.max(0, activeCount - 1);
      pumpQueue();
    };

    img.onload = () => {
      img.dataset.loaded = "1";
      img.classList.add("cover-loaded");
      finish();
    };

    img.onerror = () => {
      if (attempt < MAX_RETRIES && img.isConnected) {
        const nextAttempt = attempt + 1;
        img.dataset.attempt = String(nextAttempt);
        const delay = 800 * nextAttempt;
        finish();
        setTimeout(() => {
          if (img.isConnected && img.dataset.loaded !== "1") {
            const sep = src.includes("?") ? "&" : "?";
            img.dataset.src = `${src.split("?")[0]}${sep}r=${nextAttempt}`;
            queue.push(img);
            pumpQueue();
          }
        }, delay);
      } else {
        img.classList.add("cover-failed");
        finish();
      }
    };

    img.src = src;
    if (img.complete && img.naturalWidth > 0) {
      img.dataset.loaded = "1";
      img.classList.add("cover-loaded");
      finish();
    }
  }
}

let observer = null;

function getObserver() {
  if (observer) return observer;
  if (!("IntersectionObserver" in window)) return null;
  observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) {
          const img = entry.target;
          observer.unobserve(img);
          if (img.dataset.loaded !== "1" && img.dataset.src) {
            queue.push(img);
          }
        }
      }
      pumpQueue();
    },
    { rootMargin: "220px 0px" }
  );
  return observer;
}

/**
 * Observe all <img data-src="..."> inside a container and load them through the throttled queue.
 * @param {HTMLElement | null} container
 */
export function observeLazyCovers(container) {
  if (!container) return;
  const imgs = container.querySelectorAll("img[data-src]");
  const obs = getObserver();
  let eagerRemaining = 6;
  for (const img of imgs) {
    if (img.dataset.loaded === "1") continue;
    if (eagerRemaining > 0 || !obs) {
      eagerRemaining--;
      queue.push(img);
    } else {
      obs.observe(img);
    }
  }
  pumpQueue();
}
