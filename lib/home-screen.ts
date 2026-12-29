/**
 * "Add to home screen" (BUG9, note 43, D-BUG9-4; docs/02 §19) — which way this
 * browser has. Pure, so `check:account` runs the rules directly.
 *
 * KayEdu is a website that can be opened like an app: a manifest
 * (`app/[locale]/manifest.webmanifest`) and icons, and nothing else. There is no
 * service worker, so nothing is kept on the device and nothing works offline.
 */
export type HomeScreenWay =
  /** Open from the home screen now, or known to be there. */
  | "installed"
  /** The browser has its own install window ready: a button opens it. */
  | "button"
  /** Chrome, Edge, Samsung Internet or Firefox on Android without that window (added already, or put off): its menu has it. */
  | "menu"
  /** Safari on an iPhone or iPad: Share, then Add to Home Screen. */
  | "iosSafari"
  /** Another browser, or an app's own page, on an iPhone or iPad: open it in Safari first. */
  | "iosOther"
  /** Safari on a Mac: File, then Add to Dock. */
  | "macSafari"
  /** A browser that cannot do it. */
  | "other";

export type BrowserFacts = {
  /** The page is open in its own window, from the home screen. */
  standalone: boolean;
  /** The browser said the app is on this device already. */
  installed: boolean;
  /** The browser offered its install window (`beforeinstallprompt`). */
  offered: boolean;
  userAgent: string;
  /** An iPad says it is a Mac; only an iPad has touch. */
  touchPoints: number;
};

/** Browsers inside an app, or another browser, on iOS: none of them says "Safari" alone. */
const NOT_SAFARI = /CriOS|FxiOS|EdgiOS|OPiOS|OPT\/|DuckDuckGo|GSA\/|FBAN|FBAV|Instagram|Line\/|Snapchat|TikTok|WhatsApp/i;

export function homeScreenWay({ standalone, installed, offered, userAgent, touchPoints }: BrowserFacts): HomeScreenWay {
  if (standalone) return "installed";
  // An offer means it is not there, whatever was said before.
  if (offered) return "button";
  if (installed) return "installed";
  const mac = /Macintosh/.test(userAgent);
  if (/iPhone|iPad|iPod/.test(userAgent) || (mac && touchPoints > 1)) {
    return /Safari\//.test(userAgent) && !NOT_SAFARI.test(userAgent) ? "iosSafari" : "iosOther";
  }
  if (/Chrome\/|Chromium\/|Edg\//.test(userAgent) && !/OPR\/|; wv\)/.test(userAgent)) return "menu";
  if (/Android/.test(userAgent) && /Firefox\//.test(userAgent)) return "menu";
  if (mac && /Safari\//.test(userAgent) && !/Firefox\/|OPR\//.test(userAgent)) return "macSafari";
  return "other";
}
