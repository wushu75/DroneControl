import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isPhoneSafari } from '../src/install.ts';

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko)';
const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15';

test('the written install tip is for Safari on iPhones and iPads only', () => {
  assert.equal(isPhoneSafari(`${IPHONE} Version/26.0 Mobile/15E148 Safari/604.1`, 5), true);
  assert.equal(isPhoneSafari(MAC, 5), true, 'an iPad');
  assert.equal(isPhoneSafari(MAC, 0), false, 'a Mac');
  assert.equal(isPhoneSafari(`${IPHONE} CriOS/140.0.0.0 Mobile/15E148 Safari/604.1`, 5), false, 'Chrome');
  assert.equal(isPhoneSafari(`${IPHONE} Mobile/15E148 Instagram 390.0.0.0`, 5), false, 'inside an app');
  assert.equal(isPhoneSafari('Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36', 5), false, 'Android');
});
