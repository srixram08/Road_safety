export const MOBILE_BREAKPOINT_MAX_WIDTH = 767;
export const MOBILE_PUBLIC_SOS_PATH = '/sos';
export const MOBILE_POST_LOGIN_PATH = '/sos-portal';
export const DESKTOP_POST_LOGIN_PATH = '/';

/**
 * Returns true when the viewport width falls below the app's `md` breakpoint (768px).
 */
export function isMobileViewport(width?: number): boolean {
  if (typeof width === 'number') {
    return width <= MOBILE_BREAKPOINT_MAX_WIDTH;
  }
  if (typeof window === 'undefined') {
    return false;
  }
  if (typeof window.matchMedia === 'function') {
    return window.matchMedia(`(max-width: ${MOBILE_BREAKPOINT_MAX_WIDTH}px)`).matches;
  }
  return window.innerWidth <= MOBILE_BREAKPOINT_MAX_WIDTH;
}

/**
 * Returns the initial route when opening `/` on the current device.
 */
export function getInitialLandingPath(authenticated: boolean, width?: number): string {
  if (!isMobileViewport(width)) {
    return DESKTOP_POST_LOGIN_PATH;
  }
  return authenticated ? MOBILE_POST_LOGIN_PATH : MOBILE_PUBLIC_SOS_PATH;
}

/**
 * Returns the initial route after signing in: Citizen SOS on mobile, Command Center on desktop.
 */
export function getPostLoginPath(width?: number): string {
  return isMobileViewport(width) ? MOBILE_POST_LOGIN_PATH : DESKTOP_POST_LOGIN_PATH;
}
