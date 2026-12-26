import {createRequire} from 'node:module';

// Load packaged catalogs only. The environment never supplies a file path.
const require = createRequire(import.meta.url);
const english = require('../locales/en.json');

export function messagesFor(language) {
  const tag = language?.trim().replaceAll('_','-').toLowerCase().split('.')[0];
  if (['zh','zh-cn','zh-sg','zh-hans','zh-hans-cn','zh-hans-sg'].includes(tag)) {
    return {...english, ...require('../locales/zh-CN.json')};
  }
  return english;
}

export const ui = messagesFor(process.env.WEZTERM_VIEWER_LANG);
