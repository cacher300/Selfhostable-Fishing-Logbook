// All browser preferences follow the selected runtime's storage lifetime.
export const isDemo = typeof document !== "undefined" && document.documentElement.dataset.demo === "true";
export const browserStorage = {
  getItem(key) { return (isDemo ? sessionStorage : localStorage).getItem(key); },
  setItem(key, value) { return (isDemo ? sessionStorage : localStorage).setItem(key, value); },
  removeItem(key) { return (isDemo ? sessionStorage : localStorage).removeItem(key); }
};
