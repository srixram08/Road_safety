import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  DESKTOP_POST_LOGIN_PATH,
  MOBILE_BREAKPOINT_MAX_WIDTH,
  MOBILE_POST_LOGIN_PATH,
  MOBILE_PUBLIC_SOS_PATH,
  getInitialLandingPath,
  getPostLoginPath,
  isMobileViewport,
} from '../src/lib/viewport.ts';

describe('Mobile post-login routing helper', () => {
  it('treats viewports up to the mobile breakpoint as mobile and redirects to Citizen SOS', () => {
    assert.equal(isMobileViewport(390), true);
    assert.equal(isMobileViewport(MOBILE_BREAKPOINT_MAX_WIDTH), true);
    assert.equal(getPostLoginPath(390), MOBILE_POST_LOGIN_PATH);
    assert.equal(getPostLoginPath(MOBILE_BREAKPOINT_MAX_WIDTH), MOBILE_POST_LOGIN_PATH);
  });

  it('treats viewports at or above 768px as desktop and redirects to Command Center', () => {
    assert.equal(isMobileViewport(MOBILE_BREAKPOINT_MAX_WIDTH + 1), false);
    assert.equal(isMobileViewport(1280), false);
    assert.equal(getPostLoginPath(MOBILE_BREAKPOINT_MAX_WIDTH + 1), DESKTOP_POST_LOGIN_PATH);
    assert.equal(getPostLoginPath(1280), DESKTOP_POST_LOGIN_PATH);
  });

  it('defaults to desktop when window is unavailable', () => {
    assert.equal(isMobileViewport(), false);
    assert.equal(getPostLoginPath(), DESKTOP_POST_LOGIN_PATH);
  });

  it('uses window.matchMedia when available in a browser-like environment', () => {
    const prevWindow = (globalThis as { window?: unknown }).window;
    try {
      (globalThis as { window?: unknown }).window = {
        innerWidth: 390,
        matchMedia: (query: string) => ({
          matches: query === `(max-width: ${MOBILE_BREAKPOINT_MAX_WIDTH}px)`,
        }),
      };
      assert.equal(isMobileViewport(), true);
      assert.equal(getPostLoginPath(), '/sos-portal');

      (globalThis as { window?: unknown }).window = {
        innerWidth: 1024,
        matchMedia: () => ({ matches: false }),
      };
      assert.equal(isMobileViewport(), false);
      assert.equal(getPostLoginPath(), '/');
    } finally {
      if (prevWindow === undefined) {
        delete (globalThis as { window?: unknown }).window;
      } else {
        (globalThis as { window?: unknown }).window = prevWindow;
      }
    }
  });

  it('routes initial landing on phones to public SOS or authenticated SOS portal', () => {
    assert.equal(getInitialLandingPath(false, 390), MOBILE_PUBLIC_SOS_PATH);
    assert.equal(getInitialLandingPath(true, 390), MOBILE_POST_LOGIN_PATH);
    assert.equal(getInitialLandingPath(false, 767), MOBILE_PUBLIC_SOS_PATH);
    assert.equal(getInitialLandingPath(false, 768), DESKTOP_POST_LOGIN_PATH);
    assert.equal(getInitialLandingPath(true, 1280), DESKTOP_POST_LOGIN_PATH);
  });
});
