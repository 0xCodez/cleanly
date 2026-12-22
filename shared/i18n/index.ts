import type { LanguagePref } from '../types';
import { ja } from './ja';

/** Every translatable text. The English text itself is the key, so a missing translation is a type error. */
export type Message = keyof typeof ja;
export type Language = 'en' | 'ja';
type Vars = Record<string, string | number>;

let current: Language = 'en';

export const getLanguage = (): Language => current;
export const setLanguage = (language: Language): void => {
  current = language;
};

/** 'system' follows the OS locale; anything without a translation falls back to English. */
export function resolveLanguage(pref: LanguagePref, systemLocale: string): Language {
  if (pref !== 'system') return pref;
  return /^ja\b/i.test(systemLocale) ? 'ja' : 'en';
}

/** Locale for dates and times; undefined keeps the OS default. */
export const dateLocale = (): string | undefined => (current === 'ja' ? 'ja-JP' : undefined);

/**
 * Translates a text into the current language.
 * - `{name}` is replaced by vars.name
 * - `{count|file|files}` picks the singular when vars.count is 1
 * - `Text##hint` tells apart equal English texts that need different translations; the hint is never shown
 *
 * Call it while rendering or running, not at module level, or the text will not follow a language change.
 */
export function tr(message: Message, vars: Vars = {}): string {
  const text = current === 'ja' ? ja[message] : message.replace(/##.*$/, '');
  return text.replace(/\{(\w+)(?:\|([^|}]*)\|([^}]*))?\}/g, (whole, name: string, one?: string, many?: string) => {
    const value = vars[name];
    if (value === undefined) return whole;
    if (one === undefined || many === undefined) return String(value);
    return String(value) === '1' ? one : many;
  });
}
