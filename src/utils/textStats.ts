export interface TextStats {
  totalChars: number;
  digits: number;
  paragraphs: number;
  cjkChars: number;
  cjkPunct: number;
  latinLetters: number;
  asciiPunct: number;
  englishWords: number;
  byteWords: number;
  estTokens: number;
}

export function analyzeText(text: string): TextStats {
  if (!text) {
    return {
      totalChars: 0,
      digits: 0,
      paragraphs: 0,
      cjkChars: 0,
      cjkPunct: 0,
      latinLetters: 0,
      asciiPunct: 0,
      englishWords: 0,
      byteWords: 0,
      estTokens: 0,
    };
  }

  const noNewlines = text.replace(/\r?\n/g, "");
  const totalChars = noNewlines.length;
  const digits = (noNewlines.match(/[0-9０-９]/g) ?? []).length;
  const paragraphs = text.split(/\r?\n/).length;

  const cjkChars = (
    noNewlines.match(/[\u4e00-\u9fff\u3400-\u4dbf\uf900-\ufaff\u3040-\u30ff\uac00-\ud7af]/g) ??
    []
  ).length;

  const cjkPunct = (
    noNewlines.match(
      /[\u3000-\u303f\uff01-\uff0f\uff1a-\uff20\uff3b-\uff40\uff5b-\uff65\u2014\u2018\u2019\u201c\u201d\u2026\u00b7]/g
    ) ?? []
  ).length;

  const latinLetters = (noNewlines.match(/[A-Za-z]/g) ?? []).length;
  const asciiPunct = (
    noNewlines.match(/[!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~]/g) ?? []
  ).length;

  const englishWords = (noNewlines.match(/[A-Za-z]+(?:['-][A-Za-z]+)*/g) ?? []).length;
  // Standard UTF-8 byte count (字節數)
  const byteWords = new TextEncoder().encode(noNewlines).length;

  const charsNoSpace = noNewlines.replace(/\s/g, "").length;
  const otherChars = Math.max(0, charsNoSpace - cjkChars);
  const estTokens = Math.ceil(cjkChars * 0.7 + otherChars / 4);

  return {
    totalChars,
    digits,
    paragraphs,
    cjkChars,
    cjkPunct,
    latinLetters,
    asciiPunct,
    englishWords,
    byteWords,
    estTokens,
  };
}

export function formatRelativeAge(iso: string | null, nowMs: number): string {
  if (!iso) return "未更新";
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return "未更新";
  const diffSec = Math.max(0, Math.floor((nowMs - ts) / 1000));
  if (diffSec < 15) return "剛剛";
  if (diffSec < 60) return `${diffSec}s前`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m前`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h前`;
  return `${Math.floor(diffHr / 24)}d前`;
}

export function formatShortCountdown(
  resetsAt: string | null,
  fallbackText: string | null,
  nowMs: number
): { text: string; expired: boolean } {
  if (resetsAt) {
    const target = Date.parse(resetsAt);
    if (!Number.isNaN(target)) {
      const diffMs = target - nowMs;
      if (diffMs <= 0) {
        return { text: "已重置", expired: true };
      }
      const totalMins = Math.ceil(diffMs / 60000);
      const days = Math.floor(totalMins / 1440);
      const hours = Math.floor((totalMins % 1440) / 60);
      const mins = totalMins % 60;
      if (days > 0) {
        return {
          text: hours > 0 ? `${days}d${hours}h` : `${days}d`,
          expired: false,
        };
      }
      if (hours > 0) {
        return {
          text: mins > 0 ? `${hours}h${mins}m` : `${hours}h`,
          expired: false,
        };
      }
      return { text: `${mins}m`, expired: false };
    }
  }
  if (fallbackText) {
    const timeM = fallbackText.match(/(\d{1,2}:\d{2})/);
    if (timeM) return { text: timeM[1], expired: false };
    return { text: fallbackText.slice(0, 8), expired: false };
  }
  return { text: "—", expired: false };
}

export function getFaviconUrl(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl);
    return `https://www.google.com/s2/favicons?domain=${encodeURIComponent(parsed.hostname)}&sz=64`;
  } catch {
    return null;
  }
}
