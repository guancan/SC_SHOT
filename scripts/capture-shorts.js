#!/usr/bin/env node

const path = require('path');
const { promises: fs } = require('fs');
const { chromium } = require('playwright');

const DEFAULT_URL = 'https://www.youtube.com/shorts/adhMrohMlao';
const rawUrl = process.env.YT_URL || DEFAULT_URL;
const url = normalizeYoutubeUrl(rawUrl);
const secondsInput = process.env.SNAPSHOT_SECONDS || '5';
const DEFAULT_VIEWPORT = { width: 1336, height: 2388 };
const DEVICE_SCALE_FACTOR = 2;
const DEFAULT_CROP = { x: 45, y: 156, width: 1728, height: 3070 };
const videoSlug = videoSlugFromUrl(url);
const outputDir = path.resolve(process.env.SNAPSHOT_OUTPUT_DIR || path.join('screenshots', videoSlug));

function toBoolean(input, fallback = false) {
  if (input === undefined) return fallback;
  return ['1', 'true', 'yes', 'on'].includes(String(input).toLowerCase());
}

function sanitizeForPath(value) {
  return value.replace(/[^A-Za-z0-9._-]+/g, '').slice(0, 80) || 'video';
}

function normalizeYoutubeUrl(urlString) {
  try {
    const parsed = new URL(urlString);
    const host = parsed.hostname;
    const parts = parsed.pathname.split('/').filter(Boolean);
    let videoId = parsed.searchParams.get('v');

    if (!videoId && host.includes('youtu.be') && parts[0]) {
      videoId = parts[0];
    }
    if (!videoId && host.includes('youtube.com')) {
      if (parts[0] === 'shorts' && parts[1]) videoId = parts[1];
      if (parts[0] === 'embed' && parts[1]) videoId = parts[1];
    }

    if (videoId) {
      return `https://www.youtube.com/watch?v=${videoId}`;
    }
    return urlString;
  } catch {
    return urlString;
  }
}

function videoSlugFromUrl(urlString) {
  try {
    const parsed = new URL(urlString);
    const host = parsed.hostname;
    const parts = parsed.pathname.split('/').filter(Boolean);
    if (host.includes('youtu.be') && parts[0]) {
      return sanitizeForPath(parts[0]);
    }
    if (host.includes('youtube.com')) {
      const id = parsed.searchParams.get('v');
      if (id) return sanitizeForPath(id);
      if (parts[0] === 'shorts' && parts[1]) return sanitizeForPath(parts[1]);
      if (parts.length) return sanitizeForPath(parts[parts.length - 1]);
    }
    return sanitizeForPath(`${host}-${parts.join('-')}`);
  } catch {
    return sanitizeForPath(String(urlString));
  }
}

function scaleCropToCss(clip, deviceScaleFactor) {
  const toCss = (value) => Math.round(value / deviceScaleFactor);
  return {
    x: toCss(clip.x),
    y: toCss(clip.y),
    width: toCss(clip.width),
    height: toCss(clip.height),
  };
}

function parseCropConfig(deviceScaleFactor = 1) {
  const enabled = toBoolean(process.env.CROP_ENABLED, true);
  const getNumber = (key, fallback) => {
    const value = Number(process.env[key]);
    return Number.isFinite(value) ? value : fallback;
  };

  const raw = {
    x: getNumber('CROP_X', DEFAULT_CROP.x),
    y: getNumber('CROP_Y', DEFAULT_CROP.y),
    width: getNumber('CROP_WIDTH', DEFAULT_CROP.width),
    height: getNumber('CROP_HEIGHT', DEFAULT_CROP.height),
  };

  if (enabled) {
    for (const [key, value] of Object.entries(raw)) {
      if (!Number.isFinite(value) || value < 0) {
        throw new Error(`Invalid crop value for ${key}: ${value}`);
      }
    }
  }

  const clip = enabled ? scaleCropToCss(raw, deviceScaleFactor) : raw;
  return { enabled, clip, raw };
}

function parseSeconds(input) {
  const values = input
    .split(',')
    .map((token) => Number(token.trim()))
    .filter((value) => Number.isFinite(value) && value >= 0)
    .sort((a, b) => a - b);

  const deduped = [];
  for (const value of values) {
    if (!deduped.length || deduped[deduped.length - 1] !== value) {
      deduped.push(value);
    }
  }

  if (!deduped.length) {
    throw new Error('SNAPSHOT_SECONDS is invalid. Provide comma separated numbers (e.g. "3,5,7").');
  }

  return deduped;
}

async function ensureVideoPlaying(page) {
  await page.waitForSelector('video', { timeout: 30000 });
  await page.evaluate(() => {
    const video = document.querySelector('video');
    if (!video) {
      return;
    }

    video.muted = true;
    video.playbackRate = 1;
    video.currentTime = 0;
    const playPromise = video.play();
    if (playPromise && typeof playPromise.catch === 'function') {
      playPromise.catch(() => {});
    }
  });

  await page.waitForFunction(
    () => {
      const video = document.querySelector('video');
      return Boolean(video && !video.paused && video.currentTime > 0);
    },
    null,
    { timeout: 30000 }
  );
}

async function waitForVideoTime(page, seconds) {
  const timeout = Math.max(30000, seconds * 2000);
  await page.waitForFunction(
    (target) => {
      const video = document.querySelector('video');
      return Boolean(video && video.currentTime >= target);
    },
    seconds,
    { timeout }
  );
}

function formatSeconds(seconds) {
  return Number.isInteger(seconds) ? `${seconds}` : seconds.toFixed(3).replace(/\.?(0+)$/, '');
}

(async () => {
  const targets = parseSeconds(secondsInput);
  const crop = parseCropConfig(DEVICE_SCALE_FACTOR);
  await fs.mkdir(outputDir, { recursive: true });

  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({
    // 1336x2388 viewport with DPR 2 for crisp output
    viewport: DEFAULT_VIEWPORT,
    deviceScaleFactor: DEVICE_SCALE_FACTOR,
  });

  const page = await context.newPage();
  const normalizedNote = url !== rawUrl ? ` (normalized from ${rawUrl})` : '';
  console.log(`Opening ${url}${normalizedNote}`);
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await ensureVideoPlaying(page);
  const maxClip = {
    width: DEFAULT_VIEWPORT.width,
    height: DEFAULT_VIEWPORT.height,
  };
  if (crop.enabled) {
    const fits =
      crop.clip.x + crop.clip.width <= maxClip.width &&
      crop.clip.y + crop.clip.height <= maxClip.height;
    if (!fits) {
      throw new Error(
        `Crop exceeds viewport: clip (${crop.clip.x},${crop.clip.y},${crop.clip.width},${crop.clip.height}) vs max (${maxClip.width},${maxClip.height})`
      );
    }
    console.log(
      `Crop enabled (input device px -> CSS clip): (${crop.raw.x},${crop.raw.y},${crop.raw.width},${crop.raw.height}) -> (${crop.clip.x},${crop.clip.y},${crop.clip.width},${crop.clip.height})`
    );
  }

  for (const seconds of targets) {
    await waitForVideoTime(page, seconds);
    const label = formatSeconds(seconds).replace(/\./g, '-');
    const viewportTag = `v${DEFAULT_VIEWPORT.width}x${DEFAULT_VIEWPORT.height}`;
    const cropTag = crop.enabled
      ? `c${crop.raw.x}x${crop.raw.y}_${crop.raw.width}x${crop.raw.height}`
      : 'nocrop';
    const fileName = `short_${label}s_${viewportTag}_${cropTag}.png`;
    const filePath = path.join(outputDir, fileName);
    const screenshotOptions = { path: filePath, fullPage: false };
    if (crop.enabled) {
      screenshotOptions.clip = crop.clip;
    }
    await page.screenshot(screenshotOptions);
    const extra = crop.enabled
      ? ` (cropped ${crop.clip.width}x${crop.clip.height} at ${crop.clip.x},${crop.clip.y})`
      : '';
    console.log(`Saved screenshot at ~${seconds}s -> ${filePath}${extra}`);
  }

  await browser.close();
  console.log('Done.');
})().catch((error) => {
  console.error('Capture failed:', error);
  process.exitCode = 1;
});
