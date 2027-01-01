/** Shared by the server layout, so it lives outside the client prefs module. */
const LS = "kosh.prefs";

/** Inline script for <head>: applies the cached theme before React loads (no flash). */
export const PREFS_BOOT = `try{var p=JSON.parse(localStorage.getItem("${LS}")||"{}");var e=document.documentElement;var t=p.theme||"glass";if(t.indexOf("glass")===0){e.dataset.look="glass";t=t==="glass"?"emerald":"emerald-light"}e.dataset.theme=t;e.dataset.motion=p.reduce_motion?"reduced":"full";e.dataset.art=(p.universe!=="none"&&(p.theme==="anime"||p.art_everywhere))?"on":"off";if(p.art_intensity!=null)e.style.setProperty("--art-intensity",p.art_intensity/100);if(navigator.standalone||matchMedia("(display-mode: standalone)").matches)e.classList.add("standalone");}catch(_){}`;
